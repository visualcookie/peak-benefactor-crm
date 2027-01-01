// Pure business rules. No imports, so the tests run without a build.

export type Category = 'core' | 'upscale' | 'top' | 'none' | 'special' | 'exchange';
/**
 * A van (any category but Börse) is only ever ordered: never a showroom unit, no quota, also outside the week.
 * It overrides the category, so a van that is a Sondermodell is still ordered.
 */
export const orderOnly = (category: Category, van: boolean) => van && category !== 'exchange';
/** Sondermodelle and Börsenfahrzeuge are sold from showroom units only, never ordered (vans aside, see orderOnly). */
export const unitOnly = (category: Category, van = false) =>
  !orderOnly(category, van) && (category === 'special' || category === 'exchange');

/**
 * What sellers see instead of the category: Kernmodell, Gehoben and Topmodell only matter for the weekly quota,
 * so they are one "Sortiment". Vans (any category but Börse) are a group of their own; Börse stays Börse.
 */
export const CAR_GROUPS = ['sortiment', 'van', 'special', 'exchange'] as const;
export type CarGroup = (typeof CAR_GROUPS)[number];
export function carGroup(c: { category: Category; van: boolean }): CarGroup {
  if (c.category === 'exchange') return 'exchange';
  if (c.van) return 'van';
  return c.category === 'special' ? 'special' : 'sortiment';
}

/**
 * The Benefactor vans (Jogger, Imperial, Läufer): the default van flag of a newly imported car, the rule
 * that once flagged the existing cars. Maker case-insensitive; "Laufer" covers a name written without the umlaut.
 */
export const benefactorVan = (maker: string, name: string) =>
  maker.trim().toLowerCase() === 'benefactor' && /^(jogger|imperial|läufer|laufer)/i.test(name.trim());
/** The Benefactor Läufer can be ordered "mit Panel": the default panelOption of a new car (as once set on the existing cars). */
export const benefactorPanel = (maker: string, name: string) =>
  maker.trim().toLowerCase() === 'benefactor' && /^(läufer|laufer)/i.test(name.trim());

/** Who a car may be sold to: 'all' = Privat + Gewerbe, 'business' = Nur Gewerbe (Privat only as an approved exception). */
export const SALE_TO = ['all', 'business'] as const;
export type SaleTo = (typeof SALE_TO)[number];
export const SALE_TO_LABEL: Record<SaleTo, string> = { all: 'Privat + Gewerbe', business: 'Nur Gewerbe' };
/** A sale is Nur Gewerbe when the car is, or when it is sold "mit Panel" (see cars.panelOption). */
export const businessOnly = (car: { saleTo: SaleTo }, panel = false) => car.saleTo === 'business' || panel;
export const EXCEPTION_REASON_MAX = 300;
export const EXCEPTION_REASON_MISSING = 'Bitte den Grund für die Ausnahme angeben.';
const EXCEPTION_PREFIX = 'Privatverkauf trotz „Nur Gewerbe“: ';
export const exceptionApprovalReason = (reason: string) => `${EXCEPTION_PREFIX}${reason.trim()}`;
/** The Grund of a stored approval reason (the exception comes last, see checkSale); null without one. */
export function exceptionReasonOf(approvalReason: string): string | null {
  const at = approvalReason.indexOf(EXCEPTION_PREFIX);
  return at < 0 ? null : approvalReason.slice(at + EXCEPTION_PREFIX.length);
}

export const TUNINGS = ['stock', 'stage1', 'stage2', 'stage3', 'stage4'] as const;
export type Tuning = (typeof TUNINGS)[number];

export const WISH_STATUSES = ['open', 'contacted', 'sold', 'cancelled'] as const;
export type WishStatus = (typeof WISH_STATUSES)[number];
export const wishOpen = (status: WishStatus) => status === 'open' || status === 'contacted';

/** A catalogue car can be sold now: a free showroom unit, a regular car in this week's catalogue, or a van. */
export const carAvailable = (c: { category: Category; van?: boolean; inWeek: boolean; freeUnits: number }) =>
  c.freeUnits > 0 || orderOnly(c.category, Boolean(c.van)) || (c.inWeek && !unitOnly(c.category));

/** Why a wished car is due for a call: its callback day has come, or it is available and no later callback is set. */
export function wishCarDue(
  c: { status: WishStatus; callbackOn: string | null; smsSentAt: string | null; available: boolean },
  today: string,
): 'callback' | 'available' | null {
  if (!wishOpen(c.status) || c.smsSentAt !== null) return null;
  if (c.callbackOn !== null) return c.callbackOn <= today ? 'callback' : null;
  return c.available ? 'available' : null;
}

export const CONTACT_CHANNELS = ['phone', 'sms'] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];
export const CONTACT_OUTCOMES = ['waiting', 'no_interest', 'no_answer', 'sms_sent', 'sms_answered'] as const;
export type ContactOutcome = (typeof CONTACT_OUTCOMES)[number];
/** An SMS without an answer cancels the car after this long. */
export const SMS_WAIT_MS = 48 * 3_600_000;
export const SMS_NO_ANSWER = 'Keine Antwort';

export const smsExpired = (smsSentAt: string | null, now: Date): boolean =>
  smsSentAt !== null && now.getTime() - new Date(smsSentAt).getTime() >= SMS_WAIT_MS;

/** What a logged contact does to the wished car. */
export function contactEffect(
  channel: ContactChannel,
  outcome: ContactOutcome,
  callbackOn: string | null,
  nowIso: string,
): { status: WishStatus; callbackOn: string | null; smsSentAt: string | null } | 'invalid' {
  if (channel === 'phone') {
    if (outcome === 'waiting') return { status: 'contacted', callbackOn, smsSentAt: null };
    if (outcome === 'no_interest') return { status: 'cancelled', callbackOn: null, smsSentAt: null };
    if (outcome === 'no_answer')
      return callbackOn === null ? 'invalid' : { status: 'contacted', callbackOn, smsSentAt: null };
    return 'invalid';
  }
  if (outcome === 'sms_sent') return { status: 'contacted', callbackOn: null, smsSentAt: nowIso };
  if (outcome === 'sms_answered') return { status: 'contacted', callbackOn, smsSentAt: null };
  return 'invalid';
}

/**
 * reserved: the customer pays later, or the sale waits for approval (48 h, see RESERVATION_MS).
 * onHold (vans only): paid at the sale, but the Freigabe is pending (or was rejected: the money goes back).
 * No time limit, holds no car; the Freigabe makes it paid.
 * From paid on the status is where the car is: paid (not ordered yet), ordered (delivery timer runs),
 * port (ready for pickup at the Hafen), dealer (in our garage), delivered (with the customer).
 */
export const SALE_STATUSES = ['reserved', 'onHold', 'paid', 'ordered', 'port', 'dealer', 'delivered'] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number];
/** Not paid yet: a reservation, or a van sale on hold. Neither counts as a purchase. */
export const unpaid = (status: SaleStatus) => status === 'reserved' || status === 'onHold';
/** How a sale waits for approval: a van is put on hold (already paid), any other car is reserved. */
export const waitingStatus = (orderOnlyCar: boolean): SaleStatus => (orderOnlyCar ? 'onHold' : 'reserved');

/** From the dealership on, the car has a Kennzeichen: it is entered on pickup at the port. */
export const needsPlate = (status: SaleStatus) => status === 'dealer';
export const PLATE_MISSING = 'Bitte das Kennzeichen angeben.';
/** True once the car has left the port (Am Autohaus or Ausgeliefert). */
export const pickedUp = (status: SaleStatus) => SALE_STATUSES.indexOf(status) >= SALE_STATUSES.indexOf('dealer');
export type Approval = 'none' | 'pending' | 'approved' | 'rejected';

/** A reservation holds the car this long; management extends it by the same amount. */
export const RESERVATION_MS = 48 * 3_600_000;

export interface Holding {
  status: SaleStatus;
  approval: Approval;
  reservedUntil: string | null;
}

/** Still reserved after the deadline: the reservation is over. */
export const reservationExpired = (s: Holding, now = Date.now()) =>
  s.status === 'reserved' && s.reservedUntil !== null && Date.parse(s.reservedUntil) <= now;

/** Whether a sale keeps its car (quota slot or showroom unit) away from other sales. A van on hold holds nothing. */
export const holdsCar = (s: Holding, now = Date.now()) =>
  s.status !== 'onHold' && s.approval !== 'rejected' && !reservationExpired(s, now);

/** Payment moves a reservation on: a showroom unit is already in our garage. */
export const paidStatus = (sellsShowroomUnit: boolean): SaleStatus => (sellsShowroomUnit ? 'dealer' : 'paid');
/** The steps a showroom unit sale can be set to: it is already at the dealership, never ordered or at the port. */
export const unitSaleStatus = (status: SaleStatus) => status !== 'paid' && status !== 'ordered' && status !== 'port';

/** The Provision rate until management changes it: 25 %, in tenths of a percent. */
export const DEFAULT_PROVISION_RATE = 250;

/** Provision rate changes, each holding from its KW (Monday) on; tenths of a percent. */
export type ProvisionRates = { weekStart: string; rate: number }[];

/** The rate of the KW starting `week`: the latest change in it or before, else the default (past KW keep theirs). */
export function provisionRateFor(week: string, rates: ProvisionRates): number {
  let rate = DEFAULT_PROVISION_RATE;
  let from = '';
  for (const r of rates) {
    if (r.weekStart <= week && r.weekStart > from) {
      rate = r.rate;
      from = r.weekStart;
    }
  }
  return rate;
}

/** The KW (Monday) a sale belongs to, as in the Auswertung: when it was paid, else when it was made (Berlin time). */
export const saleWeek = (s: { paidAt: string | null; createdAt: string }): string =>
  weekStart(new Date(s.paidAt ?? s.createdAt));

/** The Provision of a sale's Rohertrag at the rate of its KW, unrounded. */
export const saleProvision = (
  s: { salePrice: number; costPrice: number; paidAt: string | null; createdAt: string },
  rates: ProvisionRates,
) => ((s.salePrice - s.costPrice) * provisionRateFor(saleWeek(s), rates)) / 1000;

/** Ranks of the team, in this order. They set the default weekly salary (Grundgehalt). */
export const RANKS = ['leitung', 'angestellt', 'praktikant'] as const;
export type Rank = (typeof RANKS)[number];
export const RANK_LABEL: Record<Rank, string> = {
  leitung: 'Leitung',
  angestellt: 'Angestellt',
  praktikant: 'Praktikant',
};
/** Default weekly salary per rank; management can change the rates (settings `salary.<rank>`). */
export const DEFAULT_SALARY: Record<Rank, number> = {
  leitung: 10_000,
  angestellt: 5_000,
  praktikant: 2_500,
};
/** The rank a new member starts with, from their role. */
export const rankForRole = (role: 'sales' | 'management'): Rank => (role === 'management' ? 'leitung' : 'angestellt');

export const EXPENSE_CATEGORIES = [
  'Wartung & Reparatur',
  'Tuning',
  'Transport',
  'Werbung & Events',
  'Goodies & Geschenke',
  'Miete & Gebühren',
  'Sonstiges',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
/** company: paid from the Firmenkasse; open: a member paid, not refunded yet; reimbursed: refunded; rejected: refused. */
export const EXPENSE_STATUSES = ['company', 'open', 'reimbursed', 'rejected'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

/**
 * The app's Auswertung, Spesen and Grundgehalt start with KW 1/2027 (Monday). KW 53/2026 and before were paid and
 * booked in the sheet.
 */
export const SYSTEM_START = '2027-01-04';
/** The lines of a weekly payout: Grundgehalt, Provision (the pool share) and Bonus. */
export const PAYOUT_LINE_KINDS = ['base', 'provision', 'bonus'] as const;
export type PayoutLineKind = (typeof PAYOUT_LINE_KINDS)[number];
export const DISCOUNT_APPROVAL_FROM = 0.1;
export const WEEKLY_QUOTA: Record<Category, number> = {
  top: 1,
  upscale: 3,
  core: 5,
  none: 0,
  special: 0,
  exchange: 0,
};
/** What one restock (a new batch the size of the weekly quota) costs, per category. Only management restocks. */
export const RESTOCK_PRICE: Record<Category, number> = {
  top: 40_000,
  upscale: 20_000,
  core: 10_000,
  none: 0,
  special: 0,
  exchange: 0,
};

/**
 * A restock sale carries its share of the restock: the category price split over the car's weekly quota,
 * rounded up to 1,000. It is added to the sale price and to the purchase price, so provision stays the same.
 */
export const restockShare = (category: Category, weeklyQuota: number) =>
  Math.ceil(RESTOCK_PRICE[category] / Math.max(1, weeklyQuota) / 1000) * 1000;

export const floor100 = (n: number) => Math.floor(n / 100) * 100;

/** The sale price for a discount in percent (one decimal counts), rounded to the dollar. */
export const discountedPrice = (base: number, percent: number) =>
  Math.round((base * (1000 - Math.round(percent * 10))) / 1000);

/** The discount a price means, in percent with one decimal; 0 at or above the base. */
export const discountPercent = (base: number, price: number) =>
  base <= 0 || price >= base ? 0 : Math.round(((base - price) * 1000) / base) / 10;

export interface PoolSale {
  sellerId: number;
  salePrice: number;
  costPrice: number;
  status: SaleStatus;
  approval: Approval;
  payoutId: number | null;
  paidAt: string | null;
  createdAt: string;
}

/** Only a car delivered to the customer counts (decided 2026-12-27); paid alone is not enough. */
export const countsForPool = (s: PoolSale) =>
  s.payoutId === null && s.status === 'delivered' && (s.approval === 'none' || s.approval === 'approved');

/** 25 % (or the rate of each sale's KW) of the counting sales' profit, rounded down to 100 once. */
export function computePool(sales: PoolSale[], rates: ProvisionRates = []) {
  const counting = sales.filter(countsForPool);
  const provision = counting.reduce((sum, s) => sum + saleProvision(s, rates), 0);
  const pool = Math.max(0, floor100(provision));
  const sellerIds = [...new Set(counting.map((s) => s.sellerId))].sort((a, b) => a - b);
  const equalShare = sellerIds.length ? floor100(pool / sellerIds.length) : 0;
  return { pool, sellerIds, equalShare };
}

/**
 * The calendar day in Germany as YYYY-MM-DD (e.g. 00:30 on a Monday in Berlin is still Monday).
 * Read as separate parts, so the locale only names them and the date format does not matter.
 */
export function berlinDay(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: 'year' | 'month' | 'day') => parts.find((p) => p.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** A real calendar day written YYYY-MM-DD (2026-02-30 and 2026-13-01 are not). */
export function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** Monday of the week containing `now`, as YYYY-MM-DD in German local time. */
export function weekStart(now: Date = new Date()): string {
  const day = new Date(`${berlinDay(now)}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

export interface SaleCheck {
  isManagement: boolean;
  inWeek: boolean;
  quotaLeft: number;
  inStock: boolean; // at least one unsold showroom unit: a "Lagerfahrzeug"
  sellsShowroomUnit: boolean;
  businessPrice: boolean;
  licenceShown: boolean;
  salePrice: number;
  listPrice: number;
  costPrice: number;
  /** The car is a Sondermodell or Börsenfahrzeug: only a unit can be sold. */
  unitOnly: boolean;
  /** The car is a van: only ordered, never a unit, never from the quota (see orderOnly). */
  orderOnly?: boolean;
  /** Nur Gewerbe (car or panel sale, see businessOnly): without the business price it is an exception. */
  businessOnly?: boolean;
  /** Why a Nur-Gewerbe car goes to a private customer; required for that exception. */
  exceptionReason?: string;
}

export const VAN_NO_UNIT = 'Vans werden nur bestellt, nicht als Aussteller verkauft.';

export function checkSale(
  c: SaleCheck,
):
  | { ok: false; error: string }
  | { ok: true; fromQuota: boolean; restock: boolean; approval: Approval; reasons: string[] } {
  if (c.businessPrice && !c.licenceShown) return { ok: false, error: 'Gewerbeschein muss vorgezeigt werden.' };

  if (c.unitOnly && !c.sellsShowroomUnit) return { ok: false, error: 'Nur als Aussteller verfügbar.' };
  if (c.orderOnly && c.sellsShowroomUnit) return { ok: false, error: VAN_NO_UNIT };
  const exception = Boolean(c.businessOnly) && !c.businessPrice;
  const exceptionReason = (c.exceptionReason ?? '').trim();
  if (exception && !exceptionReason) return { ok: false, error: EXCEPTION_REASON_MISSING };

  // A van is ordered without quota, in the week or not.
  const quotaCar = !c.sellsShowroomUnit && !c.unitOnly && !c.orderOnly;
  const fromQuota = quotaCar && c.inWeek && c.quotaLeft > 0;
  // Lagerfahrzeuge can be ordered without quota, also outside the weekly catalogue.
  // A weekly car whose quota is used up (and that has no free showroom unit) is a restock.
  const restock = quotaCar && c.inWeek && c.quotaLeft <= 0 && !c.inStock;
  const sellable = fromQuota || c.inStock || restock || c.sellsShowroomUnit || Boolean(c.orderOnly);
  if (!sellable && !c.isManagement) return { ok: false, error: 'Fahrzeug ist nur auf Anfrage verfügbar.' };
  if (!c.isManagement && c.salePrice < c.costPrice) {
    return { ok: false, error: 'Preis ist zu niedrig. Bitte mit der Leitung absprechen.' };
  }

  const reasons: string[] = [];
  if (c.salePrice <= c.listPrice * (1 - DISCOUNT_APPROVAL_FROM)) reasons.push('Rabatt ab 10 %');
  // Last, so that exceptionReasonOf finds the Grund (it may contain commas).
  if (exception) reasons.push(exceptionApprovalReason(exceptionReason));
  const approval: Approval = reasons.length === 0 ? 'none' : c.isManagement ? 'approved' : 'pending';
  return { ok: true, fromQuota, restock, approval, reasons };
}

// Prices. Margin and markup are integers in tenths of a percent (22.5 % = 225).

/** Katalogaufschlag on EK for orders outside the weekly catalogue: 1.25 × 1.30 = +62.5 %. */
export const DEFAULT_CATALOG_MARKUP = 625;

/** VK Woche: EK plus margin, rounded up to the next 1,000. */
export const weekPrice = (costPrice: number, margin: number) =>
  Math.ceil((costPrice * (1000 + margin)) / 1_000_000) * 1000;

/** VK of a showroom unit: its own EK and margin, else the car's margin. */
export const unitPrice = (unit: { costPrice: number; margin: number | null }, car: { margin: number }) =>
  weekPrice(unit.costPrice, unit.margin ?? car.margin);

/** VK Katalog: EK plus markup, rounded up to the next 10,000. Only cars with a weekly quota have one. */
export const catalogPrice = (costPrice: number, category: Category, markup: number): number | null =>
  WEEKLY_QUOTA[category] > 0 ? Math.ceil((costPrice * (1000 + markup)) / 10_000_000) * 10_000 : null;

export interface PriceSituation {
  inWeek: boolean;
  /** The restock share when the sale is a restock, else 0. */
  restock: number;
  hasFreeUnit: boolean;
  sellsShowroomUnit: boolean;
  weekPrice: number;
  catalogPrice: number | null;
}

/** The price a sale starts from (before a business price), and the base of the discount rule. */
export function listPrice(s: PriceSituation): number {
  // The restock share only applies to newly ordered cars, never to the showroom unit.
  if (s.sellsShowroomUnit) return s.weekPrice;
  if (s.inWeek) return s.weekPrice + s.restock;
  if (s.hasFreeUnit) return s.weekPrice;
  return s.catalogPrice ?? s.weekPrice;
}

/**
 * One phone format: 015-433-6060. Ten digits, or nine (the leading 0 got lost), after removing spaces, "-", "." and "/".
 * Anything else is only trimmed.
 */
export function formatPhone(raw: string): string {
  const trimmed = raw.trim();
  let digits = trimmed.replace(/[ \-./]/g, '');
  if (!/^\d+$/.test(digits)) return trimmed;
  if (digits.length === 9) digits = `0${digits}`;
  if (digits.length !== 10) return trimmed;
  return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
}

/** A phone that is not empty and not in the format, for the "Format?" hint. */
export const phoneLooksWrong = (p: string) => p !== '' && !/^\d{3}-\d{3}-\d{4}$/.test(p);

/** IBAN of a team member: whitespace removed, then empty, or 5 or 6 digits. Anything else is null. */
export function normalizeIban(raw: string): string | null {
  const s = raw.replace(/\s+/g, '');
  return /^(\d{5,6})?$/.test(s) ? s : null;
}

/** Support tickets (`/support`): the external IT firm's board. */
export const TICKET_TYPES = ['bug', 'change', 'idea'] as const;
export type TicketType = (typeof TICKET_TYPES)[number];
export const TICKET_STATUSES = ['new', 'accepted', 'in_progress', 'done', 'rejected'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export const TICKET_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];
export const TICKET_TYPE_LABEL: Record<TicketType, string> = {
  bug: 'Fehler',
  change: 'Änderungswunsch',
  idea: 'Idee',
};
export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = {
  new: 'Neu',
  accepted: 'Angenommen',
  in_progress: 'In Arbeit',
  done: 'Erledigt',
  rejected: 'Abgelehnt',
};
export const TICKET_PRIORITY_LABEL: Record<TicketPriority, string> = {
  low: 'Niedrig',
  normal: 'Normal',
  high: 'Hoch',
  urgent: 'Dringend',
};
/** The external IT firm that, in character, wrote the app. Members flagged IT-Firma speak under this name. */
export const IT_FIRM_NAME = 'Benefactor IT-Consulting';

export const ACTIVITY_AREAS = ['sales', 'merkliste', 'customers', 'cars', 'team', 'support'] as const;
export type ActivityArea = (typeof ACTIVITY_AREAS)[number];

const AREA_OF_PREFIX: Record<string, ActivityArea> = {
  sale: 'sales',
  payout: 'sales',
  wish: 'merkliste',
  customer: 'customers',
  car: 'cars',
  week: 'cars',
  settings: 'cars',
  unit: 'cars',
  user: 'team',
  profile: 'team',
  document: 'team',
  expense: 'team',
  ticket: 'support',
};
/** The area of an activity kind is the part before the dot. */
export const activityArea = (kind: string): ActivityArea => AREA_OF_PREFIX[kind.split('.')[0]] ?? 'team';

/** German labels for the activity log, as the web shows them. */
export const SALE_STATUS_LABEL: Record<SaleStatus, string> = {
  reserved: 'Reserviert',
  onHold: 'Zurückgestellt',
  paid: 'Bezahlt',
  ordered: 'Bestellt',
  port: 'Am Hafen',
  dealer: 'Am Autohaus',
  delivered: 'Ausgeliefert',
};
export const TUNING_LABEL: Record<Tuning, string> = {
  stock: 'Serie',
  stage1: 'Stufe 1',
  stage2: 'Stufe 2',
  stage3: 'Stufe 3',
  stage4: 'Stufe 4',
};
export const WISH_STATUS_LABEL: Record<WishStatus, string> = {
  open: 'Offen',
  contacted: 'Kontaktiert',
  sold: 'Verkauft',
  cancelled: 'Abgesagt',
};
export const CHANNEL_LABEL: Record<ContactChannel, string> = { phone: 'Telefon', sms: 'SMS' };
export const OUTCOME_LABEL: Record<ContactOutcome, string> = {
  waiting: 'Will weiter warten',
  no_interest: 'Kein Interesse',
  no_answer: 'Nicht erreicht',
  sms_sent: 'SMS geschickt',
  sms_answered: 'SMS beantwortet',
};
/** "20.000 $", as on the web. */
export const moneyText = (n: number) => `${n.toLocaleString('de-DE')} $`;
/** Tenths of a percent → "22,5 %", as on the web. */
export const percentText = (tenths: number) =>
  `${(tenths / 10).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`;

/** The one placeholder of a document, replaced with the reader's name when shown. */
export const NAME_PLACEHOLDER = '{{name}}';
/** Backslash before every ASCII punctuation character: CommonMark shows it literally, so a name stays plain text. */
export const escapeMarkdown = (text: string) => text.replace(/[!-/:-@[-`{-~]/g, '\\$&');
/** A document's Markdown with `{{name}}` replaced by the reader's name (as text). Nothing else is replaced. */
export const fillPlaceholders = (body: string, name: string) => body.replaceAll(NAME_PLACEHOLDER, escapeMarkdown(name));
