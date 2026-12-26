import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { Database } from '../db/database.js';
import { users } from '../db/schema.js';

/** Creates the first management account from ADMIN_EMAIL. */
@Injectable()
export class AdminAccount implements OnApplicationBootstrap {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async onApplicationBootstrap() {
    const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    if (!email) return;
    await this.db
      .insert(users)
      .values({ email, name: process.env.ADMIN_NAME ?? 'Leitung', role: 'management' })
      .onConflictDoNothing();
  }
}
