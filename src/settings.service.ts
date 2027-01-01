import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq, like } from 'drizzle-orm';
import { Database, Tx } from './db/database.js';
import { settings } from './db/schema.js';
import { DEFAULT_CATALOG_MARKUP, DEFAULT_SALARY, type ProvisionRates, RANKS, type Rank } from './domain/rules.js';

const CATALOG_MARKUP = 'catalogMarkup';
const salaryKey = (rank: Rank) => `salary.${rank}`;
/** A Provision rate change holds from its KW: `provision.<Monday>`. */
const PROVISION_PREFIX = 'provision.';
/** The highest Provision rate, in tenths of a percent (100 %). */
export const PROVISION_RATE_MAX = 1000;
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

  /** Every Provision rate change, oldest KW first. */
  async provisionRates(): Promise<ProvisionRates> {
    const rows = await this.db
      .select()
      .from(settings)
      .where(like(settings.key, `${PROVISION_PREFIX}%`));
    return rows
      .map((r) => ({ weekStart: r.key.slice(PROVISION_PREFIX.length), rate: r.value }))
      .sort((a, b) => a.weekStart.localeCompare(b.weekStart));
  }

  /** The rate from the KW starting `week` on; a second change in the same KW replaces the first. */
  async setProvisionRate(week: string, rate: number, db: Database | Tx = this.db): Promise<void> {
    await this.set(db, `${PROVISION_PREFIX}${week}`, rate);
  }

  private async set(db: Database | Tx, key: string, value: number) {
    await db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } });
  }
}
