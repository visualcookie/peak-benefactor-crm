// Runs the compiled picture import (dist/import/import-images.js) against a fake graphics app and a temporary database.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { after, before, test } from 'node:test';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';

const run = promisify(execFile);
const dir = mkdtempSync(join(tmpdir(), 'benefactor-images-import-'));
const url = `file:${join(dir, 'images.db').replaceAll('\\', '/')}`;
const imagesDir = join(dir, 'images');
const carsDir = join(imagesDir, 'cars');

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
let version = 0; // appended to the pictures, so a new run downloads different bytes
let server: Server;
let baseUrl = '';

const vehicles = [
  { name: '811', image: '/uploads/811.png' },
  { name: 'baller (old) ', image: '/uploads/baller.png' }, // matched by trimmed lower case
  { name: 'Ghost Car', image: '/uploads/ghost.png' }, // not in the CRM
  { name: 'Broken', image: '/uploads/missing.png' }, // 404
];

before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/api/vehicles') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(vehicles));
    } else if (req.url === '/uploads/811.png' || req.url === '/uploads/baller.png') {
      res.setHeader('content-type', 'image/png');
      res.end(Buffer.concat([PNG, Buffer.from([version, req.url.length])]));
    } else {
      res.statusCode = 404;
      res.end('not found');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const db = drizzle(url);
  await migrate(db, { migrationsFolder: join(process.cwd(), 'drizzle') });
  db.$client.close();
  const c = createClient({ url });
  for (const name of ['811', 'Baller (Old)', 'Broken', 'Lonely']) {
    await c.execute({
      sql: "insert into cars (name, maker, klass, category, cost_price, margin) values (?, 'Benefactor', 'SUV', 'core', 10000, 300)",
      args: [name],
    });
  }
  c.close();
});

after(async () => {
  await new Promise((resolve) => server?.close(resolve));
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {}
});

async function importImages(...args: string[]) {
  try {
    const { stdout } = await run(process.execPath, ['dist/import/import-images.js', ...args], {
      env: { ...process.env, DATABASE_URL: url, IMAGES_DIR: imagesDir },
    });
    return { code: 0, out: stdout };
  } catch (e: any) {
    return { code: e.code as number, out: `${e.stdout}${e.stderr}` };
  }
}

async function imagesInDb() {
  const c = createClient({ url });
  const { rows } = await c.execute('select name, image from cars order by name');
  c.close();
  return Object.fromEntries(rows.map((r) => [r.name, r.image]));
}

test('copies the pictures of matching cars and lists the rest', async () => {
  const r = await importImages(baseUrl);
  assert.equal(r.code, 1, r.out); // the 404 picture is an error
  assert.match(r.out, /Kopiert: 2/);
  assert.match(r.out, /Übersprungen \(hat schon ein Bild\): 0/);
  assert.match(r.out, /Ohne Treffer in der App: Ghost Car/);
  assert.match(r.out, /Ohne Treffer im Grafik-Tool: Lonely/);
  assert.match(r.out, /Fehler: Broken: .*404/);
  const images = await imagesInDb();
  assert.match(String(images['811']), /^\d+-[0-9a-f]{10}\.png$/);
  assert.match(String(images['Baller (Old)']), /^\d+-[0-9a-f]{10}\.png$/);
  assert.equal(images.Broken, null);
  assert.equal(images.Lonely, null);
  assert.deepEqual(readdirSync(carsDir).sort(), [images['811'], images['Baller (Old)']].sort());
});

test('a second run skips cars that have a picture', async () => {
  const before = await imagesInDb();
  version = 1;
  const r = await importImages(baseUrl);
  assert.match(r.out, /Kopiert: 0/);
  assert.match(r.out, /Übersprungen \(hat schon ein Bild\): 2/);
  assert.deepEqual(await imagesInDb(), before);
});

test('--overwrite copies again and removes the old files', async () => {
  const old = await imagesInDb();
  version = 2;
  const r = await importImages(`${baseUrl}/`, '--overwrite');
  assert.match(r.out, /Kopiert: 2/);
  const now = await imagesInDb();
  assert.notEqual(now['811'], old['811']);
  assert.notEqual(now['Baller (Old)'], old['Baller (Old)']);
  assert.equal(existsSync(join(carsDir, String(old['811']))), false);
  assert.deepEqual(readdirSync(carsDir).sort(), [now['811'], now['Baller (Old)']].sort());
});

test('without a URL it explains the call', async () => {
  const r = await importImages();
  assert.equal(r.code, 2);
  assert.match(r.out, /npm run import:images -- <URL des Grafik-Tools>/);
});
