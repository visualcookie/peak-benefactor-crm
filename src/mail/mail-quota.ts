import { Injectable, Logger } from '@nestjs/common';

/**
 * A cap on the mails the app sends per day (UTC), below the provider's quota (Resend free: 100 a day), so abuse of the
 * login form can never use it up entirely. MAIL_DAILY_LIMIT, default 80. In memory: one container; a restart
 * starts the count again.
 */
@Injectable()
export class MailQuota {
  private readonly logger = new Logger(MailQuota.name);
  private readonly limit = dailyLimit(process.env.MAIL_DAILY_LIMIT);
  private day = '';
  private sent = 0;

  /** Whether one more mail may go out today; counts it if so. */
  take(what: string): boolean {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      this.sent = 0;
    }
    if (this.sent >= this.limit) {
      this.logger.error(`Daily mail limit (${this.limit}, MAIL_DAILY_LIMIT) reached: ${what} not sent.`);
      return false;
    }
    this.sent += 1;
    return true;
  }
}

function dailyLimit(raw: string | undefined): number {
  if (!raw) return 80;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`MAIL_DAILY_LIMIT must be a whole number (got "${raw}")`);
  return n;
}
