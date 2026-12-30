import { AuthenticationModule } from '@nestjs/authentication';
import { type ExecutionContext, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DrizzleModule } from '@nestjs/drizzle';
import { MailModule } from '@nestjs/mail';
import { hours, minutes, normalizeIp, ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { drizzle } from 'drizzle-orm/libsql';
import { ActivityModule } from './activity/activity.module.js';
import { AdminController } from './admin.controller.js';
import { accountEmail } from './auth/account-email.js';
import { AuthController } from './auth/auth.controller.js';
import { DrizzleAuthenticationStore } from './auth/drizzle-authentication.store.js';
import { MagicLinkMailer } from './auth/magic-link.mailer.js';
import { SessionAuth } from './auth/session-auth.provider.js';
import { SESSION_ABSOLUTE_TTL, SESSION_IDLE_TTL } from './auth/session-lifetimes.js';
import { CatalogService } from './catalog.service.js';
import { CustomersController } from './customers/customers.controller.js';
import { CustomersService } from './customers/customers.service.js';
import { DocumentsModule } from './documents/documents.module.js';
import { ExpensesModule } from './expenses/expenses.module.js';
import { HealthController } from './health.controller.js';
import { ImagesController } from './images/images.controller.js';
import { InstallModule } from './install/install.module.js';
import { mailOptions } from './mail/mail.config.js';
import { MailCheck } from './mail/mail-check.js';
import { MailQuotaModule } from './mail/mail-quota.module.js';
import { PayoutsModule } from './payouts/payouts.module.js';
import { ReportModule } from './report/report.module.js';
import { SalesController } from './sales.controller.js';
import { SalesService } from './sales.service.js';
import { SettingsService } from './settings.service.js';
import { SupportModule } from './support/support.module.js';
import { UsersController } from './users/users.controller.js';
import { UsersService } from './users/users.service.js';
import { WishesController } from './wishes/wishes.controller.js';
import { WishesService } from './wishes/wishes.service.js';

const noEmail = (context: ExecutionContext) => !accountEmail(context.switchToHttp().getRequest());

@Module({
  imports: [
    DrizzleModule.forRoot({
      drizzle,
      // While another process holds the write lock (an import, a backup), wait up to 5 s (milliseconds) instead of
      // failing at once. The driver waits synchronously, so the whole API waits with it.
      connection: { url: process.env.DATABASE_URL ?? 'file:./data/benefactor.db', timeout: 5000 },
    }),
    // In memory: one container. Its guard is global in this (the root) module, so it runs before sign-in checks.
    ThrottlerModule.forRoot({
      errorMessage: 'Zu viele Anfragen. Bitte warte einen Moment und versuche es dann erneut.',
      throttlers: [
        // Per IP address, on every API route.
        { name: 'default', ttl: minutes(1), limit: 300 },
        // Per address alone, from any IP, wherever the request body names an account: nobody can flood an inbox
        // (or use up the mail quota) from many IPs. The guard checks the throttlers by ttl, so a request 'default'
        // or 'account' refuses does not count here.
        { name: 'addressHour', ttl: hours(1), limit: 5, skipIf: noEmail, getTracker: accountEmail },
        { name: 'addressDay', ttl: hours(24), limit: 10, skipIf: noEmail, getTracker: accountEmail },
        // Per email and IP address, wherever the request body names an account (the login link: 3 per 15 min).
        {
          name: 'account',
          ttl: minutes(15),
          limit: 5,
          skipIf: noEmail,
          getTracker: (req) => `${accountEmail(req)}|${normalizeIp(req.ip)}`,
        },
      ],
    }),
    AuthenticationModule.forRootAsync({
      useFactory: () => {
        const appUrl = new URL(process.env.APP_URL ?? 'http://localhost:5173');
        // Plain HTTP (development on another host than localhost): cookies without Secure, named sid.
        const cookie = { secure: appUrl.protocol === 'https:' };
        return {
          session: {
            absoluteTtl: SESSION_ABSOLUTE_TTL,
            idleTtl: SESSION_IDLE_TTL,
            cookie,
            trustedOrigins: [appUrl.origin],
          },
          magicLink: { url: `${appUrl.origin}/anmelden`, ttl: '15m', cookie },
        };
      },
    }),
    MailModule.forRootAsync({ useFactory: () => mailOptions() }),
    MailQuotaModule,
    ActivityModule,
    InstallModule,
    // After AuthenticationModule: its global guard (the approval gate) runs after sign-in, with the user.
    DocumentsModule,
    ExpensesModule,
    PayoutsModule,
    ReportModule,
    SupportModule,
  ],
  controllers: [
    AuthController,
    SalesController,
    AdminController,
    ImagesController,
    CustomersController,
    WishesController,
    UsersController,
    HealthController,
  ],
  providers: [
    SessionAuth,
    MagicLinkMailer,
    DrizzleAuthenticationStore,
    MailCheck,
    CatalogService,
    SalesService,
    SettingsService,
    CustomersService,
    WishesService,
    UsersService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule {}
