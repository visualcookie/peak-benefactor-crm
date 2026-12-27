import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, inArray, lte, SQL } from 'drizzle-orm';
import { ActivityService } from '../activity/activity.service.js';
import type { SessionUser } from '../auth/session-user.js';
import { CatalogService, listed } from '../catalog.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { Database, Tx } from '../db/database.js';
import { isUniqueViolation } from '../db/errors.js';
import { cars, customers, users, wishCars, wishContacts, wishes } from '../db/schema.js';
import {
  berlinDay,
  type Category,
  CHANNEL_LABEL,
  type ContactChannel,
  type ContactOutcome,
  carAvailable,
  contactEffect,
  moneyText,
  OUTCOME_LABEL,
  SMS_NO_ANSWER,
  SMS_WAIT_MS,
  WISH_STATUS_LABEL,
  type WishStatus,
  wishCarDue,
  wishOpen,
} from '../domain/rules.js';

/** One wished car of an entry, with its own state. */
export interface WishCarEntry {
  id: number;
  /** A removed car keeps its name and is never available. */
  name: string;
  category: Category;
  available: boolean;
  status: WishStatus;
  /** Only on Börse cars. */
  budget: number | null;
  callbackOn: string | null;
  cancelReason: string;
  /** ISO UTC, while an SMS answer is awaited. */
  smsSentAt: string | null;
  due: 'callback' | 'available' | null;
}

export interface WishContactEntry {
  id: number;
  carId: number;
  carName: string;
  userName: string;
  at: string;
  channel: ContactChannel;
  outcome: ContactOutcome;
}

/** One Merkliste entry as the API returns it. */
export interface WishEntry {
  id: number;
  customerId: number;
  customerName: string;
  phone: string;
  sellerId: number | null;
  sellerName: string | null;
  /** In position order. */
  cars: WishCarEntry[];
  /** Newest first. */
  contacts: WishContactEntry[];
  note: string;
  createdAt: string;
  /** A car is open or contacted, or the entry has no cars (imported). */
  open: boolean;
  /** Any car is due. */
  due: boolean;
}

/** A car on the entry; budget only on Börse cars, null for none. */
export interface WishCarInput {
  carId: number;
  budget?: number | null;
}

export interface NewWish {
  /** An existing customer; otherwise customerName finds or creates one. */
  customerId?: number;
  customerName: string;
  phone?: string;
  cars: WishCarInput[];
  note?: string;
}

export interface WishChanges {
  cars?: WishCarInput[];
  note?: string;
}

/** null clears budget or callbackOn. */
export interface WishCarChanges {
  status?: WishStatus;
  budget?: number | null;
  callbackOn?: string | null;
}

export interface NewContact {
  channel: ContactChannel;
  outcome: ContactOutcome;
  callbackOn?: string | null;
}

const NOT_FOUND = 'Eintrag nicht gefunden.';
const BUDGET = 'Budget nur für Börsenfahrzeuge.';

/** The client wish list (Merkliste): everyone sees and edits every entry. */
@Injectable()
export class WishesService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly catalog: CatalogService,
    private readonly customers: CustomersService,
    private readonly activity: ActivityService,
  ) {}

  /** All entries, those with a due car first, then the longest waiting; and the most wanted open cars. */
  async list() {
    await this.sweepSms();
    const entries = await this.entries();
    const rank = (e: WishEntry) => (e.due ? 0 : 1);
    entries.sort((a, b) => rank(a) - rank(b) || a.createdAt.localeCompare(b.createdAt) || a.id - b.id);

    const counts = new Map<number, { carId: number; name: string; count: number }>();
    for (const car of entries.flatMap((e) => e.cars).filter((c) => wishOpen(c.status))) {
      const seen = counts.get(car.id) ?? { carId: car.id, name: car.name, count: 0 };
      seen.count++;
      counts.set(car.id, seen);
    }
    const mostWanted = [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'de'));
    return { entries, mostWanted };
  }

  async forCustomer(customerId: number): Promise<WishEntry | null> {
    await this.sweepSms();
    const [entry] = await this.entries(eq(wishes.customerId, customerId));
    return entry ?? null;
  }

  /** An SMS without an answer for SMS_WAIT_MS cancels its car ("Keine Antwort"). */
  async sweepSms(now = new Date()): Promise<void> {
    const cutoff = new Date(now.getTime() - SMS_WAIT_MS).toISOString();
    await this.db
      .update(wishCars)
      .set({ status: 'cancelled', cancelReason: SMS_NO_ANSWER, smsSentAt: null })
      .where(and(lte(wishCars.smsSentAt, cutoff), inArray(wishCars.status, ['open', 'contacted'])));
  }

  /**
   * A new entry, or, when the client has one already, the cars it doesn't list yet are added to it (open,
   * after its cars; the listed ones keep their state) and the note is appended. added counts the new cars.
   */
  async create(user: SessionUser, input: NewWish): Promise<{ id: number; added: number }> {
    await this.checkCars(input.cars);
    const customer = await this.customers.resolve(input.customerId, input.customerName, (input.phone ?? '').trim());
    const note = (input.note ?? '').trim();
    const logAdded = (tx: Tx, n: number) =>
      this.activity.log(
        tx,
        user.id,
        'wish.create',
        `Merkliste ${customer.name}: ${n} ${n === 1 ? 'Auto' : 'Autos'} hinzugefügt`,
        `/kunden/${customer.id}`,
      );
    const attempt = () =>
      this.db.transaction(async (tx) => {
        const [existing] = await tx
          .select({ id: wishes.id, note: wishes.note })
          .from(wishes)
          .where(eq(wishes.customerId, customer.id));
        if (existing) {
          const listed = await tx
            .select({ carId: wishCars.carId, position: wishCars.position })
            .from(wishCars)
            .where(eq(wishCars.wishId, existing.id));
          const fresh = input.cars.filter((c) => !listed.some((l) => l.carId === c.carId));
          const next = Math.max(-1, ...listed.map((l) => l.position)) + 1;
          if (fresh.length) {
            await tx.insert(wishCars).values(
              fresh.map((c, i) => ({
                wishId: existing.id,
                carId: c.carId,
                position: next + i,
                budget: c.budget ?? null,
              })),
            );
          }
          if (note && !existing.note.includes(note)) {
            await tx
              .update(wishes)
              .set({ note: existing.note ? `${existing.note} / ${note}` : note })
              .where(eq(wishes.id, existing.id));
          }
          if (fresh.length) await logAdded(tx, fresh.length);
          return { id: existing.id, added: fresh.length };
        }
        const [row] = await tx
          .insert(wishes)
          .values({
            customerId: customer.id,
            sellerId: user.id,
            note,
            createdAt: new Date().toISOString(),
          })
          .returning({ id: wishes.id });
        await tx.insert(wishCars).values(
          input.cars.map((c, position) => ({
            wishId: row.id,
            carId: c.carId,
            position,
            budget: c.budget ?? null,
          })),
        );
        await logAdded(tx, input.cars.length);
        return { id: row.id, added: input.cars.length };
      });
    try {
      return await attempt();
    } catch (e) {
      // Someone made the client's entry at the same moment: add to it instead.
      if (isUniqueViolation(e)) return attempt();
      throw e;
    }
  }

  /** Cars that stay keep their row (status, callback, SMS wait, cancel reason); new ones start open. */
  async update(user: SessionUser, id: number, changes: WishChanges): Promise<void> {
    if (changes.cars !== undefined) await this.checkCars(changes.cars);
    await this.db.transaction(async (tx) => {
      const [row] =
        changes.note !== undefined
          ? await tx
              .update(wishes)
              .set({ note: changes.note.trim() })
              .where(eq(wishes.id, id))
              .returning({ id: wishes.id })
          : await tx.select({ id: wishes.id }).from(wishes).where(eq(wishes.id, id));
      if (!row) throw new NotFoundException(NOT_FOUND);
      if (changes.note !== undefined || changes.cars !== undefined) {
        const client = await this.clientOf(tx, id);
        await this.activity.log(
          tx,
          user.id,
          'wish.update',
          `Merkliste ${client.name} bearbeitet`,
          `/kunden/${client.id}`,
        );
      }
      if (changes.cars === undefined) return;
      const wanted = changes.cars.map((c) => c.carId);
      const have = new Set(
        (await tx.select({ carId: wishCars.carId }).from(wishCars).where(eq(wishCars.wishId, id))).map((r) => r.carId),
      );
      const gone = [...have].filter((carId) => !wanted.includes(carId));
      if (gone.length) await tx.delete(wishCars).where(and(eq(wishCars.wishId, id), inArray(wishCars.carId, gone)));
      for (const [position, c] of changes.cars.entries()) {
        if (have.has(c.carId)) {
          const set: Partial<typeof wishCars.$inferInsert> = { position };
          if (c.budget !== undefined) set.budget = c.budget;
          await tx
            .update(wishCars)
            .set(set)
            .where(and(eq(wishCars.wishId, id), eq(wishCars.carId, c.carId)));
        } else {
          await tx.insert(wishCars).values({ wishId: id, carId: c.carId, position, budget: c.budget ?? null });
        }
      }
    });
  }

  /** Any status change ends an SMS wait and clears the cancel reason. */
  async updateCar(user: SessionUser, id: number, carId: number, changes: WishCarChanges): Promise<void> {
    const car = await this.carRow(id, carId);
    if (changes.budget !== undefined && changes.budget !== null && car.category !== 'exchange') {
      throw new BadRequestException(BUDGET);
    }
    const set: Partial<typeof wishCars.$inferInsert> = {};
    if (changes.status !== undefined) Object.assign(set, { status: changes.status, smsSentAt: null, cancelReason: '' });
    if (changes.budget !== undefined) set.budget = changes.budget;
    if (changes.callbackOn !== undefined) set.callbackOn = changes.callbackOn;
    if (!Object.keys(set).length) return;
    const parts = [
      ...(changes.status !== undefined ? [WISH_STATUS_LABEL[changes.status]] : []),
      ...(changes.budget !== undefined
        ? [changes.budget === null ? 'kein Budget' : `Budget ${moneyText(changes.budget)}`]
        : []),
      ...(changes.callbackOn !== undefined
        ? [
            changes.callbackOn === null
              ? 'kein Rückruf'
              : `Rückruf ${changes.callbackOn.split('-').reverse().join('.')}`,
          ]
        : []),
    ];
    await this.db.transaction(async (tx) => {
      await tx
        .update(wishCars)
        .set(set)
        .where(and(eq(wishCars.wishId, id), eq(wishCars.carId, carId)));
      await this.activity.log(
        tx,
        user.id,
        'wish.car',
        `Merkliste ${car.customerName}: ${car.name} ${parts.join(', ')}`,
        `/kunden/${car.customerId}`,
      );
    });
  }

  /** Logs a contact about one car by the user, now, and applies what it does to the car. */
  async addContact(user: SessionUser, id: number, carId: number, input: NewContact): Promise<{ id: number }> {
    const now = new Date();
    await this.sweepSms(now);
    const car = await this.carRow(id, carId);
    const at = now.toISOString();
    const effect = contactEffect(input.channel, input.outcome, input.callbackOn ?? null, at);
    if (effect === 'invalid') throw new BadRequestException('Ungültige Kontaktangabe.');
    if (!wishOpen(car.status)) throw new BadRequestException('Fahrzeug ist nicht mehr offen.');
    if (input.outcome === 'sms_answered' && car.smsSentAt === null) throw new BadRequestException('Keine SMS offen.');
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(wishContacts)
        .values({
          wishId: id,
          carId,
          userId: user.id,
          at,
          channel: input.channel,
          outcome: input.outcome,
        })
        .returning({ id: wishContacts.id });
      // The car was open, so its cancel reason was empty; a "no interest" cancels it without one.
      await tx
        .update(wishCars)
        .set({ ...effect, cancelReason: '' })
        .where(and(eq(wishCars.wishId, id), eq(wishCars.carId, carId)));
      await this.activity.log(
        tx,
        user.id,
        'wish.contact',
        `${car.customerName}, ${car.name}: ${CHANNEL_LABEL[input.channel]} – ${OUTCOME_LABEL[input.outcome]}`,
        `/kunden/${car.customerId}`,
      );
      return row;
    });
  }

  /** Management only (the controller checks); everyone else cancels the cars. */
  async remove(user: SessionUser, id: number): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [client] = await tx
        .select({ id: customers.id, name: customers.name })
        .from(wishes)
        .innerJoin(customers, eq(wishes.customerId, customers.id))
        .where(eq(wishes.id, id));
      // The connection doesn't enforce the cascade, so contacts and cars go first, explicitly.
      await tx.delete(wishContacts).where(eq(wishContacts.wishId, id));
      await tx.delete(wishCars).where(eq(wishCars.wishId, id));
      const [row] = await tx.delete(wishes).where(eq(wishes.id, id)).returning({ id: wishes.id });
      if (!row) throw new NotFoundException(NOT_FOUND);
      if (client) {
        await this.activity.log(
          tx,
          user.id,
          'wish.remove',
          `Merkliste-Eintrag ${client.name} gelöscht`,
          `/kunden/${client.id}`,
        );
      }
    });
  }

  /**
   * Takes a cancelled or sold car off the entry (everyone may); its contacts stay in the history. When it was the
   * entry's last car, the entry goes too, with its contacts. entryRemoved says which happened.
   */
  async removeCar(user: SessionUser, id: number, carId: number): Promise<{ entryRemoved: boolean }> {
    return this.db.transaction(async (tx) => {
      const [car] = await tx
        .select({ status: wishCars.status, name: cars.name })
        .from(wishCars)
        .innerJoin(cars, eq(wishCars.carId, cars.id))
        .where(and(eq(wishCars.wishId, id), eq(wishCars.carId, carId)));
      if (!car) throw new NotFoundException(NOT_FOUND);
      if (car.status !== 'cancelled' && car.status !== 'sold')
        throw new BadRequestException('Nur abgesagte oder verkaufte Autos können entfernt werden.');
      const client = await this.clientOf(tx, id);
      await tx.delete(wishCars).where(and(eq(wishCars.wishId, id), eq(wishCars.carId, carId)));
      await this.activity.log(
        tx,
        user.id,
        'wish.remove',
        `Merkliste ${client.name}: ${car.name} entfernt`,
        `/kunden/${client.id}`,
      );
      const [left] = await tx.select({ carId: wishCars.carId }).from(wishCars).where(eq(wishCars.wishId, id)).limit(1);
      if (left) return { entryRemoved: false };
      await tx.delete(wishContacts).where(eq(wishContacts.wishId, id));
      await tx.delete(wishes).where(eq(wishes.id, id));
      return { entryRemoved: true };
    });
  }

  /**
   * A sale of carId to the customer fulfils that car of their entry, whatever its status: the car leaves the
   * entry and its contacts stay in the history. When it was the entry's last car, the entry goes too, with its
   * contacts. A later rejection of the sale doesn't bring the car back.
   */
  async fulfil(customerId: number, carId: number, tx?: Tx): Promise<void> {
    if (!tx) return this.db.transaction((t) => this.fulfil(customerId, carId, t));
    const [own] = await tx.select({ id: wishes.id }).from(wishes).where(eq(wishes.customerId, customerId));
    if (!own) return;
    const gone = await tx
      .delete(wishCars)
      .where(and(eq(wishCars.wishId, own.id), eq(wishCars.carId, carId)))
      .returning({ carId: wishCars.carId });
    if (!gone.length) return;
    const [left] = await tx
      .select({ carId: wishCars.carId })
      .from(wishCars)
      .where(eq(wishCars.wishId, own.id))
      .limit(1);
    if (left) return;
    // The connection doesn't enforce the cascade: contacts first, then the entry.
    await tx.delete(wishContacts).where(eq(wishContacts.wishId, own.id));
    await tx.delete(wishes).where(eq(wishes.id, own.id));
  }

  /** The entry's row for the car, with the car's category; 404 when the entry doesn't list it. */
  private async carRow(id: number, carId: number) {
    const [row] = await this.db
      .select({
        status: wishCars.status,
        smsSentAt: wishCars.smsSentAt,
        category: cars.category,
        name: cars.name,
        customerId: customers.id,
        customerName: customers.name,
      })
      .from(wishCars)
      .innerJoin(cars, eq(wishCars.carId, cars.id))
      .innerJoin(wishes, eq(wishCars.wishId, wishes.id))
      .innerJoin(customers, eq(wishes.customerId, customers.id))
      .where(and(eq(wishCars.wishId, id), eq(wishCars.carId, carId)));
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }

  /** The client of an existing entry, for the log. */
  private async clientOf(tx: Tx, id: number) {
    const [client] = await tx
      .select({ id: customers.id, name: customers.name })
      .from(wishes)
      .innerJoin(customers, eq(wishes.customerId, customers.id))
      .where(eq(wishes.id, id));
    return client;
  }

  /** Only cars in the list (not removed); a budget only on Börse cars. The DTO refuses none and duplicates. */
  private async checkCars(list: WishCarInput[]) {
    const found = await this.db
      .select({ id: cars.id, category: cars.category })
      .from(cars)
      .where(
        and(
          inArray(
            cars.id,
            list.map((c) => c.carId),
          ),
          listed,
        ),
      );
    if (found.length !== list.length) throw new BadRequestException('Fahrzeug nicht gefunden.');
    const category = new Map(found.map((c) => [c.id, c.category]));
    if (list.some((c) => c.budget !== undefined && c.budget !== null && category.get(c.carId) !== 'exchange')) {
      throw new BadRequestException(BUDGET);
    }
  }

  private async entries(where?: SQL): Promise<WishEntry[]> {
    const rows = await this.db
      .select({ wish: wishes, customerName: customers.name, phone: customers.phone, sellerName: users.name })
      .from(wishes)
      .innerJoin(customers, eq(wishes.customerId, customers.id))
      .leftJoin(users, eq(wishes.sellerId, users.id))
      .where(where);
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.wish.id);
    const [carRows, contactRows, catalog] = await Promise.all([
      this.db
        .select({ row: wishCars, name: cars.name, category: cars.category })
        .from(wishCars)
        .innerJoin(cars, eq(wishCars.carId, cars.id))
        .where(inArray(wishCars.wishId, ids))
        .orderBy(asc(wishCars.position)),
      this.db
        .select({ contact: wishContacts, carName: cars.name, userName: users.name })
        .from(wishContacts)
        .innerJoin(cars, eq(wishContacts.carId, cars.id))
        .innerJoin(users, eq(wishContacts.userId, users.id))
        .where(inArray(wishContacts.wishId, ids))
        .orderBy(desc(wishContacts.at), desc(wishContacts.id)),
      this.catalog.entries(),
    ]);
    // A removed car is not in the catalogue, so it is never available.
    const available = new Set(
      catalog
        .filter((c) => carAvailable({ category: c.category, van: c.van, inWeek: c.inWeek, freeUnits: c.units.length }))
        .map((c) => c.id),
    );
    const today = berlinDay();
    return rows.map(({ wish, customerName, phone, sellerName }) => {
      const wished: WishCarEntry[] = carRows
        .filter((c) => c.row.wishId === wish.id)
        .map(({ row, name, category }) => {
          const car = {
            id: row.carId,
            name,
            category,
            available: available.has(row.carId),
            status: row.status,
            budget: row.budget,
            callbackOn: row.callbackOn,
            cancelReason: row.cancelReason,
            smsSentAt: row.smsSentAt,
          };
          return { ...car, due: wishCarDue(car, today) };
        });
      const contacts: WishContactEntry[] = contactRows
        .filter((c) => c.contact.wishId === wish.id)
        .map(({ contact, carName, userName }) => ({
          id: contact.id,
          carId: contact.carId,
          carName,
          userName,
          at: contact.at,
          channel: contact.channel,
          outcome: contact.outcome,
        }));
      return {
        id: wish.id,
        customerId: wish.customerId,
        customerName,
        phone,
        sellerId: wish.sellerId,
        sellerName,
        cars: wished,
        contacts,
        note: wish.note,
        createdAt: wish.createdAt,
        open: wished.length === 0 || wished.some((c) => wishOpen(c.status)),
        due: wished.some((c) => c.due !== null),
      };
    });
  }
}
