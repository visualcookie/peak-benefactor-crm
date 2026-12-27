import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { ActivityService } from '../activity/activity.service.js';
import type { SessionUser } from '../auth/session-user.js';
import { Database, Tx } from '../db/database.js';
import { expenses, users } from '../db/schema.js';
import { berlinDay, EXPENSE_CATEGORIES, type ExpenseCategory, type ExpenseStatus, moneyText } from '../domain/rules.js';

/** The first day Spesen can be entered for (the history of the app starts with KW 46/2026). */
export const EXPENSES_FROM = '2026-11-09';
export const AMOUNT_MAX = 100_000_000;
const DESCRIPTION_MAX = 200;
const LINK = '/spesen';

export interface ExpenseInput {
  day: string;
  category: string;
  description: string;
  amount: number;
  paidBy?: number | null;
  note?: string;
}
export type ExpenseChanges = Partial<ExpenseInput>;

const NOT_FOUND = 'Ausgabe nicht gefunden.';
const ONLY_OWN = 'Nur eigene Ausgaben können geändert werden.';
const ONLY_SELF_PAYER = 'Du kannst nur Ausgaben eintragen, die du selbst bezahlt hast.';
const LOCKED = 'Diese Ausgabe ist schon erstattet und kann nicht mehr geändert werden.';

const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

function checkDay(day: string) {
  if (!isDay(day)) throw new BadRequestException('Bitte ein gültiges Datum angeben.');
  if (day > berlinDay()) throw new BadRequestException('Das Datum darf nicht in der Zukunft liegen.');
  if (day < EXPENSES_FROM)
    throw new BadRequestException('Das Datum liegt vor dem Beginn der Aufzeichnung (09.11.2026).');
}
function checkCategory(category: string): ExpenseCategory {
  if (!(EXPENSE_CATEGORIES as readonly string[]).includes(category))
    throw new BadRequestException('Unbekannte Kategorie.');
  return category as ExpenseCategory;
}
function checkDescription(raw: string) {
  const description = raw.trim();
  if (!description || description.length > DESCRIPTION_MAX)
    throw new BadRequestException(`Bitte eine Beschreibung mit 1 bis ${DESCRIPTION_MAX} Zeichen angeben.`);
  return description;
}
function checkAmount(amount: number) {
  if (!Number.isInteger(amount) || amount < 1 || amount > AMOUNT_MAX)
    throw new BadRequestException('Bitte einen Betrag in ganzen Dollar größer als 0 angeben.');
}

@Injectable()
export class ExpensesService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly activity: ActivityService,
  ) {}

  /** Everyone sees all entries, newest day first; a payer's IBAN only goes to them and to management. */
  async list(me: SessionUser) {
    const rows = await this.db
      .select({
        id: expenses.id,
        day: expenses.day,
        category: expenses.category,
        description: expenses.description,
        amount: expenses.amount,
        payerId: users.id,
        payerName: users.name,
        payerIban: users.iban,
        status: expenses.status,
        note: expenses.note,
        rejectReason: expenses.rejectReason,
        reimbursedAt: expenses.reimbursedAt,
        createdBy: expenses.createdBy,
      })
      .from(expenses)
      .leftJoin(users, eq(users.id, expenses.paidBy))
      .orderBy(desc(expenses.day), desc(expenses.id));
    return rows.map(({ payerId, payerName, payerIban, ...e }) => ({
      ...e,
      paidBy:
        payerId === null
          ? null
          : {
              id: payerId,
              name: payerName,
              ...(me.role === 'management' || payerId === me.id ? { iban: payerIban } : {}),
            },
      mine: payerId === me.id,
    }));
  }

  async create(me: SessionUser, input: ExpenseInput) {
    checkDay(input.day);
    const category = checkCategory(input.category);
    const description = checkDescription(input.description);
    checkAmount(input.amount);
    const paidBy = await this.payer(
      me,
      input.paidBy === undefined ? (me.role === 'management' ? null : me.id) : input.paidBy,
    );
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(expenses)
        .values({
          day: input.day,
          category,
          description,
          amount: input.amount,
          paidBy,
          status: paidBy === null ? 'company' : 'open',
          note: input.note?.trim() ?? '',
          createdBy: me.id,
          createdAt: new Date().toISOString(),
        })
        .returning({ id: expenses.id });
      await this.activity.log(
        tx,
        me.id,
        'expense.create',
        `Spesen eingetragen: ${category} ${moneyText(input.amount)}`,
        LINK,
      );
      return { id: row.id };
    });
  }

  async update(me: SessionUser, id: number, input: ExpenseChanges) {
    await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(expenses).where(eq(expenses.id, id));
      if (!row) throw new NotFoundException(NOT_FOUND);
      this.mayChange(me, row);
      const set: Partial<typeof expenses.$inferInsert> = {};
      if (input.day !== undefined) {
        checkDay(input.day);
        set.day = input.day;
      }
      if (input.category !== undefined) set.category = checkCategory(input.category);
      if (input.description !== undefined) set.description = checkDescription(input.description);
      if (input.amount !== undefined) {
        checkAmount(input.amount);
        set.amount = input.amount;
      }
      if (input.note !== undefined) set.note = input.note.trim();
      if (input.paidBy !== undefined) {
        const paidBy = await this.payer(me, input.paidBy, tx);
        set.paidBy = paidBy;
        if (paidBy === null)
          Object.assign(set, { status: 'company', rejectReason: '', reimbursedAt: null, reimbursedBy: null });
        else if (row.status === 'company') set.status = 'open';
      }
      // A seller's change to a rejected entry asks again.
      if (row.status === 'rejected' && me.role !== 'management')
        Object.assign(set, { status: 'open', rejectReason: '' });
      if (Object.keys(set).length > 0) await tx.update(expenses).set(set).where(eq(expenses.id, id));
      const amount = set.amount ?? row.amount;
      await this.activity.log(
        tx,
        me.id,
        'expense.update',
        `Spesen geändert: ${set.category ?? row.category} ${moneyText(amount)}`,
        LINK,
      );
    });
  }

  async remove(me: SessionUser, id: number) {
    await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(expenses).where(eq(expenses.id, id));
      if (!row) throw new NotFoundException(NOT_FOUND);
      this.mayChange(me, row);
      await tx.delete(expenses).where(eq(expenses.id, id));
      await this.activity.log(
        tx,
        me.id,
        'expense.delete',
        `Spesen gelöscht: ${row.category} ${moneyText(row.amount)}`,
        LINK,
      );
    });
  }

  /** Marks open entries as paid back, all or none. */
  async reimburse(me: SessionUser, ids: number[]) {
    const unique = [...new Set(ids)];
    await this.db.transaction(async (tx) => {
      const rows = await tx.select().from(expenses).where(inArray(expenses.id, unique));
      if (rows.length !== unique.length || rows.some((r) => r.status !== 'open'))
        throw new ConflictException('Nur offene Ausgaben können erstattet werden.');
      await tx
        .update(expenses)
        .set({ status: 'reimbursed', reimbursedAt: new Date().toISOString(), reimbursedBy: me.id })
        .where(inArray(expenses.id, unique));
      const total = rows.reduce((sum, r) => sum + r.amount, 0);
      await this.activity.log(
        tx,
        me.id,
        'expense.reimburse',
        `Spesen erstattet: ${rows.length} ${rows.length === 1 ? 'Ausgabe' : 'Ausgaben'}, ${moneyText(total)}`,
        LINK,
      );
    });
  }

  async reject(me: SessionUser, id: number, reasonRaw: string) {
    const reason = reasonRaw.trim();
    if (!reason) throw new BadRequestException('Bitte einen Grund angeben.');
    await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(expenses).where(eq(expenses.id, id));
      if (!row) throw new NotFoundException(NOT_FOUND);
      if (row.status !== 'open') throw new ConflictException('Nur offene Ausgaben können abgelehnt werden.');
      await tx.update(expenses).set({ status: 'rejected', rejectReason: reason }).where(eq(expenses.id, id));
      await this.activity.log(
        tx,
        me.id,
        'expense.reject',
        `Spesen abgelehnt: ${row.category} ${moneyText(row.amount)}`,
        LINK,
      );
    });
  }

  async reopen(me: SessionUser, id: number) {
    await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(expenses).where(eq(expenses.id, id));
      if (!row) throw new NotFoundException(NOT_FOUND);
      if (row.status !== 'rejected')
        throw new ConflictException('Nur abgelehnte Ausgaben können wieder geöffnet werden.');
      await tx.update(expenses).set({ status: 'open', rejectReason: '' }).where(eq(expenses.id, id));
      await this.activity.log(
        tx,
        me.id,
        'expense.reopen',
        `Spesen wieder geöffnet: ${row.category} ${moneyText(row.amount)}`,
        LINK,
      );
    });
  }

  /** Management may change everything; a seller only their own entries while open or rejected. */
  private mayChange(me: SessionUser, row: { paidBy: number | null; status: ExpenseStatus }) {
    if (me.role === 'management') return;
    if (row.paidBy !== me.id) throw new ForbiddenException(ONLY_OWN);
    if (row.status !== 'open' && row.status !== 'rejected') throw new ConflictException(LOCKED);
  }

  /** Who paid: a seller only themselves; management null (Firmenkasse) or an existing member. */
  private async payer(me: SessionUser, paidBy: number | null, db: Database | Tx = this.db) {
    if (me.role !== 'management') {
      if (paidBy !== me.id) throw new ForbiddenException(ONLY_SELF_PAYER);
      return paidBy;
    }
    if (paidBy === null) return null;
    const [user] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, paidBy), isNull(users.deletedAt)));
    if (!user) throw new BadRequestException('Dieses Mitglied gibt es nicht.');
    return paidBy;
  }
}
