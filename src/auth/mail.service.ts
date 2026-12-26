import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import nodemailer from 'nodemailer';

const transport = () => {
  const port = Number(process.env.SMTP_PORT ?? 587);
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    // 465 is TLS from the start; 587 upgrades with STARTTLS.
    secure: port === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
};

@Injectable()
export class MailService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MailService.name);

  /** At startup: log whether the SMTP login works, so a wrong password shows in the logs, not at the first sign-in. */
  onApplicationBootstrap() {
    if (!process.env.SMTP_HOST) return;
    if (!process.env.MAIL_FROM) this.logger.warn('MAIL_FROM is not set: mails may be refused.');
    transport()
      .verify()
      .then(() => this.logger.log(`SMTP ready (${process.env.SMTP_HOST})`))
      .catch((e: Error) => this.logger.error(`SMTP check failed (${process.env.SMTP_HOST}): ${e.message}`));
  }

  async sendLoginLink(to: string, link: string, invite: boolean): Promise<void> {
    if (!process.env.SMTP_HOST) {
      // Never print login links in production logs.
      if (process.env.NODE_ENV === 'production') throw new Error('SMTP_HOST is not set');
      this.logger.warn(`No SMTP configured. Login link for ${to}: ${link}`);
      return;
    }
    await transport().sendMail({
      from: process.env.MAIL_FROM,
      to,
      subject: invite ? 'Einladung zum Benefactor CRM' : 'Dein Anmeldelink',
      text: `${invite ? 'Du wurdest zum Benefactor CRM eingeladen.' : 'Hier ist dein Anmeldelink.'}\n\n${link}\n\nDer Link ist einmal gültig.`,
    });
  }
}
