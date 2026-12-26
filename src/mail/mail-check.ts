import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { MailTransport, SmtpTransport } from '@nestjs/mail';

/** At startup: log whether the SMTP login works, so a wrong password shows in the logs, not at the first sign-in. */
@Injectable()
export class MailCheck implements OnApplicationBootstrap {
  private readonly logger = new Logger('Mail');

  constructor(private readonly transport: MailTransport) {}

  onApplicationBootstrap() {
    const host = process.env.SMTP_HOST;
    if (!(this.transport instanceof SmtpTransport)) {
      if (!host) this.logger.warn('No SMTP configured (SMTP_HOST): mails, login links included, go to the log.');
      return;
    }
    if (!process.env.MAIL_FROM) this.logger.warn('MAIL_FROM is not set: mails may be refused.');
    this.transport
      .verify()
      .then(() => this.logger.log(`SMTP ready (${host})`))
      .catch((e: Error) => this.logger.error(`SMTP check failed (${host}): ${e.message}`));
  }
}
