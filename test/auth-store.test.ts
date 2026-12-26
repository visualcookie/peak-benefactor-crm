// The package's store contract against our Drizzle store (dist/, built by `npm test`) on a temporary SQLite file
// with the real migrations.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { createClient } from '@libsql/client';
import { AuthenticationStorage } from '@nestjs/authentication';
import { authenticationStoreContract } from '@nestjs/authentication/testing';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { DrizzleAuthenticationStore } from '../dist/auth/drizzle-authentication.store.js';

const dir = mkdtempSync(join(tmpdir(), 'benefactor-store-'));
const client = createClient({ url: `file:${join(dir, 'store.db').replaceAll('\\', '/')}` });
const db = drizzle(client);
await migrate(db, { migrationsFolder: join(process.cwd(), 'drizzle') });

/** A cap of 3 pending links, so the suite can check it. */
class CappedStore extends DrizzleAuthenticationStore {
  protected override readonly maxPending = 3;
}

/** The store on empty tables, registered nowhere: the suite builds its own registry. */
async function emptyStore() {
  await db.run(sql`DELETE FROM sessions`);
  await db.run(sql`DELETE FROM magic_links`);
  const store = new CappedStore(db, new AuthenticationStorage());
  return { sessions: store, magicLinks: store };
}

describe('DrizzleAuthenticationStore (store contract)', () => {
  for (const c of authenticationStoreContract(emptyStore, {
    contracts: ['sessions', 'magicLinks'],
    concurrent: true,
    maxPending: 3,
  })) {
    test(c.name, c.run);
  }
});

after(() => {
  client.close();
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {}
});
