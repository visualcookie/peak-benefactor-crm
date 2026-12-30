import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { asc, count, eq } from 'drizzle-orm';
import { ActivityService } from '../activity/activity.service.js';
import type { SessionUser } from '../auth/session-user.js';
import { Database } from '../db/database.js';
import { ticketComments, tickets, users } from '../db/schema.js';
import {
  IT_FIRM_NAME,
  TICKET_PRIORITY_LABEL,
  TICKET_STATUS_LABEL,
  type TicketPriority,
  type TicketStatus,
  type TicketType,
} from '../domain/rules.js';

const TITLE_MAX = 120;
const BODY_MAX = 5000;
const COMMENT_MAX = 2000;
const REASON_MAX = 200;

const NOT_FOUND = 'Ticket nicht gefunden.';
const COMMENT_NOT_FOUND = 'Kommentar nicht gefunden.';

export interface TicketInput {
  type: TicketType;
  title: string;
  body: string;
}
export type TicketChanges = Partial<TicketInput>;

/** Who wrote something, as the client sees it: an IT-Firma member is the firm, never their own name. */
export interface Author {
  id: number | null;
  name: string;
  firm: boolean;
}
const authorOf = (u: { id: number; name: string; itFirm: boolean }): Author =>
  u.itFirm ? { id: null, name: IT_FIRM_NAME, firm: true } : { id: u.id, name: u.name, firm: false };

function text(raw: string, max: number, what: string): string {
  const value = raw.trim();
  if (!value || value.length > max) throw new BadRequestException(`Bitte ${what} mit 1 bis ${max} Zeichen angeben.`);
  return value;
}
const label = (id: number, title: string) => `#${id} ${title}`;
const link = (id: number) => `/support?ticket=${id}`;

@Injectable()
export class SupportService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly activity: ActivityService,
  ) {}

  /** All tickets with their comment counts; the web sorts them into columns. */
  async board(me: SessionUser) {
    const [rows, comments] = await Promise.all([
      this.ticketRows(),
      this.db
        .select({ ticketId: ticketComments.ticketId, n: count() })
        .from(ticketComments)
        .where(eq(ticketComments.kind, 'comment'))
        .groupBy(ticketComments.ticketId),
    ]);
    const commentCount = new Map(comments.map((c) => [c.ticketId, c.n]));
    return {
      firmName: IT_FIRM_NAME,
      tickets: rows.map((t) => this.summary(me, t, commentCount.get(t.id) ?? 0)),
    };
  }

  async detail(me: SessionUser, id: number) {
    const [t] = await this.ticketRows(id);
    if (!t) throw new NotFoundException(NOT_FOUND);
    const thread = await this.db
      .select({
        id: ticketComments.id,
        kind: ticketComments.kind,
        body: ticketComments.body,
        createdAt: ticketComments.createdAt,
        editedAt: ticketComments.editedAt,
        userId: users.id,
        name: users.name,
        itFirm: users.itFirm,
      })
      .from(ticketComments)
      .innerJoin(users, eq(users.id, ticketComments.userId))
      .where(eq(ticketComments.ticketId, id))
      .orderBy(asc(ticketComments.id));
    const comments = thread.filter((c) => c.kind === 'comment').length;
    return {
      ...this.summary(me, t, comments),
      body: t.body,
      rejectReason: t.rejectReason,
      thread: thread.map((c) => ({
        id: c.id,
        kind: c.kind,
        body: c.body,
        createdAt: c.createdAt,
        editedAt: c.editedAt,
        author: authorOf({ id: c.userId, name: c.name, itFirm: c.itFirm }),
        mine: c.userId === me.id,
      })),
    };
  }

  async create(me: SessionUser, input: TicketInput) {
    const title = text(input.title, TITLE_MAX, 'einen Titel');
    const body = text(input.body, BODY_MAX, 'eine Beschreibung');
    const now = new Date().toISOString();
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(tickets)
        .values({
          type: input.type,
          title,
          body,
          createdBy: me.id,
          createdAt: now,
          updatedAt: now,
          statusChangedAt: now,
        })
        .returning({ id: tickets.id });
      await this.activity.log(tx, me.id, 'ticket.create', `Ticket gemeldet: ${label(row.id, title)}`, link(row.id));
      return { id: row.id };
    });
  }

  /** The author while the ticket is Neu; management always. */
  async update(me: SessionUser, id: number, changes: TicketChanges) {
    const t = await this.ticket(id);
    const own = t.createdBy === me.id && t.status === 'new';
    if (me.role !== 'management' && !own)
      throw new ForbiddenException('Nur eigene Tickets im Status Neu können geändert werden.');
    const set: Partial<typeof tickets.$inferInsert> = {};
    if (changes.type !== undefined && changes.type !== t.type) set.type = changes.type;
    if (changes.title !== undefined) {
      const title = text(changes.title, TITLE_MAX, 'einen Titel');
      if (title !== t.title) set.title = title;
    }
    if (changes.body !== undefined) {
      const body = text(changes.body, BODY_MAX, 'eine Beschreibung');
      if (body !== t.body) set.body = body;
    }
    if (!Object.keys(set).length) return;
    set.updatedAt = new Date().toISOString();
    await this.db.transaction(async (tx) => {
      await tx.update(tickets).set(set).where(eq(tickets.id, id));
      await this.activity.log(
        tx,
        me.id,
        'ticket.update',
        `Ticket geändert: ${label(id, set.title ?? t.title)}`,
        link(id),
      );
    });
  }

  /** Management: any status to any other; Abgelehnt needs a Grund. Writes a status line into the thread. */
  async setStatus(me: SessionUser, id: number, status: TicketStatus, rawReason?: string) {
    const t = await this.ticket(id);
    if (status === t.status) throw new ConflictException('Das Ticket hat diesen Status schon.');
    const reason = status === 'rejected' ? text(rawReason ?? '', REASON_MAX, 'einen Grund') : '';
    const now = new Date().toISOString();
    const line = `Status: ${TICKET_STATUS_LABEL[status]}${reason ? ` – ${reason}` : ''}`;
    await this.db.transaction(async (tx) => {
      await tx
        .update(tickets)
        .set({ status, rejectReason: reason, statusChangedAt: now, updatedAt: now })
        .where(eq(tickets.id, id));
      await tx
        .insert(ticketComments)
        .values({ ticketId: id, userId: me.id, kind: 'status', body: line, createdAt: now });
      await this.activity.log(tx, me.id, 'ticket.status', `${label(id, t.title)}: ${line}`, link(id));
    });
  }

  async setPriority(me: SessionUser, id: number, priority: TicketPriority) {
    const t = await this.ticket(id);
    if (priority === t.priority) return;
    await this.db.transaction(async (tx) => {
      await tx.update(tickets).set({ priority, updatedAt: new Date().toISOString() }).where(eq(tickets.id, id));
      await this.activity.log(
        tx,
        me.id,
        'ticket.priority',
        `${label(id, t.title)}: Priorität ${TICKET_PRIORITY_LABEL[priority]}`,
        link(id),
      );
    });
  }

  async remove(me: SessionUser, id: number) {
    const t = await this.ticket(id);
    await this.db.transaction(async (tx) => {
      await tx.delete(ticketComments).where(eq(ticketComments.ticketId, id));
      await tx.delete(tickets).where(eq(tickets.id, id));
      await this.activity.log(tx, me.id, 'ticket.delete', `Ticket gelöscht: ${label(id, t.title)}`);
    });
  }

  async comment(me: SessionUser, id: number, raw: string) {
    const t = await this.ticket(id);
    const body = text(raw, COMMENT_MAX, 'einen Kommentar');
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(ticketComments)
        .values({ ticketId: id, userId: me.id, kind: 'comment', body, createdAt: new Date().toISOString() })
        .returning({ id: ticketComments.id });
      await this.activity.log(tx, me.id, 'ticket.comment', `Kommentar zu ${label(id, t.title)}`, link(id));
      return { id: row.id };
    });
  }

  async editComment(me: SessionUser, commentId: number, raw: string) {
    const { c, t } = await this.ownComment(me, commentId);
    const body = text(raw, COMMENT_MAX, 'einen Kommentar');
    if (body === c.body) return;
    await this.db.transaction(async (tx) => {
      await tx
        .update(ticketComments)
        .set({ body, editedAt: new Date().toISOString() })
        .where(eq(ticketComments.id, commentId));
      await this.activity.log(
        tx,
        me.id,
        'ticket.comment_edit',
        `Kommentar geändert: ${label(t.id, t.title)}`,
        link(t.id),
      );
    });
  }

  async deleteComment(me: SessionUser, commentId: number) {
    const { t } = await this.ownComment(me, commentId);
    await this.db.transaction(async (tx) => {
      await tx.delete(ticketComments).where(eq(ticketComments.id, commentId));
      await this.activity.log(
        tx,
        me.id,
        'ticket.comment_delete',
        `Kommentar gelöscht: ${label(t.id, t.title)}`,
        link(t.id),
      );
    });
  }

  /** A comment its writer or management may change; status lines are never changed. */
  private async ownComment(me: SessionUser, commentId: number) {
    const [c] = await this.db.select().from(ticketComments).where(eq(ticketComments.id, commentId));
    if (!c) throw new NotFoundException(COMMENT_NOT_FOUND);
    if (c.kind === 'status') throw new ConflictException('Statuszeilen können nicht geändert werden.');
    if (c.userId !== me.id && me.role !== 'management')
      throw new ForbiddenException('Nur eigene Kommentare können geändert werden.');
    return { c, t: await this.ticket(c.ticketId) };
  }

  private async ticket(id: number) {
    const [t] = await this.db.select().from(tickets).where(eq(tickets.id, id));
    if (!t) throw new NotFoundException(NOT_FOUND);
    return t;
  }

  private ticketRows(id?: number) {
    const q = this.db
      .select({
        id: tickets.id,
        type: tickets.type,
        title: tickets.title,
        body: tickets.body,
        status: tickets.status,
        priority: tickets.priority,
        rejectReason: tickets.rejectReason,
        createdBy: tickets.createdBy,
        createdAt: tickets.createdAt,
        statusChangedAt: tickets.statusChangedAt,
        authorName: users.name,
        authorFirm: users.itFirm,
      })
      .from(tickets)
      .innerJoin(users, eq(users.id, tickets.createdBy));
    return id === undefined ? q.orderBy(asc(tickets.id)) : q.where(eq(tickets.id, id));
  }

  private summary(me: SessionUser, t: Awaited<ReturnType<SupportService['ticketRows']>>[number], comments: number) {
    return {
      id: t.id,
      type: t.type,
      title: t.title,
      status: t.status,
      priority: t.priority,
      author: authorOf({ id: t.createdBy, name: t.authorName, itFirm: t.authorFirm }),
      createdAt: t.createdAt,
      statusChangedAt: t.statusChangedAt,
      comments,
      mine: t.createdBy === me.id,
    };
  }
}
