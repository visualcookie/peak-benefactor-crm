import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DrizzleModule } from '@nestjs/drizzle';
import { drizzle } from 'drizzle-orm/libsql';
import { ActivityService } from './activity/activity.service.js';
import { AdminController } from './admin.controller.js';
import { AuthController } from './auth/auth.controller.js';
import { AuthService } from './auth/auth.service.js';
import { AuthGuard } from './auth/guard.js';
import { MailService } from './auth/mail.service.js';
import { CatalogService } from './catalog.service.js';
import { ImagesController } from './images/images.controller.js';
import { CustomersController } from './customers/customers.controller.js';
import { CustomersService } from './customers/customers.service.js';
import { SalesController } from './sales.controller.js';
import { SalesService } from './sales.service.js';
import { SettingsService } from './settings.service.js';
import { UsersController } from './users/users.controller.js';
import { UsersService } from './users/users.service.js';
import { HealthController } from './health.controller.js';
import { WishesController } from './wishes/wishes.controller.js';
import { WishesService } from './wishes/wishes.service.js';

@Module({
  imports: [DrizzleModule.forRoot({ drizzle, connection: process.env.DATABASE_URL ?? 'file:./data/benefactor.db' })],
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
    AuthService,
    MailService,
    CatalogService,
    SalesService,
    SettingsService,
    CustomersService,
    WishesService,
    ActivityService,
    UsersService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
