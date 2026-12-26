import { join } from 'node:path';
import {
  FileTemplateEngine,
  LogMailTransport,
  type MailModuleOptions,
  type MailTransport,
  SmtpTransport,
} from '@nestjs/mail';

/**
 * SMTP from SMTP_HOST/PORT/USER/PASS (465 is TLS from the start, 587 upgrades with STARTTLS; Resend: see
 * docs/deploy.md). Without SMTP_HOST, mails go to the log outside production; production refuses to start.
 */
export function mailTransport(env: NodeJS.ProcessEnv = process.env): MailTransport {
  if (!env.SMTP_HOST) {
    // The log would show login links: never in production.
    if (env.NODE_ENV === 'production') throw new Error('SMTP_HOST is not set (see docs/deploy.md)');
    return new LogMailTransport();
  }
  return new SmtpTransport({
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT || 587),
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS ?? '' } : undefined,
  });
}

export function mailOptions(env: NodeJS.ProcessEnv = process.env): MailModuleOptions {
  return {
    transport: mailTransport(env),
    // Copied to dist/mail/templates by scripts/copy-templates.mjs.
    templates: new FileTemplateEngine({ dir: join(import.meta.dirname, 'templates'), layout: 'layout' }),
    // Without MAIL_FROM the SMTP server will likely refuse the mail; MailCheck warns at startup.
    from: env.MAIL_FROM || 'Benefactor CRM <noreply@benefactor.invalid>',
  };
}
