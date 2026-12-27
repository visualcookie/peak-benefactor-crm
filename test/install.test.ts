// The install wizard's state, gate and code, against the compiled app (dist/) on a fresh, empty database.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { promisify } from 'node:util';
import { createClient } from '@libsql/client';
import { getDrizzleToken } from '@nestjs/drizzle';
import { InMemoryMailTransport } from '@nestjs/mail';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';

const mailbox = new InMemoryMailTransport();
const APP_URL = 'http://localhost:5173';
const dir = mkdtempSync(join(tmpdir(), 'benefactor-install-'));
const fileUrl = (path: string) => `file:${path.replaceAll('\\', '/')}`;

let app: any;
let base = '';
let InstallState: any;
let newInstallCode: () => string;
let ipNo = 0;

async function call(method: string, path: string, headers: Record<string, string> = {}, body?: string | Buffer) {
  const res = await fetch(base + path, {
    method,
    body,
    headers: { origin: APP_URL, 'x-forwarded-for': `10.1.0.${++ipNo}`, ...headers },
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined };
}

before(async () => {
  Object.assign(process.env, {
    APP_URL,
    DATABASE_URL: fileUrl(join(dir, 'test.db')),
    SMTP_HOST: '',
    NODE_ENV: 'test',
    IMAGES_DIR: join(dir, 'images'),
    INSTALL_DIR: join(dir, 'install'),
    TRUST_PROXY: '1',
    MAIL_DAILY_LIMIT: '100000',
  });
  await import('reflect-metadata');
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../dist/app.module.js');
  const { configureApp } = await import('../dist/setup.js');
  ({ InstallState, newInstallCode } = await import('../dist/install/install-state.service.js'));
  app = await NestFactory.create(AppModule, { logger: false });
  await configureApp(app, APP_URL);
  const { MailTransport } = await import('@nestjs/mail');
  app.get(MailTransport).send = (message: any) => mailbox.send(message);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app?.close();
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {}
});

test('before install every app route answers 503 install_required', async () => {
  for (const [method, path] of [
    ['GET', '/api/auth/me'],
    ['GET', '/api/cars'],
    ['POST', '/api/auth/magic-link'],
  ]) {
    const res = await call(method, path);
    assert.equal(res.status, 503, `${method} ${path}`);
    assert.equal(res.body.code, 'install_required', `${method} ${path}`);
  }
  assert.equal((await call('GET', '/api/health')).status, 200);
  const state = await call('GET', '/api/install');
  assert.equal(state.status, 200);
  assert.deepEqual(state.body, { done: false });
});

test('install routes need the code', async () => {
  const code: string = app.get(InstallState).code;
  assert.ok(code);
  for (const headers of [{}, { 'x-install-code': 'AAAA-AAAA-AAAA-AAAA' }]) {
    const res = await call('POST', '/api/install/code', headers);
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'install_code_invalid');
  }
  assert.equal((await call('POST', '/api/install/code', { 'x-install-code': code })).status, 204);
  const typed = code.toLowerCase().replaceAll('-', ' ');
  assert.equal((await call('POST', '/api/install/code', { 'x-install-code': typed })).status, 204);
});

test('the code is 16 characters from the alphabet', () => {
  const a = newInstallCode();
  const b = newInstallCode();
  assert.match(a, /^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/);
  assert.match(b, /^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/);
  assert.notEqual(a, b);
});

test('a database with users counts as installed', async () => {
  // drizzle/ as it was before install_done: the migrations folder and a journal that end before it (later
  // migrations are left out too, or the migrator would count install_done as older than the last one applied).
  const beforeInstallDone = join(dir, 'drizzle-before-install-done');
  const journalOf = (folder: string) => JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8'));
  const entries: { idx: number; tag: string }[] = journalOf(join(process.cwd(), 'drizzle')).entries;
  const cut = entries.find((e) => e.tag.endsWith('_install_done'))!.idx;
  const later = new Set(entries.filter((e) => e.idx >= cut).map((e) => e.tag));
  cpSync(join(process.cwd(), 'drizzle'), beforeInstallDone, {
    recursive: true,
    filter: (src) => ![...later].some((tag) => new RegExp(`[\\\\/]${tag}\\.sql$`).test(src)),
  });
  const journalPath = join(beforeInstallDone, 'meta', '_journal.json');
  const journal = journalOf(beforeInstallDone);
  journal.entries = journal.entries.filter((e: { idx: number }) => e.idx < cut);
  writeFileSync(journalPath, JSON.stringify(journal));

  const client = createClient({ url: fileUrl(join(dir, 'existing.db')) });
  try {
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: beforeInstallDone });
    await client.execute("INSERT INTO users (email, name, role) VALUES ('chef@example.test', 'Chef', 'management')");
    await migrate(db, { migrationsFolder: join(process.cwd(), 'drizzle') });
    const { rows } = await client.execute("SELECT value FROM settings WHERE key = 'installDone'");
    assert.deepEqual(
      rows.map((r) => Number(r.value)),
      [1],
    );
  } finally {
    client.close();
  }
});

const withCode = () => ({ 'x-install-code': app.get(InstallState).code as string });
const json = (extra: Record<string, string> = {}) => ({ ...withCode(), 'content-type': 'application/json', ...extra });

test('test mail goes out', async () => {
  const sent = await call('POST', '/api/install/test-mail', json(), JSON.stringify({ to: 'x@example.test' }));
  assert.equal(sent.status, 204);
  mailbox.assertSent({ to: 'x@example.test', subject: 'Testmail der Einrichtung' });
  assert.equal(mailbox.filter({ to: 'x@example.test' }).length, 1);

  const { MailTransport } = await import('@nestjs/mail');
  const transport = app.get(MailTransport);
  const original = transport.send;
  // A plain error counts as transient: the Mailer would retry it with backoff, but the test mail tries once.
  let attempts = 0;
  transport.send = async () => {
    attempts++;
    throw new Error('535 auth failed');
  };
  const failed = await call('POST', '/api/install/test-mail', json(), JSON.stringify({ to: 'y@example.test' }));
  transport.send = original;
  assert.equal(failed.status, 502);
  assert.match(failed.body.message, /535 auth failed/);
  assert.equal(attempts, 1, 'no retries for the test mail');

  const bad = await call('POST', '/api/install/test-mail', json(), JSON.stringify({ to: 'nope' }));
  assert.equal(bad.status, 400);
  assert.equal((await call('POST', '/api/install/test-mail', {}, '{}')).status, 403);
});

test('upload checks name, type, size and encoding', async () => {
  const csv = (extra: Record<string, string> = {}) => ({ ...withCode(), 'content-type': 'text/csv', ...extra });
  const put = (name: string, headers: Record<string, string>, body: Buffer | string) =>
    call('PUT', `/api/install/files/${name}`, headers, body);
  assert.equal((await put('unbekannt.csv', csv(), 'a,b\n')).status, 400);
  assert.equal((await put('stammdaten.csv', csv({ 'content-type': 'text/plain' }), 'a,b\n')).status, 415);
  assert.equal((await put('stammdaten.csv', csv(), Buffer.alloc(17 * 1024 * 1024, 0x61))).status, 413);
  const win = await put('stammdaten.csv', csv(), Buffer.from([0xe4, 0x0a]));
  assert.equal(win.status, 415);
  assert.match(win.body.message, /export-sheet\.py/);
  assert.equal((await put('stammdaten.csv', csv(), Buffer.from('a\0b\n'))).status, 415);
  const noCode = await put('stammdaten.csv', { 'content-type': 'text/csv' }, 'a,b\n');
  assert.equal(noCode.status, 403);
  assert.equal(noCode.body.code, 'install_code_invalid');
  assert.equal((await put('stammdaten.csv', { ...csv(), 'x-install-code': 'AAAA-AAAA-AAAA-AAAA' }, 'a\n')).status, 403);
  // A wrong code is refused before the body is read: 403, not 413.
  const big = Buffer.alloc(17 * 1024 * 1024, 0x61);
  const wrongBig = await put('stammdaten.csv', { ...csv(), 'x-install-code': 'AAAA-AAAA-AAAA-AAAA' }, big);
  assert.equal(wrongBig.status, 403);
  assert.equal(wrongBig.body.code, 'install_code_invalid');
});

test('upload lists the files', async () => {
  const { files } = await import('./fixtures/sheet.ts');
  const text = files['stammdaten.csv'].join('\n');
  const put = await call(
    'PUT',
    '/api/install/files/stammdaten.csv',
    { ...withCode(), 'content-type': 'text/csv' },
    Buffer.from(`\uFEFF${text}`, 'utf8'),
  );
  assert.equal(put.status, 204);
  const list = await call('GET', '/api/install/files', withCode());
  assert.equal(list.status, 200);
  const staff = list.body.find((f: any) => f.name === 'stammdaten.csv');
  assert.equal(staff.present, true);
  assert.equal(staff.label, 'Stammdaten');
  assert.ok(staff.size > 0);
  assert.equal(list.body.find((f: any) => f.name === 'komplett.csv').optional, true);
  assert.equal(list.body.find((f: any) => f.name === 'kunden.csv').present, false);
  const stored = readFileSync(join(dir, 'install', 'csv', 'stammdaten.csv'), 'utf8');
  assert.ok(!stored.startsWith('\uFEFF'));
  assert.equal(stored, text);
});

const run = promisify(execFile);
const appDb = () => app.get(getDrizzleToken());
const countIn = async (table: string) => Number((await appDb().all(sql.raw(`select count(*) n from ${table}`)))[0].n);
const post = (path: string, body?: unknown) =>
  call('POST', path, json(), body === undefined ? undefined : JSON.stringify(body));

async function uploadAll() {
  const { files } = await import('./fixtures/sheet.ts');
  for (const [name, lines] of Object.entries(files)) {
    const res = await call(
      'PUT',
      `/api/install/files/${name}`,
      { ...withCode(), 'content-type': 'text/csv' },
      lines.join('\n'),
    );
    assert.equal(res.status, 204, name);
  }
}

// Queries another database in a child process (a libSQL client here would keep the file locked on Windows).
async function queryFile(db: string, query: string) {
  const script = `const { createClient } = require('@libsql/client');
    const c = createClient({ url: process.argv[1] });
    c.execute(process.argv[2]).then(({ rows }) => { console.log(JSON.stringify(rows.map((r) => ({ ...r })))); c.close(); });`;
  const { stdout } = await run(process.execPath, ['-e', script, fileUrl(db), query]);
  return JSON.parse(stdout) as Record<string, unknown>[];
}

describe('trial run and import', () => {
  test('import before a trial is refused', async () => {
    await uploadAll();
    const res = await post('/api/install/import', {});
    assert.equal(res.status, 409);
    assert.equal(res.body.message, 'Bitte zuerst den Probelauf starten.');
  });

  test('trial run writes nothing', async () => {
    const res = await post('/api/install/trial');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.ok(
      res.body.lines.some((l: string) => l.startsWith('Verkäufe')),
      res.body.lines.join('\n'),
    );
    assert.equal(typeof res.body.mismatches, 'number');
    for (const t of ['users', 'cars', 'customers', 'sales']) assert.equal(await countIn(t), 0, t);
    assert.equal(existsSync(join(dir, 'install', 'trial.db')), false);
  });

  test('a file changed after the trial is refused', async () => {
    assert.equal((await post('/api/install/trial')).status, 200);
    const { files } = await import('./fixtures/sheet.ts');
    const again = await call(
      'PUT',
      '/api/install/files/kunden.csv',
      { ...withCode(), 'content-type': 'text/csv' },
      files['kunden.csv'].join('\n'),
    );
    assert.equal(again.status, 204);
    const res = await post('/api/install/import', {});
    assert.equal(res.status, 409);
    assert.equal(res.body.message, 'Bitte zuerst den Probelauf starten.');
    assert.equal((await post('/api/install/trial')).status, 200);
  });

  test('a trial with a missing file answers 400', async () => {
    const path = join(dir, 'install', 'csv', 'merkliste.csv');
    const kept = readFileSync(path);
    rmSync(path);
    try {
      const res = await post('/api/install/trial');
      assert.equal(res.status, 400);
      assert.match(res.body.message, /merkliste\.csv/);
    } finally {
      writeFileSync(path, kept);
    }
    // A failed trial does not count: the import still needs a successful one.
    assert.equal((await post('/api/install/import', {})).status, 409);
    assert.equal((await post('/api/install/trial')).status, 200);
  });

  test('Stammdaten without an active Leitung are refused by trial and import', async () => {
    const { InstallImport } = await import('../dist/install/install-import.service.js');
    const msg =
      'Keine aktive Leitung in Stammdaten: mindestens ein Mitglied mit Rang „CEO“ oder „Leitung“ ohne „Letzter Tag“ wird gebraucht.';
    const { files } = await import('./fixtures/sheet.ts');
    const path = join(dir, 'install', 'csv', 'stammdaten.csv');
    // Gerd (CEO) has a "Letzter Tag", Sven is a salesman: nobody could finish the setup.
    const noLeitung = files['stammdaten.csv'].filter((l) => !l.startsWith('Brian,')).join('\n');
    const putStaff = (text: string) =>
      call('PUT', '/api/install/files/stammdaten.csv', { ...withCode(), 'content-type': 'text/csv' }, text);
    try {
      assert.equal((await putStaff(noLeitung)).status, 204);
      const trial = await post('/api/install/trial');
      assert.equal(trial.status, 400);
      assert.equal(trial.body.message, msg);
      assert.equal((await post('/api/install/import', {})).status, 409, 'a refused trial does not count');

      // The import checks it as well (here after a trial on the good files, then the file changed behind its back).
      assert.equal((await putStaff(files['stammdaten.csv'].join('\n'))).status, 204);
      assert.equal((await post('/api/install/trial')).status, 200);
      writeFileSync(path, noLeitung);
      await assert.rejects(app.get(InstallImport).run(), (e: any) => e.status === 400 && e.message === msg);
      assert.equal(await countIn('users'), 0);
      assert.equal(await countIn('cars'), 0);
    } finally {
      assert.equal((await putStaff(files['stammdaten.csv'].join('\n'))).status, 204);
    }
    assert.equal((await post('/api/install/trial')).status, 200);
  });

  test('a failing import leaves the database empty', async () => {
    const { InstallImport } = await import('../dist/install/install-import.service.js');
    const { users } = await import('../dist/db/schema.js');
    const failingImporter = async (tx: any) => {
      await tx.insert(users).values({ email: 'half@example.test', name: 'Halb', role: 'sales' });
      // A nested transaction (a savepoint), as importSheet uses them.
      await tx.transaction(async (inner: any) => {
        await inner.insert(users).values({ email: 'inner@example.test', name: 'Innen', role: 'sales' });
      });
      throw new Error('kaputt');
    };
    await assert.rejects(
      app.get(InstallImport).run(undefined, failingImporter),
      (e: any) => e.status === 500 && e.message.startsWith('Import fehlgeschlagen:') && /kaputt/.test(e.message),
    );
    assert.equal(await countIn('users'), 0);
    assert.ok(existsSync(join(dir, 'install', 'csv')), 'the files stay for a retry');
  });

  test('a second import while one runs is refused', async () => {
    const { InstallImport } = await import('../dist/install/install-import.service.js');
    const service = app.get(InstallImport);
    let release!: () => void;
    const slowFailing = async () => {
      await new Promise<void>((r) => {
        release = r;
      });
      throw new Error('abgebrochen');
    };
    const first = service.run(undefined, slowFailing);
    await assert.rejects(service.run(), (e: any) => e.status === 409 && e.message === 'Der Import läuft schon.');
    await assert.rejects(service.trial(), (e: any) => e.status === 409 && e.message === 'Der Import läuft schon.');
    while (!release) await new Promise((r) => setTimeout(r, 5));
    release();
    await assert.rejects(first, (e: any) => e.status === 500 && /abgebrochen/.test(e.message));
    assert.equal(await countIn('users'), 0);
  });

  test('import equals import:all on the same files', async () => {
    assert.equal((await post('/api/install/trial')).status, 200);
    const body = { imagesUrl: 'http://127.0.0.1:1' };
    const both = await Promise.all([post('/api/install/import', body), post('/api/install/import', body)]);
    const statuses = both.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 409], JSON.stringify(both.map((r) => r.body)));
    const ok = both.find((r) => r.status === 200)!;
    const refused = both.find((r) => r.status === 409)!;
    // The second request may come while the first runs, or after it (then the trial is used up).
    assert.ok(
      ['Der Import läuft schon.', 'Bitte zuerst den Probelauf starten.'].includes(refused.body.message),
      refused.body.message,
    );
    assert.match(ok.body.images[0], /^Grafik-Tool nicht erreichbar/);
    assert.ok(ok.body.lines.some((l: string) => l.startsWith('Verkäufe')));
    assert.equal(existsSync(join(dir, 'install')), false);

    // The same files through the CLI, in its own folder (it also writes data/probe-images below its cwd).
    const cliDir = join(dir, 'cli');
    const folder = join(cliDir, 'csv');
    const cliDb = join(cliDir, 'probe.db');
    const { writeSheet } = await import('./fixtures/sheet.ts');
    writeSheet(folder);
    const cwd = join(cliDir, 'cwd');
    mkdirSync(cwd, { recursive: true });
    await run(process.execPath, [resolve('dist/import/import-all.js'), folder, '--db', cliDb], {
      cwd,
      env: { ...process.env, DATABASE_URL: undefined, IMAGES_DIR: join(cliDir, 'images') },
    }).catch((e: any) => {
      // Exit code 1 means mismatches in the report: the databases are still compared.
      if (e.code !== 1) throw e;
    });

    const appRows = async (q: string) => (await appDb().all(sql.raw(q))).map((r: any) => ({ ...r }));
    const norm = (rows: Record<string, unknown>[]) =>
      rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v === null ? null : String(v)])));
    for (const t of [
      'users',
      'cars',
      'customers',
      'sales',
      'showroom_units',
      'weekly_cars',
      'wishes',
      'wish_cars',
      'payouts',
    ]) {
      const [cli] = await queryFile(cliDb, `select count(*) n from ${t}`);
      assert.equal(await countIn(t), Number(cli.n), t);
    }
    for (const q of [
      'select email, name, role, rank, active from users order by email, name',
      'select customer_name, seller_name, sale_price, status, payout_id is null unpaid from sales order by customer_name, seller_name, sale_price, status',
    ]) {
      assert.deepEqual(norm(await appRows(q)), norm(await queryFile(cliDb, q)), q);
    }
    assert.ok((await countIn('sales')) > 0);

    // Imported members get the rank of their role: Leitung for management, Angestellt for the rest.
    const roles = await appRows("select distinct role, rank from users where email not like '%@benefactor.invalid'");
    assert.ok(roles.some((r) => r.role === 'management'));
    assert.ok(roles.some((r) => r.role === 'sales'));
    for (const r of roles) assert.equal(r.rank, r.role === 'management' ? 'leitung' : 'angestellt', JSON.stringify(r));

    assert.equal((await call('GET', '/api/cars')).status, 503);
    assert.equal((await post('/api/install/import', body)).status, 409, 'no second import');
  });
});

describe('first sign-in and lock (keep last)', () => {
  const userIdOf = async (name: string) =>
    Number((await appDb().all(sql.raw(`select id from users where name = '${name}'`)))[0].id);
  const stillOpen = async () => assert.deepEqual((await call('GET', '/api/install')).body, { done: false });
  const cookieOf = (res: Response, name: string) =>
    res.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .find((c) => c.startsWith(`${name}=`));

  test('managers lists active Leitung only', async () => {
    const res = await call('GET', '/api/install/managers', withCode());
    assert.equal(res.status, 200);
    assert.deepEqual(
      res.body.map(({ id, ...rest }: any) => (typeof id === 'number' ? rest : null)),
      [{ name: 'Brian', email: 'brian@benefactor.test' }],
    );
    assert.equal((await call('GET', '/api/install/managers')).status, 403);
  });

  test('finish refuses a wrong choice', async () => {
    const gerd = await userIdOf('Gerd');
    const sven = await userIdOf('Sven');
    const brian = await userIdOf('Brian');
    const msg = 'Bitte ein aktives Mitglied der Leitung wählen.';
    for (const userId of [gerd, sven, 999999]) {
      const res = await post('/api/install/finish', { userId, email: 'chef@example.test' });
      assert.equal(res.status, 400, String(userId));
      assert.equal(res.body.message, msg);
      await stillOpen();
    }
    const taken = await post('/api/install/finish', { userId: brian, email: 'Sven@Benefactor.test' });
    assert.equal(taken.status, 409);
    assert.equal(taken.body.message, 'Diese E-Mail-Adresse hat schon ein anderes Konto.');
    assert.equal((await post('/api/install/finish', { userId: brian, email: 'nope' })).status, 400);
    assert.equal((await post('/api/install/finish', { userId: 'x', email: 'a@example.test' })).status, 400);
    await stillOpen();
    const [row] = await appDb().all(sql.raw("select email from users where name = 'Brian'"));
    assert.equal(row.email, 'brian@benefactor.test', 'a refused finish changes nothing');
    assert.equal(await countIn("settings where key = 'installDone'"), 0);
  });

  test('finish refuses the stand-in domain', async () => {
    const brian = await userIdOf('Brian');
    const res = await post('/api/install/finish', { userId: brian, email: 'Brian@Benefactor.invalid' });
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Diese E-Mail-Adresse ist nicht erlaubt.');
    await stillOpen();
    assert.equal(await countIn("settings where key = 'installDone'"), 0);
  });

  test('finish sends the link and locks setup', async () => {
    const code: string = app.get(InstallState).code;
    const brian = await userIdOf('Brian');
    const res = await fetch(`${base}/api/install/finish`, {
      method: 'POST',
      headers: {
        origin: APP_URL,
        'x-forwarded-for': `10.1.0.${++ipNo}`,
        'x-install-code': code,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ userId: brian, email: 'Brian@Example.test' }),
    });
    assert.equal(res.status, 204);
    const browser = cookieOf(res, 'magic_link_tx');
    assert.ok(browser, 'no transaction cookie');

    let mails = mailbox.filter({ to: 'brian@example.test', subject: 'Dein Anmeldelink' });
    for (let i = 0; i < 100 && mails.length < 1; i++) {
      await new Promise((r) => setTimeout(r, 10));
      mails = mailbox.filter({ to: 'brian@example.test', subject: 'Dein Anmeldelink' });
    }
    assert.equal(mails.length, 1, 'login mail to the typed address');
    const token = mails[0].link('/anmelden?token=').searchParams.get('token');
    assert.ok(token);
    const consumed = await fetch(`${base}/api/auth/magic-link/consume`, {
      method: 'POST',
      headers: {
        origin: APP_URL,
        'x-forwarded-for': `10.1.0.${++ipNo}`,
        'content-type': 'application/json',
        cookie: browser,
      },
      body: JSON.stringify({ token }),
    });
    assert.equal(consumed.status, 204);
    const sid = cookieOf(consumed, 'sid');
    assert.ok(sid, 'no session cookie');
    const me = await call('GET', '/api/auth/me', { cookie: sid });
    assert.equal(me.status, 200);
    assert.equal(me.body.name, 'Brian');
    assert.equal(me.body.role, 'management');

    // Locked: the install routes are gone and the app is open.
    assert.deepEqual((await call('GET', '/api/install')).body, { done: true });
    assert.equal((await call('POST', '/api/install/code', { 'x-install-code': code })).status, 404);
    assert.equal((await call('GET', '/api/install/files', { 'x-install-code': code })).status, 404);
    assert.equal((await call('GET', '/api/install/managers', { 'x-install-code': code })).status, 404);
    assert.equal((await call('GET', '/api/auth/me')).status, 401);
    assert.equal(
      Number((await appDb().all(sql.raw("select value from settings where key = 'installDone'")))[0].value),
      1,
    );
    assert.equal(existsSync(join(dir, 'install')), false);
    assert.equal(app.get(InstallState).code, null);
  });

  test('after setup the upload is gone before its body is read', async () => {
    const upload = await call(
      'PUT',
      '/api/install/files/stammdaten.csv',
      { 'x-install-code': 'AAAA-AAAA-AAAA-AAAA', 'content-type': 'text/csv' },
      Buffer.alloc(17 * 1024 * 1024, 0x61),
    );
    assert.equal(upload.status, 404);
  });
});
