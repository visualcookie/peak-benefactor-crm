import { Injectable } from '@nestjs/common';
import { AuthenticationRegistry, SessionCookieProvider, type SessionRecord } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq } from 'drizzle-orm';
import { Database } from '../db/database.js';
import { users } from '../db/schema.js';
import type { SessionUser } from './session-user.js';

/** Reads the session cookie. The user is loaded on every request, so a role change or a lock applies at once. */
@Injectable()
export class SessionAuth extends SessionCookieProvider<SessionUser> {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this);
  }

  /** null for a locked or unknown user ends the session. */
  async validate(session: SessionRecord): Promise<SessionUser | null> {
    const id = Number(session.userId);
    if (!Number.isSafeInteger(id)) return null;
    const [user] = await this.db
      .select({ id: users.id, name: users.name, email: users.email, role: users.role })
      .from(users)
      .where(and(eq(users.id, id), eq(users.active, true)));
    return user ?? null;
  }
}
