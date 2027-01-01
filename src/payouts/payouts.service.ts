import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { ActivityService } from '../activity/activity.service.js';
import type { SessionUser } from '../auth/session-user.js';
import { Database, runAtomically } from '../db/database.js';
import { payoutLines, payouts, sales, users } from '../db/schema.js';
import { baseWeeksDue, employedInWeek, isoWeek, REPORT_START } from '../domain/report.js';
import {
  computePool,
  countsForPool,
  weekStart as currentWeekStart,
  isDay,
  moneyText,
  type PayoutLineKind,
  provisionRateFor,
} from '../domain/rules.js';
import { systemStart } from '../domain/system-start.js';
import { exclusive } from '../exclusive.js';
import { SettingsService } from '../settings.service.js';
import { isStandIn } from '../users/users.service.js';

export interface PayoutLineInput {
  userId: number;
  kind: PayoutLineKind;
  /** The KW a base line pays for (required there); other kinds take the payout's. */
  weekStart?: string;
  amount: number;
  note?: string;
}

export interface PayoutInput {
  /** Monday of the KW the payout belongs to. */
  weekStart: string;
  /** Pay out the pool: it must be the pool the client saw, and it settles the counting sales. */
  payPool: boolean;
  pool: number;
  lines: PayoutLineInput[];
}

/** A Monday from the start of the history up to the current KW, else a 400. */
function checkWeek(day: unknown, what: string): string {
  if (!isDay(day) || new Date(`${day}T00:00:00Z`).getUTCDay() !== 1) {
    throw new BadRequestException(`${what}: Bitte den Montag einer Kalenderwoche angeben.`);
  }
  if (day < REPORT_START) throw new BadRequestException(`${what}: Frühestens KW 46 (2026).`);
  if (day > currentWeekStart()) throw new BadRequestException(`${what}: Die Woche liegt in der Zukunft.`);
  return day;
}

/** The stand-in account for former sellers (a deleted member's address is of the same domain, but they are paid). */
/** Not paid by the payout: the former sellers' stand-in account and the external IT firm's accounts. */
const isFormerAccount = (p: { email: string; deletedAt: string | null; itFirm: boolean }) =>
  p.itFirm || (p.deletedAt === null && isStandIn(p.email));

/** The weekly payout (Grundgehalt, Provision, Bonus) and the pool it settles. */
@Injectable()
export class PayoutsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly settings: SettingsService,
    private readonly activity: ActivityService,
  ) {}

  private openSales() {
    return this.db.select().from(sales).where(isNull(sales.payoutId));
  }

  /** The pool for everyone; for management also the sellers, the members with their due Grundgehalt and the history. */
  async provision(user: SessionUser, weekQuery?: string) {
    const [open, provisionRates] = await Promise.all([this.openSales(), this.settings.provisionRates()]);
    const { pool, sellerIds, equalShare } = computePool(open, provisionRates);
    // Salesmen see the pool and their share, never the Provision rate (management only).
    if (user.role !== 'management') {
      return { pool, eligible: sellerIds.length, myShare: sellerIds.includes(user.id) ? equalShare : 0 };
    }
    /** The rate of the running KW (past KW keep their own). */
    const rate = provisionRateFor(currentWeekStart(), provisionRates);
    const week = weekQuery === undefined || weekQuery === '' ? currentWeekStart() : checkWeek(weekQuery, 'Woche');
    const [people, rates, lines, history] = await Promise.all([
      this.db.select().from(users),
      this.settings.salaryRates(),
      this.db.select().from(payoutLines).orderBy(payoutLines.id),
      this.db.select().from(payouts).orderBy(desc(payouts.id)),
    ]);
    const sellers = sellerIds.map((id) => {
      const mine = open.filter((s) => s.sellerId === id && countsForPool(s));
      const person = people.find((p) => p.id === id);
      return {
        userId: id,
        name: person?.name ?? '?',
        iban: person?.iban ?? '',
        deleted: Boolean(person?.deletedAt),
        count: mine.length,
        revenue: mine.reduce((sum, s) => sum + s.salePrice, 0),
        profit: mine.reduce((sum, s) => sum + s.salePrice - s.costPrice, 0),
        share: equalShare,
      };
    });
    const from = systemStart();
    const paid = new Map<number, Set<string>>();
    for (const l of lines) {
      if (l.kind === 'base') paid.set(l.userId, (paid.get(l.userId) ?? new Set()).add(l.weekStart));
    }
    // Everyone employed in a week not yet paid (a member who left mid-way and was deleted too), also without a sale;
    // every seller with a share, so a deleted seller's Provision is not stranded; and everyone employed in the chosen
    // week, so a bonus for a past KW can be entered.
    const employedThen = (p: (typeof people)[number]) =>
      employedInWeek(p, week) && !(p.deletedAt !== null && p.deletedAt.slice(0, 10) < week);
    const members = people
      .filter((p) => !isFormerAccount(p))
      .map((p) => {
        const dueWeeks = baseWeeksDue(p, paid.get(p.id) ?? new Set(), week, from);
        return {
          userId: p.id,
          name: p.name,
          iban: p.iban,
          rank: p.rank,
          deleted: Boolean(p.deletedAt),
          dueWeeks,
          base: rates[p.rank] * dueWeeks.length,
          provision: sellerIds.includes(p.id) ? equalShare : 0,
          inPool: sellerIds.includes(p.id),
          employed: employedThen(p),
        };
      })
      // A deleted member is listed only with something due (Grundgehalt or a share); the others while employed that week.
      .filter((m) => m.dueWeeks.length > 0 || m.inPool || (m.employed && !m.deleted))
      .map(({ inPool: _, employed: __, ...m }) => m);
    return {
      pool,
      rate,
      eligible: sellerIds.length,
      weekStart: week,
      rates,
      sellers,
      members,
      // A payout without lines (the migrated "Altdaten") says nothing.
      history: history
        .filter((p) => lines.some((l) => l.payoutId === p.id))
        .map((p) => ({
          id: p.id,
          weekStart: p.weekStart,
          createdAt: p.createdAt,
          pool: p.pool,
          lines: lines
            .filter((l) => l.payoutId === p.id)
            .map((l) => ({
              userId: l.userId,
              name: l.name,
              kind: l.kind,
              weekStart: l.weekStart,
              amount: l.amount,
              note: l.note,
            })),
        })),
    };
  }

  payout(user: SessionUser, input: PayoutInput): Promise<{ id: number; warning?: 'week_has_payout' }> {
    return exclusive(async () => {
      const week = checkWeek(input.weekStart, 'Auszahlung');
      // Zero lines are dropped; a base line carries its own KW, the others the payout's.
      const lines = input.lines
        .filter((l) => l.amount > 0)
        .map((l) => ({
          userId: l.userId,
          kind: l.kind,
          weekStart: l.kind === 'base' ? checkWeek(l.weekStart, 'Grundgehalt') : week,
          amount: l.amount,
          note: (l.note ?? '').trim(),
        }));
      if (!lines.length) throw new BadRequestException('Bitte mindestens eine Zeile mit einem Betrag angeben.');
      const seen = new Set<string>();
      for (const l of lines) {
        const key = l.kind === 'bonus' ? null : `${l.kind}|${l.userId}${l.kind === 'base' ? `|${l.weekStart}` : ''}`;
        if (key === null) continue;
        if (seen.has(key)) throw new BadRequestException('Eine Zeile steht doppelt in der Auszahlung.');
        seen.add(key);
      }
      const provisionLines = lines.filter((l) => l.kind === 'provision');
      if (!input.payPool && provisionLines.length) {
        throw new BadRequestException('Ohne Topf gibt es keine Provision.');
      }

      const ids = [...new Set(lines.map((l) => l.userId))];
      const people = await this.db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          deletedAt: users.deletedAt,
          itFirm: users.itFirm,
          employedFrom: users.employedFrom,
          employedUntil: users.employedUntil,
        })
        .from(users)
        .where(inArray(users.id, ids));
      if (people.length !== ids.length || people.some(isFormerAccount)) {
        throw new BadRequestException('Mitarbeiter nicht gefunden.');
      }
      const baseLines = lines.filter((l) => l.kind === 'base');
      // A payout never pays a KW after its own (a stale form must not pay a newer week).
      if (baseLines.some((l) => l.weekStart > week)) {
        throw new BadRequestException('Grundgehalt für eine Woche nach der Auszahlungswoche ist nicht möglich.');
      }
      const from = systemStart();
      for (const l of baseLines) {
        if (l.weekStart < from) {
          throw new BadRequestException(
            `Grundgehalt gibt es erst ab ${isoWeek(from).label}, davor stammt es aus der Liste.`,
          );
        }
        const person = people.find((p) => p.id === l.userId)!;
        // The same rule as the weeks due: employed on any day of the KW.
        if (baseWeeksDue(person, new Set(), l.weekStart, l.weekStart).length === 0) {
          throw new BadRequestException(`${person.name} war in ${isoWeek(l.weekStart).label} nicht angestellt.`);
        }
      }

      const [open, provisionRates] = await Promise.all([this.openSales(), this.settings.provisionRates()]);
      const { pool, sellerIds } = computePool(open, provisionRates);
      if (input.payPool) {
        if (pool !== input.pool) throw new ConflictException('Der Topf hat sich geändert. Bitte neu laden.');
        if (provisionLines.some((l) => !sellerIds.includes(l.userId))) {
          throw new BadRequestException('Provision gibt es nur für Verkäufer im Topf.');
        }
        if (provisionLines.reduce((sum, l) => sum + l.amount, 0) > pool) {
          throw new BadRequestException('Summe der Anteile ist größer als der Topf.');
        }
        // Paying the pool settles its sales: never without handing the money out.
        if (pool > 0 && !provisionLines.length) {
          throw new BadRequestException('Der Topf wird ohne Provisionsanteile ausgezahlt.');
        }
      }
      if (baseLines.length) {
        // A KW is paid once; a stale list or a double click must not pay it again (a correction is a bonus line).
        const paid = await this.db
          .select({ userId: payoutLines.userId, weekStart: payoutLines.weekStart })
          .from(payoutLines)
          .where(and(eq(payoutLines.kind, 'base'), inArray(payoutLines.userId, ids)));
        const dup = baseLines.find((l) => paid.some((p) => p.userId === l.userId && p.weekStart === l.weekStart));
        if (dup) {
          const name = people.find((p) => p.id === dup.userId)?.name;
          throw new ConflictException(
            `Grundgehalt für ${name} in ${isoWeek(dup.weekStart).label} ist schon ausgezahlt.`,
          );
        }
      }

      // A payout without lines (the migrated "Altdaten") is no payout for the warning.
      const [existing] = await this.db
        .select({ id: payouts.id })
        .from(payouts)
        .innerJoin(payoutLines, eq(payoutLines.payoutId, payouts.id))
        .where(eq(payouts.weekStart, week))
        .limit(1);
      const [last] = await this.db.select({ id: payouts.id }).from(payouts).orderBy(desc(payouts.id)).limit(1);
      const payoutId = (last?.id ?? 0) + 1;
      const saleIds = input.payPool ? open.filter(countsForPool).map((s) => s.id) : [];
      const total = lines.reduce((sum, l) => sum + l.amount, 0);
      const count = ids.length;
      const statements: BatchItem<'sqlite'>[] = [
        this.db.insert(payouts).values({
          id: payoutId,
          createdAt: new Date().toISOString(),
          createdBy: user.id,
          pool: input.payPool ? pool : 0,
          weekStart: week,
        }),
        this.db
          .insert(payoutLines)
          .values(lines.map((l) => ({ ...l, payoutId, name: people.find((p) => p.id === l.userId)?.name ?? '?' }))),
      ];
      if (saleIds.length) statements.push(this.db.update(sales).set({ payoutId }).where(inArray(sales.id, saleIds)));
      statements.push(
        this.activity.entry(
          this.db,
          user.id,
          'payout',
          `Auszahlung ${isoWeek(week).label}: ${moneyText(total)} an ${count} ${count === 1 ? 'Mitglied' : 'Mitglieder'}`,
          '/buchhaltung',
        ),
      );
      await runAtomically(this.db, statements);
      return existing ? { id: payoutId, warning: 'week_has_payout' } : { id: payoutId };
    });
  }
}
