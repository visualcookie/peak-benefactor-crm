// Test databases that skip the install wizard: migrated, with one management member and the install flag set.
import { join } from 'node:path';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';

/** Migrates `dbUrl` (drizzle/), adds the management member and marks the app as set up, then closes the client. */
export async function seedInstalled(dbUrl: string, admin: { email: string; name: string }): Promise<void> {
  const client = createClient({ url: dbUrl });
  try {
    await migrate(drizzle(client), { migrationsFolder: join(process.cwd(), 'drizzle') });
    await client.execute({
      sql: "INSERT INTO users (email, name, role, rank) VALUES (?, ?, 'management', 'leitung')",
      args: [admin.email.toLowerCase(), admin.name],
    });
    await client.execute("INSERT INTO settings (key, value) VALUES ('installDone', 1) ON CONFLICT DO NOTHING");
  } finally {
    client.close();
  }
}
