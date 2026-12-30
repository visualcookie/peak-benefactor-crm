import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import {
  ACTIVITY_AREAS,
  CONTACT_CHANNELS,
  CONTACT_OUTCOMES,
  EXPENSE_CATEGORIES,
  EXPENSE_STATUSES,
  PAYOUT_LINE_KINDS,
  RANKS,
  SALE_STATUSES,
  SALE_TO,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  TICKET_TYPES,
  TUNINGS,
  WISH_STATUSES,
} from '../domain/rules.js';

// Money is stored as whole dollars. Dates are ISO strings, expiry times are epoch ms.
// Migrations are generated from this file: npm run db:generate.

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  role: text('role', { enum: ['sales', 'management'] }).notNull(),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  phone: text('phone').notNull().default(''),
  iban: text('iban').notNull().default(''),
  /** Deleted by management (only a locked member): gone from the team, their sales stay with a "Gelöscht" flag. */
  deletedAt: text('deleted_at'),
  /** Sets the default weekly Grundgehalt. */
  rank: text('rank', { enum: RANKS }).notNull().default('angestellt'),
  /** First and last day (YYYY-MM-DD) of the employment; null = not set. */
  employedFrom: text('employed_from'),
  employedUntil: text('employed_until'),
  /** An account of the external IT firm: speaks as the firm on the support board; not staff (Team, payout, Grundgehalt). */
  itFirm: integer('it_firm', { mode: 'boolean' }).notNull().default(false),
});

/** The log of every change, shown as a member's timeline. */
export const activities = sqliteTable(
  'activities',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    at: text('at').notNull(),
    kind: text('kind').notNull(),
    area: text('area', { enum: ACTIVITY_AREAS }).notNull(),
    text: text('text').notNull(),
    link: text('link'),
  },
  (t) => [index('activities_user_id_idx').on(t.userId, t.id)],
);

// Sign-in state of @nestjs/authentication (src/auth/drizzle-authentication.store.ts). Ids are the
// SHA-256 of the token; user ids are the package's strings (our integer ids as text). Times in epoch ms.
const ms = (name: string) => integer(name, { mode: 'timestamp_ms' });

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    createdAt: ms('created_at').notNull(),
    expiresAt: ms('expires_at').notNull(),
    lastActiveAt: ms('last_active_at').notNull(),
    mfa: text('mfa', { enum: ['pending', 'verified'] }),
    metadata: text('metadata', { mode: 'json' }).$type<Record<string, unknown>>(),
  },
  (t) => [index('sessions_user_id_idx').on(t.userId), index('sessions_expires_at_idx').on(t.expiresAt)],
);

/** Pending magic links, by the hash of token and browser secret. */
export const magicLinks = sqliteTable(
  'magic_links',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    createdAt: ms('created_at').notNull(),
    expiresAt: ms('expires_at').notNull(),
    redirectTo: text('redirect_to'),
  },
  (t) => [index('magic_links_expires_at_idx').on(t.expiresAt)],
);

export const cars = sqliteTable('cars', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull().unique(),
  // In-game spawn name, shown on a unit's pickup.
  spawnName: text('spawn_name').notNull().default(''),
  maker: text('maker').notNull(),
  klass: text('klass').notNull(),
  category: text('category', { enum: ['core', 'upscale', 'top', 'none', 'special', 'exchange'] }).notNull(),
  costPrice: integer('cost_price').notNull(),
  // Tenths of a percent (22.5 % = 225). VK Woche and VK Katalog are calculated from it (domain/rules.ts).
  margin: integer('margin').notNull().default(0),
  businessPrice: integer('business_price'),
  note: text('note').notNull().default(''),
  /** A Benefactor van (Jogger, Imperial, Läufer): its own display group for sellers, see carGroup in domain/rules.ts. */
  van: integer('van', { mode: 'boolean' }).notNull().default(false),
  /** Who may buy it: 'all' (Privat + Gewerbe) or 'business' (Nur Gewerbe; Privat only as an approved exception). */
  saleTo: text('sale_to', { enum: SALE_TO }).notNull().default('all'),
  /** Vans: can be ordered "mit Panel"; a panel sale is Nur Gewerbe (sales.panel). */
  panelOption: integer('panel_option', { mode: 'boolean' }).notNull().default(false),
  // File name in IMAGES_DIR/cars, null = no picture.
  image: text('image'),
  /** Removed from the list (ISO). The row stays so that sales keep their car; null = in the list. */
  removedAt: text('removed_at'),
});

/** Shop-wide numbers, e.g. catalogMarkup (tenths of a percent). */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: integer('value').notNull(),
});

export const weeklyCars = sqliteTable(
  'weekly_cars',
  {
    weekStart: text('week_start').notNull(),
    carId: integer('car_id')
      .notNull()
      .references(() => cars.id),
    quota: integer('quota').notNull(),
  },
  (t) => [primaryKey({ columns: [t.weekStart, t.carId] })],
);

export const payouts = sqliteTable('payouts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  createdAt: text('created_at').notNull(),
  createdBy: integer('created_by')
    .notNull()
    .references(() => users.id),
  pool: integer('pool').notNull(),
  /** Monday (YYYY-MM-DD, Berlin) of the KW the payout belongs to. */
  weekStart: text('week_start').notNull(),
});

/** One line of a payout. A base line pays for the KW in `weekStart`; other kinds carry the payout's KW. */
export const payoutLines = sqliteTable(
  'payout_lines',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    payoutId: integer('payout_id')
      .notNull()
      .references(() => payouts.id),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    /** The member's name as at the payout. */
    name: text('name').notNull(),
    kind: text('kind', { enum: PAYOUT_LINE_KINDS }).notNull(),
    weekStart: text('week_start').notNull(),
    amount: integer('amount').notNull(),
    note: text('note').notNull().default(''),
  },
  (t) => [index('payout_lines_user_kind_week_idx').on(t.userId, t.kind, t.weekStart)],
);

/** Spesen: money spent for the company, from the Firmenkasse (paidBy null) or paid out of a member's pocket. */
export const expenses = sqliteTable(
  'expenses',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** The day (YYYY-MM-DD, Berlin) the money was spent. */
    day: text('day').notNull(),
    category: text('category', { enum: EXPENSE_CATEGORIES }).notNull(),
    description: text('description').notNull(),
    amount: integer('amount').notNull(),
    paidBy: integer('paid_by').references(() => users.id),
    status: text('status', { enum: EXPENSE_STATUSES }).notNull(),
    note: text('note').notNull().default(''),
    rejectReason: text('reject_reason').notNull().default(''),
    reimbursedAt: text('reimbursed_at'),
    reimbursedBy: integer('reimbursed_by').references(() => users.id),
    createdBy: integer('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('expenses_day_idx').on(t.day)],
);

export const showroomUnits = sqliteTable('showroom_units', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  carId: integer('car_id')
    .notNull()
    .references(() => cars.id),
  costPrice: integer('cost_price').notNull(),
  boughtAt: text('bought_at').notNull(),
  // Kennzeichen of the unit; '' for units from before it was recorded.
  plate: text('plate').notNull().default(''),
  tuning: text('tuning', { enum: TUNINGS }).notNull().default('stock'),
  // Own margin in tenths of a percent (Börse); null = the car's margin.
  margin: integer('margin'),
  // Bought second-hand (Ankauf).
  usedPurchase: integer('used_purchase', { mode: 'boolean' }).notNull().default(false),
  // Kept, not to be sold (management): not offered, no Lagerfahrzeug, not in the quota of unit-only cars.
  notForSale: integer('not_for_sale', { mode: 'boolean' }).notNull().default(false),
});

/** A customer. The name identifies them (on the server a character name is unique); nameKey is it trimmed and lower-case. */
export const customers = sqliteTable('customers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  nameKey: text('name_key').notNull().unique(),
  phone: text('phone').notNull().default(''),
  note: text('note').notNull().default(''),
  createdAt: text('created_at').notNull(),
});

export const sales = sqliteTable(
  'sales',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sellerId: integer('seller_id')
      .notNull()
      .references(() => users.id),
    /** The seller's name as at the sale; carries former sellers of the import. Empty: use the account's name. */
    sellerName: text('seller_name').notNull().default(''),
    carId: integer('car_id')
      .notNull()
      .references(() => cars.id),
    showroomUnitId: integer('showroom_unit_id').references(() => showroomUnits.id),
    /** Set for every sale. Name and phone below are as at the sale. */
    customerId: integer('customer_id').references(() => customers.id),
    customerName: text('customer_name').notNull(),
    phone: text('phone').notNull().default(''),
    plate: text('plate').notNull().default(''),
    note: text('note').notNull().default(''),
    salePrice: integer('sale_price').notNull(),
    costPrice: integer('cost_price').notNull(),
    listPrice: integer('list_price').notNull(),
    status: text('status', { enum: SALE_STATUSES }).notNull(),
    approval: text('approval', { enum: ['none', 'pending', 'approved', 'rejected'] }).notNull(),
    approvalReason: text('approval_reason').notNull().default(''),
    weekStart: text('week_start').notNull(),
    fromQuota: integer('from_quota', { mode: 'boolean' }).notNull(),
    /** Sold after the weekly quota ran out: price and EK include the restock share. */
    restock: integer('restock', { mode: 'boolean' }).notNull().default(false),
    /** Ordered from the catalogue (car outside the week, no showroom unit): delivery takes 7 days. */
    catalogOrder: integer('catalog_order', { mode: 'boolean' }).notNull().default(false),
    /** A van ordered "mit Panel" (only for cars with panelOption): Nur Gewerbe. */
    panel: integer('panel', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull(),
    /** False for imported sales: the sheet has no list price, so their Rabatt is unknown (not 0 %). */
    discountKnown: integer('discount_known', { mode: 'boolean' }).notNull().default(true),
    payoutId: integer('payout_id').references(() => payouts.id),
    /** Who brought the car from the port to the dealership, and when. A control for management. */
    pickedUpBy: integer('picked_up_by').references(() => users.id),
    pickedUpAt: text('picked_up_at'),
    /** Deadline of a reservation (ISO). Kept after payment; only matters while status is reserved. */
    reservedUntil: text('reserved_until'),
    /** When the customer paid (ISO): at the sale, or when a reservation / van on hold moved to paid. Null while unpaid
     * and for sales from before it was recorded. A van's delivery date counts from it. */
    paidAt: text('paid_at'),
  },
  (t) => [
    // This week's quota sales (catalogue), the sales of a unit, of a customer, and the open (unsettled) sales.
    index('sales_week_start_from_quota_idx').on(t.weekStart, t.fromQuota),
    index('sales_showroom_unit_id_idx').on(t.showroomUnitId),
    index('sales_customer_id_idx').on(t.customerId),
    index('sales_payout_id_idx').on(t.payoutId),
  ],
);

/** A client's wish list entry (Merkliste), one per customer. Its cars are in wish_cars. */
export const wishes = sqliteTable('wishes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  customerId: integer('customer_id')
    .notNull()
    .unique()
    .references(() => customers.id, { onDelete: 'cascade' }),
  sellerId: integer('seller_id').references(() => users.id),
  note: text('note').notNull().default(''),
  createdAt: text('created_at').notNull(),
});

/** The catalogue cars of a wish, any number; position orders them. */
export const wishCars = sqliteTable(
  'wish_cars',
  {
    wishId: integer('wish_id')
      .notNull()
      .references(() => wishes.id, { onDelete: 'cascade' }),
    carId: integer('car_id')
      .notNull()
      .references(() => cars.id),
    position: integer('position').notNull(),
    status: text('status', { enum: WISH_STATUSES }).notNull().default('open'),
    /** Only for Börse cars. */
    budget: integer('budget'),
    /** YYYY-MM-DD, compared with berlinDay(). */
    callbackOn: text('callback_on'),
    cancelReason: text('cancel_reason').notNull().default(''),
    /** ISO UTC; set while an SMS answer is awaited. */
    smsSentAt: text('sms_sent_at'),
  },
  (t) => [primaryKey({ columns: [t.wishId, t.carId] })],
);

/** Log of every contact with a customer about a wished car. */
export const wishContacts = sqliteTable(
  'wish_contacts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    wishId: integer('wish_id')
      .notNull()
      .references(() => wishes.id, { onDelete: 'cascade' }),
    carId: integer('car_id')
      .notNull()
      .references(() => cars.id),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    at: text('at').notNull(),
    channel: text('channel', { enum: CONTACT_CHANNELS }).notNull(),
    outcome: text('outcome', { enum: CONTACT_OUTCOMES }).notNull(),
  },
  (t) => [index('wish_contacts_wish_id_idx').on(t.wishId)],
);

/** Texts for everyone (NDA, Code of Conduct, …) in Markdown. `{{name}}` stands for the reader's name. */
export const documents = sqliteTable('documents', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  body: text('body').notNull(),
  /** Every active member must approve the current version before using the app. */
  requiresApproval: integer('requires_approval', { mode: 'boolean' }).notNull().default(false),
  /** Rises with every "Neue Fassung"; approvals are for one version. */
  version: integer('version').notNull().default(1),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  /** null for the seeded NDA. */
  updatedBy: integer('updated_by').references(() => users.id),
});

/** One approval of one version by one member. A new version gets a new row; old ones stay as history. */
export const documentApprovals = sqliteTable(
  'document_approvals',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    documentId: integer('document_id')
      .notNull()
      .references(() => documents.id),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    version: integer('version').notNull(),
    approvedAt: text('approved_at').notNull(),
  },
  (t) => [
    uniqueIndex('document_approvals_document_user_version_idx').on(t.documentId, t.userId, t.version),
    index('document_approvals_user_id_idx').on(t.userId),
  ],
);

/** Support tickets: reports of bugs, change requests and ideas for the external IT firm. */
export const tickets = sqliteTable('tickets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  type: text('type', { enum: TICKET_TYPES }).notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  status: text('status', { enum: TICKET_STATUSES }).notNull().default('new'),
  priority: text('priority', { enum: TICKET_PRIORITIES }).notNull().default('normal'),
  rejectReason: text('reject_reason').notNull().default(''),
  createdBy: integer('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  statusChangedAt: text('status_changed_at').notNull(),
});

/** The thread of a ticket: comments and one line per status change. */
export const ticketComments = sqliteTable(
  'ticket_comments',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    ticketId: integer('ticket_id')
      .notNull()
      .references(() => tickets.id),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    kind: text('kind', { enum: ['comment', 'status'] }).notNull(),
    body: text('body').notNull(),
    createdAt: text('created_at').notNull(),
    editedAt: text('edited_at'),
  },
  (t) => [index('ticket_comments_ticket_id_idx').on(t.ticketId)],
);
