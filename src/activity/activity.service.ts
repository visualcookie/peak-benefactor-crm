import { Injectable } from '@nestjs/common';
import { Database, Tx } from '../db/database.js';
import { activities } from '../db/schema.js';
import { activityArea } from '../domain/rules.js';

@Injectable()
export class ActivityService {
  /** Writes one line of the activity log. Pass the transaction when the action runs in one. */
  async log(db: Database | Tx, userId: number, kind: string, text: string, link: string | null = null): Promise<void> {
    await db
      .insert(activities)
      .values({ userId, at: new Date().toISOString(), kind, area: activityArea(kind), text, link });
  }
}
