import {
  AuthenticationStorage,
  type MagicLinkRecord,
  type MagicLinkStore,
  type SessionRecord,
  type SessionStore,
} from '@nestjs/authentication';
import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, lt, lte, or } from 'drizzle-orm';
import { Database } from '../db/database.js';
import { magicLinks, sessions } from '../db/schema.js';
import { SESSION_IDLE_PRUNE } from './session-lifetimes.js';

/**
 * Sessions and pending magic links of @nestjs/authentication in our SQLite database. Whatever decides that
 * something works once is one statement (conditional UPDATE, DELETE … RETURNING), as the store contract asks.
 * Checked by test/auth-store.test.ts with the package's contract suite.
 */
@Injectable()
export class DrizzleAuthenticationStore implements SessionStore, MagicLinkStore {
  /** Pending links kept at most: anyone can request them. */
  protected readonly maxPending: number = 10_000;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ sessions: this, magicLinks: this });
  }

  // Sessions

  async getSession(id: string): Promise<SessionRecord | undefined> {
    const [row] = await this.db.select().from(sessions).where(eq(sessions.id, id));
    return row && withoutNulls(row);
  }

  async createSession(record: SessionRecord): Promise<void> {
    await this.db.insert(sessions).values(record);
    // Past their absolute expiry, or idle well past the idle timeout (see SESSION_IDLE_PRUNE).
    const idleSince = new Date(record.createdAt.getTime() - SESSION_IDLE_PRUNE);
    await this.db
      .delete(sessions)
      .where(or(lte(sessions.expiresAt, record.createdAt), lte(sessions.lastActiveAt, idleSince)));
  }

  async touchSession(id: string, lastActiveAt: Date): Promise<void> {
    // Conditional: a session a sign-out deleted stays deleted.
    await this.db
      .update(sessions)
      .set({ lastActiveAt })
      .where(and(eq(sessions.id, id), lt(sessions.lastActiveAt, lastActiveAt)));
  }

  async deleteSession(id: string): Promise<boolean> {
    const deleted = await this.db.delete(sessions).where(eq(sessions.id, id)).returning({ id: sessions.id });
    return deleted.length > 0;
  }

  async listUserSessions(userId: string): Promise<SessionRecord[]> {
    const rows = await this.db.select().from(sessions).where(eq(sessions.userId, userId));
    return rows.map(withoutNulls);
  }

  async deleteUserSessions(userId: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.userId, userId));
  }

  // Magic links

  async saveMagicLink(record: MagicLinkRecord): Promise<void> {
    await this.db.insert(magicLinks).values(record);
    await this.db.delete(magicLinks).where(lte(magicLinks.expiresAt, record.createdAt));
    // Past the cap, the links that expire first go.
    const [cutoff] = await this.db
      .select({ expiresAt: magicLinks.expiresAt })
      .from(magicLinks)
      .orderBy(desc(magicLinks.expiresAt))
      .limit(1)
      .offset(this.maxPending);
    if (cutoff) await this.db.delete(magicLinks).where(lte(magicLinks.expiresAt, cutoff.expiresAt));
  }

  async consumeMagicLink(id: string): Promise<MagicLinkRecord | undefined> {
    // DELETE … RETURNING: of two requests with the same link, one gets the row.
    const [row] = await this.db.delete(magicLinks).where(eq(magicLinks.id, id)).returning();
    return row && withoutNulls(row);
  }
}

/** A row without its NULL columns: the package's records leave optional fields out. */
type WithoutNulls<T> = { [K in keyof T as null extends T[K] ? never : K]: T[K] } & {
  [K in keyof T as null extends T[K] ? K : never]?: Exclude<T[K], null>;
};

function withoutNulls<T extends object>(row: T): WithoutNulls<T> {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null)) as WithoutNulls<T>;
}
