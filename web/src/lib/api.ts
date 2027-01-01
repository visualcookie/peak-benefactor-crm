import type {
  ActivityArea,
  ContactChannel,
  ContactOutcome,
  Rank,
  SaleStatus,
  SaleTo,
  TicketPriority,
  TicketStatus,
  TicketType,
  Tuning,
  WishStatus,
} from '../../../src/domain/rules.ts';
import { isApprovalRequired } from './documents.ts';
import { INSTALL_PATH, isInstallRequired } from './install.ts';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The API's machine-readable reason, e.g. 'approval_required'. */
    readonly code?: string,
  ) {
    super(message);
  }
}

/** Fired on any 401, so the session can send the user back to sign-in. */
export const SESSION_EXPIRED = 'benefactor:session-expired';
/** Fired when the API refuses because documents wait for approval (a new version came out): show the gate. */
export const APPROVAL_REQUIRED = 'benefactor:approval-required';

/** The ApiError for a failed response (its message and code), without side effects. */
export async function apiError(res: Response): Promise<ApiError> {
  const error = await res.json().catch(() => null);
  const code = typeof error?.code === 'string' ? error.code : undefined;
  const message = [error?.message ?? (res.status === 413 ? 'Datei ist zu groß (max. 8 MB).' : res.statusText)]
    .flat()
    .join(', ');
  return new ApiError(message || 'Unbekannter Fehler', res.status, code);
}

async function handle<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const error = await apiError(res);
    if (res.status === 401) window.dispatchEvent(new Event(SESSION_EXPIRED));
    if (isApprovalRequired(res.status, error.code)) window.dispatchEvent(new Event(APPROVAL_REQUIRED));
    // Not set up yet: the wizard instead of any page.
    if (isInstallRequired(res.status, error.code) && location.pathname !== INSTALL_PATH) location.assign(INSTALL_PATH);
    throw error;
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export async function api<T = unknown>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return handle<T>(res);
}

/** Uploads a car picture (already cropped by the browser). */
export async function uploadImage(carId: number, blob: Blob): Promise<{ imageUrl: string }> {
  const res = await fetch(`/api/cars/${carId}/image`, {
    method: 'PUT',
    headers: { 'Content-Type': blob.type || 'image/webp' },
    body: blob,
  });
  return handle(res);
}

export type Role = 'sales' | 'management';
export type Category = 'core' | 'upscale' | 'top' | 'none' | 'special' | 'exchange';
export type Approval = 'none' | 'pending' | 'approved' | 'rejected';

export interface User {
  id: number;
  name: string;
  email: string;
  role: Role;
  active?: boolean;
}

/** GET /api/users. email and iban for management only. */
export interface Member {
  id: number;
  name: string;
  role: Role;
  phone: string;
  active: boolean;
  email?: string;
  iban?: string;
  /** Management only. */
  rank?: Rank;
  /** Management only: an account of the external IT firm (not staff). */
  itFirm?: boolean;
}

/** One line of a member's timeline. link is an app path, or null. */
export interface Activity {
  id: number;
  at: string;
  kind: string;
  area: ActivityArea;
  text: string;
  link: string | null;
}

/** A member's figures (paid sales only; revenue and paidOut in $). pickups: port pickups. */
export interface Figures {
  sales: number;
  revenue: number;
  contacts: number;
  wishes: number;
  pickups: number;
  paidOut: number;
}

/** GET /api/users/:id/profile: the member, the figures this week and all time, and the first timeline page. */
export interface Profile {
  user: {
    id: number;
    name: string;
    email: string;
    role: Role;
    active: boolean;
    phone: string;
    iban: string;
    /** Rank and employment dates (YYYY-MM-DD or null). */
    rank?: Rank;
    employedFrom?: string | null;
    employedUntil?: string | null;
    /** An account of the external IT firm (not staff). */
    itFirm?: boolean;
  };
  figures: { week: Figures; total: Figures };
  activities: Activity[];
  /** Document approvals, newest first; current while the document is still at that version. */
  approvals: ProfileApproval[];
  /** The member's payout lines, newest payout first. */
  payouts: ProfilePayout[];
}

export interface ProfileApproval {
  documentId: number;
  title: string;
  version: number;
  approvedAt: string;
  current: boolean;
}

/** The member's latest approval of a document. */
export interface MyApproval {
  version: number;
  approvedAt: string;
}

/** GET /api/documents. open: requires approval and the member has not approved the current version. */
export interface DocumentSummary {
  id: number;
  title: string;
  requiresApproval: boolean;
  version: number;
  updatedAt: string;
  myApproval: MyApproval | null;
  open: boolean;
}

/** GET /api/documents/:id. body has {{name}} filled in; source (the raw Markdown) for management only. */
export interface DocumentDetail extends DocumentSummary {
  body: string;
  source?: string;
  createdAt: string;
  updatedByName: string | null;
}

/** GET /api/documents/open: what the approval screen shows. */
export interface OpenDocument {
  id: number;
  title: string;
  body: string;
  version: number;
}

/** GET /api/documents/:id/approvals (management): every active member, the open ones first. */
export interface DocumentApprovals {
  document: { id: number; title: string; version: number };
  members: {
    userId: number;
    name: string;
    role: Role;
    version: number | null;
    approvedAt: string | null;
    current: boolean;
  }[];
}

/**
 * removable: false when a sale (also a rejected one) refers to the unit. Management only.
 * margin: the unit's own margin in tenths of a percent, null = the car's. listPrice: its VK.
 */
export interface ShowroomUnit {
  id: number;
  carId: number;
  boughtAt: string;
  costPrice: number;
  plate: string;
  tuning: Tuning;
  margin: number | null;
  usedPurchase: boolean;
  /** Kept by management: shown, never sold. */
  notForSale: boolean;
  listPrice: number;
  removable?: boolean;
}

/** GET /api/catalog. margin in tenths of a percent. Salesmen see EK too (they must not tell customers). */
export interface CatalogCar {
  id: number;
  name: string;
  maker: string;
  klass: string;
  category: Category;
  /** A Benefactor van: its own display group for sellers (see carGroup). */
  van: boolean;
  /** Verkauf an: 'all' Privat + Gewerbe, 'business' Nur Gewerbe (Privat only as an approved exception). */
  saleTo: SaleTo;
  /** Vans: can be ordered "mit Panel" (a panel sale is Nur Gewerbe). */
  panelOption: boolean;
  /** The name to spawn the car with in the game ('' when unknown). */
  spawnName: string;
  costPrice: number;
  margin: number;
  weekPrice: number;
  catalogPrice: number | null;
  listPrice: number;
  /** Quota used up, no free showroom unit: a sale is a restock, listPrice includes restockShare. */
  restock: boolean;
  restockShare: number;
  businessPrice: number | null;
  note: string;
  imageUrl: string | null;
  inWeek: boolean;
  quota: number;
  quotaLeft: number;
  soldInWeek: number;
  /** Free units that can be sold. */
  units: ShowroomUnit[];
  /** Free units management keeps (not for sale): not sold, not counted as stock. */
  heldUnits: ShowroomUnit[];
}

export interface Sale {
  id: number;
  sellerId: number;
  sellerName: string;
  /** The seller's account was deleted by management. */
  sellerDeleted: boolean;
  carId: number;
  carName: string;
  showroomUnitId: number | null;
  customerId: number | null;
  customerName: string;
  phone: string;
  plate: string;
  note: string;
  salePrice: number;
  listPrice: number;
  costPrice: number;
  status: SaleStatus;
  approval: Approval;
  approvalReason: string;
  weekStart: string;
  fromQuota: boolean;
  restock: boolean;
  catalogOrder: boolean;
  /** A van ordered "mit Panel" (Nur Gewerbe). */
  panel: boolean;
  /** The car is a van: put on hold (Zurückgestellt) instead of reserved, ordered by management. */
  orderOnly: boolean;
  /** False for imported sales: their Rabatt is unknown and left out of the average Rabatt. */
  discountKnown: boolean;
  createdAt: string;
  payoutId: number | null;
  /** Deadline of a reservation; reservationExpired once it has passed while still reserved. */
  reservedUntil: string | null;
  reservationExpired: boolean;
  /** When the customer paid; null while unpaid and for older sales. A van's delivery date counts from it. */
  paidAt: string | null;
  /** Management only: who brought the car from the port to the dealership. */
  pickedUpBy?: number | null;
  pickedUpByName?: string | null;
  pickedUpAt?: string | null;
}

/** One line of a payout: Grundgehalt (`base`) for its KW, Provision or Bonus. */
export type PayoutKind = 'base' | 'provision' | 'bonus';

/** GET /api/provision. Everyone gets pool, eligible and myShare; the rest is management only. */
export interface Provision {
  pool: number;
  /** Provision rate of the running KW, tenths of a percent (management only). */
  rate?: number;
  eligible: number;
  myShare?: number;
  /** The KW (Monday) the due Grundgehalt was calculated for. */
  weekStart?: string;
  rates?: Record<Rank, number>;
  sellers?: {
    userId: number;
    name: string;
    iban: string;
    /** The member's account was deleted; their sales still count. */
    deleted: boolean;
    count: number;
    revenue: number;
    profit: number;
    share: number;
  }[];
  /** Everyone with a Grundgehalt due or a share in the pool. */
  members?: {
    userId: number;
    name: string;
    iban: string;
    rank: Rank;
    deleted: boolean;
    /** Mondays of the KW not paid yet. */
    dueWeeks: string[];
    base: number;
    provision: number;
  }[];
  history?: {
    id: number;
    weekStart: string;
    createdAt: string;
    pool: number;
    lines: { userId: number; name: string; kind: PayoutKind; weekStart: string; amount: number; note: string }[];
  }[];
}

/** POST /api/payouts */
export interface PayoutBody {
  weekStart: string;
  payPool: boolean;
  pool: number;
  lines: { userId: number; kind: PayoutKind; weekStart?: string; amount: number; note?: string }[];
}

/** A payout line on a member's profile. */
export interface ProfilePayout {
  weekStart: string;
  kind: PayoutKind;
  amount: number;
  note: string;
}

/** GET /api/customers: a customer with what they bought. Purchases are paid sales; open reservations count apart. */
export interface Customer {
  id: number;
  name: string;
  phone: string;
  note: string;
  createdAt: string;
  purchases: number;
  reserved: number;
  /** Van sales on hold (Zurückgestellt), not rejected. */
  onHold: number;
  revenue: number;
  profit: number;
  /** Average Rabatt in percent (one decimal) over purchases with a known Rabatt; null without any. */
  avgDiscount: number | null;
  lastPurchase: string | null;
  plates: string[];
  /** All sales, reservations included: 0 is a client without any purchase. */
  saleCount: number;
  /** Has a Merkliste entry (it is deleted with the client). */
  hasWish: boolean;
}
/** GET /api/customers/:id */
export interface CustomerDetail extends Customer {
  sales: Sale[];
  wish: Wish | null;
}

/**
 * One wished car with its own state. A removed car keeps its name and is never available. budget only on
 * Börse cars; callbackOn is YYYY-MM-DD (Berlin day); smsSentAt (ISO) is set while an SMS answer is awaited;
 * cancelReason is 'Keine Antwort' when the SMS rule cancelled it. due says why the client should be called now.
 */
export interface WishCar {
  id: number;
  name: string;
  category: Category;
  available: boolean;
  status: WishStatus;
  budget: number | null;
  callbackOn: string | null;
  cancelReason: string;
  smsSentAt: string | null;
  due: 'callback' | 'available' | null;
}

/** One logged contact about a car of an entry. */
export interface WishContact {
  id: number;
  carId: number;
  carName: string;
  userName: string;
  at: string;
  channel: ContactChannel;
  outcome: ContactOutcome;
}

/**
 * A Merkliste entry. Imported entries may have no cars (they count as open) and no seller. cars are in
 * position order, contacts newest first. open: a car is open or contacted (or there are none); due: any car is due.
 */
export interface Wish {
  id: number;
  customerId: number;
  customerName: string;
  phone: string;
  sellerId: number | null;
  sellerName: string | null;
  cars: WishCar[];
  contacts: WishContact[];
  note: string;
  createdAt: string;
  open: boolean;
  due: boolean;
}
/** GET /api/merkliste: entries with a due car first, then the longest waiting; mostWanted counts open cars. */
export interface WishList {
  entries: Wish[];
  mostWanted: { carId: number; name: string; count: number }[];
}

export interface Settings {
  catalogMarkup: number;
  salaryRates: Record<Rank, number>;
  /** The running KW's Provision rate (tenths of a percent) and the Monday it was set for (null: never changed, 25 %). */
  provisionRate: { rate: number; from: string | null };
}

/** GET /api/expenses: one Spesen entry. `paidBy` is null for the Firmenkasse; its `iban` only for management and the payer. */
export interface Expense {
  id: number;
  day: string;
  category: string;
  description: string;
  amount: number;
  paidBy: { id: number; name: string; iban?: string } | null;
  status: 'company' | 'open' | 'reimbursed' | 'rejected';
  note: string;
  rejectReason: string;
  reimbursedAt: string | null;
  createdBy: number;
  mine: boolean;
}

/** Who wrote something on the support board; an IT-Firma member shows as the firm (id null). */
export interface TicketAuthor {
  id: number | null;
  name: string;
  firm: boolean;
}

/** GET /api/support: one ticket on the board. */
export interface TicketSummary {
  id: number;
  type: TicketType;
  title: string;
  status: TicketStatus;
  priority: TicketPriority;
  author: TicketAuthor;
  createdAt: string;
  statusChangedAt: string;
  comments: number;
  mine: boolean;
}

export interface TicketComment {
  id: number;
  kind: 'comment' | 'status';
  body: string;
  createdAt: string;
  editedAt: string | null;
  author: TicketAuthor;
  mine: boolean;
}

/** GET /api/support/:id. */
export interface TicketDetail extends TicketSummary {
  body: string;
  rejectReason: string;
  thread: TicketComment[];
}

export interface SupportBoard {
  firmName: string;
  tickets: TicketSummary[];
}

/** GET /api/report?by=week|month (management): periods newest first. Mirrors `Report` in `src/domain/report.ts`. */
export interface ReportPeriod {
  /** Monday (week) or YYYY-MM (month). */
  key: string;
  label: string;
  start: string;
  end: string;
  running: boolean;
  revenue: number;
  cost: number;
  gross: number;
  /** Fractions (0.2 is 20 %). */
  grossPct: number;
  provision: number;
  base: number;
  bonus: number;
  baseEstimated: boolean;
  expenses: number;
  result: number;
  resultPct: number;
  cumulative: number;
  sales: number;
  bySeller: { name: string; count: number }[];
  expensesByCategory: Record<string, number>;
}
export interface ReportKpis {
  grossPerCar: number | null;
  avgSalesPerWeek: number | null;
  neededSalesPerWeek: number | null;
  tiedCapital: number;
  unitsInStock: number;
}
export interface Report {
  periods: ReportPeriod[];
  kpis: ReportKpis;
}
