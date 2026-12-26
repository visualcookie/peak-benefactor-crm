import { Injectable } from '@nestjs/common';
import { Database, Tx } from '../db/database.js';
import { activities } from '../db/schema.js';
import { activityArea } from '../domain/rules.js';

@Injectable()
export class ActivityService {
  /** Writes one line of the activity log. Pass the transaction when the action runs in one. */
  async log(db: Database | Tx, userId: number, kind: string, text: string, link: string | null = null): Promise<void> {
    await this.entry(db, userId, kind, text, link);
  }

  /** The insert of one log line, not yet run: for a db.batch(), so the line is written with the action. */
  entry(db: Database | Tx, userId: number, kind: string, text: string, link: string | null = null) {
    return db
      .insert(activities)
      .values({ userId, at: new Date().toISOString(), kind, area: activityArea(kind), text, link });
  }
}
