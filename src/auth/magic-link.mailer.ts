import { Injectable, Logger } from '@nestjs/common';
import {
  AuthenticationRegistry,
  type MagicLink,
  type MagicLinkAccount,
  MagicLinkHandler,
} from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { type Mailable, Mailer } from '@nestjs/mail';
import { and, eq } from 'drizzle-orm';
import { Database } from '../db/database.js';
import { users } from '../db/schema.js';
import { MailQuota } from '../mail/mail-quota.js';

@Injectable()
export class LoginLinkMail implements Mailable<MagicLink> {
  render({ url }: MagicLink) {
    return { subject: 'Dein Anmeldelink', template: 'login-link', context: { url } };
  }
}

/** Login links: only for existing, unlocked accounts. Nobody gets an account from a link. */
@Injectable()
export class MagicLinkMailer extends MagicLinkHandler {
  private readonly logger = new Logger(MagicLinkMailer.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly mailer: Mailer,
    private readonly quota: MailQuota,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerHandler('magicLink', this);
  }

  /**
   * Mails only addresses with an active account (the package would mail any address). Not awaited: the request
   * answers as fast for unknown addresses as for known ones, so the timing reveals nothing. Past the daily mail
   * cap (MailQuota) nothing is sent either, with the same answer.
   */
  send(link: MagicLink) {
    this.account(link.email)
      .then(async (account) => {
        if (account && this.quota.take('login mail')) {
          await this.mailer.send(LoginLinkMail, { to: account.email, data: link });
        }
      })
      .catch((e: Error) => this.logger.error(`Login mail failed: ${e.message}`));
  }

  /** Runs when the link is used: a lock in the meantime refuses it. */
  resolveUser(email: string) {
    return this.account(email);
  }

  private async account(email: string): Promise<MagicLinkAccount | null> {
    const [user] = await this.db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(and(eq(users.email, email), eq(users.active, true)));
    return user ? { id: String(user.id), email: user.email } : null;
  }
}
