import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { isApprovalRequired } from './documents.ts';
import { INSTALL_PATH, isInstallRequired } from './install.ts';
import { type LoadState, loadError, view } from './loadState.ts';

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

// A global version number: refresh() makes every mounted useApi() load again.
let version = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Reload all data on screen, e.g. after a change. */
export function refresh() {
  version += 1;
  for (const l of listeners) l();
}

/**
 * Loads `/api/<path>`; null loads nothing. Reloads on refresh().
 * data and error belong to the current path: after a path change they are undefined / '' and loading is true until
 * the new path has loaded. A reload of the same path keeps the last data (no loading flash); a failed reload keeps it
 * too and sets error. errorStatus / errorCode: the ApiError's HTTP status and code (e.g. 404 for not found).
 */
export function useApi<T>(path: string | null) {
  const v = useSyncExternalStore(subscribe, () => version);
  const [state, setState] = useState<LoadState<T>>();
  const [own, setOwn] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: v (refresh()) and own (reload) only trigger a new load
  useEffect(() => {
    if (path === null) return;
    let current = true;
    api<T>(path).then(
      (data) => {
        if (current) setState({ path, data });
      },
      (e: unknown) => {
        if (current) setState((s) => ({ path, data: s?.path === path ? s.data : undefined, error: loadError(e) }));
      },
    );
    return () => {
      current = false;
    };
  }, [path, v, own]);

  const reload = useCallback(() => setOwn((n) => n + 1), []);
  return { ...view(state, path), reload };
}

export type Role = 'sales' | 'management';
export type Category = 'core' | 'upscale' | 'top' | 'none' | 'special' | 'exchange';
export type { Tuning } from '../../../src/domain/rules.ts';

import type { Tuning } from '../../../src/domain/rules.ts';

export type { SaleStatus } from '../../../src/domain/rules.ts';

import type { SaleStatus } from '../../../src/domain/rules.ts';

export type { WishStatus } from '../../../src/domain/rules.ts';

import type { WishStatus } from '../../../src/domain/rules.ts';

export type { SaleTo } from '../../../src/domain/rules.ts';

import type { SaleTo } from '../../../src/domain/rules.ts';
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
}

export type { ActivityArea } from '../../../src/domain/rules.ts';

import type { ActivityArea } from '../../../src/domain/rules.ts';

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
  user: { id: number; name: string; email: string; role: Role; active: boolean; phone: string; iban: string };
  figures: { week: Figures; total: Figures };
  activities: Activity[];
  /** Document approvals, newest first; current while the document is still at that version. */
  approvals: ProfileApproval[];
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
  units: ShowroomUnit[];
}

export interface Sale {
  id: number;
  sellerId: number;
  sellerName: string;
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

export interface Provision {
  pool: number;
  eligible: number;
  myShare?: number;
  sellers?: {
    userId: number;
    name: string;
    iban: string;
    count: number;
    revenue: number;
    profit: number;
    share: number;
  }[];
  history?: {
    id: number;
    createdAt: string;
    createdBy: number;
    pool: number;
    shares: { name: string; amount: number }[];
  }[];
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

export type { ContactChannel, ContactOutcome } from '../../../src/domain/rules.ts';

import type { ContactChannel, ContactOutcome } from '../../../src/domain/rules.ts';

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
}
