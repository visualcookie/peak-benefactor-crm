import { Controller, Get } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import { Public } from '@nestjs/authentication';
import { Database } from './db/database.js';

/** For Docker and Dokploy: the app answers and its database is readable. No data, no session needed. */
@Controller('api/health')
export class HealthController {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  @Public()
  @Get()
  async health() {
    await this.db.run(sql`select 1`);
    return { ok: true };
  }
}
