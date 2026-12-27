import { randomInt, timingSafeEqual } from 'node:crypto';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import { Database, type Tx } from '../db/database.js';
import { settings } from '../db/schema.js';
import { INSTALL_DONE } from './install-flag.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** A one-time code: 16 characters without look-alikes (I, O, 0, 1), shown as XXXX-XXXX-XXXX-XXXX. */
export function newInstallCode(): string {
  const chars = Array.from({ length: 16 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return chars.match(/.{4}/g)!.join('-');
}

/** Upper case, without spaces and dashes: what a person typed compares like the code shown. */
const normalize = (code: string) => code.toUpperCase().replace(/[\s-]/g, '');

/**
 * Whether the app is set up, and until then the code the install routes need. The code lives in memory only and is
 * logged at startup: a restart makes a new one.
 */
@Injectable()
export class InstallState implements OnApplicationBootstrap {
  /** False until the flag is read: fails closed. */
  done = false;
  code: string | null = null;

  constructor(@InjectDrizzle() private readonly db: Database) {}

  async onApplicationBootstrap() {
    const [row] = await this.db.select().from(settings).where(eq(settings.key, INSTALL_DONE));
    if (row) {
      this.done = true;
      return;
    }
    this.code = newInstallCode();
    new Logger('Einrichtung').warn(`Einrichtungscode: ${this.code} (öffne /einrichtung)`);
  }

  /** Timing-safe comparison with the current code; always false once set up. */
  matches(input: string | undefined): boolean {
    if (this.done || !this.code || typeof input !== 'string') return false;
    const given = Buffer.from(normalize(input));
    const expected = Buffer.from(normalize(this.code));
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  /** Saves the flag. Inside a transaction: call setDone() only after it has committed. */
  async saveDone(db: Database | Tx): Promise<void> {
    await db.insert(settings).values({ key: INSTALL_DONE, value: 1 }).onConflictDoNothing();
  }

  /** Opens the app and ends the install routes (in memory; the flag is saved by saveDone). */
  setDone(): void {
    this.done = true;
    this.code = null;
  }
}
