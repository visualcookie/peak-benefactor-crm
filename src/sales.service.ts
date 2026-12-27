import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, inArray, isNull, notExists } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { ActivityService } from './activity/activity.service.js';
import type { SessionUser } from './auth/session-user.js';
import { CatalogService, listed } from './catalog.service.js';
import { CustomersService } from './customers/customers.service.js';
import { Database } from './db/database.js';
import { cars, payoutLines, payouts, sales, showroomUnits, users, weeklyCars } from './db/schema.js';
import {
  businessOnly,
  listPrice as carListPrice,
  checkSale,
  computePool,
  countsForPool,
  exceptionReasonOf,
  holdsCar,
  moneyText,
  needsPlate,
  orderOnly,
  PLATE_MISSING,
  paidStatus,
  pickedUp,
  RESERVATION_MS,
  reservationExpired,
  SALE_STATUS_LABEL,
  SaleStatus,
  unitOnly,
  unitSaleStatus,
  unpaid,
  waitingStatus,
  weekStart,
} from './domain/rules.js';
import { WishesService } from './wishes/wishes.service.js';

export interface NewSale {
  carId: number;
  /** An existing customer; otherwise customerName finds or creates one. */
  customerId?: number;
  showroomUnitId?: number;
  customerName: string;
  phone?: string;
  plate?: string;
  note?: string;
  salePrice: number;
  status: SaleStatus;
  businessPrice?: boolean;
  licenceShown?: boolean;
  /** Why a Nur-Gewerbe car goes to a private customer (see checkSale). */
  exceptionReason?: string;
  /** A van ordered "mit Panel" (only cars with panelOption): Nur Gewerbe. */
  panel?: boolean;
}

@Injectable()
export class SalesService {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly catalog: CatalogService,
    private readonly customers: CustomersService,
    private readonly wishes: WishesService,
    private readonly activity: ActivityService,
  ) {}

  private clientLink = (customerId: number | null) => (customerId === null ? null : `/kunden/${customerId}`);

  private async carName(carId: number) {
    const [car] = await this.db.select({ name: cars.name }).from(cars).where(eq(cars.id, carId));
    return car?.name ?? '?';
  }

  /** Runs money-relevant writes one after another (the app is a single instance). */
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  create(user: SessionUser, input: NewSale) {
    return this.exclusive(async () => {
      const week = weekStart();
      const car = (await this.catalog.entries(week)).find((c) => c.id === input.carId);
      if (!car) throw new NotFoundException('Fahrzeug nicht gefunden.');
      const unit = input.showroomUnitId ? car.units.find((u) => u.id === input.showroomUnitId) : undefined;
      if (input.showroomUnitId && !unit) throw new ConflictException('Aussteller ist nicht mehr verfügbar.');
      const order = orderOnly(car.category, car.van);
      // The van customer always pays at the sale; only a pending Freigabe puts it on hold (Zurückgestellt),
      // and a rejection means paying the money back. Only vans go on hold.
      if (order && input.status !== 'paid') throw new BadRequestException('Vans werden bei Verkauf bezahlt.');
      if (!order && input.status === 'onHold') throw new BadRequestException('Zurückstellen gibt es nur bei Vans.');
      if (input.panel && !car.panelOption) throw new BadRequestException('Dieses Fahrzeug gibt es nicht mit Panel.');
      const panel = Boolean(input.panel);
      // A paid showroom unit is already at the dealership; it brings its own Kennzeichen (old units have none).
      const requested: SaleStatus =
        input.status === 'paid'
          ? paidStatus(Boolean(unit))
          : unpaid(input.status)
            ? waitingStatus(order)
            : input.status;
      const plate = (input.plate ?? '').trim().toUpperCase() || (unit?.plate ?? '');
      if (needsPlate(requested) && !plate) throw new BadRequestException(PLATE_MISSING);
      if (input.businessPrice && car.category === 'exchange') {
        throw new BadRequestException('Kein Gewerbepreis für Börsenfahrzeuge.');
      }
      if (input.businessPrice && car.businessPrice === null) {
        throw new BadRequestException('Kein Gewerbepreis für dieses Fahrzeug.');
      }

      // A restock adds its share to the price and to the EK, so the profit (and provision) stays the same.
      const share = car.restock && !unit ? car.restockShare : 0;
      const listPrice = input.businessPrice
        ? car.businessPrice! + share
        : unit
          ? unit.listPrice
          : carListPrice({
              inWeek: car.inWeek,
              restock: share,
              hasFreeUnit: car.units.length > 0,
              sellsShowroomUnit: Boolean(unit),
              weekPrice: car.weekPrice,
              catalogPrice: car.catalogPrice,
            });
      const costPrice = (unit?.costPrice ?? car.costPrice) + share;
      const check = checkSale({
        isManagement: user.role === 'management',
        inWeek: car.inWeek,
        quotaLeft: car.quotaLeft,
        inStock: car.units.length > 0,
        sellsShowroomUnit: Boolean(unit),
        businessPrice: Boolean(input.businessPrice),
        licenceShown: Boolean(input.licenceShown),
        salePrice: input.salePrice,
        listPrice,
        costPrice,
        unitOnly: unitOnly(car.category, car.van),
        orderOnly: order,
        businessOnly: businessOnly(car, panel),
        exceptionReason: input.exceptionReason,
      });
      if (!check.ok) throw new BadRequestException(check.error);
      const customer = await this.customers.resolve(input.customerId, input.customerName, (input.phone ?? '').trim());
      // A sale that waits for approval is a reservation (a van: on hold): the customer pays once it is approved.
      const status: SaleStatus = check.approval === 'pending' ? waitingStatus(order) : requested;
      const now = Date.now();

      return this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(sales)
          .values({
            sellerId: user.id,
            sellerName: user.name,
            carId: car.id,
            showroomUnitId: unit?.id,
            customerId: customer.id,
            customerName: customer.name,
            phone: customer.phone,
            plate,
            note: input.note ?? '',
            salePrice: input.salePrice,
            costPrice,
            listPrice,
            status,
            reservedUntil: status === 'reserved' ? new Date(now + RESERVATION_MS).toISOString() : null,
            paidAt: unpaid(status) ? null : new Date(now).toISOString(),
            approval: check.approval,
            approvalReason: check.reasons.join(', '),
            weekStart: week,
            fromQuota: check.fromQuota,
            restock: check.restock,
            // A Lagerfahrzeug order (free unit, unit not chosen) sells at VK Woche: no catalogue order.
            // A van is no catalogue order either: management orders it manually with the server support.
            catalogOrder: !order && !unit && !car.inWeek && car.units.length === 0,
            panel,
            createdAt: new Date(now).toISOString(),
          })
          .returning({ id: sales.id, approval: sales.approval });
        // The sale fulfils the car on the client's Merkliste (a later rejection doesn't bring it back).
        await this.wishes.fulfil(customer.id, car.id, tx);
        await this.activity.log(
          tx,
          user.id,
          'sale.create',
          `Verkauf #${row.id}: ${car.name}${panel ? ' mit Panel' : ''} an ${customer.name}${
            status === 'reserved' ? ' (Reservierung)' : status === 'onHold' ? ' (Zurückgestellt)' : ''
          }`,
          this.clientLink(customer.id),
        );
        return row;
      });
    });
  }

  /**
   * All sales for everyone (anyone may deliver a car), or all sales of one customer. Purchase prices are
   * for everyone; who picked a car up only for management (a control).
   */
  async list(user: SessionUser, filter: { customerId?: number } = {}) {
    const picker = alias(users, 'picker');
    const rows = await this.db
      .select({
        sale: sales,
        carName: cars.name,
        carCategory: cars.category,
        carVan: cars.van,
        sellerName: users.name,
        sellerDeletedAt: users.deletedAt,
        pickedUpByName: picker.name,
      })
      .from(sales)
      .innerJoin(cars, eq(sales.carId, cars.id))
      .innerJoin(users, eq(sales.sellerId, users.id))
      .leftJoin(picker, eq(sales.pickedUpBy, picker.id))
      .where(filter.customerId !== undefined ? eq(sales.customerId, filter.customerId) : undefined)
      .orderBy(desc(sales.createdAt));
    return rows.map(
      ({ sale, carName, carCategory, carVan, sellerName: accountName, sellerDeletedAt, pickedUpByName }) => {
        const { pickedUpBy, pickedUpAt, ...rest } = sale;
        const management = user.role === 'management';
        return {
          ...rest,
          carName,
          /** A van: put on hold instead of reserved, ordered by management. */
          orderOnly: orderOnly(carCategory, carVan),
          sellerName: sale.sellerName || accountName,
          /** The seller's account was deleted (the web flags the name). */
          sellerDeleted: sellerDeletedAt !== null,
          reservationExpired: reservationExpired(sale),
          ...(management ? { pickedUpBy, pickedUpByName, pickedUpAt } : {}),
        };
      },
    );
  }

  /**
   * Also after a payout: the status only tracks the car, the money no longer depends on it.
   * Reaching the dealership from the port records who picked the car up; going back before it clears that.
   */
  setStatus(user: SessionUser, id: number, status: SaleStatus, plateInput?: string) {
    return this.exclusive(async () => {
      // Anyone may move any sale on: whoever is on duty delivers the car.
      const [sale] = await this.db.select().from(sales).where(eq(sales.id, id));
      if (!sale) throw new NotFoundException('Verkauf nicht gefunden.');
      if (status === 'reserved') throw new BadRequestException('Zurück auf „Reserviert“ geht nicht.');
      if (status === 'onHold') throw new BadRequestException('Zurück auf „Zurückgestellt“ geht nicht.');
      // A van on hold waits like a reservation, but without a time limit.
      if (unpaid(sale.status)) {
        if (reservationExpired(sale)) throw new ConflictException('Die Reservierung ist abgelaufen.');
        if (status !== paidStatus(sale.showroomUnitId !== null))
          throw new BadRequestException('Zuerst die Zahlung erhalten.');
        if (sale.approval === 'pending') throw new ConflictException('Wartet auf Freigabe der Leitung.');
        if (sale.approval === 'rejected') throw new ConflictException('Die Leitung hat abgelehnt.');
      }
      // A showroom unit is already at the dealership: never ordered, never at the port. Am Autohaus and Ausgeliefert
      // stay possible, also for a sale that was set to one of those steps before this rule.
      if (sale.showroomUnitId !== null && !unitSaleStatus(status)) {
        throw new BadRequestException(
          'Ein Aussteller ist schon am Autohaus: „Bezahlt“, „Bestellt“ und „Am Hafen“ gibt es dafür nicht.',
        );
      }

      const plate = plateInput === undefined ? sale.plate : plateInput.trim().toUpperCase();
      if (needsPlate(status) && !plate) throw new BadRequestException(PLATE_MISSING);
      // A showroom unit is already in our garage: nobody picks it up at the port.
      const pickup = !pickedUp(status)
        ? { pickedUpBy: null, pickedUpAt: null }
        : !pickedUp(sale.status) && sale.showroomUnitId === null
          ? { pickedUpBy: user.id, pickedUpAt: new Date().toISOString() }
          : {};
      const pickupText = pickup.pickedUpBy ? ' – am Hafen abgeholt' : '';
      const text = `Verkauf #${id} ${await this.carName(sale.carId)}: ${SALE_STATUS_LABEL[status]}${pickupText}`;
      await this.db.transaction(async (tx) => {
        await tx
          .update(sales)
          // Leaving reserved / on hold is the payment.
          .set({ status, plate, ...pickup, ...(unpaid(sale.status) && { paidAt: new Date().toISOString() }) })
          .where(eq(sales.id, id));
        await this.activity.log(tx, user.id, 'sale.status', text, this.clientLink(sale.customerId));
      });
    });
  }

  decide(user: SessionUser, id: number, approval: 'approved' | 'rejected') {
    return this.exclusive(async () => {
      const [sale] = await this.db
        .select()
        .from(sales)
        .where(and(eq(sales.id, id), eq(sales.approval, 'pending')));
      if (!sale) throw new NotFoundException('Keine offene Freigabe.');
      if (reservationExpired(sale)) throw new ConflictException('Die Reservierung ist abgelaufen.');
      // A van on hold was paid at the sale: the Freigabe makes it paid. A rejection keeps it on hold (money back).
      const pays = approval === 'approved' && sale.status === 'onHold';
      await this.db.transaction(async (tx) => {
        await tx
          .update(sales)
          .set({ approval, ...(pays && { status: 'paid' as const, paidAt: new Date().toISOString() }) })
          .where(eq(sales.id, id));
        await this.activity.log(
          tx,
          user.id,
          'sale.approval',
          `Verkauf #${id}: ${approval === 'approved' ? `freigegeben${pays ? ', bezahlt' : ''}` : 'abgelehnt'}`,
          this.clientLink(sale.customerId),
        );
      });
    });
  }

  /** Management: a reservation that still runs gets 48 h more. */
  extend(user: SessionUser, id: number) {
    return this.exclusive(async () => {
      const [sale] = await this.db.select().from(sales).where(eq(sales.id, id));
      if (!sale) throw new NotFoundException('Verkauf nicht gefunden.');
      // A rejection ends the reservation (the car is free); only asking again can take it back.
      if (
        sale.status !== 'reserved' ||
        !sale.reservedUntil ||
        reservationExpired(sale) ||
        sale.approval === 'rejected'
      ) {
        throw new ConflictException('Keine laufende Reservierung.');
      }
      const reservedUntil = new Date(Date.parse(sale.reservedUntil) + RESERVATION_MS).toISOString();
      await this.db.transaction(async (tx) => {
        await tx.update(sales).set({ reservedUntil }).where(eq(sales.id, id));
        await this.activity.log(
          tx,
          user.id,
          'sale.extend',
          `Reservierung #${id} verlängert`,
          this.clientLink(sale.customerId),
        );
      });
    });
  }

  /**
   * After a rejection the seller may ask again with a new price, within the 48 h of the old reservation
   * (a van on hold: any time).
   * The car must be free again (the rejection released it); the price is checked like a new sale, and
   * the reservation starts anew.
   */
  reprice(user: SessionUser, id: number, salePrice: number) {
    return this.exclusive(async () => {
      const own = user.role === 'management' ? undefined : eq(sales.sellerId, user.id);
      const [sale] = await this.db
        .select()
        .from(sales)
        .where(and(eq(sales.id, id), own));
      if (!sale) throw new NotFoundException('Verkauf nicht gefunden.');
      if (!unpaid(sale.status) || sale.approval !== 'rejected') {
        throw new ConflictException('Nur eine abgelehnte Reservierung kann neu angefragt werden.');
      }
      if (reservationExpired(sale)) throw new ConflictException('Die Reservierung ist abgelaufen.');

      const car = (await this.catalog.entries(sale.weekStart)).find((c) => c.id === sale.carId);
      const unit = car?.units.find((u) => u.id === sale.showroomUnitId);
      // A unit-only car is never ordered (its quotaLeft counts free units, not order slots); a van always is.
      const order = car ? orderOnly(car.category, car.van) : false;
      const available = !car
        ? false
        : order
          ? sale.showroomUnitId === null
          : sale.showroomUnitId !== null
            ? Boolean(unit)
            : unitOnly(car.category)
              ? false
              : sale.fromQuota
                ? car.quotaLeft > 0
                : sale.restock
                  ? car.inWeek
                  : car.units.length > 0 || user.role === 'management';
      if (!available) throw new ConflictException('Das Fahrzeug ist nicht mehr verfügbar.');

      // A unit of a unit-only car starts from its own VK (EK and margin of the unit). Other sales keep the
      // stored base: it may be a business price, which the sale does not record.
      const only = unitOnly(car!.category, car!.van);
      const listPrice = only && unit ? unit.listPrice : sale.listPrice;
      // A Privat exception for a Nur-Gewerbe car stays one: the new price asks for approval again, with the same Grund.
      const exceptionReason = exceptionReasonOf(sale.approvalReason);
      const check = checkSale({
        isManagement: user.role === 'management',
        inWeek: true,
        quotaLeft: 1,
        inStock: true,
        sellsShowroomUnit: sale.showroomUnitId !== null,
        businessPrice: false,
        licenceShown: false,
        salePrice,
        listPrice,
        costPrice: sale.costPrice,
        unitOnly: only,
        orderOnly: order,
        businessOnly: exceptionReason !== null,
        exceptionReason: exceptionReason ?? undefined,
      });
      if (!check.ok) throw new BadRequestException(check.error);
      // The rejection ended the reservation; taking the car again is a new one of 48 h. A van on hold has no limit.
      const reservedUntil = sale.status === 'onHold' ? null : new Date(Date.now() + RESERVATION_MS).toISOString();
      // A van is on hold only while a Freigabe is pending: a new price that needs none makes it paid (as decide does).
      const pays = sale.status === 'onHold' && check.approval !== 'pending';
      await this.db.transaction(async (tx) => {
        await tx
          .update(sales)
          .set({
            salePrice,
            listPrice,
            approval: check.approval,
            approvalReason: check.reasons.join(', '),
            reservedUntil,
            ...(pays && { status: 'paid' as const, paidAt: new Date().toISOString() }),
          })
          .where(eq(sales.id, id));
        await this.activity.log(
          tx,
          user.id,
          'sale.price',
          `Verkauf #${id}: neuer Preis ${moneyText(salePrice)}${pays ? ', bezahlt' : ''}`,
          this.clientLink(sale.customerId),
        );
      });
    });
  }

  remove(user: SessionUser, id: number) {
    return this.exclusive(() =>
      this.db.transaction(async (tx) => {
        const [row] = await tx
          .delete(sales)
          .where(and(eq(sales.id, id), isNull(sales.payoutId)))
          .returning({ id: sales.id });
        if (!row) throw new NotFoundException('Verkauf nicht gefunden.');
        await this.activity.log(tx, user.id, 'sale.delete', `Verkauf #${id} gelöscht`);
      }),
    );
  }

  /**
   * Management removes a car from the list (soft delete: its sales keep it). It leaves this week's catalogue.
   * Refused while a reservation still holds the car, because a reservation can be paid later as if the car were
   * still offered, and while it has a showroom unit no sale refers to (remove or sell it first). A unit whose only
   * sales were rejected or ran out stays in the table with them.
   */
  removeCar(user: SessionUser, id: number) {
    return this.exclusive(async () => {
      const [car] = await this.db
        .select({ id: cars.id, name: cars.name })
        .from(cars)
        .where(and(eq(cars.id, id), listed));
      if (!car) throw new NotFoundException('Fahrzeug nicht gefunden.');
      const waiting = await this.db
        .select({ approval: sales.approval, status: sales.status, reservedUntil: sales.reservedUntil })
        .from(sales)
        .where(and(eq(sales.carId, id), inArray(sales.status, ['reserved', 'onHold'])));
      // A van on hold holds no car, but it can still be paid and ordered: it counts until rejected.
      if (waiting.some((r) => (r.status === 'onHold' ? r.approval !== 'rejected' : holdsCar(r)))) {
        throw new ConflictException(
          'Das Fahrzeug hat noch offene Reservierungen oder zurückgestellte Verkäufe. Erst abschließen oder ablehnen.',
        );
      }
      const [free] = await this.db
        .select({ id: showroomUnits.id })
        .from(showroomUnits)
        .where(
          and(
            eq(showroomUnits.carId, id),
            notExists(this.db.select().from(sales).where(eq(sales.showroomUnitId, showroomUnits.id))),
          ),
        )
        .limit(1);
      if (free) throw new ConflictException('Das Fahrzeug hat noch freie Aussteller. Erst verkaufen oder entfernen.');
      // batch() is atomic in libSQL.
      await this.db.batch([
        this.db.update(cars).set({ removedAt: new Date().toISOString() }).where(eq(cars.id, id)),
        this.db.delete(weeklyCars).where(and(eq(weeklyCars.weekStart, weekStart()), eq(weeklyCars.carId, id))),
        this.activity.entry(this.db, user.id, 'car.delete', `Fahrzeug ${car.name} gelöscht`),
      ]);
    });
  }

  private openSales() {
    return this.db.select().from(sales).where(isNull(sales.payoutId));
  }

  async provision(user: SessionUser) {
    const open = await this.openSales();
    const { pool, sellerIds, equalShare } = computePool(open);
    if (user.role !== 'management') {
      return { pool, eligible: sellerIds.length, myShare: sellerIds.includes(user.id) ? equalShare : 0 };
    }
    const people = await this.db.select().from(users);
    const sellers = sellerIds.map((id) => {
      const mine = open.filter((s) => s.sellerId === id && countsForPool(s));
      return {
        userId: id,
        name: people.find((p) => p.id === id)?.name ?? '?',
        iban: people.find((p) => p.id === id)?.iban ?? '',
        deleted: Boolean(people.find((p) => p.id === id)?.deletedAt),
        count: mine.length,
        revenue: mine.reduce((sum, s) => sum + s.salePrice, 0),
        profit: mine.reduce((sum, s) => sum + s.salePrice - s.costPrice, 0),
        share: equalShare,
      };
    });
    const history = await this.db.select().from(payouts).orderBy(desc(payouts.id));
    const shares = await this.db.select().from(payoutLines).where(eq(payoutLines.kind, 'provision'));
    return {
      pool,
      eligible: sellerIds.length,
      sellers,
      history: history.map((p) => ({
        ...p,
        shares: shares
          .filter((s) => s.payoutId === p.id)
          .map((s) => ({ name: people.find((u) => u.id === s.userId)?.name ?? '?', amount: s.amount })),
      })),
    };
  }

  payout(user: SessionUser, expectedPool: number, shares: { userId: number; amount: number }[]) {
    return this.exclusive(async () => {
      const open = await this.openSales();
      const { pool, sellerIds } = computePool(open);
      if (pool !== expectedPool) throw new ConflictException('Der Topf hat sich geändert. Bitte neu laden.');
      const ids = new Set(shares.map((s) => s.userId));
      if (!sellerIds.length || ids.size !== shares.length || shares.some((s) => !sellerIds.includes(s.userId))) {
        throw new BadRequestException('Anteile passen nicht zu den Verkäufern.');
      }
      if (shares.reduce((sum, s) => sum + s.amount, 0) > pool) {
        throw new BadRequestException('Summe der Anteile ist größer als der Topf.');
      }

      const now = new Date();
      const week = weekStart(now);
      const names = await this.db.select({ id: users.id, name: users.name }).from(users);
      const nameOf = (id: number) => names.find((u) => u.id === id)?.name ?? '?';
      const [last] = await this.db.select({ id: payouts.id }).from(payouts).orderBy(desc(payouts.id)).limit(1);
      const payoutId = (last?.id ?? 0) + 1;
      const saleIds = open.filter(countsForPool).map((s) => s.id);
      const total = shares.reduce((sum, s) => sum + s.amount, 0);
      // batch() is atomic in libSQL.
      await this.db.batch([
        this.db
          .insert(payouts)
          .values({ id: payoutId, createdAt: now.toISOString(), createdBy: user.id, pool, weekStart: week }),
        this.db.insert(payoutLines).values(
          shares.map((s) => ({
            payoutId,
            userId: s.userId,
            name: nameOf(s.userId),
            kind: 'provision' as const,
            weekStart: week,
            amount: s.amount,
          })),
        ),
        this.db.update(sales).set({ payoutId }).where(inArray(sales.id, saleIds)),
        this.activity.entry(
          this.db,
          user.id,
          'payout',
          `Auszahlung ${moneyText(total)} an ${shares.length} Verkäufer`,
          '/buchhaltung',
        ),
      ]);
    });
  }
}
