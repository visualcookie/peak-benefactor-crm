import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import { Database, Tx } from './db/database.js';
import { settings } from './db/schema.js';
import { DEFAULT_CATALOG_MARKUP, DEFAULT_SALARY, RANKS, type Rank } from './domain/rules.js';

const CATALOG_MARKUP = 'catalogMarkup';
const REPORT_FROM = 'reportFrom';
/** KW 1/2027: where the Auswertung starts unless management moves it. */
export const DEFAULT_REPORT_FROM = '2027-01-04';
const salaryKey = (rank: Rank) => `salary.${rank}`;
/** The highest weekly salary a rate may be set to. */
export const SALARY_MAX = 1_000_000;

@Injectable()
export class SettingsService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Katalogaufschlag in tenths of a percent. */
  async catalogMarkup(): Promise<number> {
    const [row] = await this.db.select().from(settings).where(eq(settings.key, CATALOG_MARKUP));
    return row?.value ?? DEFAULT_CATALOG_MARKUP;
  }

  async setCatalogMarkup(value: number, db: Database | Tx = this.db): Promise<void> {
    await this.set(db, CATALOG_MARKUP, value);
  }

  /** The weekly Grundgehalt of every rank; the default for a rank nobody has changed. */
  async salaryRates(): Promise<Record<Rank, number>> {
    const rows = await this.db.select().from(settings);
    const stored = new Map(rows.map((r) => [r.key, r.value]));
    return Object.fromEntries(
      RANKS.map((rank) => [rank, stored.get(salaryKey(rank)) ?? DEFAULT_SALARY[rank]]),
    ) as Record<Rank, number>;
  }

  async setSalaryRate(rank: Rank, value: number, db: Database | Tx = this.db): Promise<void> {
    await this.set(db, salaryKey(rank), value);
  }

  /** The Monday the Auswertung starts at (YYYY-MM-DD); stored as the integer YYYYMMDD. */
  async reportFrom(): Promise<string> {
    const [row] = await this.db.select().from(settings).where(eq(settings.key, REPORT_FROM));
    if (!row) return DEFAULT_REPORT_FROM;
    const text = String(row.value);
    return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
  }

  async setReportFrom(day: string, db: Database | Tx = this.db): Promise<void> {
    await this.set(db, REPORT_FROM, Number(day.replaceAll('-', '')));
  }

  private async set(db: Database | Tx, key: string, value: number) {
    await db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } });
  }
}
