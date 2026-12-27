import { and, eq } from 'drizzle-orm';
import type { Database, Tx } from '../db/database.js';
import { users } from '../db/schema.js';

/** Why the wizard refuses Stammdaten without anyone who could finish it (the trial run and the import). */
export const NO_ACTIVE_MANAGEMENT =
  'Keine aktive Leitung in Stammdaten: mindestens ein Mitglied mit Rang „CEO“ oder „Leitung“ ohne „Letzter Tag“ wird gebraucht.';

/** Whether the imported staff has an active member of the Leitung: only one can finish the setup. */
export async function hasActiveManagement(db: Database | Tx): Promise<boolean> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, 'management'), eq(users.active, true)))
    .limit(1);
  return row !== undefined;
}
