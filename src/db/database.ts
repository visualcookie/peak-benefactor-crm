import { LibSQLDatabase } from 'drizzle-orm/libsql';

export type Database = LibSQLDatabase;

/** A database transaction. */
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
