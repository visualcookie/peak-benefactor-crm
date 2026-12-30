/** Router helpers: search values stay plain text; each route converts what it needs. No browser globals. */

export function parseSearch(search: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(search));
}

export function stringifySearch(search: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** A path inside the app (never another site, never the sign-in page itself); otherwise the start page. */
export function safeRedirect(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/')) return '/';
  if (value.startsWith('//') || value.startsWith('/\\') || value.startsWith('/anmelden')) return '/';
  // Control characters and spaces: browsers drop some of them, so "/\t/evil" could become "//evil".
  if ([...value].some((c) => c.charCodeAt(0) <= 0x20)) return '/';
  return value;
}

export type SellFilter = 'alle' | 'woche' | 'lager' | 'boerse' | 'anfrage';
export const SELL_FILTERS: SellFilter[] = ['alle', 'woche', 'lager', 'boerse', 'anfrage'];

const positiveInt = (value: unknown): number | undefined => {
  const n = Number(value);
  return typeof value !== 'object' && Number.isInteger(n) && n > 0 ? n : undefined;
};

const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

/** Keys without a valid value are left out. */
const clean = <T extends object>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

export function sellSearch(raw: Record<string, unknown>): { filter?: SellFilter; q?: string; stueck?: number } {
  const filter = SELL_FILTERS.find((f) => f === raw.filter);
  return clean({ filter, q: text(raw.q), stueck: positiveInt(raw.stueck) });
}

/** Fahrzeuge: the group in German in the address (`?gruppe=van`), mapped to the display group. */
export const CARS_GROUPS = { sortiment: 'sortiment', van: 'van', sondermodell: 'special', boerse: 'exchange' } as const;
export type CarsGroupSlug = keyof typeof CARS_GROUPS;

export function carsSearch(raw: Record<string, unknown>): { gruppe?: CarsGroupSlug; q?: string } {
  const gruppe = (Object.keys(CARS_GROUPS) as CarsGroupSlug[]).find((g) => g === raw.gruppe);
  return clean({ gruppe, q: text(raw.q) });
}

export function customersSearch(raw: Record<string, unknown>): { kunde?: number } {
  return clean({ kunde: positiveInt(raw.kunde) });
}

/** `token` stays in the address until the login page has used it (it reads it from the address itself). */
export function loginSearch(raw: Record<string, unknown>): { redirect?: string; token?: string } {
  return clean({ redirect: text(raw.redirect), token: text(raw.token) });
}

/** /support?ticket=<id> opens that ticket. */
export function supportSearch(raw: Record<string, unknown>): { ticket?: string } {
  return clean({ ticket: text(raw.ticket) });
}

/** Spesen filters: KW (the Monday, YYYY-MM-DD), Monat (YYYY-MM), Kategorie, Person (member id or "firma"), Status. */
export function expensesSearch(raw: Record<string, unknown>): {
  kw?: string;
  monat?: string;
  kategorie?: string;
  person?: string;
  status?: string;
} {
  return clean({
    kw: text(raw.kw),
    monat: text(raw.monat),
    kategorie: text(raw.kategorie),
    person: text(raw.person),
    status: text(raw.status),
  });
}

/** Auswertung: `by` is "kw" (default) or "monat"; `range` the number of KW shown ("4", "12" default, "26", "alle"). */
export function reportSearch(raw: Record<string, unknown>): { by?: string; range?: string } {
  const by = text(raw.by);
  const range = text(raw.range);
  return clean({
    by: by === 'monat' ? by : undefined,
    range: range === '4' || range === '26' || range === 'alle' ? range : undefined,
  });
}
