import { createHash, randomBytes } from 'node:crypto';
import { Injectable, Logger, OnApplicationBootstrap, UnauthorizedException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, gt } from 'drizzle-orm';
import { Database } from '../db/database.js';
import { loginTokens, sessions, users } from '../db/schema.js';
import { MailService } from './mail.service.js';

export interface SessionUser {
  id: number;
  name: string;
  email: string;
  role: 'sales' | 'management';
}

const MINUTE = 60_000;
export const SESSION_MS = 14 * 24 * 60 * MINUTE;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

@Injectable()
export class AuthService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly mail: MailService,
  ) {}

  /** Creates the first management account from ADMIN_EMAIL. */
  async onApplicationBootstrap() {
    const email = process.env.ADMIN_EMAIL?.toLowerCase();
    if (!email) return;
    await this.db
      .insert(users)
      .values({ email, name: process.env.ADMIN_NAME ?? 'Leitung', role: 'management' })
      .onConflictDoNothing();
  }

  async sendLink(userId: number, email: string, invite: boolean) {
    const token = newToken();
    const now = Date.now();
    await this.db.insert(loginTokens).values({
      tokenHash: hash(token),
      userId,
      createdAt: now,
      expiresAt: now + (invite ? 72 * 60 : 15) * MINUTE,
    });
    // The token sits after '#', so it never reaches server or proxy logs.
    await this.mail.sendLoginLink(email, `${process.env.APP_URL}/#token=${token}`, invite);
  }

  /** Silent for unknown addresses, so nobody can probe who has an account. */
  async requestLink(email: string) {
    const [user] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.email, email.toLowerCase()), eq(users.active, true)));
    if (!user) return;
    const recent = await this.db
      .select()
      .from(loginTokens)
      .where(and(eq(loginTokens.userId, user.id), gt(loginTokens.createdAt, Date.now() - MINUTE)));
    if (recent.length) return;
    this.sendLink(user.id, user.email, false).catch((e) => this.logger.error(e));
  }

  async redeem(token: string): Promise<string> {
    // Delete and read in one statement, so a link works only once.
    const [row] = await this.db
      .delete(loginTokens)
      .where(and(eq(loginTokens.tokenHash, hash(token)), gt(loginTokens.expiresAt, Date.now())))
      .returning();
    if (!row) throw new UnauthorizedException('Link ungültig oder abgelaufen.');
    const session = newToken();
    await this.db
      .insert(sessions)
      .values({ tokenHash: hash(session), userId: row.userId, expiresAt: Date.now() + SESSION_MS });
    return session;
  }

  async userForSession(token: string | undefined): Promise<SessionUser | null> {
    if (!token) return null;
    const [row] = await this.db
      .select({ id: users.id, name: users.name, email: users.email, role: users.role })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(and(eq(sessions.tokenHash, hash(token)), gt(sessions.expiresAt, Date.now()), eq(users.active, true)));
    return row ?? null;
  }

  async logout(token: string | undefined) {
    if (token) await this.db.delete(sessions).where(eq(sessions.tokenHash, hash(token)));
  }
}
