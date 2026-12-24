import { Injectable, Logger } from '@nestjs/common';
import nodemailer from 'nodemailer';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  async sendLoginLink(to: string, link: string, invite: boolean): Promise<void> {
    if (!process.env.SMTP_HOST) {
      // Never print login links in production logs.
      if (process.env.NODE_ENV === 'production') throw new Error('SMTP_HOST is not set');
      this.logger.warn(`No SMTP configured. Login link for ${to}: ${link}`);
      return;
    }
    const port = Number(process.env.SMTP_PORT ?? 587);
    const transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
    await transport.sendMail({
      from: process.env.MAIL_FROM,
      to,
      subject: invite ? 'Einladung zum Benefactor CRM' : 'Dein Anmeldelink',
      text: `${invite ? 'Du wurdest zum Benefactor CRM eingeladen.' : 'Hier ist dein Anmeldelink.'}\n\n${link}\n\nDer Link ist einmal gültig.`,
    });
  }
}
