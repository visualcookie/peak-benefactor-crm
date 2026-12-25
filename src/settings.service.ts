import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import { Database } from './db/database.js';
import { settings } from './db/schema.js';
import { DEFAULT_CATALOG_MARKUP } from './domain/rules.js';

const CATALOG_MARKUP = 'catalogMarkup';

@Injectable()
export class SettingsService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Katalogaufschlag in tenths of a percent. */
  async catalogMarkup(): Promise<number> {
    const [row] = await this.db.select().from(settings).where(eq(settings.key, CATALOG_MARKUP));
    return row?.value ?? DEFAULT_CATALOG_MARKUP;
  }

  async setCatalogMarkup(value: number): Promise<void> {
    await this.db
      .insert(settings)
      .values({ key: CATALOG_MARKUP, value })
      .onConflictDoUpdate({ target: settings.key, set: { value } });
  }
}
