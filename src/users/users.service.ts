import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { Mailer } from '@nestjs/mail';
import { and, desc, eq, getTableColumns, gte, isNull, lt, ne, notInArray, SQL, sql, sum } from 'drizzle-orm';
import { ActivityService } from '../activity/activity.service.js';
import type { SessionUser } from '../auth/session-user.js';
import { Database } from '../db/database.js';
import {
  activities,
  documentApprovals,
  documents,
  magicLinks,
  payoutLines,
  payouts,
  sales,
  sessions,
  users,
  wishContacts,
  wishes,
} from '../db/schema.js';
import {
  ACTIVITY_AREAS,
  type ActivityArea,
  berlinDay,
  formatPhone,
  isDay,
  normalizeIban,
  RANK_LABEL,
  type Rank,
  rankForRole,
  weekStart,
} from '../domain/rules.js';
import { MailQuota } from '../mail/mail-quota.js';
import { InviteMail } from './invite.mail.js';

export type Role = 'sales' | 'management';

export interface Figures {
  sales: number;
  revenue: number;
  contacts: number;
  wishes: number;
  pickups: number;
  paidOut: number;
}

export interface ActivityEntry {
  id: number;
  at: string;
  kind: string;
  area: ActivityArea;
  text: string;
  link: string | null;
}

export interface UserChanges {
  active?: boolean;
  name?: string;
  email?: string;
  role?: Role;
  phone?: string;
  iban?: string;
  rank?: Rank;
  itFirm?: boolean;
  /** First and last day of the employment (YYYY-MM-DD); null clears it. */
  employedFrom?: string | null;
  employedUntil?: string | null;
}

export const PAGE_SIZE = 50;
const ROLE_LABEL: Record<Role, string> = { sales: 'Verkauf', management: 'Leitung' };
const NOT_FOUND = 'Mitarbeiter nicht gefunden.';
const EMAIL_TAKEN = 'Diese E-Mail-Adresse hat schon ein anderes Konto.';
const IBAN_ERROR = 'IBAN: 5 oder 6 Ziffern.';
/** The stand-in account for former sellers of the import. */
export const isStandIn = (email: string) => email.endsWith('@benefactor.invalid');

/** Refuses an address of the stand-in domain as a member's new address (the e-mail change, the install wizard). */
export function assertAllowedEmail(email: string): void {
  if (isStandIn(email.trim().toLowerCase())) throw new BadRequestException('Diese E-Mail-Adresse ist nicht erlaubt.');
}

const dayOf = (raw: string | null, what: string) => {
  if (raw !== null && !isDay(raw)) throw new BadRequestException(`${what}: Bitte ein gültiges Datum angeben.`);
  return raw;
};

const ibanOf = (raw: string) => {
  const iban = normalizeIban(raw);
  if (iban === null) throw new BadRequestException(IBAN_ERROR);
  return iban;
};

/** Monday 00:00 in Berlin (weekStart()) as an ISO instant, to compare with the stored UTC times. */
export function weekStartInstant(now: Date = new Date()): string {
  const monday = new Date(`${weekStart(now)}T00:00:00Z`);
  // The Berlin hour at 00:00 UTC is the offset (1 or 2); clocks never change on a Monday at midnight.
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' }).format(monday),
  );
  return new Date(monday.getTime() - hour * 3_600_000).toISOString();
}

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly mailer: Mailer,
    private readonly quota: MailQuota,
    private readonly activity: ActivityService,
  ) {}

  /** The team, without deleted members. Only management sees e-mail addresses and IBANs. */
  list(me: SessionUser) {
    const { deletedAt: _, ...columns } = getTableColumns(users);
    if (me.role === 'management') {
      return this.db.select(columns).from(users).where(isNull(users.deletedAt)).orderBy(users.name);
    }
    return (
      this.db
        .select({ id: users.id, name: users.name, role: users.role, phone: users.phone, active: users.active })
        .from(users)
        // The IT firm's accounts are external, not staff.
        .where(and(isNull(users.deletedAt), eq(users.itFirm, false)))
        .orderBy(users.name)
    );
  }

  async invite(me: SessionUser, body: { email: string; name: string; role: Role }) {
    const email = body.email.toLowerCase();
    const [row] = await this.db
      .insert(users)
      .values({ ...body, email, rank: rankForRole(body.role), employedFrom: berlinDay() })
      .onConflictDoNothing()
      .returning();
    if (!row) throw new ConflictException('E-Mail ist schon eingeladen.');
    await this.activity.log(this.db, me.id, 'user.invite', `Eingeladen: ${row.name}`, `/team/${row.id}`);
    // In the background: the member exists now, and can request a login link on the login page anyway.
    if (!this.quota.take('invite mail')) return;
    this.mailer
      .send(InviteMail, { to: email })
      .catch((e: Error) => this.logger.error(`Invite mail to ${email} failed: ${e.message}`));
  }

  /** Management changes a member. See the lock rules below. */
  async update(me: SessionUser, id: number, body: UserChanges) {
    if (body.active === false && id === me.id) throw new BadRequestException('Du kannst dich nicht selbst sperren.');
    const [target] = await this.db.select().from(users).where(eq(users.id, id));
    if (!target || target.deletedAt) throw new NotFoundException(NOT_FOUND);
    if (isStandIn(target.email)) {
      if (body.active === true) throw new BadRequestException('Dieses Konto kann nicht entsperrt werden.');
      const others = (
        ['name', 'email', 'role', 'phone', 'iban', 'rank', 'itFirm', 'employedFrom', 'employedUntil'] as const
      ).some((k) => body[k] !== undefined);
      if (others) throw new BadRequestException('Dieses Konto kann nicht bearbeitet werden.');
    }
    if (body.role !== undefined && id === me.id && body.role !== target.role) {
      throw new BadRequestException('Du kannst deine eigene Rolle nicht ändern.');
    }
    if (body.rank !== undefined && id === me.id && body.rank !== target.rank) {
      throw new BadRequestException('Du kannst deinen eigenen Rang nicht ändern.');
    }
    const set: Partial<typeof users.$inferInsert> = {};
    const parts: string[] = [];
    if (body.name !== undefined) {
      const name = body.name.trim();
      if (name.length < 1 || name.length > 100)
        throw new BadRequestException('Bitte einen Namen mit 1 bis 100 Zeichen angeben.');
      if (name !== target.name) {
        set.name = name;
        parts.push(`Name ${name}`);
      }
    }
    if (body.email !== undefined) {
      const email = body.email.trim().toLowerCase();
      if (email !== target.email) {
        assertAllowedEmail(email);
        const [taken] = await this.db.select({ id: users.id }).from(users).where(eq(users.email, email));
        if (taken) throw new ConflictException(EMAIL_TAKEN);
        set.email = email;
        parts.push('E-Mail geändert');
      }
    }
    if (body.role !== undefined && body.role !== target.role) {
      set.role = body.role;
      parts.push(`Rolle ${ROLE_LABEL[body.role]}`);
    }
    if (body.rank !== undefined && body.rank !== target.rank) {
      set.rank = body.rank;
      parts.push(`Rang ${RANK_LABEL[body.rank]}`);
    }
    if (body.itFirm !== undefined && body.itFirm !== target.itFirm) {
      set.itFirm = body.itFirm;
      parts.push(body.itFirm ? 'IT-Firma an' : 'IT-Firma aus');
    }
    const from = body.employedFrom === undefined ? target.employedFrom : dayOf(body.employedFrom, 'Eintritt');
    const until = body.employedUntil === undefined ? target.employedUntil : dayOf(body.employedUntil, 'Austritt');
    if (from !== null && until !== null && until < from) {
      throw new BadRequestException('Der Austritt liegt vor dem Eintritt.');
    }
    if (from !== target.employedFrom) {
      set.employedFrom = from;
      parts.push(`Eintritt ${from ?? 'offen'}`);
    }
    if (until !== target.employedUntil) {
      set.employedUntil = until;
      parts.push(`Austritt ${until ?? 'offen'}`);
    }
    if (body.phone !== undefined) {
      const phone = formatPhone(body.phone);
      if (phone !== target.phone) {
        set.phone = phone;
        parts.push('Telefon geändert');
      }
    }
    if (body.iban !== undefined) {
      const iban = ibanOf(body.iban);
      if (iban !== target.iban) {
        set.iban = iban;
        parts.push('IBAN geändert');
      }
    }
    if (body.active !== undefined && body.active !== target.active) {
      set.active = body.active;
      parts.push(body.active ? 'entsperrt' : 'gesperrt');
    }
    try {
      await this.db.transaction(async (tx) => {
        if (parts.length) {
          await tx.update(users).set(set).where(eq(users.id, id));
          await this.activity.log(
            tx,
            me.id,
            'user.update',
            `${set.name ?? target.name}: ${parts.join(', ')}`,
            `/team/${id}`,
          );
        }
        // Locking always ends the sessions (the store's table), also when the account was locked already.
        // SessionAuth refuses locked users on every request anyway.
        if (body.active === false) await tx.delete(sessions).where(eq(sessions.userId, String(id)));
      });
    } catch (e) {
      // Someone took the address between the check and the update.
      if (
        set.email !== undefined &&
        /UNIQUE constraint failed/i.test(`${(e as Error).message} ${(e as { cause?: Error }).cause?.message}`)
      ) {
        throw new ConflictException(EMAIL_TAKEN);
      }
      throw e;
    }
  }

  /**
   * Management deletes a locked member. The row stays (their sales, payouts and log lines refer to it), but the
   * member leaves the team for good: the address is freed for a new account, the phone is cleared. The IBAN stays
   * for a payout still owed from their sales.
   */
  async remove(me: SessionUser, id: number) {
    if (id === me.id) throw new BadRequestException('Du kannst dich nicht selbst löschen.');
    const [target] = await this.db.select().from(users).where(eq(users.id, id));
    if (!target || target.deletedAt) throw new NotFoundException(NOT_FOUND);
    if (isStandIn(target.email)) throw new BadRequestException('Dieses Konto kann nicht gelöscht werden.');
    if (target.active) throw new ConflictException('Nur gesperrte Mitarbeiter können gelöscht werden.');
    await this.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          deletedAt: new Date().toISOString(),
          email: `geloescht-${id}@benefactor.invalid`,
          phone: '',
          // The employment ends today, unless an end date was set; the weeks until then stay payable.
          employedUntil: target.employedUntil ?? berlinDay(),
        })
        .where(eq(users.id, id));
      // Locking ended the sessions already; a link requested before the lock dies with the address.
      await tx.delete(sessions).where(eq(sessions.userId, String(id)));
      await tx.delete(magicLinks).where(eq(magicLinks.email, target.email));
      await this.activity.log(tx, me.id, 'user.delete', `Gelöscht: ${target.name}`);
    });
  }

  async ownProfile(me: SessionUser) {
    const [row] = await this.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        phone: users.phone,
        iban: users.iban,
      })
      .from(users)
      .where(eq(users.id, me.id));
    return { ...row, payouts: await this.payoutsOf(me.id) };
  }

  /** The member's payout lines, newest payout first. */
  private payoutsOf(userId: number) {
    return this.db
      .select({
        weekStart: payoutLines.weekStart,
        kind: payoutLines.kind,
        amount: payoutLines.amount,
        note: payoutLines.note,
      })
      .from(payoutLines)
      .where(eq(payoutLines.userId, userId))
      .orderBy(desc(payoutLines.payoutId), payoutLines.id);
  }

  /** The member changes their own phone and IBAN. */
  async updateOwn(me: SessionUser, body: { phone?: string; iban?: string }) {
    const [current] = await this.db
      .select({ phone: users.phone, iban: users.iban })
      .from(users)
      .where(eq(users.id, me.id));
    const set: { phone?: string; iban?: string } = {};
    const parts: string[] = [];
    if (body.phone !== undefined) {
      const phone = formatPhone(body.phone);
      if (phone !== current.phone) {
        set.phone = phone;
        parts.push('Telefon');
      }
    }
    if (body.iban !== undefined) {
      const iban = ibanOf(body.iban);
      if (iban !== current.iban) {
        set.iban = iban;
        parts.push('IBAN');
      }
    }
    if (!parts.length) return;
    await this.db.transaction(async (tx) => {
      await tx.update(users).set(set).where(eq(users.id, me.id));
      await this.activity.log(tx, me.id, 'profile.update', `Profil geändert: ${parts.join(', ')}`, `/team/${me.id}`);
    });
  }

  /** Management sees everyone's profile, a member only their own. */
  private async access(me: SessionUser, id: number) {
    if (me.role !== 'management' && me.id !== id) throw new ForbiddenException('Kein Zugriff.');
    const [user] = await this.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        active: users.active,
        phone: users.phone,
        iban: users.iban,
        rank: users.rank,
        employedFrom: users.employedFrom,
        employedUntil: users.employedUntil,
        itFirm: users.itFirm,
      })
      .from(users)
      .where(and(eq(users.id, id), isNull(users.deletedAt)));
    if (!user) throw new NotFoundException(NOT_FOUND);
    return user;
  }

  async profile(me: SessionUser, id: number) {
    const user = await this.access(me, id);
    const since = weekStartInstant();
    const [week, total, page, approvals, payoutLines] = await Promise.all([
      this.figures(id, since),
      this.figures(id),
      this.page(id),
      this.approvals(id),
      this.payoutsOf(id),
    ]);
    return { user, figures: { week, total }, activities: page, approvals, payouts: payoutLines };
  }

  /** The member's document approvals, newest first; `current` while the document is still at that version. */
  private async approvals(id: number) {
    const rows = await this.db
      .select({
        documentId: documentApprovals.documentId,
        title: documents.title,
        version: documentApprovals.version,
        approvedAt: documentApprovals.approvedAt,
        documentVersion: documents.version,
        requiresApproval: documents.requiresApproval,
      })
      .from(documentApprovals)
      .innerJoin(documents, eq(documents.id, documentApprovals.documentId))
      .where(eq(documentApprovals.userId, id))
      .orderBy(desc(documentApprovals.approvedAt), desc(documentApprovals.id));
    // With the switch off, approvals are history only.
    return rows.map(({ documentVersion, requiresApproval, ...r }) => ({
      ...r,
      current: requiresApproval && r.version === documentVersion,
    }));
  }

  async activities(me: SessionUser, id: number, before?: string, area?: string) {
    if (area !== undefined && area !== '' && !(ACTIVITY_AREAS as readonly string[]).includes(area)) {
      throw new BadRequestException('Unbekannter Bereich.');
    }
    let cursor: number | undefined;
    if (before !== undefined && before !== '') {
      cursor = Number(before);
      if (!Number.isInteger(cursor) || cursor < 1) throw new BadRequestException('Ungültiger Cursor.');
    }
    await this.access(me, id);
    return this.page(id, cursor, (area || undefined) as ActivityArea | undefined);
  }

  /** One page of a member's timeline, newest first. */
  private page(userId: number, before?: number, area?: ActivityArea): Promise<ActivityEntry[]> {
    const where: SQL[] = [eq(activities.userId, userId)];
    if (before !== undefined) where.push(lt(activities.id, before));
    if (area) where.push(eq(activities.area, area));
    return this.db
      .select({
        id: activities.id,
        at: activities.at,
        kind: activities.kind,
        area: activities.area,
        text: activities.text,
        link: activities.link,
      })
      .from(activities)
      .where(and(...where))
      .orderBy(desc(activities.id))
      .limit(PAGE_SIZE);
  }

  /** A member's figures, all time or since `since` (ISO). */
  private async figures(userId: number, since?: string): Promise<Figures> {
    const from = (col: Parameters<typeof gte>[0]) => (since ? [gte(col, since)] : []);
    const count = sql<number>`count(*)`.mapWith(Number);
    const [[sold], [contacts], [wished], [pickups], [paid]] = await Promise.all([
      this.db
        .select({ n: count, revenue: sum(sales.salePrice).mapWith(Number) })
        .from(sales)
        .where(
          and(
            eq(sales.sellerId, userId),
            notInArray(sales.status, ['reserved', 'onHold']),
            ne(sales.approval, 'rejected'),
            ...from(sales.createdAt),
          ),
        ),
      this.db
        .select({ n: count })
        .from(wishContacts)
        .where(and(eq(wishContacts.userId, userId), ...from(wishContacts.at))),
      this.db
        .select({ n: count })
        .from(wishes)
        .where(and(eq(wishes.sellerId, userId), ...from(wishes.createdAt))),
      this.db
        .select({ n: count })
        .from(sales)
        .where(and(eq(sales.pickedUpBy, userId), ...from(sales.pickedUpAt))),
      this.db
        .select({ amount: sum(payoutLines.amount).mapWith(Number) })
        .from(payoutLines)
        .innerJoin(payouts, eq(payouts.id, payoutLines.payoutId))
        .where(and(eq(payoutLines.userId, userId), eq(payoutLines.kind, 'provision'), ...from(payouts.createdAt))),
    ]);
    return {
      sales: sold.n,
      revenue: sold.revenue || 0,
      contacts: contacts.n,
      wishes: wished.n,
      pickups: pickups.n,
      paidOut: paid.amount || 0,
    };
  }
}
