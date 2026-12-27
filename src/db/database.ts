import type { BatchItem } from 'drizzle-orm/batch';
import { LibSQLDatabase } from 'drizzle-orm/libsql';

export type Database = LibSQLDatabase;

/** A database transaction. */
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * Runs the statements atomically: as one batch on the database, or one after the other inside a transaction (passed
 * as a Database, e.g. by the install wizard's import), which has no batch() but is atomic itself.
 */
export async function runAtomically(db: Database, statements: BatchItem<'sqlite'>[]): Promise<void> {
  if (!statements.length) return;
  if (typeof (db as Partial<Database>).batch === 'function') {
    await db.batch(statements as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
    return;
  }
  for (const statement of statements) await statement;
}
