// API tests against the compiled app (dist/), because Node's type stripping cannot run decorators.
// `npm test` builds first. Each run uses a fresh temporary database.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { createClient } from '@libsql/client';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { berlinDay, weekStart } from '../src/domain/rules.ts';
import { seedInstalled } from './seed.ts';

const APP_URL = 'http://localhost:5173';
const ADMIN = 'leitung@example.test';
const dir = mkdtempSync(join(tmpdir(), 'benefactor-api-'));

let app: any;
let base = '';
/** Every mail the app sends (the app's transport is redirected here). */
const mailbox = new InMemoryMailTransport();

interface Res {
  status: number;
  body: any;
  headers: Headers;
}

// The app trusts one proxy hop (X-Forwarded-For), as behind Traefik. Each call comes from its own address unless
// one is given, so the per-IP rate limits only bite in the tests about them.
let ipNo = 0;
const nextIp = () => `10.${(++ipNo >> 16) & 255}.${(ipNo >> 8) & 255}.${ipNo & 255}`;

async function call(
  cookie: string | null,
  method: string,
  path: string,
  body?: unknown,
  origin = APP_URL,
  ip = nextIp(),
): Promise<Res> {
  const headers: Record<string, string> = { origin, 'x-forwarded-for': ip };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined, headers: res.headers };
}

/** `name=value` of a cookie the response sets, or undefined. */
const cookieOf = (res: Res, name: string) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .find((c) => c.startsWith(`${name}=`));

/** The login mails sent to an address so far. */
const loginMails = (email: string) => mailbox.filter({ to: email, subject: 'Dein Anmeldelink' });

/** The app sends the mail in the background; wait for the `n`th one. */
async function waitForLoginMail(email: string, n: number) {
  for (let i = 0; i < 100 && loginMails(email).length < n; i++) await new Promise((r) => setTimeout(r, 10));
  const mails = loginMails(email);
  assert.ok(mails.length >= n, `no login mail sent to ${email}`);
  return mails[n - 1];
}

/** Requests a link in a fresh browser: the browser's transaction cookie and the token from the mail. */
async function requestLink(email: string, ip?: string) {
  const sent = loginMails(email).length;
  const res = await call(null, 'POST', '/api/auth/magic-link', { email }, APP_URL, ip);
  assert.equal(res.status, 202, JSON.stringify(res.body));
  const browser = cookieOf(res, 'magic_link_tx');
  assert.ok(browser, 'no transaction cookie');
  const mail = await waitForLoginMail(email, sent + 1);
  const token = mail.link('/anmelden?token=').searchParams.get('token');
  assert.ok(token);
  return { browser, token };
}

const consume = (browser: string | null, token: string) =>
  call(browser, 'POST', '/api/auth/magic-link/consume', { token });

/** Signs in through the real routes: request → mail → consume. Returns the session cookie. */
async function signInOnly(email: string): Promise<string> {
  const { browser, token } = await requestLink(email);
  const res = await consume(browser, token);
  assert.equal(res.status, 204, JSON.stringify(res.body));
  const cookie = cookieOf(res, 'sid');
  assert.ok(cookie, 'no session cookie');
  return cookie;
}

/** Approves every document that waits for the member (the seeded NDA), so the approval gate lets them through. */
async function approveOpen(cookie: string) {
  const open = await call(cookie, 'GET', '/api/documents/open');
  assert.equal(open.status, 200, JSON.stringify(open.body));
  for (const d of open.body) {
    const res = await call(cookie, 'POST', `/api/documents/${d.id}/approve`, { version: d.version });
    assert.equal(res.status, 204, JSON.stringify(res.body));
  }
}

/** Signs in and approves the open documents (see the documents tests for the gate itself). */
async function signIn(email: string): Promise<string> {
  const cookie = await signInOnly(email);
  await approveOpen(cookie);
  return cookie;
}

let admin = '';
let anna = ''; // salesman
let ben = ''; // salesman
let annaId = 0;
let benId = 0;

/** Management adds a member, who then signs in. */
async function invite(email: string, name: string, role = 'sales') {
  const res = await call(admin, 'POST', '/api/users', { email, name, role });
  assert.equal(res.status, 204);
  return signIn(email);
}

async function addCar(car: Record<string, unknown>): Promise<number> {
  const res = await call(admin, 'POST', '/api/cars', { maker: 'Test', klass: 'SUV', ...car });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.id;
}

let plateNo = 0;
/** Adds a showroom unit with a unique plate; `extra` overrides plate, tuning, margin, usedPurchase. */
const addUnit = (carId: number, costPrice: number, extra: Record<string, unknown> = {}) =>
  call(admin, 'POST', '/api/showroom', { carId, costPrice, plate: `T ${++plateNo}`, tuning: 'stock', ...extra });

/** A payout request for the current KW that pays out the pool (payPool true) unless `extra` says otherwise. */
const payoutBody = (pool: number, lines: unknown[], extra: Record<string, unknown> = {}) => ({
  weekStart: weekStart(),
  payPool: true,
  pool,
  lines,
  ...extra,
});
const provisionLine = (userId: number, amount: number) => ({ userId, kind: 'provision', amount });

const sale = (carId: number, o: Record<string, unknown> = {}) => ({
  carId,
  customerName: 'Max Muster',
  phone: '555-0100',
  plate: 'LS 123',
  salePrice: 20_000,
  status: 'paid',
  ...o,
});

before(async () => {
  Object.assign(process.env, {
    APP_URL,
    DATABASE_URL: `file:${join(dir, 'test.db').replaceAll('\\', '/')}`,
    SMTP_HOST: '',
    NODE_ENV: 'test',
    IMAGES_DIR: join(dir, 'images'),
    TRUST_PROXY: '1',
    MAIL_DAILY_LIMIT: '100000',
    // The system starts at KW 46 here (the app's default is KW 1/2027); the tests cannot move the clock.
    SYSTEM_START: '2026-11-09',
  });
  await seedInstalled(process.env.DATABASE_URL!, { email: ADMIN, name: 'Leitung' });
  await import('reflect-metadata');
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../dist/app.module.js');
  const { configureApp } = await import('../dist/setup.js');

  app = await NestFactory.create(AppModule, { logger: false });
  // The Mailer keeps the transport it was given: send through the in-memory mailbox instead.
  const transport = app.get(MailTransport);
  transport.send = (message: any) => mailbox.send(message);
  await configureApp(app, APP_URL);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;

  admin = await signIn(ADMIN);
  anna = await invite('anna@example.test', 'Anna');
  ben = await invite('ben@example.test', 'Ben');
  annaId = (await call(anna, 'GET', '/api/auth/me')).body.id;
  benId = (await call(ben, 'GET', '/api/auth/me')).body.id;
});

after(async () => {
  await app?.close();
  // On Windows libSQL can hold the file until the process exits; the OS temp folder is cleaned later then.
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {}
});

describe('health', () => {
  test('GET /api/health answers without a session', async () => {
    const res = await call(null, 'GET', '/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { ok: true });
  });
});

describe('login', () => {
  const add = async (email: string, role = 'sales') => {
    const res = await call(admin, 'POST', '/api/users', { email, name: email.split('@')[0], role });
    assert.equal(res.status, 204);
    const me = await call(admin, 'GET', '/api/users');
    return me.body.find((u: any) => u.email === email).id as number;
  };

  test('signs in through the real routes: request, mail, consume, /api/auth/me', async () => {
    await add('real@example.test');
    const { browser, token } = await requestLink('REAL@example.test');
    const res = await consume(browser, token);
    assert.equal(res.status, 204);
    const cookie = cookieOf(res, 'sid');
    assert.ok(cookie);
    assert.match(res.headers.getSetCookie().find((c) => c.startsWith('sid='))!, /HttpOnly/i);
    const me = await call(cookie, 'GET', '/api/auth/me');
    assert.equal(me.status, 200);
    assert.deepEqual(Object.keys(me.body).sort(), ['email', 'id', 'name', 'role']);
    assert.equal(me.body.email, 'real@example.test');
  });

  test('the login mail is German and links to /anmelden?token=', async () => {
    await add('mail@example.test');
    await requestLink('mail@example.test');
    const mail = loginMails('mail@example.test').at(-1)!;
    assert.equal(mail.subject, 'Dein Anmeldelink');
    assert.match(mail.text ?? '', /15 Minuten und einmal gültig/);
    const link = mail.link('/anmelden');
    assert.equal(link.origin + link.pathname, `${APP_URL}/anmelden`);
  });

  test('the invite mail has no link, only where to sign in', async () => {
    await add('invited@example.test');
    for (let i = 0; i < 100 && !mailbox.find({ to: 'invited@example.test' }); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    const mail = mailbox.assertSent({ to: 'invited@example.test', subject: 'Einladung zum Benefactor CRM' });
    assert.match(mail.text ?? '', /Du wurdest zum Benefactor CRM eingeladen/);
    assert.match(mail.text ?? '', /http:\/\/localhost:5173\/anmelden mit dieser Adresse an/);
    assert.equal(
      mail.links.some((l) => l.includes('token')),
      false,
    );
    assert.equal(loginMails('invited@example.test').length, 0);
  });

  test('a login link works once', async () => {
    await add('once@example.test');
    const { browser, token } = await requestLink('once@example.test');
    assert.equal((await consume(browser, token)).status, 204);
    const again = await consume(browser, token);
    assert.equal(again.status, 401);
    assert.match(again.body.message, /ungültig oder abgelaufen/);
  });

  test('a link opened in another browser (no transaction cookie) is refused, and stays usable where requested', async () => {
    await add('other@example.test');
    const { browser, token } = await requestLink('other@example.test');
    const elsewhere = await consume(null, token);
    assert.equal(elsewhere.status, 401);
    assert.equal(elsewhere.body.message, 'Bitte öffne den Link im selben Browser, in dem du ihn angefordert hast.');
    assert.equal(elsewhere.body.error, 'not_this_browser');
    assert.equal((await consume(browser, token)).status, 204);
  });

  test('unknown addresses get the same answer and no mail', async () => {
    const res = await call(null, 'POST', '/api/auth/magic-link', { email: 'nobody@example.test' });
    assert.equal(res.status, 202);
    assert.equal(res.body, undefined);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(mailbox.find({ to: 'nobody@example.test' }), undefined);
  });

  test('a locked user gets no mail, and a link from before the lock no longer works', async () => {
    const id = await add('locked@example.test');
    const { browser, token } = await requestLink('locked@example.test');
    assert.equal((await call(admin, 'PATCH', `/api/users/${id}`, { active: false })).status, 204);
    assert.equal((await consume(browser, token)).status, 401);
    const res = await call(null, 'POST', '/api/auth/magic-link', { email: 'locked@example.test' });
    assert.equal(res.status, 202);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(loginMails('locked@example.test').length, 1);
  });

  test('locking a user ends their sessions', async () => {
    const id = await add('lockme@example.test');
    const cookie = await signIn('lockme@example.test');
    assert.equal((await call(cookie, 'GET', '/api/auth/me')).status, 200);
    assert.equal((await call(admin, 'PATCH', `/api/users/${id}`, { active: false })).status, 204);
    assert.equal((await call(cookie, 'GET', '/api/auth/me')).status, 401);
    // Unlocked again, the old session stays gone.
    assert.equal((await call(admin, 'PATCH', `/api/users/${id}`, { active: true })).status, 204);
    assert.equal((await call(cookie, 'GET', '/api/auth/me')).status, 401);
    const db = createClient({ url: process.env.DATABASE_URL! });
    const rows = await db.execute({ sql: 'SELECT count(*) AS n FROM sessions WHERE user_id = ?', args: [String(id)] });
    db.close();
    assert.equal(Number(rows.rows[0].n), 0);
  });

  test('a role change takes effect on the next request', async () => {
    const id = await add('promote@example.test');
    const cookie = await signIn('promote@example.test');
    assert.equal((await call(cookie, 'GET', '/api/settings')).status, 403);
    assert.equal((await call(admin, 'PATCH', `/api/users/${id}`, { role: 'management' })).status, 204);
    assert.equal((await call(cookie, 'GET', '/api/auth/me')).body.role, 'management');
    assert.equal((await call(cookie, 'GET', '/api/settings')).status, 200);
    assert.equal((await call(admin, 'PATCH', `/api/users/${id}`, { role: 'sales' })).status, 204);
    assert.equal((await call(cookie, 'GET', '/api/settings')).status, 403);
  });

  test('signing in again replaces the browser session', async () => {
    await add('again@example.test');
    const first = await signIn('again@example.test');
    const { browser, token } = await requestLink('again@example.test');
    const res = await consume(`${browser}; ${first}`, token);
    assert.equal(res.status, 204);
    const second = cookieOf(res, 'sid');
    assert.ok(second && second !== first);
    assert.equal((await call(first, 'GET', '/api/auth/me')).status, 401);
    assert.equal((await call(second, 'GET', '/api/auth/me')).status, 200);
  });

  test('a 4th link request for one address from one IP within 15 minutes gets 429', async () => {
    await add('limit@example.test');
    const ip = '192.0.2.10';
    for (let i = 0; i < 3; i++) {
      const res = await call(null, 'POST', '/api/auth/magic-link', { email: 'limit@example.test' }, APP_URL, ip);
      assert.equal(res.status, 202, `request ${i + 1}`);
    }
    const res = await call(null, 'POST', '/api/auth/magic-link', { email: 'limit@example.test' }, APP_URL, ip);
    assert.equal(res.status, 429);
    assert.match(res.body.message, /Zu viele Anfragen/);
    // From other IPs the address gets two more (5 accepted an hour per address, from any IP; the refused 4th
    // does not count), then 429 there too.
    for (let i = 0; i < 2; i++) {
      const other = await call(
        null,
        'POST',
        '/api/auth/magic-link',
        { email: 'limit@example.test' },
        APP_URL,
        nextIp(),
      );
      assert.equal(other.status, 202);
    }
    const sixth = await call(null, 'POST', '/api/auth/magic-link', { email: 'limit@example.test' }, APP_URL, nextIp());
    assert.equal(sixth.status, 429);
    assert.match(sixth.body.message, /Zu viele Anfragen/);
  });

  test('one address gets at most 5 link requests an hour, from any IP', async () => {
    await add('spread@example.test');
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      statuses.push((await call(null, 'POST', '/api/auth/magic-link', { email: 'spread@example.test' })).status);
    }
    assert.deepEqual(statuses, [202, 202, 202, 202, 202, 429]);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(loginMails('spread@example.test').length, 5);
  });

  test('link requests from one IP are limited across addresses too', async () => {
    const ip = '192.0.2.20';
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push(
        (await call(null, 'POST', '/api/auth/magic-link', { email: `n${i}@example.test` }, APP_URL, ip)).status,
      );
    }
    assert.deepEqual(statuses, [...Array(10).fill(202), 429]);
  });

  test('a link requested from another site is refused', async () => {
    await add('csrf@example.test');
    const res = await call(
      null,
      'POST',
      '/api/auth/magic-link',
      { email: 'csrf@example.test' },
      'https://evil.example',
    );
    assert.equal(res.status, 403);
  });

  test('a link consumed from another site is refused, and stays usable', async () => {
    await add('foreign@example.test');
    const { browser, token } = await requestLink('foreign@example.test');
    const res = await call(browser, 'POST', '/api/auth/magic-link/consume', { token }, 'https://evil.example');
    assert.equal(res.status, 403);
    assert.equal(cookieOf(res, 'sid'), undefined);
    assert.equal((await consume(browser, token)).status, 204);
  });

  test('an expired link gets the German message', async () => {
    await add('expired@example.test');
    const { browser, token } = await requestLink('expired@example.test');
    const db = createClient({ url: process.env.DATABASE_URL! });
    await db.execute({
      sql: 'UPDATE magic_links SET expires_at = ? WHERE email = ?',
      args: [Date.now() - 1000, 'expired@example.test'],
    });
    db.close();
    const res = await consume(browser, token);
    assert.equal(res.status, 401);
    assert.equal(res.body.message, 'Der Link ist ungültig oder abgelaufen. Bitte fordere einen neuen an.');
  });

  test('a session idle for more than 3 days is over', async () => {
    const id = await add('idle@example.test');
    const cookie = await signIn('idle@example.test');
    assert.equal((await call(cookie, 'GET', '/api/auth/me')).status, 200);
    const db = createClient({ url: process.env.DATABASE_URL! });
    const idle = Date.now() - 3 * 24 * 3_600_000 - 60_000;
    await db.execute({ sql: 'UPDATE sessions SET last_active_at = ? WHERE user_id = ?', args: [idle, String(id)] });
    db.close();
    assert.equal((await call(cookie, 'GET', '/api/auth/me')).status, 401);
  });

  test('inviting an existing address is a conflict', async () => {
    const res = await call(admin, 'POST', '/api/users', { email: 'ANNA@example.test', name: 'Anna 2', role: 'sales' });
    assert.equal(res.status, 409);
  });

  test('logout ends the session', async () => {
    await add('bye@example.test');
    const cookie = await signIn('bye@example.test');
    const res = await call(cookie, 'POST', '/api/auth/logout');
    assert.equal(res.status, 204);
    assert.match(res.headers.getSetCookie().join('\n'), /^sid=;/m);
    assert.equal((await call(cookie, 'GET', '/api/auth/me')).status, 401);
  });

  test('logout clears the cookie, also when the session is already gone', async () => {
    // A well-formed token of a session that no longer exists (a malformed cookie is ignored as no cookie).
    const res = await call(`sid=${'A'.repeat(43)}`, 'POST', '/api/auth/logout');
    assert.equal(res.status, 204);
    assert.match(res.headers.getSetCookie().join('\n'), /^sid=;/m);
  });
});

const MANAGEMENT_ROUTES: [string, string][] = [
  ['POST', '/api/sales/:id/extend'],
  ['PATCH', '/api/sales/:id/approval'],
  ['DELETE', '/api/sales/:id'],
  ['POST', '/api/payouts'],
  ['GET', '/api/report'],
  ['DELETE', '/api/support/:id'],
  ['POST', '/api/support/:id/status'],
  ['POST', '/api/support/:id/priority'],
  ['POST', '/api/cars'],
  ['PUT', '/api/cars/:id'],
  ['PATCH', '/api/cars/:id'],
  ['DELETE', '/api/cars/:id'],
  ['GET', '/api/settings'],
  ['PUT', '/api/settings'],
  ['PUT', '/api/weekly/:carId'],
  ['DELETE', '/api/weekly/:carId'],
  ['POST', '/api/showroom'],
  ['PATCH', '/api/showroom/:id'],
  ['DELETE', '/api/showroom/:id'],
  ['PUT', '/api/cars/:id/image'],
  ['DELETE', '/api/cars/:id/image'],
  ['DELETE', '/api/customers/:id'],
  ['POST', '/api/customers/:id/merge'],
  ['DELETE', '/api/merkliste/:id'],
  ['POST', '/api/users'],
  ['PATCH', '/api/users/:id'],
  ['DELETE', '/api/users/:id'],
  ['POST', '/api/documents'],
  ['PUT', '/api/documents/:id'],
  ['DELETE', '/api/documents/:id'],
  ['POST', '/api/expenses/reimburse'],
  ['PATCH', '/api/expenses/:id/reject'],
  ['POST', '/api/expenses/:id/reopen'],
  ['GET', '/api/documents/:id/approvals'],
];

describe('permissions', () => {
  test('everything but login needs a session', async () => {
    for (const path of ['/api/auth/me', '/api/sales', '/api/catalog', '/api/provision', '/api/customers?q=Max']) {
      assert.equal((await call(null, 'GET', path)).status, 401, path);
    }
    assert.equal((await call('sid=forged', 'GET', '/api/sales')).status, 401);
  });

  test('every @Management() route refuses salesmen with 403', async () => {
    const { ModulesContainer } = await import('@nestjs/core');
    const { ManagementGuard } = await import('../dist/auth/management.js');
    const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];
    const guarded = (target: object) => (Reflect.getMetadata('__guards__', target) ?? []).includes(ManagementGuard);
    // Every controller of the running app, in whatever module it sits (not only AppModule's own).
    const controllers = new Set<any>();
    for (const module of app.get(ModulesContainer).values()) {
      for (const wrapper of module.controllers.values()) controllers.add(wrapper.metatype);
    }
    assert.ok(controllers.size > 8, 'the controllers of the feature modules are found too');
    const routes: [string, string][] = [];
    for (const controller of controllers) {
      const prefix = Reflect.getMetadata('path', controller) as string;
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const handler = controller.prototype[name];
        const path = Reflect.getMetadata('path', handler);
        if (name === 'constructor' || path === undefined) continue;
        if (!guarded(handler) && !guarded(controller)) continue;
        const full = `/${prefix}/${path}`.replace(/\/+/g, '/').replace(/\/$/, '');
        routes.push([METHODS[Reflect.getMetadata('method', handler)], full]);
      }
    }
    // The exact list: a route that loses (or gains) @Management() fails here.
    const key = ([method, path]: [string, string]) => `${method} ${path}`;
    assert.deepEqual(routes.map(key).sort(), MANAGEMENT_ROUTES.map(key).sort());
    for (const [method, route] of routes) {
      const path = route.replace(/:\w+\??/g, '1');
      const res = await call(anna, method, path, method === 'GET' || method === 'DELETE' ? undefined : {});
      assert.equal(res.status, 403, `${method} ${path}`);
    }
  });

  test('salesmen cannot use management routes', async () => {
    const tries: [string, string, unknown?][] = [
      ['POST', '/api/users', { email: 'x@example.test', name: 'X', role: 'management' }],
      ['PATCH', `/api/users/${benId}`, { active: false }],
      ['POST', '/api/cars', { name: 'X', maker: 'X', klass: 'X', category: 'core', costPrice: 1, margin: 100 }],
      ['PUT', '/api/cars/1', { name: 'X', maker: 'X', klass: 'X', category: 'core', costPrice: 1, margin: 100 }],
      ['PATCH', '/api/cars/1', { margin: 100 }],
      ['DELETE', '/api/cars/1'],
      ['PUT', '/api/weekly/1', {}],
      ['DELETE', '/api/weekly/1'],
      ['POST', '/api/showroom', { carId: 1, costPrice: 1, plate: 'LS 1', tuning: 'stock', usedPurchase: true }],
      ['PATCH', '/api/sales/1/approval', { approval: 'approved' }],
      ['DELETE', '/api/sales/1'],
      ['POST', '/api/payouts', payoutBody(0, [])],
    ];
    for (const [method, path, body] of tries) {
      assert.equal((await call(anna, method, path, body)).status, 403, `${method} ${path}`);
    }
  });

  test('writes from another site are rejected', async () => {
    const res = await call(admin, 'POST', '/api/cars', { name: 'Evil' }, 'https://evil.example');
    assert.equal(res.status, 403);
  });

  test('writes from the address the app is served at pass, even if APP_URL differs', async () => {
    // npm start serves the app on its own port, while APP_URL may still name the Vite dev server.
    const res = await call(admin, 'PUT', '/api/settings', { catalogMarkup: 625 }, base);
    assert.equal(res.status, 204, JSON.stringify(res.body));
  });

  test('unknown fields and bad values are rejected', async () => {
    const res = await call(admin, 'POST', '/api/users', { email: 'not-an-email', name: 'X', role: 'sales' });
    assert.equal(res.status, 400);
    const role = await call(admin, 'POST', '/api/users', { email: 'r@example.test', name: 'X', role: 'admin' });
    assert.equal(role.status, 400);
  });

  test('a deactivated user loses access at once and can be reactivated', async () => {
    await call(admin, 'POST', '/api/users', { email: 'gone@example.test', name: 'Gone', role: 'sales' });
    const cookie = await signIn('gone@example.test');
    const id = (await call(cookie, 'GET', '/api/auth/me')).body.id;
    assert.equal((await call(admin, 'PATCH', `/api/users/${id}`, { active: false })).status, 204);
    assert.equal((await call(cookie, 'GET', '/api/auth/me')).status, 401);
    const users = (await call(admin, 'GET', '/api/users')).body;
    assert.equal(users.find((u: any) => u.id === id).active, false);
  });

  test('the stand-in account for former sellers cannot be unlocked', async () => {
    const res = await call(admin, 'POST', '/api/users', {
      email: 'ehemalige@benefactor.invalid',
      name: 'Ehemalige',
      role: 'sales',
    });
    assert.equal(res.status < 300, true);
    const id = (await call(admin, 'GET', '/api/users')).body.find(
      (u: any) => u.email === 'ehemalige@benefactor.invalid',
    ).id;
    assert.equal((await call(admin, 'PATCH', `/api/users/${id}`, { active: false })).status, 204);
    const again = await call(admin, 'PATCH', `/api/users/${id}`, { active: true });
    assert.equal(again.status, 400);
    assert.match(JSON.stringify(again.body), /nicht entsperrt/);
  });

  test('management cannot deactivate itself', async () => {
    const me = (await call(admin, 'GET', '/api/auth/me')).body;
    assert.equal((await call(admin, 'PATCH', `/api/users/${me.id}`, { active: false })).status, 400);
  });
});

describe('selling', () => {
  let quotaCar = 0;
  let requestCar = 0;
  let stockCar = 0;
  let unitId = 0;
  let businessCar = 0;

  before(async () => {
    quotaCar = await addCar({ name: 'Quota Car', category: 'core', costPrice: 15_000, margin: 333 });
    requestCar = await addCar({ name: 'Request Car', category: 'top', costPrice: 50_000, margin: 600 });
    stockCar = await addCar({ name: 'Stock Car', category: 'upscale', costPrice: 30_000, margin: 333 });
    businessCar = await addCar({
      name: 'Business Car',
      category: 'core',
      costPrice: 10_000,
      margin: 600,
      businessPrice: 14_000,
    });
    assert.equal((await call(admin, 'PUT', `/api/weekly/${quotaCar}`, { quota: 1 })).status, 204);
    assert.equal((await call(admin, 'PUT', `/api/weekly/${businessCar}`, {})).status, 204);
    assert.equal((await addUnit(stockCar, 28_000)).status, 204);
    const catalog = (await call(admin, 'GET', '/api/catalog')).body;
    unitId = catalog.find((c: any) => c.id === stockCar).units[0].id;
  });

  test('a car name is unique', async () => {
    const res = await call(admin, 'POST', '/api/cars', {
      name: 'Quota Car',
      maker: 'X',
      klass: 'X',
      category: 'core',
      costPrice: 1,
      margin: 100,
    });
    assert.equal(res.status, 409);
  });

  test('salesmen see purchase prices in the catalogue, like management', async () => {
    // Salesmen may know EK; they only must not tell customers.
    for (const cookie of [anna, admin]) {
      const car = (await call(cookie, 'GET', '/api/catalog')).body.find((c: any) => c.id === stockCar);
      assert.equal(car.costPrice, 30_000);
      assert.equal(car.units[0].costPrice, 28_000);
    }
  });

  test('default weekly quota comes from the category', async () => {
    const car = (await call(admin, 'GET', '/api/catalog')).body.find((c: any) => c.id === businessCar);
    assert.equal(car.inWeek, true);
    assert.equal(car.quota, 5);
  });

  test('when the weekly quota runs out, salesmen sell a restock: price and EK carry the restock share', async () => {
    const first = await call(anna, 'POST', '/api/sales', sale(quotaCar));
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.approval, 'none');

    // Kernmodell, quota 1: the whole 10 000 restock goes onto the next car. VK Woche 20 000, EK 15 000.
    const forSales = (await call(anna, 'GET', '/api/catalog')).body.find((c: any) => c.id === quotaCar);
    assert.ok(forSales, 'a sold-out car stays in the catalogue');
    assert.equal(forSales.quotaLeft, 0);
    assert.equal(forSales.restock, true);
    assert.equal(forSales.restockShare, 10_000);
    assert.equal(forSales.listPrice, 30_000);

    const second = await call(ben, 'POST', '/api/sales', sale(quotaCar, { salePrice: 30_000, status: 'paid' }));
    assert.equal(second.status, 201, JSON.stringify(second.body));
    assert.equal(second.body.approval, 'none', 'a restock needs no approval');
    const stored = (await call(admin, 'GET', '/api/sales')).body.find((x: any) => x.id === second.body.id);
    assert.equal(stored.restock, true);
    assert.equal(stored.status, 'paid');
    assert.equal(stored.listPrice, 30_000);
    assert.equal(stored.costPrice, 25_000, 'EK plus the restock share: profit as for a normal sale');
    assert.equal(stored.fromQuota, false);
  });

  test('cars on request are for management only', async () => {
    const res = await call(anna, 'POST', '/api/sales', sale(requestCar, { salePrice: 80_000 }));
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Fahrzeug ist nur auf Anfrage verfügbar.');
  });

  test('a Lagerfahrzeug can be ordered without quota and outside the week', async () => {
    const res = await call(ben, 'POST', '/api/sales', sale(stockCar, { salePrice: 40_000, status: 'ordered' }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.approval, 'none');
  });

  test('a showroom unit sale needs no approval', async () => {
    const res = await call(anna, 'POST', '/api/sales', sale(stockCar, { showroomUnitId: unitId, salePrice: 40_000 }));
    assert.equal(res.status, 201);
    assert.equal(res.body.approval, 'none');

    const car = (await call(admin, 'GET', '/api/catalog')).body.find((c: any) => c.id === stockCar);
    assert.deepEqual(car.units, []);
    const again = await call(ben, 'POST', '/api/sales', sale(stockCar, { showroomUnitId: unitId, salePrice: 40_000 }));
    assert.equal(again.status, 409);
  });

  test('salesmen cannot sell below the purchase price', async () => {
    const res = await call(anna, 'POST', '/api/sales', sale(businessCar, { salePrice: 9_999 }));
    assert.equal(res.status, 400);
  });

  test('the business price needs the trade licence', async () => {
    const without = await call(
      anna,
      'POST',
      '/api/sales',
      sale(businessCar, { salePrice: 14_000, businessPrice: true }),
    );
    assert.equal(without.status, 400);
    assert.equal(without.body.message, 'Gewerbeschein muss vorgezeigt werden.');
    const withLicence = await call(
      anna,
      'POST',
      '/api/sales',
      sale(businessCar, { salePrice: 14_000, businessPrice: true, licenceShown: true, status: 'ordered' }),
    );
    assert.equal(withLicence.status, 201);
    assert.equal(withLicence.body.approval, 'none');
    const noBusinessPrice = await call(
      anna,
      'POST',
      '/api/sales',
      sale(stockCar, { salePrice: 40_000, businessPrice: true, licenceShown: true }),
    );
    assert.equal(noBusinessPrice.status, 400);
  });

  test('an unknown car is not found', async () => {
    assert.equal((await call(anna, 'POST', '/api/sales', sale(99_999))).status, 404);
  });

  test('a sale needs a customer name and a valid status', async () => {
    assert.equal((await call(anna, 'POST', '/api/sales', sale(businessCar, { customerName: '' }))).status, 400);
    assert.equal((await call(anna, 'POST', '/api/sales', sale(businessCar, { status: 'gone' }))).status, 400);
    assert.equal((await call(anna, 'POST', '/api/sales', sale(businessCar, { salePrice: -1 }))).status, 400);
  });

  test('everyone sees all sales with purchase prices: anyone may deliver a car', async () => {
    const forAnna = (await call(anna, 'GET', '/api/sales')).body;
    assert.ok(
      forAnna.some((s: any) => s.sellerId === benId),
      'also the sales of other sellers',
    );
    assert.ok(forAnna.every((s: any) => typeof s.costPrice === 'number'));
    const all = (await call(admin, 'GET', '/api/sales')).body;
    assert.deepEqual(
      forAnna.map((s: any) => s.id),
      all.map((s: any) => s.id),
    );
  });

  test('any salesman can move any sale on, not only the one who sold it', async () => {
    const bensSale = (await call(admin, 'GET', '/api/sales')).body.find(
      (s: any) => s.sellerId === benId && s.status === 'paid',
    );
    assert.equal((await call(anna, 'PATCH', `/api/sales/${bensSale.id}/status`, { status: 'ordered' })).status, 204);
    assert.equal((await call(ben, 'PATCH', `/api/sales/${bensSale.id}/status`, { status: 'paid' })).status, 204);
    assert.equal((await call(anna, 'PATCH', '/api/sales/99999/status', { status: 'paid' })).status, 404);
  });
});

describe('approval and payout', () => {
  let carId = 0;
  let discounted = 0;

  const provision = async (cookie: string) => (await call(cookie, 'GET', '/api/provision')).body;

  before(async () => {
    // Settle everything from earlier tests so the pool starts empty.
    const open = await provision(admin);
    if (open.pool > 0) {
      // The whole pool goes to the first seller: a payout that settles the pool must pay it out.
      const lines = [provisionLine(open.sellers[0].userId, open.pool)];
      const res = await call(admin, 'POST', '/api/payouts', payoutBody(open.pool, lines));
      assert.equal(res.status, 201, JSON.stringify(res.body));
    }
    for (const s of (await call(admin, 'GET', '/api/sales')).body.filter((s: any) => s.payoutId === null)) {
      assert.equal((await call(admin, 'DELETE', `/api/sales/${s.id}`)).status, 204);
    }
    assert.equal((await provision(admin)).pool, 0);

    carId = await addCar({ name: 'Pool Car', category: 'core', costPrice: 10_000, margin: 1000 });
    await call(admin, 'PUT', `/api/weekly/${carId}`, { quota: 10 });
  });

  test('only delivered sales count; pool is 25 % rounded down to 100', async () => {
    // Anna: profit 10 000 (paid). Ben: profit 9 999 (delivered, 0.005 % under the list price) and 10 000 (at the port).
    const paid = await call(anna, 'POST', '/api/sales', sale(carId, { salePrice: 20_000, status: 'paid' }));
    assert.equal(paid.status, 201);
    assert.equal(
      (await call(ben, 'POST', '/api/sales', sale(carId, { salePrice: 19_999, status: 'delivered' }))).status,
      201,
    );
    const port = await call(ben, 'POST', '/api/sales', sale(carId, { salePrice: 20_000, status: 'port' }));
    assert.equal(port.status, 201);
    // 10 % discount: pending, does not count yet.
    const d = await call(anna, 'POST', '/api/sales', sale(carId, { salePrice: 18_000, status: 'paid' }));
    assert.equal(d.status, 201);
    assert.equal(d.body.approval, 'pending');
    discounted = d.body.id;

    // Paid or at the port is not enough: only Ben's delivered sale counts.
    const before = await provision(admin);
    assert.equal(before.pool, 2_400); // floor100(9 999 * 0.25 = 2 499.75)
    assert.deepEqual(
      before.sellers.map((s: any) => [s.name, s.count]),
      [['Ben', 1]],
    );
    for (const [cookie, id] of [
      [anna, paid.body.id],
      [ben, port.body.id],
    ]) {
      assert.equal((await call(cookie, 'PATCH', `/api/sales/${id}/status`, { status: 'delivered' })).status, 204);
    }

    const p = await provision(admin);
    assert.equal(p.pool, 7_400); // floor100(29 999 * 0.25 = 7 499.75)
    assert.equal(p.eligible, 2);
    assert.deepEqual(
      p.sellers.map((s: any) => [s.name, s.count, s.share]),
      [
        ['Anna', 1, 3_700],
        ['Ben', 2, 3_700],
      ],
    );
  });

  test('salesmen see the pool and their own share only', async () => {
    assert.deepEqual(await provision(anna), { pool: 7_400, eligible: 2, myShare: 3_700 });
  });

  test('management approves a discount once; then it counts', async () => {
    assert.equal(
      (await call(anna, 'PATCH', `/api/sales/${discounted}/approval`, { approval: 'approved' })).status,
      403,
    );
    assert.equal((await call(admin, 'PATCH', `/api/sales/${discounted}/approval`, { approval: 'maybe' })).status, 400);
    assert.equal(
      (await call(admin, 'PATCH', `/api/sales/${discounted}/approval`, { approval: 'approved' })).status,
      204,
    );
    assert.equal(
      (await call(admin, 'PATCH', `/api/sales/${discounted}/approval`, { approval: 'rejected' })).status,
      404,
    );
    // Approved but still reserved, then paid: counts only once the car is delivered.
    assert.equal((await provision(admin)).pool, 7_400);
    assert.equal((await call(anna, 'PATCH', `/api/sales/${discounted}/status`, { status: 'paid' })).status, 204);
    assert.equal((await provision(admin)).pool, 7_400);
    assert.equal((await call(anna, 'PATCH', `/api/sales/${discounted}/status`, { status: 'delivered' })).status, 204);
    assert.equal((await provision(admin)).pool, 9_400); // floor100(37 999 * 0.25 = 9 499.75)
  });

  test('a payout is refused when the pool changed or the shares do not fit', async () => {
    const shares = [provisionLine(annaId, 3_700), provisionLine(benId, 3_700)];
    assert.equal((await call(admin, 'POST', '/api/payouts', payoutBody(7_400, shares))).status, 409);
    const refused = async (lines: unknown[]) =>
      (await call(admin, 'POST', '/api/payouts', payoutBody(9_400, lines))).status;
    assert.equal(await refused([provisionLine(annaId, 4_800), provisionLine(benId, 4_800)]), 400);
    assert.equal(await refused([provisionLine(annaId, 100), provisionLine(99_999, 100)]), 400);
    assert.equal(await refused([provisionLine(annaId, 100), provisionLine(annaId, 100)]), 400);
    assert.equal(await refused([provisionLine(annaId, -100), provisionLine(benId, 100)]), 400);
  });

  test('a payout without lines, or with only zero lines, is refused', async () => {
    const none = await call(admin, 'POST', '/api/payouts', payoutBody(9_400, []));
    assert.equal(none.status, 400);
    assert.deepEqual(none.body.message, ['Bitte mindestens eine Zeile angeben.']);
    const zero = await call(admin, 'POST', '/api/payouts', payoutBody(9_400, [provisionLine(annaId, 0)]));
    assert.equal(zero.status, 400);
    assert.equal(zero.body.message, 'Bitte mindestens eine Zeile mit einem Betrag angeben.');
    assert.equal((await provision(admin)).pool, 9_400, 'nothing settled');
  });

  test('a payout whose activity line fails is not stored (one batch)', async () => {
    const db = createClient({ url: process.env.DATABASE_URL! });
    await db.execute(
      "create trigger no_payout_log before insert on activities when new.kind = 'payout' begin select raise(abort, 'no log'); end",
    );
    try {
      const shares = [provisionLine(annaId, 5_000), provisionLine(benId, 4_400)];
      const history = (await provision(admin)).history.length;
      assert.equal((await call(admin, 'POST', '/api/payouts', payoutBody(9_400, shares))).status, 500);
      const p = await provision(admin);
      assert.equal(p.pool, 9_400, 'no sale settled');
      assert.equal(p.history.length, history, 'no payout stored');
    } finally {
      await db.execute('drop trigger no_payout_log');
      db.close();
    }
  });

  test('a payout stores a snapshot and settles the counting sales', async () => {
    const shares = [provisionLine(annaId, 5_000), provisionLine(benId, 4_400)];
    const paid = await call(admin, 'POST', '/api/payouts', payoutBody(9_400, shares));
    assert.equal(paid.status, 201, JSON.stringify(paid.body));
    assert.equal(typeof paid.body.id, 'number');
    assert.equal(paid.body.warning, undefined);
    const db = createClient({ url: process.env.DATABASE_URL! });
    const { rows } = await db.execute(
      "select text, link from activities where kind = 'payout' order by id desc limit 1",
    );
    db.close();
    const { isoWeek } = await import('../dist/domain/report.js');
    assert.equal(String(rows[0].text), `Auszahlung ${isoWeek(weekStart()).label}: 9.400 $ an 2 Mitglieder`);
    assert.equal(String(rows[0].link), '/buchhaltung');

    const p = await provision(admin);
    assert.equal(p.pool, 0);
    const last = p.history[0];
    assert.equal(last.pool, 9_400);
    assert.equal(last.weekStart, weekStart());
    assert.deepEqual(last.lines.map((l: any) => [l.name, l.kind, l.weekStart, l.amount]).sort(), [
      ['Anna', 'provision', weekStart(), 5_000],
      ['Ben', 'provision', weekStart(), 4_400],
    ]);

    const sales = (await call(admin, 'GET', '/api/sales')).body.filter((s: any) => s.carId === carId);
    const settled = sales.filter((s: any) => s.payoutId === last.id);
    assert.equal(settled.length, 4);

    // Settled sales cannot be deleted, but their status still changes (set back and delivered again).
    assert.equal((await call(admin, 'DELETE', `/api/sales/${settled[0].id}`)).status, 404);
    for (const status of ['ordered', 'delivered']) {
      assert.equal((await call(ben, 'PATCH', `/api/sales/${settled[0].id}/status`, { status })).status, 204);
    }
    assert.equal((await provision(ben)).pool, 0, 'a status change does not count a settled sale again');

    // A new sale counts once delivered.
    const next = await call(ben, 'POST', '/api/sales', sale(carId, { salePrice: 20_000, status: 'paid' }));
    assert.equal(next.status, 201);
    assert.equal((await provision(ben)).pool, 0);
    assert.equal((await call(ben, 'PATCH', `/api/sales/${next.body.id}/status`, { status: 'delivered' })).status, 204);
    assert.equal((await provision(ben)).pool, 2_500);
  });

  test('the Provision rate: management sets it for the running KW on, earlier KW keep theirs', async () => {
    // The sale above (profit 10 000) is paid this KW; this one was paid two weeks ago.
    const old = await call(ben, 'POST', '/api/sales', sale(carId, { salePrice: 20_000, status: 'delivered' }));
    assert.equal(old.status, 201);
    const db = createClient({ url: process.env.DATABASE_URL! });
    await db.execute({
      sql: 'UPDATE sales SET paid_at = ? WHERE id = ?',
      args: [new Date(Date.now() - 14 * 86_400_000).toISOString(), old.body.id],
    });
    db.close();
    const thisWeek = weekStart();
    assert.deepEqual((await call(admin, 'GET', '/api/settings')).body.provisionRate, { rate: 250, from: null });
    assert.equal((await provision(ben)).pool, 5_000);
    assert.equal((await provision(admin)).rate, 250);

    assert.equal((await call(anna, 'PUT', '/api/settings', { provisionRate: 300 })).status, 403);
    for (const provisionRate of [-1, 1001, 27.5, '300']) {
      assert.equal((await call(admin, 'PUT', '/api/settings', { provisionRate })).status, 400, String(provisionRate));
    }
    assert.equal((await call(admin, 'PUT', '/api/settings', { provisionRate: 300 })).status, 204);
    assert.deepEqual((await call(admin, 'GET', '/api/settings')).body.provisionRate, { rate: 300, from: thisWeek });
    // 30 % of this KW's sale, 25 % of the earlier one.
    // A salesman sees the pool and his share, not the rate.
    assert.deepEqual(await provision(ben), { pool: 5_500, eligible: 1, myShare: 5_500 });
    assert.equal((await provision(admin)).rate, 300);
    const logDb = createClient({ url: process.env.DATABASE_URL! });
    const [line] = (await logDb.execute('SELECT kind, text FROM activities ORDER BY id DESC LIMIT 1')).rows;
    logDb.close();
    const { isoWeek } = await import('../dist/domain/report.js');
    assert.deepEqual([line.kind, line.text], ['settings', `Provisionssatz 30 % ab ${isoWeek(thisWeek).label}`]);

    // A second change in the same KW replaces the first (back to 25 % for the tests after this one).
    assert.equal((await call(admin, 'PUT', '/api/settings', { provisionRate: 250 })).status, 204);
    assert.deepEqual((await call(admin, 'GET', '/api/settings')).body.provisionRate, { rate: 250, from: thisWeek });
    assert.equal((await provision(ben)).pool, 5_000);
  });
});

describe('weekly payout, ranks and rates', () => {
  const thisWeek = weekStart();
  const addDays = (day: string, n: number) =>
    new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const lastWeek = addDays(thisWeek, -7);
  const RATES = {
    leitung: 10_000,
    angestellt: 5_000,
    praktikant: 2_500,
  };
  const get = (cookie: string, query = '') => call(cookie, 'GET', `/api/provision${query}`);
  const members = async (query = '') => (await get(admin, query)).body.members as any[];
  const memberOf = async (id: number, query = '') => (await members(query)).find((m) => m.userId === id);
  const idOf = async (email: string) =>
    (await call(admin, 'GET', '/api/users')).body.find((u: any) => u.email === email).id;
  const base = (userId: number, week: string, amount: number) => ({ userId, kind: 'base', weekStart: week, amount });
  const bonus = (userId: number, amount: number, note = '') => ({ userId, kind: 'bonus', amount, note });
  const post = (body: unknown) => call(admin, 'POST', '/api/payouts', body);
  const query = async <T = any>(sql: string, ...args: (string | number)[]) => {
    const db = createClient({ url: process.env.DATABASE_URL! });
    try {
      return (await db.execute({ sql, args })).rows as unknown as T[];
    } finally {
      db.close();
    }
  };
  let isoWeek: (week: string) => { label: string };
  let wandaId = 0;
  let williId = 0;
  let poolCarId = 0;

  before(async () => {
    ({ isoWeek } = await import('../dist/domain/report.js'));
    // Settle what earlier tests left open, so the pool starts at 0.
    const open = (await get(admin)).body;
    if (open.pool > 0) {
      const lines = [provisionLine(open.sellers[0].userId, open.pool)];
      assert.equal((await post(payoutBody(open.pool, lines))).status, 201);
    }
    assert.equal((await get(admin)).body.pool, 0);
    await invite('wanda@example.test', 'Wanda');
    await invite('willi@example.test', 'Willi');
    wandaId = await idOf('wanda@example.test');
    williId = await idOf('willi@example.test');
    for (const id of [wandaId, williId]) {
      assert.equal((await call(admin, 'PATCH', `/api/users/${id}`, { employedFrom: lastWeek })).status, 204);
    }
    poolCarId = await addCar({ name: 'Weekly Pool Car', category: 'core', costPrice: 10_000, margin: 1000 });
    await call(admin, 'PUT', `/api/weekly/${poolCarId}`, { quota: 10 });
  });

  test('a base line for a KW after the payout KW is refused', async () => {
    const res = await post({
      weekStart: lastWeek,
      payPool: false,
      pool: 0,
      lines: [base(wandaId, thisWeek, 5_000)],
    });
    assert.equal(res.status, 400);
    assert.match(res.body.message, /nach der Auszahlungswoche/);
  });

  test('members: everyone employed, with the base from the rank, also without a sale', async () => {
    assert.equal((await call(admin, 'PATCH', `/api/users/${williId}`, { rank: 'praktikant' })).status, 204);
    const res = await get(admin);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.rates, RATES);
    const wanda = res.body.members.find((m: any) => m.userId === wandaId);
    assert.deepEqual(wanda, {
      userId: wandaId,
      name: 'Wanda',
      iban: '',
      rank: 'angestellt',
      deleted: false,
      dueWeeks: [lastWeek, thisWeek],
      base: 10_000,
      provision: 0,
    });
    assert.equal((await memberOf(williId)).base, 5_000, 'Praktikant: 2 500 for each of 2 KW');
    const leitung = res.body.members.find((m: any) => m.name === 'Leitung');
    assert.equal(leitung.rank, 'leitung');
    assert.equal(leitung.base, 10_000 * leitung.dueWeeks.length);
    assert.equal(leitung.dueWeeks.at(-1), thisWeek);
    // Up to an earlier KW only.
    assert.deepEqual((await memberOf(wandaId, `?week=${lastWeek}`)).dueWeeks, [lastWeek]);
  });

  test('the week of GET /api/provision must be a Monday from KW 46/2026 to the current KW', async () => {
    for (const week of ['2026-11-10', '2026-11-02', addDays(thisWeek, 7), 'garbage', '2026-02-30']) {
      assert.equal((await get(admin, `?week=${week}`)).status, 400, week);
    }
    assert.equal((await get(admin, '?week=2026-11-09')).status, 200);
  });

  test('salesmen get the pool and their share only, whatever the week', async () => {
    assert.deepEqual(Object.keys((await get(anna)).body).sort(), ['eligible', 'myShare', 'pool']);
  });

  test('a payout is refused for bad weeks, users, kinds and amounts', async () => {
    const history = (await get(admin)).body.history.length;
    const line = base(wandaId, lastWeek, 100);
    const bad = async (label: string, body: unknown) => assert.equal((await post(body)).status, 400, label);
    for (const week of ['2026-12-23', '2026-11-02', addDays(thisWeek, 7), 'garbage']) {
      await bad(`payout week ${week}`, payoutBody(0, [line], { weekStart: week }));
    }
    for (const week of ['2026-12-23', '2026-11-02', addDays(thisWeek, 7)]) {
      await bad(`base week ${week}`, payoutBody(0, [{ ...line, weekStart: week }]));
    }
    await bad('base without a week', payoutBody(0, [{ userId: wandaId, kind: 'base', amount: 100 }]));
    await bad('unknown kind', payoutBody(0, [{ ...line, kind: 'gift' }]));
    await bad('unknown user', payoutBody(0, [base(99_999, lastWeek, 100)]));
    await bad('negative', payoutBody(0, [{ ...line, amount: -1 }]));
    await bad('fraction', payoutBody(0, [{ ...line, amount: 10.5 }]));
    await bad('too high', payoutBody(0, [{ ...line, amount: 1e9 }]));
    await bad('same base twice', payoutBody(0, [line, line]));
    await bad('payPool missing', { weekStart: thisWeek, pool: 0, lines: [line] });
    // The stand-in account for former sellers is no member.
    const standIn = 'ehemalige-test@benefactor.invalid';
    await query(
      "insert into users (email, name, role, active, rank) values (?, 'Ehemalige', 'sales', 0, 'angestellt')",
      standIn,
    );
    try {
      const [{ id }] = await query<{ id: number }>('select id from users where email = ?', standIn);
      await bad('stand-in', payoutBody(0, [base(id, lastWeek, 100)]));
      assert.equal(
        (await members()).some((m) => m.userId === id),
        false,
      );
      assert.equal((await call(admin, 'PATCH', `/api/users/${id}`, { rank: 'ceo' })).status, 400);
    } finally {
      await query('delete from users where email = ?', standIn);
    }
    assert.equal((await get(admin)).body.history.length, history, 'nothing stored');
  });

  test('a payout without a pool sale stores the base per KW and the KW is no longer due', async () => {
    const res = await post(payoutBody(0, [base(wandaId, lastWeek, 5_000)], { weekStart: lastWeek }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(typeof res.body.id, 'number');
    assert.equal(res.body.warning, undefined);
    // Base for last KW and none since: only this KW is left.
    assert.deepEqual((await memberOf(wandaId)).dueWeeks, [thisWeek]);
    const [first] = (await get(admin)).body.history;
    assert.deepEqual(
      [first.id, first.weekStart, first.pool, first.lines],
      [
        res.body.id,
        lastWeek,
        0,
        [{ userId: wandaId, name: 'Wanda', kind: 'base', weekStart: lastWeek, amount: 5_000, note: '' }],
      ],
    );
    const [log] = await query("select text, link from activities where kind = 'payout' order by id desc limit 1");
    assert.equal(String(log.text), `Auszahlung ${isoWeek(lastWeek).label}: 5.000 $ an 1 Mitglied`);
    assert.equal(String(log.link), '/buchhaltung');
  });

  test('a second payout for a KW that has one is allowed, with a warning', async () => {
    const res = await post(payoutBody(0, [bonus(williId, 200, 'Nachtrag')], { weekStart: lastWeek, payPool: false }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.warning, 'week_has_payout');
  });

  test('a payout with base lines for two KW stores both', async () => {
    const res = await post(payoutBody(0, [base(williId, lastWeek, 2_500), base(williId, thisWeek, 2_500)]));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.deepEqual((await memberOf(williId)).dueWeeks, [], 'nothing due; still listed, employed this KW');
    const [first] = (await get(admin)).body.history;
    assert.deepEqual(
      first.lines.map((l: any) => [l.kind, l.weekStart, l.amount]),
      [
        ['base', lastWeek, 2_500],
        ['base', thisWeek, 2_500],
      ],
    );
    assert.equal(first.weekStart, thisWeek);
  });

  test('a KW is paid once: the same payout twice is refused with 409 and writes nothing', async () => {
    await invite('twice@example.test', 'Twice');
    const id = await idOf('twice@example.test');
    assert.equal((await call(admin, 'PATCH', `/api/users/${id}`, { employedFrom: lastWeek })).status, 204);
    const body = payoutBody(0, [base(id, lastWeek, 5_000), bonus(id, 100)]);
    assert.equal((await post(body)).status, 201);
    const history = (await get(admin)).body.history.length;
    const again = await post(body);
    assert.equal(again.status, 409);
    assert.equal(again.body.message, `Grundgehalt für Twice in ${isoWeek(lastWeek).label} ist schon ausgezahlt.`);
    // Also from another payout, and for a later KW of the same request.
    const other = payoutBody(0, [base(id, thisWeek, 5_000), base(id, lastWeek, 5_000)], { payPool: false });
    assert.equal((await post(other)).status, 409);
    const after = (await get(admin)).body;
    assert.equal(after.history.length, history, 'nothing written');
    assert.deepEqual((await memberOf(id)).dueWeeks, [thisWeek]);
  });

  test('a base line needs the member to be employed in that KW', async () => {
    await invite('short@example.test', 'Short');
    const id = await idOf('short@example.test');
    const patch = { employedFrom: lastWeek, employedUntil: addDays(lastWeek, 2) };
    assert.equal((await call(admin, 'PATCH', `/api/users/${id}`, patch)).status, 204);
    const history = (await get(admin)).body.history.length;
    const late = await post(payoutBody(0, [base(id, thisWeek, 5_000)]));
    assert.equal(late.status, 400);
    assert.equal(late.body.message, `Short war in ${isoWeek(thisWeek).label} nicht angestellt.`);
    const early = await post(payoutBody(0, [base(id, addDays(lastWeek, -7), 5_000)]));
    assert.equal(early.status, 400);
    assert.equal((await get(admin)).body.history.length, history);
    // A week the member is employed in on one day only counts in full.
    assert.equal((await post(payoutBody(0, [base(id, lastWeek, 5_000)]))).status, 201);
  });

  test('a deleted member who left mid-way is still paid for the weeks of their employment', async () => {
    await invite('leaver@example.test', 'Leaver');
    const id = await idOf('leaver@example.test');
    assert.equal((await call(admin, 'PATCH', `/api/users/${id}`, { employedFrom: lastWeek })).status, 204);
    assert.equal((await call(admin, 'PATCH', `/api/users/${id}`, { active: false })).status, 204);
    assert.equal((await call(admin, 'DELETE', `/api/users/${id}`)).status, 204);
    const [row] = await query('select employed_until from users where id = ?', id);
    assert.equal(String(row.employed_until), berlinDay(), 'deleting ends the employment today');
    const leaver = await memberOf(id);
    assert.equal(leaver.deleted, true);
    assert.deepEqual(leaver.dueWeeks, [lastWeek, thisWeek]);
    // An end date that was set stays.
    await invite('early@example.test', 'Early');
    const early = await idOf('early@example.test');
    assert.equal(
      (await call(admin, 'PATCH', `/api/users/${early}`, { employedFrom: '2026-11-20', employedUntil: '2026-12-01' }))
        .status,
      204,
    );
    await call(admin, 'PATCH', `/api/users/${early}`, { active: false });
    assert.equal((await call(admin, 'DELETE', `/api/users/${early}`)).status, 204);
    const [kept] = await query('select employed_until from users where id = ?', early);
    assert.equal(String(kept.employed_until), '2026-12-01');
  });

  test('an invited member is owed Grundgehalt from the week of the invitation', async () => {
    await invite('fresh@example.test', 'Fresh');
    const id = await idOf('fresh@example.test');
    const [row] = await query('select employed_from from users where id = ?', id);
    assert.equal(String(row.employed_from), berlinDay());
    assert.deepEqual((await memberOf(id)).dueWeeks, [thisWeek]);
  });

  test('Grundgehalt is only due from SYSTEM_START: older KW were paid in the sheet', async () => {
    const id = await idOf('twice@example.test');
    const real = process.env.SYSTEM_START;
    delete process.env.SYSTEM_START; // the app's default: KW 1/2027
    try {
      const { SYSTEM_START } = await import('../src/domain/rules.ts');
      assert.equal(SYSTEM_START, '2027-01-04');
      for (const m of await members(`?week=${thisWeek}`)) {
        assert.ok(
          m.dueWeeks.every((w: string) => w >= SYSTEM_START),
          m.name,
        );
      }
      const old = await post(payoutBody(0, [base(wandaId, '2026-12-21', 5_000)], { weekStart: thisWeek }));
      assert.equal(old.status, 400, JSON.stringify(old.body));
      assert.match(old.body.message, /erst ab KW 1 \(2027\)/);
      const history = (await get(admin)).body.history.length;
      assert.equal((await post(payoutBody(0, [base(id, '2026-11-09', 100)]))).status, 400);
      assert.equal((await get(admin)).body.history.length, history);
    } finally {
      process.env.SYSTEM_START = real;
    }
  });

  test('a member deleted before the migration (last day set from the deletion) is not offered anything after it', async () => {
    const old = '2026-12-02T09:30:00.000Z';
    await query(
      "insert into users (email, name, role, active, rank, deleted_at, employed_until) values ('old-gone@example.test', 'OldGone', 'sales', 0, 'angestellt', ?, substr(?, 1, 10))",
      old,
      old,
    );
    const [{ id }] = await query<{ id: number }>("select id from users where email = 'old-gone@example.test'");
    const real = process.env.SYSTEM_START;
    process.env.SYSTEM_START = '2026-12-14'; // the history up to here is paid or imported
    try {
      assert.equal(await memberOf(id), undefined, 'not offered this KW');
      assert.equal(await memberOf(id, '?week=2026-12-14'), undefined);
      const refused = await post(payoutBody(0, [base(id, thisWeek, 100)]));
      assert.equal(refused.status, 400);
    } finally {
      process.env.SYSTEM_START = real;
    }
    await query('delete from users where id = ?', id);
  });

  test('a member deleted this week is offered this KW and none after it', async () => {
    await invite('midweek@example.test', 'Midweek');
    const id = await idOf('midweek@example.test');
    assert.equal((await call(admin, 'PATCH', `/api/users/${id}`, { active: false })).status, 204);
    assert.equal((await call(admin, 'DELETE', `/api/users/${id}`)).status, 204);
    const m = await memberOf(id);
    assert.equal(m.deleted, true);
    assert.deepEqual(m.dueWeeks, [thisWeek], 'invited and deleted this week: this KW only');
    assert.equal(await memberOf(id, `?week=${lastWeek}`), undefined, 'not employed in the week before');
  });

  test('a member deleted during the chosen KW with nothing due is not listed; a live member still is', async () => {
    const day = addDays(lastWeek, 2);
    await query(
      "insert into users (email, name, role, active, rank, deleted_at, employed_until) values ('gone-nothing@example.test', 'GoneNothing', 'sales', 0, 'angestellt', ?, ?)",
      `${day}T09:30:00.000Z`,
      day,
    );
    const [{ id }] = await query<{ id: number }>("select id from users where email = 'gone-nothing@example.test'");
    const real = process.env.SYSTEM_START;
    process.env.SYSTEM_START = thisWeek; // nothing before this KW is due
    try {
      assert.equal(await memberOf(id, `?week=${lastWeek}`), undefined, 'deleted, nothing due');
      assert.ok(await memberOf(williId, `?week=${lastWeek}`), 'a live member employed that week stays');
    } finally {
      process.env.SYSTEM_START = real;
    }
    await query('delete from users where id = ?', id);
  });

  test('a bonus for a past KW that is fully paid: the employed members are listed and a bonus-only payout works', async () => {
    const week = lastWeek;
    const listed = (await members(`?week=${week}`)).filter((m) => m.dueWeeks.length === 0);
    assert.ok(listed.length > 0, 'members without Grundgehalt due are listed for that KW');
    assert.ok(listed.some((m) => m.userId === williId));
    assert.equal(await memberOf(await idOf('fresh@example.test'), `?week=${week}`), undefined, 'not yet employed');
    const res = await post(payoutBody(0, [bonus(williId, 300, 'Weihnachten')], { weekStart: week, payPool: false }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
  });

  test('a payout without lines is not in the history and gives no week_has_payout warning', async () => {
    const week = addDays(thisWeek, -14);
    await query(
      "insert into payouts (created_at, created_by, pool, week_start) values ('2026-12-01T00:00:00Z', 1, 0, ?)",
      week,
    );
    const res = await post(payoutBody(0, [bonus(williId, 100)], { weekStart: week, payPool: false }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.warning, undefined, 'only an empty payout was there');
    const history = (await get(admin)).body.history as any[];
    assert.ok(history.every((p) => p.lines.length > 0));
    assert.equal(history.filter((p) => p.weekStart === week).length, 1);
  });

  test('a payout pays the base of every member, a pool of 0 included', async () => {
    const due = await members();
    assert.ok(due.length >= 4);
    const lines = due.flatMap((m) => m.dueWeeks.map((w: string) => base(m.userId, w, m.base / m.dueWeeks.length)));
    const res = await post(payoutBody(0, lines));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.deepEqual(
      (await members()).filter((m) => m.dueWeeks.length),
      [],
    );
  });

  test('payPool off: a late bonus for a past KW leaves the open pool and its sales untouched', async () => {
    const sold = await call(anna, 'POST', '/api/sales', sale(poolCarId, { salePrice: 20_000, status: 'delivered' }));
    assert.equal(sold.status, 201, JSON.stringify(sold.body));
    const before = (await get(admin)).body;
    assert.equal(before.pool, 2_500);
    const lines = [bonus(annaId, 500, 'Weihnachten'), bonus(benId, 300)];
    // Any pool figure is ignored: nothing is settled. A Provision line is refused.
    const withShare = payoutBody(0, [provisionLine(annaId, 100)], { weekStart: lastWeek, payPool: false });
    assert.equal((await post(withShare)).status, 400);
    const res = await post(payoutBody(123, lines, { weekStart: lastWeek, payPool: false }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const after = (await get(admin)).body;
    assert.equal(after.pool, 2_500);
    assert.deepEqual(
      after.sellers.map((s: any) => s.userId),
      [annaId],
    );
    assert.equal(after.history[0].pool, 0);
    const mine = (await call(admin, 'GET', '/api/sales')).body.find((s: any) => s.id === sold.body.id);
    assert.equal(mine.payoutId, null);
  });

  test('a Provision line only for sellers in the pool, none above the pool, and the pool must match', async () => {
    assert.equal((await post(payoutBody(2_500, [provisionLine(benId, 100)]))).status, 400, 'Ben has no pool sale');
    assert.equal((await post(payoutBody(2_500, [provisionLine(annaId, 2_600)]))).status, 400);
    assert.equal((await post(payoutBody(2_400, [provisionLine(annaId, 100)]))).status, 409);
    const member = await memberOf(annaId);
    assert.equal(member.provision, 2_500);
    assert.equal((await memberOf(benId))?.provision ?? 0, 0);
  });

  test('the pool is not paid out without a Provision line', async () => {
    await invite('fred@example.test', 'Fred');
    const fred = await idOf('fred@example.test');
    assert.equal((await call(admin, 'PATCH', `/api/users/${fred}`, { employedFrom: thisWeek })).status, 204);
    const res = await post(payoutBody(2_500, [base(fred, thisWeek, 5_000)]));
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Der Topf wird ohne Provisionsanteile ausgezahlt.');
    assert.equal((await get(admin)).body.pool, 2_500, 'nothing settled');
    assert.deepEqual((await memberOf(fred)).dueWeeks, [thisWeek], 'nothing stored');
    // Without the pool the same base line is fine.
    assert.equal((await post(payoutBody(0, [base(fred, thisWeek, 5_000)], { payPool: false }))).status, 201);
  });

  test("a salesman sees their own payout lines on the profile, not other members'", async () => {
    const bonuses = async (cookie: string) =>
      (await call(cookie, 'GET', '/api/profile')).body.payouts.filter((p: any) => p.kind === 'bonus' && p.amount > 1);
    // Newest payout first; Anna also has base lines from the payout of everyone.
    assert.deepEqual(await bonuses(anna), [{ weekStart: lastWeek, kind: 'bonus', amount: 500, note: 'Weihnachten' }]);
    assert.deepEqual(await bonuses(ben), [{ weekStart: lastWeek, kind: 'bonus', amount: 300, note: '' }]);
    assert.equal((await call(anna, 'GET', `/api/users/${benId}/profile`)).status, 403);
    const own = (await call(anna, 'GET', '/api/profile')).body.payouts;
    assert.equal(own[0].kind, 'bonus', 'the newest payout comes first');
    assert.deepEqual((await call(admin, 'GET', `/api/users/${annaId}/profile`)).body.payouts, own);
    assert.deepEqual((await call(anna, 'GET', `/api/users/${annaId}/profile`)).body.payouts, own);
  });

  test('settling the pool pays the Provision lines and settles the sales', async () => {
    const res = await post(payoutBody(2_500, [provisionLine(annaId, 2_500), bonus(benId, 1)]));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal((await get(admin)).body.pool, 0);
  });

  test('a member cannot change their own rank; management changes others, with a log line', async () => {
    const me = (await call(admin, 'GET', '/api/auth/me')).body.id;
    const own = await call(admin, 'PATCH', `/api/users/${me}`, { rank: 'praktikant' });
    assert.equal(own.status, 400);
    assert.equal(own.body.message, 'Du kannst deinen eigenen Rang nicht ändern.');
    assert.equal(
      (await call(admin, 'PATCH', `/api/users/${me}`, { rank: 'leitung' })).status,
      204,
      'unchanged is fine',
    );
    assert.equal((await call(anna, 'PATCH', `/api/users/${benId}`, { rank: 'praktikant' })).status, 403);
    assert.equal((await call(admin, 'PATCH', `/api/users/${benId}`, { rank: 'boss' })).status, 400);
    for (const removed of ['ceo', 'stellv_leitung', 'it'])
      assert.equal((await call(admin, 'PATCH', `/api/users/${benId}`, { rank: removed })).status, 400);
    assert.equal((await call(admin, 'PATCH', `/api/users/${benId}`, { rank: 'praktikant' })).status, 204);
    const ben = (await call(admin, 'GET', '/api/users')).body.find((u: any) => u.id === benId);
    assert.equal(ben.rank, 'praktikant');
    // The log line belongs to the member who made the change.
    const [last] = (await call(admin, 'GET', `/api/users/${me}/activities`)).body;
    assert.equal(last.text, 'Ben: Rang Praktikant');
    assert.equal((await call(admin, 'PATCH', `/api/users/${benId}`, { rank: 'angestellt' })).status, 204);
  });

  test('employment dates are real days, in order, and can be cleared', async () => {
    const patch = (body: unknown) => call(admin, 'PATCH', `/api/users/${benId}`, body);
    assert.equal((await patch({ employedFrom: '2026-13-01' })).status, 400);
    assert.equal((await patch({ employedFrom: '2026-02-30' })).status, 400);
    assert.equal((await patch({ employedFrom: '1.12.2026' })).status, 400);
    assert.equal((await patch({ employedFrom: '2026-12-10', employedUntil: '2026-12-01' })).status, 400);
    assert.equal((await patch({ employedFrom: '2026-12-10', employedUntil: '2026-12-20' })).status, 204);
    assert.equal((await patch({ employedUntil: '2026-12-01' })).status, 400, 'before the stored start');
    const row = (await call(admin, 'GET', '/api/users')).body.find((u: any) => u.id === benId);
    assert.deepEqual([row.employedFrom, row.employedUntil], ['2026-12-10', '2026-12-20']);
    assert.equal((await patch({ employedFrom: null, employedUntil: null })).status, 204);
    const cleared = (await call(admin, 'GET', '/api/users')).body.find((u: any) => u.id === benId);
    assert.deepEqual([cleared.employedFrom, cleared.employedUntil], [null, null]);
  });

  test('the weekly rates are a setting: all ranks come back, only management changes them', async () => {
    const markup = (await call(admin, 'GET', '/api/settings')).body.catalogMarkup;
    assert.deepEqual((await call(admin, 'GET', '/api/settings')).body.salaryRates, RATES);
    assert.equal((await call(anna, 'PUT', '/api/settings', { salaryRates: { it: 1 } })).status, 403);
    for (const salaryRates of [{ it: -1 }, { it: 1_000_001 }, { it: 1.5 }, { boss: 5 }, { it: '5' }, 'x']) {
      assert.equal(
        (await call(admin, 'PUT', '/api/settings', { salaryRates })).status,
        400,
        JSON.stringify(salaryRates),
      );
    }
    assert.equal((await call(admin, 'PUT', '/api/settings', { salaryRates: { angestellt: 5_200 } })).status, 204);
    const settings = (await call(admin, 'GET', '/api/settings')).body;
    assert.deepEqual(settings.salaryRates, { ...RATES, angestellt: 5_200 });
    assert.equal(settings.catalogMarkup, markup, 'the markup stays when only rates are sent');
    // A new member's base follows the changed rate; the old payouts do not.
    await invite('rate@example.test', 'Rate');
    assert.equal(
      (await memberOf(await idOf('rate@example.test'))).base,
      5_200 * (await members()).find((m) => m.name === 'Rate').dueWeeks.length,
    );
    assert.equal(
      (await call(admin, 'PUT', '/api/settings', { catalogMarkup: markup, salaryRates: RATES })).status,
      204,
    );
    assert.deepEqual((await call(admin, 'GET', '/api/settings')).body.salaryRates, RATES);
  });
});

describe('car prices and settings', () => {
  const entry = async (cookie: string, id: number) =>
    (await call(cookie, 'GET', '/api/catalog')).body.find((c: any) => c.id === id);
  let carId = 0;

  before(async () => {
    carId = await addCar({ name: 'Price Car', category: 'upscale', costPrice: 130_000, margin: 225 });
  });

  test('car prices are calculated from EK and margin', async () => {
    const car = await entry(admin, carId);
    assert.equal(car.margin, 225);
    assert.equal(car.weekPrice, 160_000);
    assert.equal(car.catalogPrice, 220_000);
    assert.equal(car.listPrice, 220_000); // not in the week, no showroom unit: on request
    assert.equal(car.imageUrl, null);
  });

  test('salesmen get EK, margin and VK Katalog too, but only cars they can sell', async () => {
    const car = await entry(admin, carId);
    for (const key of ['costPrice', 'margin', 'catalogPrice']) assert.ok(key in car, key);
    const all = (await call(anna, 'GET', '/api/catalog')).body;
    assert.ok(all.every((c: any) => typeof c.costPrice === 'number' && typeof c.margin === 'number'));
    // Cars a salesman cannot sell are not sent at all (this one is on request).
    const sellerList = (await call(anna, 'GET', '/api/catalog')).body;
    assert.equal(
      sellerList.find((c: any) => c.id === carId),
      undefined,
    );
    const forSales = (await call(anna, 'GET', '/api/catalog')).body;
    assert.ok(forSales.length > 0);
    assert.ok(
      forSales.every((c: any) => c.inWeek || c.units.length > 0),
      'in the week (also as restock) or in stock',
    );
  });

  test('editing a car changes its prices', async () => {
    const body = {
      name: 'Price Car',
      maker: 'Pfister',
      klass: 'Supersportwagen',
      category: 'upscale',
      costPrice: 130_000,
      margin: 300,
    };
    assert.equal((await call(admin, 'PUT', `/api/cars/${carId}`, body)).status, 204);
    const car = await entry(admin, carId);
    assert.equal(car.weekPrice, 169_000);
    assert.equal(car.maker, 'Pfister');
    assert.equal(car.businessPrice, null);
    assert.equal(car.note, '');
    assert.equal((await call(admin, 'PUT', '/api/cars/99999', body)).status, 404);
    assert.equal((await call(admin, 'PUT', `/api/cars/${carId}`, { ...body, name: 'Quota Car' })).status, 409);
    assert.equal((await call(admin, 'PUT', `/api/cars/${carId}`, { ...body, margin: 22.5 })).status, 400);
  });

  test('the van flag round-trips through car create and edit and is in the catalogue', async () => {
    const body = {
      name: 'Jogger Test',
      maker: 'Benefactor',
      klass: 'Van',
      // Not special: unticking Van on a Sondermodell van is refused (it would become a Sondermodell).
      category: 'core',
      costPrice: 50_000,
      margin: 200,
    };
    const created = await call(admin, 'POST', '/api/cars', { ...body, van: true });
    assert.equal(created.status, 201);
    const id = created.body.id;
    assert.equal((await entry(admin, id)).van, true);
    assert.equal((await call(admin, 'PUT', `/api/cars/${id}`, { ...body, van: false })).status, 204);
    assert.equal((await entry(admin, id)).van, false);
    assert.equal((await call(admin, 'PUT', `/api/cars/${id}`, { ...body, van: true })).status, 204);
    assert.equal((await entry(admin, id)).van, true);
    assert.equal((await call(admin, 'PUT', `/api/cars/${id}`, body)).status, 204);
    assert.equal((await entry(admin, id)).van, true, 'a PUT without van keeps it');
    assert.equal((await call(admin, 'PUT', `/api/cars/${id}`, { ...body, van: 'ja' })).status, 400);
    const all = (await call(admin, 'GET', '/api/catalog')).body;
    assert.ok(
      all.every((c: any) => typeof c.van === 'boolean'),
      'every catalogue entry has van',
    );
    assert.equal((await call(admin, 'DELETE', `/api/cars/${id}`)).status, 204);
  });

  test('the catalogue markup is a setting', async () => {
    const { catalogMarkup, salaryRates } = (await call(admin, 'GET', '/api/settings')).body;
    assert.equal(catalogMarkup, 625);
    assert.equal(salaryRates.angestellt, 5_000);
    assert.equal((await call(anna, 'GET', '/api/settings')).status, 403);
    assert.equal((await call(anna, 'PUT', '/api/settings', { catalogMarkup: 0 })).status, 403);
    assert.equal((await call(admin, 'PUT', '/api/settings', { catalogMarkup: -1 })).status, 400);
    assert.equal((await call(admin, 'PUT', '/api/settings', { catalogMarkup: 700 })).status, 204);
    assert.equal((await entry(admin, carId)).catalogPrice, 230_000); // 130 000 × 1.7 = 221 000
    assert.equal((await call(admin, 'PUT', '/api/settings', { catalogMarkup: 625 })).status, 204);
  });
});

describe('sale list prices', () => {
  const saleById = async (id: number) => (await call(admin, 'GET', '/api/sales')).body.find((s: any) => s.id === id);

  test('management orders on request at VK Katalog', async () => {
    // VK Woche 25 000, VK Katalog 40 000; not in the week, no showroom unit.
    const carId = await addCar({ name: 'On Request Car', category: 'core', costPrice: 20_000, margin: 250 });
    const full = await call(admin, 'POST', '/api/sales', sale(carId, { salePrice: 40_000, status: 'ordered' }));
    assert.equal(full.status, 201, JSON.stringify(full.body));
    assert.equal(full.body.approval, 'none');
    assert.equal((await saleById(full.body.id)).listPrice, 40_000);

    const discount = await call(admin, 'POST', '/api/sales', sale(carId, { salePrice: 35_000, status: 'ordered' }));
    assert.equal(discount.status, 201);
    assert.equal(discount.body.approval, 'approved');
    assert.equal((await saleById(discount.body.id)).approvalReason, 'Rabatt ab 10 %');
  });

  test('no restock while a showroom unit is free: the unit and a new order sell at VK Woche', async () => {
    // VK Woche 25 000 (EK 20 000, 25 %). Quota 1, used up below.
    const carId = await addCar({ name: 'Restock Unit Car', category: 'core', costPrice: 20_000, margin: 250 });
    assert.equal((await call(admin, 'PUT', `/api/weekly/${carId}`, { quota: 1 })).status, 204);
    assert.equal((await call(anna, 'POST', '/api/sales', sale(carId, { salePrice: 25_000 }))).status, 201);
    assert.equal((await addUnit(carId, 20_000)).status, 204);
    const car = (await call(anna, 'GET', '/api/catalog')).body.find((c: any) => c.id === carId);
    assert.equal(car.restock, false);
    assert.equal(car.listPrice, 25_000);

    const res = await call(
      anna,
      'POST',
      '/api/sales',
      sale(carId, { showroomUnitId: car.units[0].id, salePrice: 25_000 }),
    );
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.approval, 'none');
    const stored = await saleById(res.body.id);
    assert.equal(stored.listPrice, 25_000);
    assert.equal(stored.restock, false);
    assert.equal(stored.approvalReason, '');
  });

  test('the old manual restock price is gone from the weekly catalogue', async () => {
    const carId = await addCar({ name: 'No Override Car', category: 'core', costPrice: 20_000, margin: 250 });
    assert.equal((await call(admin, 'PUT', `/api/weekly/${carId}`, { priceOverride: 30_000 })).status, 204);
    const car = (await call(admin, 'GET', '/api/catalog')).body.find((c: any) => c.id === carId);
    assert.equal(car.listPrice, 25_000, 'ignored: the restock share is automatic');
    assert.equal('restockPrice' in car, false);
  });
});

describe('car pictures and showroom units', () => {
  // A real 1×1 PNG.
  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64',
  );
  const PNG2 = Buffer.concat([PNG, Buffer.from([0])]);
  const carsDir = () => join(dir, 'images', 'cars');
  let carId = 0;

  async function upload(cookie: string, id: number, bytes: Uint8Array, type = 'image/png'): Promise<Res> {
    const res = await fetch(`${base}/api/cars/${id}/image`, {
      method: 'PUT',
      headers: { origin: APP_URL, cookie, 'content-type': type },
      body: bytes,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : undefined, headers: res.headers };
  }
  const entry = async (cookie: string, id: number) =>
    (await call(cookie, 'GET', '/api/catalog')).body.find((c: any) => c.id === id);

  before(async () => {
    carId = await addCar({ name: 'Picture Car', category: 'core', costPrice: 10_000, margin: 300 });
  });

  test('an upload without a session is refused before the body is read', async () => {
    const res = await upload('', carId, Buffer.alloc(7 * 1024 * 1024, 1));
    assert.equal(res.status, 401);
  });

  test('management uploads a picture and it is served', async () => {
    const res = await upload(admin, carId, PNG);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(res.body.imageUrl, new RegExp(`^/media/cars/${carId}-[0-9a-f]{10}\\.png$`));
    assert.equal((await entry(admin, carId)).imageUrl, res.body.imageUrl);
    const file = await fetch(base + res.body.imageUrl);
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), PNG);
  });

  test('replacing a picture deletes the old file', async () => {
    const old = (await entry(admin, carId)).imageUrl.split('/').pop();
    assert.ok(existsSync(join(carsDir(), old)));
    const res = await upload(admin, carId, PNG2);
    assert.equal(res.status, 200);
    assert.notEqual(res.body.imageUrl.split('/').pop(), old);
    assert.equal(existsSync(join(carsDir(), old)), false);
    assert.deepEqual(
      readdirSync(carsDir()).filter((f) => f.startsWith(`${carId}-`)),
      [res.body.imageUrl.split('/').pop()],
    );
    // The same picture again keeps its file.
    const same = await upload(admin, carId, PNG2);
    assert.equal(same.body.imageUrl, res.body.imageUrl);
    assert.ok(existsSync(join(carsDir(), same.body.imageUrl.split('/').pop())));
  });

  test('salesmen cannot change pictures', async () => {
    assert.equal((await upload(anna, carId, PNG)).status, 403);
    assert.equal((await call(anna, 'DELETE', `/api/cars/${carId}/image`)).status, 403);
    assert.equal((await call(anna, 'DELETE', '/api/showroom/1')).status, 403);
  });

  test('bytes that are not a picture are refused', async () => {
    const res = await upload(admin, carId, Buffer.from('this is not a picture'));
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Bild ungültig.');
    assert.equal((await call(admin, 'PUT', `/api/cars/${carId}/image`, { image: 'x' })).status, 400);
  });

  test('a picture for an unknown car is not found', async () => {
    assert.equal((await upload(admin, 99_999, PNG)).status, 404);
    assert.equal((await call(admin, 'DELETE', '/api/cars/99999/image')).status, 404);
  });

  test('a picture over 8 MB is refused with 413', async () => {
    const big = Buffer.alloc(9 * 1024 * 1024);
    PNG.copy(big);
    const res = await upload(admin, carId, big);
    assert.equal(res.status, 413);
    assert.equal(res.body.message, 'Datei ist zu groß (max. 8 MB).');
  });

  test('a missing picture is a 404, not the app page', async () => {
    const res = await fetch(`${base}/media/cars/missing.webp`);
    assert.equal(res.status, 404);
    assert.equal(res.headers.get('content-type')?.includes('text/html') ?? false, false);
  });

  test('removing a picture deletes the file', async () => {
    const file = (await entry(admin, carId)).imageUrl.split('/').pop();
    assert.equal((await call(admin, 'DELETE', `/api/cars/${carId}/image`)).status, 204);
    assert.equal((await entry(admin, carId)).imageUrl, null);
    assert.equal(existsSync(join(carsDir(), file)), false);
    assert.equal((await call(admin, 'DELETE', `/api/cars/${carId}/image`)).status, 204);
  });

  test('a showroom unit can be removed unless a sale refers to it', async () => {
    const unitCar = await addCar({ name: 'Unit Car', category: 'core', costPrice: 10_000, margin: 300 });
    await addUnit(unitCar, 10_000);
    await addUnit(unitCar, 11_000);
    const [free, sold] = (await entry(admin, unitCar)).units;

    const s = await call(anna, 'POST', '/api/sales', sale(unitCar, { showroomUnitId: sold.id, salePrice: 11_000 }));
    assert.equal(s.status, 201, JSON.stringify(s.body));
    const res = await call(admin, 'DELETE', `/api/showroom/${sold.id}`);
    assert.equal(res.status, 409);
    assert.equal(res.body.message, 'Aussteller gehört zu einem Verkauf.');
    // Also when the sale was rejected.
    assert.equal(
      (await call(admin, 'PATCH', `/api/sales/${s.body.id}/approval`, { approval: 'rejected' })).status,
      204,
    );
    assert.equal((await call(admin, 'DELETE', `/api/showroom/${sold.id}`)).status, 409);
    // The rejected sale frees the unit for selling, but it cannot be removed: the page must know.
    const units = (await entry(admin, unitCar)).units;
    assert.deepEqual(
      units.map((u: any) => [u.id, u.removable]),
      [
        [free.id, true],
        [sold.id, false],
      ],
    );

    assert.equal((await call(admin, 'DELETE', `/api/showroom/${free.id}`)).status, 204);
    assert.deepEqual(
      (await entry(admin, unitCar)).units.map((u: any) => u.id),
      [sold.id],
    );
    assert.equal((await call(admin, 'DELETE', `/api/showroom/${free.id}`)).status, 404);
  });
});

describe('pickup at the port', () => {
  let carId = 0;
  const salesOf = async (cookie: string) => (await call(cookie, 'GET', '/api/sales')).body;
  const newSale = async (o: Record<string, unknown> = {}) => {
    const res = await call(ben, 'POST', '/api/sales', sale(carId, { plate: '', status: 'port', ...o }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.id as number;
  };

  before(async () => {
    carId = await addCar({ name: 'Pickup Car', category: 'core', costPrice: 10_000, margin: 1000 });
    await call(admin, 'PUT', `/api/weekly/${carId}`, { quota: 10 });
  });

  test('reaching the dealership needs a Kennzeichen', async () => {
    const id = await newSale();
    const status = (body: unknown) => call(ben, 'PATCH', `/api/sales/${id}/status`, body);
    assert.equal((await status({ status: 'dealer' })).status, 400);
    assert.equal((await status({ status: 'dealer', plate: '   ' })).status, 400);
    assert.equal((await status({ status: 'dealer', plate: null })).status, 400);
    assert.equal((await status({ status: 'dealer', plate: 'x'.repeat(21) })).status, 400);
    assert.equal((await status({ status: 'dealer', plate: ' LS 777 ' })).status, 204);
    assert.equal((await salesOf(ben)).find((s: any) => s.id === id).plate, 'LS 777');
  });

  test('management sees who picked the car up and when; salesmen do not', async () => {
    const id = await newSale();
    assert.equal(
      (await call(ben, 'PATCH', `/api/sales/${id}/status`, { status: 'dealer', plate: 'LS 778' })).status,
      204,
    );
    const managed = (await salesOf(admin)).find((s: any) => s.id === id);
    assert.equal(managed.pickedUpByName, 'Ben');
    assert.ok(Date.now() - Date.parse(managed.pickedUpAt) < 60_000);
    const own = (await salesOf(ben)).find((s: any) => s.id === id);
    for (const key of ['pickedUpBy', 'pickedUpByName', 'pickedUpAt']) assert.equal(key in own, false, key);
  });

  test('handing over keeps the pickup; going back before the dealership clears it', async () => {
    const id = await newSale();
    const status = (cookie: string, body: unknown) => call(cookie, 'PATCH', `/api/sales/${id}/status`, body);
    assert.equal((await status(ben, { status: 'dealer', plate: 'LS 779' })).status, 204);
    assert.equal((await status(ben, { status: 'delivered' })).status, 204);
    // Back from delivered: the Kennzeichen is already there, and the pickup stays Ben's.
    assert.equal((await status(admin, { status: 'dealer' })).status, 204);
    assert.equal((await salesOf(admin)).find((s: any) => s.id === id).pickedUpByName, 'Ben');
    assert.equal((await status(admin, { status: 'port' })).status, 204);
    const back = (await salesOf(admin)).find((s: any) => s.id === id);
    assert.equal(back.pickedUpByName, null);
    assert.equal(back.pickedUpAt, null);
    assert.equal(back.plate, 'LS 779');
  });

  test('a sale that starts at the dealership needs a Kennzeichen too', async () => {
    const res = await call(ben, 'POST', '/api/sales', sale(carId, { plate: '', status: 'dealer' }));
    assert.equal(res.status, 400);
    assert.match(res.body.message, /Kennzeichen/);
  });
});

describe('reservations', () => {
  const HOURS_48 = 48 * 3_600_000;
  const db = () => createClient({ url: `file:${join(dir, 'test.db').replaceAll('\\', '/')}` });
  const saleOf = async (cookie: string, id: number) =>
    (await call(cookie, 'GET', '/api/sales')).body.find((s: any) => s.id === id);
  const quotaLeft = async (carId: number) =>
    (await call(admin, 'GET', '/api/catalog')).body.find((c: any) => c.id === carId).quotaLeft;
  const pool = async () => (await call(admin, 'GET', '/api/provision')).body.pool;
  const status = (cookie: string, id: number, body: unknown) => call(cookie, 'PATCH', `/api/sales/${id}/status`, body);
  /** VK Woche 12 000 (EK 10 000, 20 %): 10 % off is 10 800, still above EK. */
  const newCar = async (name: string, quota = 1) => {
    const id = await addCar({ name, category: 'core', costPrice: 10_000, margin: 200 });
    assert.equal((await call(admin, 'PUT', `/api/weekly/${id}`, { quota })).status, 204);
    return id;
  };
  const create = async (cookie: string, carId: number, o: Record<string, unknown>) => {
    const res = await call(cookie, 'POST', '/api/sales', sale(carId, o));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.id as number;
  };
  const expire = async (id: number) => {
    const client = db();
    await client.execute({
      sql: 'UPDATE sales SET reserved_until = ? WHERE id = ?',
      args: [new Date(Date.now() - 1000).toISOString(), id],
    });
    client.close();
  };

  test('a sale that needs approval is reserved for 48 h and is paid only after approval', async () => {
    const carId = await newCar('Reserve Car A', 3);
    const id = await create(anna, carId, { salePrice: 10_800, status: 'paid' });
    const s = await saleOf(anna, id);
    assert.equal(s.status, 'reserved');
    assert.equal(s.approval, 'pending');
    assert.equal(s.reservationExpired, false);
    assert.ok(Math.abs(Date.parse(s.reservedUntil) - (Date.now() + HOURS_48)) < 60_000);

    const res = await status(anna, id, { status: 'paid' });
    assert.equal(res.status, 409);
    assert.match(res.body.message, /Freigabe/);

    const before = await pool();
    assert.equal((await call(admin, 'PATCH', `/api/sales/${id}/approval`, { approval: 'approved' })).status, 204);
    assert.equal(await pool(), before, 'approved but unpaid does not count');
    assert.equal((await status(anna, id, { status: 'paid' })).status, 204);
    assert.equal((await saleOf(anna, id)).status, 'paid');
    assert.equal(await pool(), before, 'paid but not delivered does not count');
    assert.equal((await status(anna, id, { status: 'delivered' })).status, 204);
    assert.equal(await pool(), before + 200); // profit 800 * 25 %
  });

  test('a seller may reserve without approval; the reservation holds the car', async () => {
    const carId = await newCar('Reserve Car B');
    const id = await create(anna, carId, { status: 'reserved' });
    assert.equal((await saleOf(anna, id)).approval, 'none');
    assert.equal(await quotaLeft(carId), 0);
    // The reservation took the last quota slot: the next sale is a restock (VK Woche 12 000 + 10 000).
    const next = await call(ben, 'POST', '/api/sales', sale(carId, { salePrice: 22_000 }));
    assert.equal(next.status, 201, JSON.stringify(next.body));
    assert.equal((await saleOf(admin, next.body.id)).restock, true);
    assert.equal((await status(anna, id, { status: 'paid' })).status, 204);
  });

  test('payment goes to Bezahlt only, never back to Reserviert, and skips nothing', async () => {
    const carId = await newCar('Reserve Car C', 2);
    const id = await create(anna, carId, { status: 'reserved' });
    assert.equal((await status(anna, id, { status: 'ordered' })).status, 400);
    assert.equal((await status(anna, id, { status: 'paid' })).status, 204);
    assert.equal((await status(anna, id, { status: 'reserved' })).status, 400);
    const paid = await create(anna, carId, { status: 'paid' });
    assert.equal((await saleOf(anna, paid)).reservedUntil, null);
  });

  test('an expired reservation frees the car and can no longer be paid, approved or extended', async () => {
    const carId = await newCar('Reserve Car D');
    const id = await create(ben, carId, { salePrice: 10_800 });
    await expire(id);
    assert.equal((await saleOf(ben, id)).reservationExpired, true);
    assert.equal(await quotaLeft(carId), 1);
    assert.equal((await status(ben, id, { status: 'paid' })).status, 409);
    assert.equal((await call(admin, 'PATCH', `/api/sales/${id}/approval`, { approval: 'approved' })).status, 409);
    assert.equal((await call(admin, 'POST', `/api/sales/${id}/extend`)).status, 409);
  });

  test('only management extends a reservation, by 48 h each time', async () => {
    const carId = await newCar('Reserve Car E');
    const id = await create(anna, carId, { status: 'reserved' });
    const until = Date.parse((await saleOf(anna, id)).reservedUntil);
    assert.equal((await call(anna, 'POST', `/api/sales/${id}/extend`)).status, 403);
    assert.equal((await call(admin, 'POST', `/api/sales/${id}/extend`)).status, 204);
    assert.equal(Date.parse((await saleOf(anna, id)).reservedUntil), until + HOURS_48);
    assert.equal((await status(anna, id, { status: 'paid' })).status, 204);
    assert.equal((await call(admin, 'POST', `/api/sales/${id}/extend`)).status, 409, 'paid: nothing to extend');
  });

  test('a rejection frees the car; the seller may ask again with a new price', async () => {
    const carId = await newCar('Reserve Car F');
    const id = await create(anna, carId, { salePrice: 10_800 });
    assert.equal(
      (await call(anna, 'PATCH', `/api/sales/${id}/price`, { salePrice: 10_700 })).status,
      409,
      'not rejected',
    );
    assert.equal((await call(admin, 'PATCH', `/api/sales/${id}/approval`, { approval: 'rejected' })).status, 204);
    assert.equal(await quotaLeft(carId), 1);
    assert.equal(
      (await call(admin, 'POST', `/api/sales/${id}/extend`)).status,
      409,
      'a rejection ends the reservation',
    );

    assert.equal(
      (await call(ben, 'PATCH', `/api/sales/${id}/price`, { salePrice: 11_500 })).status,
      404,
      'not his sale',
    );
    assert.equal((await call(anna, 'PATCH', `/api/sales/${id}/price`, { salePrice: 9_000 })).status, 400, 'below EK');
    assert.equal((await call(anna, 'PATCH', `/api/sales/${id}/price`, { salePrice: 10_700 })).status, 204);
    assert.equal((await saleOf(anna, id)).approval, 'pending');
    assert.equal(await quotaLeft(carId), 0);

    assert.equal((await call(admin, 'PATCH', `/api/sales/${id}/approval`, { approval: 'rejected' })).status, 204);
    // Only one hour left of the old reservation: asking again starts a new one of 48 h.
    const client = db();
    await client.execute({
      sql: 'UPDATE sales SET reserved_until = ? WHERE id = ?',
      args: [new Date(Date.now() + 3_600_000).toISOString(), id],
    });
    client.close();
    assert.equal((await call(anna, 'PATCH', `/api/sales/${id}/price`, { salePrice: 11_500 })).status, 204);
    const s = await saleOf(anna, id);
    assert.ok(Math.abs(Date.parse(s.reservedUntil) - (Date.now() + HOURS_48)) < 60_000, s.reservedUntil);
    assert.equal(s.approval, 'none', 'under 10 % needs no approval');
    assert.equal(s.salePrice, 11_500);
    assert.equal(s.status, 'reserved');
    assert.equal((await status(anna, id, { status: 'paid' })).status, 204);
  });

  test('asking again fails when the car was taken meanwhile or the reservation ran out', async () => {
    const carId = await newCar('Reserve Car G');
    const id = await create(anna, carId, { salePrice: 10_800 });
    assert.equal((await call(admin, 'PATCH', `/api/sales/${id}/approval`, { approval: 'rejected' })).status, 204);
    const other = await create(ben, carId, { status: 'reserved' });
    assert.equal((await call(anna, 'PATCH', `/api/sales/${id}/price`, { salePrice: 11_500 })).status, 409);
    assert.equal((await call(admin, 'DELETE', `/api/sales/${other}`)).status, 204);
    await expire(id);
    assert.equal((await call(anna, 'PATCH', `/api/sales/${id}/price`, { salePrice: 11_500 })).status, 409);
  });

  test('a reserved showroom unit is paid straight into the dealership', async () => {
    const carId = await addCar({ name: 'Reserve Unit Car', category: 'core', costPrice: 10_000, margin: 200 });
    assert.equal((await addUnit(carId, 9_000)).status, 204);
    const unitId = (await call(admin, 'GET', '/api/catalog')).body.find((c: any) => c.id === carId).units[0].id;
    const id = await create(anna, carId, { showroomUnitId: unitId, salePrice: 12_000, status: 'reserved' });
    assert.equal((await saleOf(anna, id)).status, 'reserved');
    assert.equal((await status(anna, id, { status: 'paid' })).status, 400);
    assert.equal((await status(anna, id, { status: 'dealer' })).status, 204);
    assert.equal((await saleOf(admin, id)).pickedUpByName, null, 'nobody picked it up at the port');
  });

  test('management sales approve themselves and may start paid', async () => {
    const carId = await newCar('Reserve Car H');
    const id = await create(admin, carId, { salePrice: 10_800, status: 'paid' });
    const s = await saleOf(admin, id);
    assert.equal(s.status, 'paid');
    assert.equal(s.approval, 'approved');
  });
});

describe('customers', () => {
  let carId = 0;
  const customers = async (cookie: string) => (await call(cookie, 'GET', '/api/customers')).body;
  const byName = async (name: string) => (await customers(anna)).find((c: any) => c.name === name);
  const sell = async (cookie: string, o: Record<string, unknown>) => {
    const res = await call(cookie, 'POST', '/api/sales', sale(carId, { plate: '', ...o }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.id as number;
  };

  before(async () => {
    // VK Woche 12 000, EK 10 000.
    carId = await addCar({ name: 'Customer Car', category: 'core', costPrice: 10_000, margin: 200 });
    assert.equal((await call(admin, 'PUT', `/api/weekly/${carId}`, { quota: 50 })).status, 204);
  });

  test('a new name creates a customer; the same name again is the same customer', async () => {
    const first = await sell(anna, { customerName: 'Vera Loyal', phone: '555-0001', salePrice: 12_000 });
    const second = await sell(ben, { customerName: '  vera LOYAL ', phone: '', salePrice: 11_400 });
    const vera = await byName('Vera Loyal');
    assert.ok(vera, 'listed under the name as first written');
    assert.equal(vera.phone, '555-0001', 'an empty phone keeps the known one');
    const all = (await call(admin, 'GET', '/api/sales')).body;
    assert.equal(all.find((s: any) => s.id === first).customerId, vera.id);
    assert.equal(all.find((s: any) => s.id === second).customerId, vera.id);
    assert.equal((await customers(anna)).filter((c: any) => c.name.toLowerCase() === 'vera loyal').length, 1);
  });

  test('a phone is stored in one format', async () => {
    await sell(anna, { customerName: 'Phone Format Pia', phone: '0171234567', salePrice: 12_000 });
    const pia = await byName('Phone Format Pia');
    assert.equal(pia.phone, '017-123-4567');
    const all = (await call(admin, 'GET', '/api/sales')).body;
    assert.equal(all.find((s: any) => s.customerName === 'Phone Format Pia').phone, '017-123-4567');
  });

  test('a sale can pick an existing customer; a new phone number replaces the old one', async () => {
    const vera = await byName('Vera Loyal');
    await sell(anna, { customerId: vera.id, customerName: 'ignored', phone: '555-0002', salePrice: 12_000 });
    const after = await byName('Vera Loyal');
    assert.equal(after.phone, '555-0002');
    assert.equal(await byName('ignored'), undefined);
    assert.equal((await call(anna, 'POST', '/api/sales', sale(carId, { customerId: 99_999 }))).status, 404);
  });

  test('the list shows every customer with purchases, revenue, profit, average discount and last purchase', async () => {
    // Vera: 12 000 + 11 400 (5 % off) + 12 000, EK 10 000 each.
    const vera = await byName('Vera Loyal');
    assert.equal(vera.purchases, 3);
    assert.equal(vera.revenue, 35_400);
    assert.equal(vera.profit, 5_400);
    assert.equal(vera.avgDiscount, 1.7); // (0 + 5 + 0) / 3
    assert.ok(Date.now() - Date.parse(vera.lastPurchase) < 60_000);
    // Salesmen see the same as management, also customers of other sellers.
    assert.deepEqual(
      await byName('Vera Loyal'),
      (await customers(admin)).find((c: any) => c.id === vera.id),
    );
  });

  test('a sale with unknown Rabatt is left out of the average; only unknown sales give null', async () => {
    const dbFile = `file:${join(dir, 'test.db').replaceAll('\\', '/')}`;
    const setKnown = async (id: number, known: number) => {
      const client = createClient({ url: dbFile });
      await client.execute({ sql: 'UPDATE sales SET discount_known = ? WHERE id = ?', args: [known, id] });
      client.close();
    };
    const a = await sell(anna, { customerName: 'Unknown Ulla', salePrice: 11_400 }); // 5 % off
    await sell(anna, { customerName: 'Unknown Ulla', salePrice: 12_000 }); // 0 %
    assert.equal((await byName('Unknown Ulla')).avgDiscount, 2.5);
    await setKnown(a, 0);
    assert.equal((await byName('Unknown Ulla')).avgDiscount, 0, 'the 5 % sale is left out');
    const only = await sell(anna, { customerName: 'Unknown Uwe', salePrice: 11_400 });
    await setKnown(only, 0);
    assert.equal((await byName('Unknown Uwe')).avgDiscount, null);
    assert.equal((await call(admin, 'GET', '/api/sales')).body.find((s: any) => s.id === only).discountKnown, false);
  });

  test('closed reservations and open ones do not count as purchases', async () => {
    const rejected = await sell(anna, { customerName: 'Rita Maybe', salePrice: 10_800 });
    assert.equal((await call(admin, 'PATCH', `/api/sales/${rejected}/approval`, { approval: 'rejected' })).status, 204);
    await sell(anna, { customerName: 'Rita Maybe', status: 'reserved', salePrice: 12_000 });
    const rita = await byName('Rita Maybe');
    assert.equal(rita.purchases, 0);
    assert.equal(rita.revenue, 0);
    assert.equal(rita.reserved, 1, 'the open reservation is shown on its own');
    assert.equal(rita.lastPurchase, null);
  });

  test('a customer page shows all their sales, for salesmen too', async () => {
    const vera = await byName('Vera Loyal');
    const res = await call(ben, 'GET', `/api/customers/${vera.id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.name, 'Vera Loyal');
    assert.equal(res.body.sales.length, 3);
    assert.ok(
      res.body.sales.some((s: any) => s.sellerName === 'Anna'),
      'also sales by other sellers',
    );
    assert.ok(res.body.sales.every((s: any) => typeof s.costPrice === 'number' && s.carName === 'Customer Car'));
    assert.equal((await call(ben, 'GET', '/api/customers/99999')).status, 404);
  });

  test('anyone can edit a customer; names stay unique', async () => {
    const vera = await byName('Vera Loyal');
    const rita = await byName('Rita Maybe');
    const edit = (body: unknown) => call(ben, 'PATCH', `/api/customers/${vera.id}`, body);
    assert.equal((await edit({ phone: '555-0003', note: 'Stammkundin' })).status, 204);
    assert.equal((await edit({ name: ' rita maybe ' })).status, 409);
    assert.equal((await edit({ name: '' })).status, 400);
    assert.equal((await edit({ name: null })).status, 400);
    assert.equal((await call(ben, 'PATCH', '/api/customers/99999', { note: 'x' })).status, 404);
    const after = (await call(ben, 'GET', `/api/customers/${vera.id}`)).body;
    assert.deepEqual([after.name, after.phone, after.note], ['Vera Loyal', '555-0003', 'Stammkundin']);
    assert.ok(rita);
  });

  test('management deletes a customer; the sales stay, without the link', async () => {
    const id = await sell(anna, { customerName: 'Gone Soon', salePrice: 12_000 });
    const gone = await byName('Gone Soon');
    assert.equal((await call(anna, 'DELETE', `/api/customers/${gone.id}`)).status, 403);
    assert.equal((await call(admin, 'DELETE', `/api/customers/${gone.id}`)).status, 204);
    assert.equal(await byName('Gone Soon'), undefined);
    assert.equal((await call(admin, 'GET', `/api/customers/${gone.id}`)).status, 404);
    assert.equal((await call(admin, 'DELETE', `/api/customers/${gone.id}`)).status, 404);
    const kept = (await call(admin, 'GET', '/api/sales')).body.find((s: any) => s.id === id);
    assert.equal(kept.customerName, 'Gone Soon');
    assert.equal(kept.customerId, null);
    // The name is free again: a new sale creates a new customer.
    await sell(anna, { customerName: 'Gone Soon', salePrice: 12_000 });
    const again = await byName('Gone Soon');
    assert.notEqual(again.id, gone.id);
    assert.equal(again.purchases, 1);
  });
});

describe('the car list: removing cars, the whole list for salesmen, margin', () => {
  const catalog = async (cookie: string, query = '') =>
    (await call(cookie, 'GET', `/api/catalog${query}`)).body as any[];
  const entry = async (cookie: string, id: number, query = '') =>
    (await catalog(cookie, query)).find((c) => c.id === id);
  const saleOf = async (id: number) => (await call(admin, 'GET', '/api/sales')).body.find((s: any) => s.id === id);

  test('salesmen get every car with ?all=1; the plain catalogue stays what they can sell', async () => {
    const onRequest = await addCar({ name: 'List Request Car', category: 'top', costPrice: 60_000, margin: 300 });
    assert.equal(await entry(anna, onRequest), undefined);
    const all = await catalog(anna, '?all=1');
    const car = all.find((c) => c.id === onRequest);
    assert.equal(car.costPrice, 60_000);
    assert.equal(car.margin, 300);
    assert.deepEqual(
      all.map((c) => c.id),
      (await catalog(admin)).map((c) => c.id),
      'the same cars as management',
    );
    assert.deepEqual(
      (await catalog(anna, '?all=0')).map((c) => c.id),
      (await catalog(anna)).map((c) => c.id),
    );
  });

  test('management changes the margin alone; the prices follow', async () => {
    const id = await addCar({
      name: 'Margin Car',
      category: 'upscale',
      costPrice: 130_000,
      margin: 225,
      businessPrice: 150_000,
    });
    assert.equal((await entry(admin, id)).weekPrice, 160_000);
    assert.equal((await call(anna, 'PATCH', `/api/cars/${id}`, { margin: 300 })).status, 403);
    assert.equal((await call(admin, 'PATCH', `/api/cars/${id}`, { margin: 300 })).status, 204);
    const car = await entry(admin, id);
    assert.equal(car.margin, 300);
    assert.equal(car.weekPrice, 169_000);
    assert.equal(car.catalogPrice, 220_000, 'VK Katalog depends on EK only');
    assert.equal(car.businessPrice, 150_000);
    assert.equal(car.name, 'Margin Car');
    for (const margin of [22.5, -1, 10_001, '300', null]) {
      assert.equal((await call(admin, 'PATCH', `/api/cars/${id}`, { margin })).status, 400, String(margin));
    }
    assert.equal((await call(admin, 'PATCH', `/api/cars/${id}`, {})).status, 400);
    assert.equal((await call(admin, 'PATCH', '/api/cars/99999', { margin: 300 })).status, 404);
  });

  test('management removes a car: gone from every list, its sales and the pool stay', async () => {
    const id = await addCar({ name: 'Removed Car', category: 'core', costPrice: 10_000, margin: 1000 });
    assert.equal((await call(admin, 'PUT', `/api/weekly/${id}`, { quota: 5 })).status, 204);
    assert.equal((await addUnit(id, 9_000)).status, 204);
    const res = await call(anna, 'POST', '/api/sales', sale(id));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const saleId = res.body.id;
    const poolBefore = (await call(admin, 'GET', '/api/provision')).body.pool;

    assert.equal((await call(anna, 'DELETE', `/api/cars/${id}`)).status, 403);
    // Not while it has a free showroom unit.
    const refused = await call(admin, 'DELETE', `/api/cars/${id}`);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.message, 'Das Fahrzeug hat noch freie Aussteller. Erst verkaufen oder entfernen.');
    const unitId = (await entry(admin, id)).units[0].id;
    assert.equal((await call(admin, 'DELETE', `/api/showroom/${unitId}`)).status, 204);
    assert.equal((await call(admin, 'DELETE', `/api/cars/${id}`)).status, 204);
    for (const [cookie, query] of [
      [admin, ''],
      [anna, ''],
      [anna, '?all=1'],
    ] as const) {
      assert.equal(
        await entry(cookie, id, query),
        undefined,
        `${query} for ${cookie === admin ? 'management' : 'salesman'}`,
      );
    }
    const kept = await saleOf(saleId);
    assert.equal(kept.carName, 'Removed Car');
    assert.equal(kept.salePrice, 20_000);
    assert.equal(kept.status, 'paid');
    assert.equal((await call(admin, 'GET', '/api/provision')).body.pool, poolBefore);
    // The sale can still be moved on.
    assert.equal((await call(ben, 'PATCH', `/api/sales/${saleId}/status`, { status: 'ordered' })).status, 204);

    // Nothing more can be done with it.
    assert.equal((await call(anna, 'POST', '/api/sales', sale(id))).status, 404);
    const body = { name: 'Removed Car', maker: 'X', klass: 'X', category: 'core', costPrice: 1, margin: 100 };
    assert.equal((await call(admin, 'PUT', `/api/cars/${id}`, body)).status, 404);
    assert.equal((await call(admin, 'PATCH', `/api/cars/${id}`, { margin: 100 })).status, 404);
    assert.equal((await call(admin, 'PUT', `/api/weekly/${id}`, {})).status, 400);
    assert.equal((await addUnit(id, 1)).status, 400);
    assert.equal((await call(admin, 'DELETE', `/api/cars/${id}`)).status, 404);
    assert.equal((await call(admin, 'DELETE', '/api/cars/99999')).status, 404);
  });

  test('adding a car with the name of a removed one restores it with the new values', async () => {
    const id = await addCar({ name: 'Comeback Car', category: 'core', costPrice: 10_000, margin: 1000 });
    assert.equal((await call(admin, 'PUT', `/api/weekly/${id}`, { quota: 5 })).status, 204);
    assert.equal((await addUnit(id, 9_000)).status, 204);
    const saleId = (await call(anna, 'POST', '/api/sales', sale(id))).body.id;
    assert.equal((await call(admin, 'DELETE', `/api/cars/${id}`)).status, 409, 'a free unit is left');
    const unitId = (await entry(admin, id)).units[0].id;
    assert.equal((await call(admin, 'DELETE', `/api/showroom/${unitId}`)).status, 204);
    assert.equal((await call(admin, 'DELETE', `/api/cars/${id}`)).status, 204);

    // Renaming another car to the removed name is refused, with a hint.
    const other = await addCar({ name: 'Other Car', category: 'core', costPrice: 1_000, margin: 100 });
    const rename = await call(admin, 'PUT', `/api/cars/${other}`, {
      name: 'Comeback Car',
      maker: 'X',
      klass: 'X',
      category: 'core',
      costPrice: 1_000,
      margin: 100,
    });
    assert.equal(rename.status, 409);
    assert.match(rename.body.message, /entferntes Fahrzeug/);

    const res = await call(admin, 'POST', '/api/cars', {
      name: ' Comeback Car ',
      maker: 'Neu',
      klass: 'Coupé',
      category: 'upscale',
      costPrice: 20_000,
      margin: 500,
    });
    assert.equal(res.status, 201);
    assert.deepEqual(res.body, { id, restored: true });
    const car = await entry(admin, id);
    assert.equal(car.maker, 'Neu');
    assert.equal(car.category, 'upscale');
    assert.equal(car.costPrice, 20_000);
    assert.equal(car.margin, 500);
    // Removing took it out of this week (its free unit was removed before).
    assert.equal(car.inWeek, false);
    assert.deepEqual(car.units, []);
    assert.equal((await saleOf(saleId)).carName, 'Comeback Car');
    // A second add is a conflict again.
    const again = await call(admin, 'POST', '/api/cars', {
      name: 'Comeback Car',
      maker: 'X',
      klass: 'X',
      category: 'core',
      costPrice: 1,
      margin: 100,
    });
    assert.equal(again.status, 409);
  });

  test('a car is not removed while a reservation holds it', async () => {
    const id = await addCar({ name: 'Reserved Car', category: 'core', costPrice: 10_000, margin: 200 });
    assert.equal((await call(admin, 'PUT', `/api/weekly/${id}`, { quota: 3 })).status, 204);
    // 10 % off VK Woche 12 000 needs approval: reserved, pending.
    const res = await call(anna, 'POST', '/api/sales', sale(id, { salePrice: 10_800 }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const refused = await call(admin, 'DELETE', `/api/cars/${id}`);
    assert.equal(refused.status, 409);
    assert.match(refused.body.message, /Reservierung/);
    assert.ok(await entry(admin, id), 'still in the list');
    // A rejection ends the reservation; then the car can go.
    assert.equal(
      (await call(admin, 'PATCH', `/api/sales/${res.body.id}/approval`, { approval: 'rejected' })).status,
      204,
    );
    assert.equal((await call(admin, 'DELETE', `/api/cars/${id}`)).status, 204);
    assert.equal((await saleOf(res.body.id)).carName, 'Reserved Car');
  });
});

describe('showroom unit details', () => {
  const entry = async (cookie: string, id: number) =>
    (await call(cookie, 'GET', '/api/catalog?all=1')).body.find((c: any) => c.id === id);
  const saleById = async (id: number) => (await call(admin, 'GET', '/api/sales')).body.find((s: any) => s.id === id);

  test('a showroom unit needs a Kennzeichen and a Tuningstand', async () => {
    const carId = await addCar({ name: 'Plate Car', category: 'core', costPrice: 10_000, margin: 300 });
    const post = (b: Record<string, unknown>) =>
      call(admin, 'POST', '/api/showroom', { carId, costPrice: 10_000, ...b });
    assert.equal((await post({ tuning: 'stock' })).status, 400);
    assert.equal((await post({ plate: 'LS 1' })).status, 400);
    assert.equal((await post({ plate: '   ', tuning: 'stock' })).status, 400);
    assert.equal((await post({ plate: 'X'.repeat(13), tuning: 'stock' })).status, 400);
    assert.equal((await post({ plate: 'LS 1', tuning: 'turbo' })).status, 400);
    assert.equal((await post({ plate: ' ls 12 ', tuning: 'stage2' })).status, 204);
    const [unit] = (await entry(admin, carId)).units;
    assert.equal(unit.plate, 'LS 12');
    assert.equal(unit.tuning, 'stage2');
    assert.equal(unit.margin, null);
    assert.equal(unit.usedPurchase, false);
  });

  test('a Börse unit needs its margin', async () => {
    const carId = await addCar({ name: 'Börse Car', category: 'exchange', costPrice: 10_000, margin: 300 });
    const res = await addUnit(carId, 10_000);
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Bitte eine Marge angeben.');
    assert.equal((await addUnit(carId, 10_000, { margin: 20_000 })).status, 400);
    assert.equal((await addUnit(carId, 10_000, { margin: 150 })).status, 204);
    assert.equal((await entry(admin, carId)).units[0].margin, 150);
    // Other categories ignore the margin.
    const other = await addCar({ name: 'No Börse Car', category: 'core', costPrice: 10_000, margin: 300 });
    assert.equal((await addUnit(other, 10_000, { margin: 150 })).status, 204);
    assert.equal((await entry(admin, other)).units[0].margin, null);
  });

  test('an Ankauf is a unit with its own EK', async () => {
    const carId = await addCar({
      name: 'Ankauf Car',
      category: 'core',
      costPrice: 20_000,
      margin: 250,
      spawnName: 'ankauf',
    });
    assert.equal((await addUnit(carId, 30_000, { usedPurchase: true })).status, 204);
    const car = await entry(admin, carId);
    assert.equal(car.spawnName, 'ankauf');
    assert.equal(car.units[0].usedPurchase, true);
    assert.equal(car.units[0].costPrice, 30_000);
    const res = await call(
      anna,
      'POST',
      '/api/sales',
      sale(carId, { showroomUnitId: car.units[0].id, salePrice: 40_000 }),
    );
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal((await saleById(res.body.id)).costPrice, 30_000);
  });

  test('a unit marked not for sale is listed apart and cannot be sold until it is released', async () => {
    const carId = await addCar({ name: 'Kept Car', category: 'special', costPrice: 20_000, margin: 250 });
    assert.equal((await addUnit(carId, 30_000, { notForSale: true })).status, 204);
    let car = await entry(admin, carId);
    assert.deepEqual(car.units, []);
    assert.equal(car.heldUnits.length, 1);
    assert.equal(car.heldUnits[0].notForSale, true);
    const unitId = car.heldUnits[0].id;
    // Not a free unit: a salesman doesn't see the car, and in the week a unit-only car has nothing left.
    const sellerList = (await call(anna, 'GET', '/api/catalog')).body;
    assert.equal(
      sellerList.find((c: any) => c.id === carId),
      undefined,
    );
    assert.equal((await call(admin, 'PUT', `/api/weekly/${carId}`, {})).status, 204);
    assert.equal((await entry(admin, carId)).quotaLeft, 0);
    const refused = await call(admin, 'POST', '/api/sales', sale(carId, { showroomUnitId: unitId, salePrice: 40_000 }));
    assert.equal(refused.status, 409);
    assert.equal(refused.body.message, 'Dieser Aussteller ist nicht zum Verkauf.');
    // Only management changes it.
    assert.equal((await call(anna, 'PATCH', `/api/showroom/${unitId}`, { notForSale: false })).status, 403);
    assert.equal((await call(admin, 'PATCH', `/api/showroom/${unitId}`, { notForSale: false })).status, 204);
    car = await entry(admin, carId);
    assert.equal(car.units.length, 1);
    assert.deepEqual(car.heldUnits, []);
    assert.equal(car.quotaLeft, 1);
    const sold = await call(anna, 'POST', '/api/sales', sale(carId, { showroomUnitId: unitId, salePrice: 40_000 }));
    assert.equal(sold.status, 201, JSON.stringify(sold.body));
  });

  test('special and exchange are car categories; spawnName must be a short string', async () => {
    assert.ok(await addCar({ name: 'Special Car', category: 'special', costPrice: 1, margin: 100 }));
    const body = { name: 'Spawn Car', maker: 'X', klass: 'X', category: 'core', costPrice: 1, margin: 100 };
    assert.equal((await call(admin, 'POST', '/api/cars', { ...body, spawnName: 'x'.repeat(51) })).status, 400);
    assert.equal((await call(admin, 'POST', '/api/cars', { ...body, spawnName: 5 })).status, 400);
  });

  test('"Ohne Kategorie" is no longer a choice for a car', async () => {
    const body = { name: 'None Car', maker: 'X', klass: 'X', category: 'none', costPrice: 1, margin: 100 };
    const created = await call(admin, 'POST', '/api/cars', body);
    assert.equal(created.status, 400);
    assert.deepEqual(created.body.message, ['Bitte eine Kategorie wählen.']);
    const id = await addCar({ ...body, category: 'core' });
    const edited = await call(admin, 'PUT', `/api/cars/${id}`, body);
    assert.equal(edited.status, 400);
    assert.deepEqual(edited.body.message, ['Bitte eine Kategorie wählen.']);
    assert.equal((await entry(admin, id)).category, 'core');
  });

  const unitsOf = async (carId: number) => (await entry(admin, carId)).units;

  test('a unit sale takes over the Kennzeichen of the unit', async () => {
    const carId = await addCar({ name: 'Plate Sale Car', category: 'core', costPrice: 10_000, margin: 300 });
    assert.equal((await addUnit(carId, 10_000, { plate: 'LS12AB' })).status, 204);
    const [unit] = await unitsOf(carId);
    const { plate: _plate, ...body } = sale(carId, { showroomUnitId: unit.id, salePrice: 13_000, status: 'paid' });
    const res = await call(anna, 'POST', '/api/sales', body);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const stored = await saleById(res.body.id);
    assert.equal(stored.status, 'dealer');
    assert.equal(stored.plate, 'LS12AB');
  });

  test('an old unit without Kennzeichen asks for it at the dealership', async () => {
    const carId = await addCar({ name: 'Old Unit Car', category: 'core', costPrice: 10_000, margin: 300 });
    const client = createClient({ url: `file:${join(dir, 'test.db').replaceAll('\\', '/')}` });
    try {
      await client.execute({
        sql: "INSERT INTO showroom_units (car_id, cost_price, bought_at, plate) VALUES (?, ?, ?, '')",
        args: [carId, 10_000, new Date().toISOString()],
      });
    } finally {
      client.close();
    }
    const [unit] = await unitsOf(carId);
    assert.equal(unit.plate, '');
    const res = await call(
      anna,
      'POST',
      '/api/sales',
      sale(carId, { showroomUnitId: unit.id, salePrice: 13_000, plate: '' }),
    );
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Bitte das Kennzeichen angeben.');
    const ok = await call(
      anna,
      'POST',
      '/api/sales',
      sale(carId, { showroomUnitId: unit.id, salePrice: 13_000, plate: ' ls 9 ' }),
    );
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal((await saleById(ok.body.id)).plate, 'LS 9');
  });

  test('a Sondermodell is sold only as a unit, also by management', async () => {
    const carId = await addCar({ name: 'Sonder Only Car', category: 'special', costPrice: 10_000, margin: 300 });
    for (const cookie of [anna, admin]) {
      const res = await call(cookie, 'POST', '/api/sales', sale(carId, { salePrice: 13_000, status: 'ordered' }));
      assert.equal(res.status, 400);
      assert.equal(res.body.message, 'Nur als Aussteller verfügbar.');
    }
  });

  test('a Börse unit sells at its own EK and margin', async () => {
    const carId = await addCar({ name: 'Börse Price Car', category: 'exchange', costPrice: 100_000, margin: 0 });
    assert.equal((await addUnit(carId, 100_000, { margin: 150 })).status, 204);
    assert.equal((await addUnit(carId, 120_000, { margin: 100 })).status, 204);
    const units = await unitsOf(carId);
    assert.deepEqual(
      units.map((u: any) => u.listPrice),
      [115_000, 132_000],
    );
    const res = await call(
      anna,
      'POST',
      '/api/sales',
      sale(carId, { showroomUnitId: units[1].id, salePrice: 132_000 }),
    );
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.approval, 'none');
    const stored = await saleById(res.body.id);
    assert.equal(stored.listPrice, 132_000);
    assert.equal(stored.costPrice, 120_000);
  });

  test('a Börse unit has no Gewerbepreis', async () => {
    const carId = await addCar({
      name: 'Börse Gewerbe Car',
      category: 'exchange',
      costPrice: 10_000,
      margin: 0,
      businessPrice: 14_000,
    });
    assert.equal((await addUnit(carId, 10_000, { margin: 300 })).status, 204);
    const [unit] = await unitsOf(carId);
    const res = await call(
      anna,
      'POST',
      '/api/sales',
      sale(carId, { showroomUnitId: unit.id, salePrice: 14_000, businessPrice: true, licenceShown: true }),
    );
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Kein Gewerbepreis für Börsenfahrzeuge.');
  });

  test('a unit-only car in the week sells out without restock', async () => {
    const carId = await addCar({ name: 'Sold Out Sonder Car', category: 'special', costPrice: 10_000, margin: 300 });
    assert.equal((await addUnit(carId, 10_000)).status, 204);
    assert.equal((await call(admin, 'PUT', `/api/weekly/${carId}`, {})).status, 204);
    const before = await entry(admin, carId);
    assert.equal(before.inWeek, true);
    assert.equal(before.quotaLeft, 1);
    assert.equal(before.restock, false);
    assert.equal(before.units[0].listPrice, 13_000);
    assert.ok((await call(anna, 'GET', '/api/catalog')).body.some((c: any) => c.id === carId));

    const res = await call(
      anna,
      'POST',
      '/api/sales',
      sale(carId, { showroomUnitId: before.units[0].id, salePrice: 13_000 }),
    );
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const after = await entry(admin, carId);
    assert.equal(after.inWeek, true);
    assert.equal(after.restock, false);
    assert.equal(after.quotaLeft, 0);
    assert.equal(after.units.length, 0);
    // Sold out, it stays in the salesman's week grid (as "Ausverkauft"), but cannot be sold.
    const listed = (await call(anna, 'GET', '/api/catalog')).body.find((c: any) => c.id === carId);
    assert.ok(listed);
    assert.equal(listed.quotaLeft, 0);
    assert.equal(listed.restock, false);
    const again = await call(anna, 'POST', '/api/sales', sale(carId, { salePrice: 13_000 }));
    assert.equal(again.status, 400);
    assert.equal(again.body.message, 'Nur als Aussteller verfügbar.');
    const order = await call(admin, 'POST', '/api/sales', sale(carId, { salePrice: 13_000, status: 'ordered' }));
    assert.equal(order.status, 400);
    assert.equal(order.body.message, 'Nur als Aussteller verfügbar.');
  });

  test('a Sondermodell goes into the week only with a free unit', async () => {
    const carId = await addCar({ name: 'Empty Special Car', category: 'special', costPrice: 10_000, margin: 0 });
    const res = await call(admin, 'PUT', `/api/weekly/${carId}`, {});
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Kein freies Fahrzeug vorhanden.');
    assert.equal((await entry(admin, carId)).inWeek, false);
    assert.equal((await addUnit(carId, 10_000)).status, 204);
    assert.equal((await call(admin, 'PUT', `/api/weekly/${carId}`, {})).status, 204);
  });

  test('a Börse car never goes into the week, also not with a free unit', async () => {
    const carId = await addCar({ name: 'Week Börse Car', category: 'exchange', costPrice: 10_000, margin: 0 });
    assert.equal((await addUnit(carId, 10_000, { margin: 100 })).status, 204);
    const res = await call(admin, 'PUT', `/api/weekly/${carId}`, {});
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Börsenfahrzeuge kommen nicht ins Wochensortiment.');
    assert.equal((await entry(admin, carId)).inWeek, false);
  });

  test('everyone sees the Börse list', async () => {
    const carId = await addCar({ name: 'Börse List Car', category: 'exchange', costPrice: 10_000, margin: 0 });
    const other = await addCar({ name: 'Not Börse List Car', category: 'core', costPrice: 10_000, margin: 300 });
    assert.equal((await addUnit(carId, 10_000, { margin: 100 })).status, 204);
    const res = await call(anna, 'GET', '/api/boerse');
    assert.equal(res.status, 200);
    assert.ok(res.body.length > 0);
    assert.ok(res.body.every((c: any) => c.category === 'exchange'));
    assert.equal(res.body.find((c: any) => c.id === carId).units.length, 1);
    assert.ok(!res.body.some((c: any) => c.id === other));
  });

  test('a rejected unit sale frees the unit and never took quota', async () => {
    // VK Woche 13 000; 15 % off is 11 050, above the unit's EK.
    const carId = await addCar({ name: 'Reject Unit Car', category: 'core', costPrice: 10_000, margin: 300 });
    assert.equal((await call(admin, 'PUT', `/api/weekly/${carId}`, { quota: 1 })).status, 204);
    assert.equal((await addUnit(carId, 10_000)).status, 204);
    const [unit] = await unitsOf(carId);
    const res = await call(anna, 'POST', '/api/sales', sale(carId, { showroomUnitId: unit.id, salePrice: 11_050 }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.approval, 'pending');
    assert.equal((await saleById(res.body.id)).status, 'reserved');
    const held = await entry(admin, carId);
    assert.equal(held.units.length, 0);
    assert.equal(held.quotaLeft, 1);

    assert.equal(
      (await call(admin, 'PATCH', `/api/sales/${res.body.id}/approval`, { approval: 'rejected' })).status,
      204,
    );
    const freed = await entry(admin, carId);
    assert.equal(freed.units.length, 1);
    assert.equal(freed.quotaLeft, 1);
  });

  test("a rejected Sondermodell unit sale is asked again from the unit's VK, only while the unit is free", async () => {
    const carId = await addCar({ name: 'Reprice Sonder Car', category: 'special', costPrice: 10_000, margin: 300 });
    assert.equal((await addUnit(carId, 10_000)).status, 204);
    const [unit] = await unitsOf(carId);
    const reject = async () => {
      const res = await call(anna, 'POST', '/api/sales', sale(carId, { showroomUnitId: unit.id, salePrice: 11_050 }));
      assert.equal(res.body.approval, 'pending');
      assert.equal(
        (await call(admin, 'PATCH', `/api/sales/${res.body.id}/approval`, { approval: 'rejected' })).status,
        204,
      );
      return res.body.id as number;
    };
    // Someone else sold the unit meanwhile: no going back to it, and no order instead.
    const taken = await reject();
    const other = await call(ben, 'POST', '/api/sales', sale(carId, { showroomUnitId: unit.id, salePrice: 13_000 }));
    assert.equal(other.status, 201, JSON.stringify(other.body));
    assert.equal((await call(anna, 'PATCH', `/api/sales/${taken}/price`, { salePrice: 12_500 })).status, 409);
    assert.equal((await call(admin, 'DELETE', `/api/sales/${other.body.id}`)).status, 204);

    const res = { body: { id: await reject() } };
    const again = await call(anna, 'PATCH', `/api/sales/${res.body.id}/price`, { salePrice: 12_500 });
    assert.equal(again.status, 204);
    const stored = await saleById(res.body.id);
    assert.equal(stored.approval, 'none');
    assert.equal(stored.listPrice, 13_000);
  });
});

describe('merkliste', () => {
  let exchangeCar = 0;
  let coreCar = 0;
  let otherCar = 0;
  let removedCar = 0;
  let firstId = 0;
  const db = () => createClient({ url: `file:${join(dir, 'test.db').replaceAll('\\', '/')}` });
  const list = async (cookie = anna) => {
    const res = await call(cookie, 'GET', '/api/merkliste');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body as { entries: any[]; mostWanted: { carId: number; name: string; count: number }[] };
  };
  const entryOf = async (id: number) => (await list()).entries.find((e) => e.id === id);
  const carOf = async (id: number, carId: number) => (await entryOf(id)).cars.find((c: any) => c.id === carId);
  const add = async (cookie: string, body: Record<string, unknown>) => {
    const res = await call(cookie, 'POST', '/api/merkliste', body);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.id as number;
  };
  const cars = (...ids: number[]) => ids.map((carId) => ({ carId }));
  const patchCar = (id: number, carId: number, body: unknown, cookie = anna) =>
    call(cookie, 'PATCH', `/api/merkliste/${id}/cars/${carId}`, body);
  const contact = (id: number, carId: number, body: unknown, cookie = anna) =>
    call(cookie, 'POST', `/api/merkliste/${id}/cars/${carId}/contacts`, body);
  const day = (offset: number) => {
    const d = new Date(
      `${new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date())}T00:00:00Z`,
    );
    d.setUTCDate(d.getUTCDate() + offset);
    return d.toISOString().slice(0, 10);
  };

  before(async () => {
    exchangeCar = await addCar({ name: 'Wish Börse Car', category: 'exchange', costPrice: 10_000, margin: 0 });
    // VK Woche 20 000: the default sale price needs no approval.
    coreCar = await addCar({ name: 'Wish Core Car', category: 'core', costPrice: 10_000, margin: 1000 });
    otherCar = await addCar({ name: 'Wish Other Car', category: 'core', costPrice: 10_000, margin: 1000 });
    removedCar = await addCar({ name: 'Wish Removed Car', category: 'core', costPrice: 10_000, margin: 1000 });
  });

  test('salesmen add an entry with up to 3 cars; it lists names, seller and availability', async () => {
    firstId = await add(anna, {
      customerName: 'Wish Client A',
      phone: '555-0900',
      cars: [{ carId: exchangeCar, budget: 15_000 }],
      note: 'Rot',
    });
    const e = await entryOf(firstId);
    assert.equal(e.customerName, 'Wish Client A');
    assert.equal(e.phone, '555-0900');
    assert.equal(e.sellerId, annaId);
    assert.equal(e.sellerName, 'Anna');
    assert.deepEqual(e.cars, [
      {
        id: exchangeCar,
        name: 'Wish Börse Car',
        category: 'exchange',
        available: false,
        status: 'open',
        budget: 15_000,
        callbackOn: null,
        cancelReason: '',
        smsSentAt: null,
        due: null,
      },
    ]);
    assert.deepEqual(e.contacts, []);
    assert.equal(e.note, 'Rot');
    assert.ok(Date.now() - Date.parse(e.createdAt) < 60_000);
    assert.equal(e.open, true);
    assert.equal(e.due, false);
  });

  test('adding for a client who has an entry adds the new cars to it; listed ones keep their state', async () => {
    const before = await entryOf(firstId);
    const res = await call(ben, 'POST', '/api/merkliste', {
      customerName: ' wish client a ',
      cars: [{ carId: exchangeCar, budget: 1 }, ...cars(coreCar, otherCar)],
      note: 'Auch blau',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.deepEqual(res.body, { id: firstId, added: 2 });
    const e = await entryOf(firstId);
    assert.deepEqual(
      e.cars.map((c: any) => [c.id, c.status, c.budget]),
      [
        [exchangeCar, 'open', 15_000], // already listed: unchanged, budget not overwritten
        [coreCar, 'open', null],
        [otherCar, 'open', null],
      ],
    );
    assert.equal(e.note, 'Rot / Auch blau');
    assert.equal(e.sellerId, before.sellerId, 'the entry keeps its seller');
    // Nothing new: added 0, note not repeated. Then back to the car list the later tests expect.
    const again = await call(ben, 'POST', '/api/merkliste', {
      customerName: 'Wish Client A',
      cars: cars(coreCar),
      note: 'Auch blau',
    });
    assert.deepEqual(again.body, { id: firstId, added: 0 });
    assert.equal((await entryOf(firstId)).note, 'Rot / Auch blau');
    assert.equal(
      (await call(anna, 'PATCH', `/api/merkliste/${firstId}`, { cars: [{ carId: exchangeCar }], note: 'Rot' })).status,
      204,
    );
  });

  test('any number of cars', async () => {
    const extra = [];
    for (let i = 0; i < 3; i++)
      extra.push(await addCar({ name: `Wish Many Car ${i}`, category: 'core', costPrice: 10_000, margin: 1000 }));
    const id = await add(anna, { customerName: 'Wish Client Many', cars: cars(coreCar, otherCar, ...extra) });
    assert.deepEqual(
      (await entryOf(id)).cars.map((c: any) => c.id),
      [coreCar, otherCar, ...extra],
    );
    assert.equal((await call(admin, 'DELETE', `/api/merkliste/${id}`)).status, 204);
  });

  test('a cancelled car can be taken off by anyone; the last one takes the entry with it', async () => {
    const id = await add(anna, { customerName: 'Wish Client Remove Car', cars: cars(coreCar, otherCar) });
    const removeCar = (carId: number) => call(ben, 'DELETE', `/api/merkliste/${id}/cars/${carId}`);
    const open = await removeCar(coreCar);
    assert.equal(open.status, 400);
    assert.equal(open.body.message, 'Nur abgesagte oder verkaufte Autos können entfernt werden.');
    assert.equal((await contact(id, coreCar, { channel: 'phone', outcome: 'no_interest' })).status, 201);
    const first = await removeCar(coreCar);
    assert.equal(first.status, 200);
    assert.deepEqual(first.body, { entryRemoved: false });
    const e = await entryOf(id);
    assert.deepEqual(
      e.cars.map((c: any) => c.id),
      [otherCar],
    );
    assert.deepEqual(
      e.contacts.map((c: any) => c.carName),
      ['Wish Core Car'],
      'the history keeps the removed car',
    );
    assert.equal((await removeCar(coreCar)).status, 404);
    assert.equal((await patchCar(id, otherCar, { status: 'cancelled' })).status, 204);
    assert.deepEqual((await removeCar(otherCar)).body, { entryRemoved: true });
    assert.equal(await entryOf(id), undefined);
  });

  test('budget only on Börse cars', async () => {
    const res = await call(anna, 'POST', '/api/merkliste', {
      customerName: 'Wish Budget Core',
      cars: [{ carId: coreCar, budget: 100 }],
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Budget nur für Börsenfahrzeuge.');
    const id = await add(anna, {
      customerName: 'Wish Budget Börse',
      cars: [
        { carId: exchangeCar, budget: 15_000 },
        { carId: coreCar, budget: null },
      ],
    });
    const e = await entryOf(id);
    assert.equal(e.cars[0].budget, 15_000);
    assert.equal(e.cars[1].budget, null);
    const patch = await call(anna, 'PATCH', `/api/merkliste/${id}`, {
      cars: [{ carId: exchangeCar }, { carId: coreCar, budget: 5 }],
    });
    assert.equal(patch.status, 400);
    assert.equal(patch.body.message, 'Budget nur für Börsenfahrzeuge.');
    const perCar = await patchCar(id, coreCar, { budget: 5 });
    assert.equal(perCar.status, 400);
    assert.equal(perCar.body.message, 'Budget nur für Börsenfahrzeuge.');
    assert.equal((await patchCar(id, exchangeCar, { budget: 12_000 })).status, 204);
    assert.equal((await carOf(id, exchangeCar)).budget, 12_000);
    assert.equal((await call(admin, 'DELETE', `/api/merkliste/${id}`)).status, 204);
  });

  test('a free Börse unit makes the car due', async () => {
    assert.equal((await addUnit(exchangeCar, 10_000, { margin: 100 })).status, 204);
    const e = await entryOf(firstId);
    assert.equal(e.due, true);
    assert.equal(e.cars[0].due, 'available');
    assert.equal(e.cars[0].available, true);
  });

  test('contacted with a later callback is quiet, a callback today is due', async () => {
    const patch = (body: unknown) => patchCar(firstId, exchangeCar, body);
    assert.equal((await patch({ status: 'contacted', callbackOn: day(1) })).status, 204);
    let c = await carOf(firstId, exchangeCar);
    assert.equal(c.status, 'contacted');
    assert.equal(c.callbackOn, day(1));
    assert.equal(c.due, null);
    assert.equal((await entryOf(firstId)).due, false);
    assert.equal((await patch({ callbackOn: day(0) })).status, 204);
    assert.equal((await carOf(firstId, exchangeCar)).due, 'callback');
    assert.equal((await patch({ callbackOn: null, budget: null })).status, 204);
    c = await carOf(firstId, exchangeCar);
    assert.equal(c.due, 'available');
    assert.equal(c.callbackOn, null);
    assert.equal(c.budget, null);
    // An empty body changes nothing but still needs the entry and the car.
    assert.equal((await patch({})).status, 204);
    assert.equal((await call(anna, 'PATCH', `/api/merkliste/${firstId}`, {})).status, 204);
    assert.equal((await call(anna, 'PATCH', '/api/merkliste/99999', {})).status, 404);
    assert.equal((await call(anna, 'PATCH', '/api/merkliste/99999', { note: 'x' })).status, 404);
    const notListed = await patchCar(firstId, otherCar, { status: 'cancelled' });
    assert.equal(notListed.status, 404);
    assert.equal(notListed.body.message, 'Eintrag nicht gefunden.');
    assert.equal((await patchCar(99_999, exchangeCar, {})).status, 404);
    assert.equal((await contact(firstId, otherCar, { channel: 'phone', outcome: 'waiting' })).status, 404);
  });

  test('a removed car stays listed by name, never available, and cannot be chosen', async () => {
    assert.equal((await call(admin, 'PUT', `/api/weekly/${removedCar}`, { quota: 5 })).status, 204);
    const id = await add(anna, { customerName: 'Wish Client Removed', cars: cars(removedCar, exchangeCar) });
    let e = await entryOf(id);
    assert.deepEqual(
      e.cars.map((c: any) => [c.name, c.available]),
      [
        ['Wish Removed Car', true],
        ['Wish Börse Car', true],
      ],
    );
    assert.equal((await call(admin, 'DELETE', `/api/cars/${removedCar}`)).status, 204);
    e = await entryOf(id);
    assert.deepEqual(
      e.cars.map((c: any) => [c.name, c.available]),
      [
        ['Wish Removed Car', false],
        ['Wish Börse Car', true],
      ],
    );
    // Contacting and cancelling the removed car still work.
    assert.equal((await contact(id, removedCar, { channel: 'phone', outcome: 'waiting' })).status, 201);
    assert.equal((await patchCar(id, removedCar, { status: 'cancelled' })).status, 204);
    assert.equal((await carOf(id, removedCar)).status, 'cancelled');
    assert.equal((await call(admin, 'DELETE', `/api/merkliste/${id}`)).status, 204);
  });

  test('bad input is refused', async () => {
    const post = (body: Record<string, unknown>) =>
      call(anna, 'POST', '/api/merkliste', { customerName: 'Wish Client Bad', cars: cars(coreCar), ...body });
    const patch = (body: unknown) => call(anna, 'PATCH', `/api/merkliste/${firstId}`, body);
    const bad = [[], cars(coreCar, coreCar), undefined, [{ carId: String(coreCar) }], [coreCar], [null], [{}]];
    for (const list of bad) {
      assert.equal((await post({ cars: list })).status, 400, JSON.stringify(list));
    }
    for (const list of [[], cars(coreCar, coreCar), null, [coreCar]]) {
      assert.equal((await patch({ cars: list })).status, 400, JSON.stringify(list));
    }
    for (const ids of [[99_999], [removedCar]]) {
      const res = await post({ cars: cars(...ids) });
      assert.equal(res.status, 400, JSON.stringify(ids));
      assert.equal(res.body.message, 'Fahrzeug nicht gefunden.');
      assert.equal((await patch({ cars: cars(coreCar, ...ids) })).status, 400);
    }
    for (const callbackOn of ['24.12.2026', '2026-13-01', '2026-12-32', 20261224]) {
      assert.equal((await patchCar(firstId, exchangeCar, { callbackOn })).status, 400, String(callbackOn));
      assert.equal(
        (await contact(firstId, exchangeCar, { channel: 'phone', outcome: 'no_answer', callbackOn })).status,
        400,
      );
    }
    for (const budget of [-1, 1.5, '100']) {
      assert.equal((await post({ cars: [{ carId: exchangeCar, budget }] })).status, 400, String(budget));
      assert.equal((await patch({ cars: [{ carId: exchangeCar, budget }] })).status, 400, String(budget));
      assert.equal((await patchCar(firstId, exchangeCar, { budget })).status, 400, String(budget));
    }
    assert.equal((await patchCar(firstId, exchangeCar, { status: 'done' })).status, 400);
    assert.equal((await patchCar(firstId, exchangeCar, { status: null })).status, 400);
    for (const body of [{}, { channel: 'fax', outcome: 'waiting' }, { channel: 'phone', outcome: 'maybe' }]) {
      assert.equal((await contact(firstId, exchangeCar, body)).status, 400, JSON.stringify(body));
    }
    assert.equal((await patch({ note: 'x'.repeat(501) })).status, 400);
    // Unknown fields are dropped (whitelist): the entry keeps its customer and seller.
    assert.equal((await patch({ customerId: 1, sellerId: benId })).status, 204);
    assert.equal((await post({ customerName: '' })).status, 400);
    assert.equal((await post({ customerId: 99_999 })).status, 404);
    // Nothing was created and the entry is unchanged.
    assert.equal(
      (await list()).entries.some((e) => e.customerName === 'Wish Client Bad'),
      false,
    );
    const kept = await entryOf(firstId);
    assert.deepEqual(
      kept.cars.map((c: any) => c.id),
      [exchangeCar],
    );
    assert.equal(kept.customerName, 'Wish Client A');
    assert.equal(kept.sellerId, annaId);
    assert.deepEqual(kept.contacts, []);
  });

  test('everyone sees and edits every entry; only management deletes', async () => {
    assert.ok((await list(ben)).entries.some((e) => e.id === firstId));
    assert.equal(
      (
        await call(ben, 'PATCH', `/api/merkliste/${firstId}`, {
          cars: cars(coreCar, exchangeCar),
          note: 'Ben war hier',
        })
      ).status,
      204,
    );
    const e = await entryOf(firstId);
    assert.deepEqual(
      e.cars.map((c: any) => c.id),
      [coreCar, exchangeCar],
      'in the given order',
    );
    assert.equal(e.note, 'Ben war hier');
    assert.equal(e.sellerName, 'Anna', 'the seller stays');
    assert.equal((await contact(firstId, coreCar, { channel: 'phone', outcome: 'waiting' }, ben)).status, 201);
    assert.equal((await call(ben, 'DELETE', `/api/merkliste/${firstId}`)).status, 403);
    assert.equal((await call(admin, 'DELETE', `/api/merkliste/${firstId}`)).status, 204);
    assert.equal(await entryOf(firstId), undefined);
    assert.equal((await call(admin, 'DELETE', `/api/merkliste/${firstId}`)).status, 404);
  });

  test('per-car status', async () => {
    const id = await add(anna, { customerName: 'Wish Per Car', cars: cars(coreCar, otherCar) });
    assert.equal((await patchCar(id, coreCar, { status: 'cancelled' })).status, 204);
    const e = await entryOf(id);
    assert.equal(e.cars[0].status, 'cancelled');
    assert.equal(e.cars[0].cancelReason, '');
    assert.equal(e.cars[1].status, 'open');
    assert.equal(e.open, true);
    assert.equal((await patchCar(id, otherCar, { status: 'cancelled' })).status, 204);
    assert.equal((await entryOf(id)).open, false);
  });

  test('phone no answer queues a callback', async () => {
    const id = await add(anna, { customerName: 'Wish No Answer', cars: cars(coreCar) });
    const res = await contact(id, coreCar, { channel: 'phone', outcome: 'no_answer', callbackOn: day(1) }, ben);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.ok(Number.isInteger(res.body.id));
    const e = await entryOf(id);
    assert.equal(e.cars[0].callbackOn, day(1));
    assert.equal(e.cars[0].status, 'contacted');
    assert.equal(e.cars[0].due, null);
    assert.equal(e.contacts[0].userName, 'Ben');
    assert.equal(e.contacts[0].channel, 'phone');
    assert.equal(e.contacts[0].outcome, 'no_answer');
    assert.equal(e.contacts[0].carId, coreCar);
    assert.equal(e.contacts[0].carName, 'Wish Core Car');
    assert.ok(Date.now() - Date.parse(e.contacts[0].at) < 60_000);
    // A no answer without a callback day is invalid.
    assert.equal((await contact(id, coreCar, { channel: 'phone', outcome: 'no_answer' })).status, 400);
    // Newest first.
    assert.equal((await contact(id, coreCar, { channel: 'phone', outcome: 'waiting' })).status, 201);
    const after = await entryOf(id);
    assert.deepEqual(
      after.contacts.map((c: any) => [c.userName, c.outcome]),
      [
        ['Anna', 'waiting'],
        ['Ben', 'no_answer'],
      ],
    );
  });

  test('phone no interest cancels the car', async () => {
    const id = await add(anna, { customerName: 'Wish No Interest', cars: cars(coreCar) });
    assert.equal((await contact(id, coreCar, { channel: 'phone', outcome: 'no_interest' })).status, 201);
    const c = await carOf(id, coreCar);
    assert.equal(c.status, 'cancelled');
    assert.equal(c.cancelReason, '');
  });

  test('sms waits, then cancels', async () => {
    const id = await add(anna, { customerName: 'Wish Sms Wait', cars: cars(exchangeCar) });
    assert.equal((await contact(id, exchangeCar, { channel: 'sms', outcome: 'sms_sent' })).status, 201);
    let c = await carOf(id, exchangeCar);
    assert.ok(c.smsSentAt && Date.now() - Date.parse(c.smsSentAt) < 60_000);
    assert.equal(c.status, 'contacted');
    assert.equal(c.due, null, 'available, but the SMS answer is awaited');
    const client = db();
    await client.execute({
      sql: 'UPDATE wish_cars SET sms_sent_at = ? WHERE wish_id = ?',
      args: [new Date(Date.now() - 49 * 3_600_000).toISOString(), id],
    });
    client.close();
    c = await carOf(id, exchangeCar);
    assert.equal(c.status, 'cancelled');
    assert.equal(c.cancelReason, 'Keine Antwort');
    assert.equal(c.smsSentAt, null);
    assert.equal(c.due, null);
  });

  test('sms answered clears the wait', async () => {
    const id = await add(anna, { customerName: 'Wish Sms Answer', cars: cars(coreCar) });
    assert.equal((await contact(id, coreCar, { channel: 'sms', outcome: 'sms_sent' })).status, 201);
    assert.equal((await contact(id, coreCar, { channel: 'sms', outcome: 'sms_answered' })).status, 201);
    const c = await carOf(id, coreCar);
    assert.equal(c.smsSentAt, null);
    assert.equal(c.status, 'contacted');
    const again = await contact(id, coreCar, { channel: 'sms', outcome: 'sms_answered' });
    assert.equal(again.status, 400);
    assert.equal(again.body.message, 'Keine SMS offen.');
  });

  test('invalid contact', async () => {
    const id = await add(anna, { customerName: 'Wish Invalid Contact', cars: cars(coreCar) });
    const res = await contact(id, coreCar, { channel: 'phone', outcome: 'sms_sent' });
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Ungültige Kontaktangabe.');
    assert.equal((await contact(id, coreCar, { channel: 'sms', outcome: 'waiting' })).status, 400);
    assert.deepEqual((await entryOf(id)).contacts, []);
  });

  test('contact on a closed car', async () => {
    const id = await add(anna, { customerName: 'Wish Closed Contact', cars: cars(coreCar) });
    assert.equal((await patchCar(id, coreCar, { status: 'cancelled' })).status, 204);
    const res = await contact(id, coreCar, { channel: 'phone', outcome: 'waiting' });
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Fahrzeug ist nicht mehr offen.');
  });

  test('editing the car list keeps per-car state', async () => {
    const id = await add(anna, { customerName: 'Wish Edit Keep', cars: cars(coreCar) });
    assert.equal((await patchCar(id, coreCar, { status: 'contacted', callbackOn: day(2) })).status, 204);
    assert.equal((await call(anna, 'PATCH', `/api/merkliste/${id}`, { cars: cars(coreCar, otherCar) })).status, 204);
    let e = await entryOf(id);
    assert.deepEqual(
      e.cars.map((c: any) => [c.id, c.status, c.callbackOn]),
      [
        [coreCar, 'contacted', day(2)],
        [otherCar, 'open', null],
      ],
    );
    // Reordering keeps it too; a car that is gone is deleted.
    assert.equal((await call(anna, 'PATCH', `/api/merkliste/${id}`, { cars: cars(otherCar, coreCar) })).status, 204);
    e = await entryOf(id);
    assert.deepEqual(
      e.cars.map((c: any) => [c.id, c.status, c.callbackOn]),
      [
        [otherCar, 'open', null],
        [coreCar, 'contacted', day(2)],
      ],
    );
    assert.equal((await call(anna, 'PATCH', `/api/merkliste/${id}`, { cars: cars(coreCar) })).status, 204);
    assert.deepEqual(
      (await entryOf(id)).cars.map((c: any) => c.id),
      [coreCar],
    );
  });

  test('phone after sms clears the wait', async () => {
    const id = await add(anna, { customerName: 'Wish Sms Then Phone', cars: cars(coreCar) });
    assert.equal((await contact(id, coreCar, { channel: 'sms', outcome: 'sms_sent' })).status, 201);
    assert.equal((await contact(id, coreCar, { channel: 'phone', outcome: 'waiting' })).status, 201);
    const c = await carOf(id, coreCar);
    assert.equal(c.smsSentAt, null);
    assert.equal(c.status, 'contacted');
  });

  test('a status change ends an SMS wait', async () => {
    const id = await add(anna, { customerName: 'Wish Sms Then Status', cars: cars(coreCar) });
    assert.equal((await contact(id, coreCar, { channel: 'sms', outcome: 'sms_sent' })).status, 201);
    assert.equal((await patchCar(id, coreCar, { status: 'open' })).status, 204);
    const c = await carOf(id, coreCar);
    assert.equal(c.smsSentAt, null);
    assert.equal(c.status, 'open');
  });

  test('entry without cars is open and not due', async () => {
    const client = db();
    const now = new Date().toISOString();
    const customer = await client.execute({
      sql: 'INSERT INTO customers (name, name_key, created_at) VALUES (?, ?, ?) RETURNING id',
      args: ['Wish Empty', 'wish empty', now],
    });
    const wish = await client.execute({
      sql: 'INSERT INTO wishes (customer_id, note, created_at) VALUES (?, ?, ?) RETURNING id',
      args: [customer.rows[0].id, 'Nur Notiz', now],
    });
    client.close();
    const e = await entryOf(Number(wish.rows[0].id));
    assert.equal(e.open, true);
    assert.equal(e.due, false);
    assert.deepEqual(e.cars, []);
    assert.deepEqual(e.contacts, []);
  });

  test('mostWanted counts open cars', async () => {
    const countOf = async (carId: number) => (await list()).mostWanted.find((m) => m.carId === carId)?.count ?? 0;
    const before = await countOf(exchangeCar);
    await add(anna, { customerName: 'Wish Fan 1', cars: cars(exchangeCar) });
    await add(ben, { customerName: 'Wish Fan 2', cars: cars(otherCar, exchangeCar) });
    const cancelled = await add(ben, { customerName: 'Wish Fan 3', cars: cars(exchangeCar, otherCar) });
    assert.equal((await patchCar(cancelled, exchangeCar, { status: 'cancelled' }, ben)).status, 204);
    assert.equal((await entryOf(cancelled)).open, true, 'the entry is still open');
    const { mostWanted, entries } = await list();
    assert.deepEqual(
      mostWanted.find((m) => m.carId === exchangeCar),
      { carId: exchangeCar, name: 'Wish Börse Car', count: before + 2 },
    );
    for (let i = 1; i < mostWanted.length; i++) {
      const [a, b] = [mostWanted[i - 1], mostWanted[i]];
      assert.ok(a.count > b.count || (a.count === b.count && a.name.localeCompare(b.name) <= 0));
    }
    // Entries with a due car first, then the longest waiting.
    const notDue = entries.findIndex((e) => !e.due);
    assert.ok(notDue === -1 || entries.slice(notDue).every((e) => !e.due));
    assert.equal((await carOf(cancelled, exchangeCar)).due, null, 'a closed car is never due');
  });

  test('a sale fulfils that car: it leaves the entry, the others stay, its contacts stay in the history', async () => {
    for (const id of [coreCar, otherCar]) {
      assert.equal((await call(admin, 'PUT', `/api/weekly/${id}`, { quota: 10 })).status, 204);
    }
    const wishId = await add(anna, { customerName: 'Wish Buyer', cars: cars(coreCar, otherCar) });
    const buyer = (await entryOf(wishId)).customerId;
    assert.equal((await carOf(wishId, coreCar)).due, 'available');
    assert.equal((await contact(wishId, coreCar, { channel: 'phone', outcome: 'waiting' })).status, 201);
    const sell = async (carId: number, customerId: number) => {
      const res = await call(ben, 'POST', '/api/sales', sale(carId, { customerId, customerName: 'x' }));
      assert.equal(res.status, 201, JSON.stringify(res.body));
    };
    await sell(coreCar, buyer);
    const e = await entryOf(wishId);
    assert.deepEqual(
      e.cars.map((c: any) => [c.id, c.status]),
      [[otherCar, 'open']],
    );
    assert.deepEqual(
      e.contacts.map((c: any) => [c.carId, c.carName]),
      [[coreCar, 'Wish Core Car']],
    );
    assert.equal(e.open, true);

    // Whatever its status: a cancelled car is fulfilled too.
    const closedId = await add(anna, { customerName: 'Wish Quitter', cars: cars(coreCar, otherCar) });
    assert.equal((await patchCar(closedId, coreCar, { status: 'cancelled' })).status, 204);
    await sell(coreCar, (await entryOf(closedId)).customerId);
    assert.deepEqual(
      (await entryOf(closedId)).cars.map((c: any) => c.id),
      [otherCar],
    );
  });

  test('selling the only car removes the entry with its contacts', async () => {
    const wishId = await add(anna, { customerName: 'Wish Single', cars: cars(otherCar) });
    assert.equal((await contact(wishId, otherCar, { channel: 'phone', outcome: 'waiting' })).status, 201);
    const customerId = (await entryOf(wishId)).customerId;
    const res = await call(ben, 'POST', '/api/sales', sale(otherCar, { customerId, customerName: 'x' }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(await entryOf(wishId), undefined);
    assert.equal((await call(ben, 'GET', `/api/customers/${customerId}`)).body.wish, null);
    const client = db();
    const left = await client.execute({
      sql: 'SELECT count(*) AS n FROM wish_contacts WHERE wish_id = ?',
      args: [wishId],
    });
    client.close();
    assert.equal(Number(left.rows[0].n), 0);
  });

  test('selling a car the client did not wish for changes nothing', async () => {
    const wishId = await add(anna, { customerName: 'Wish Other Buyer', cars: cars(coreCar) });
    const before = await entryOf(wishId);
    const res = await call(
      ben,
      'POST',
      '/api/sales',
      sale(otherCar, { customerId: before.customerId, customerName: 'x' }),
    );
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const after = await entryOf(wishId);
    assert.deepEqual([after.cars, after.contacts], [before.cars, before.contacts]);
  });

  test('the customer page shows the entry; deleting the customer deletes it', async () => {
    const wishId = await add(anna, { customerName: 'Wish Leaver', cars: cars(coreCar, otherCar) });
    assert.equal((await contact(wishId, coreCar, { channel: 'phone', outcome: 'waiting' })).status, 201);
    const customerId = (await entryOf(wishId)).customerId;
    const page = await call(ben, 'GET', `/api/customers/${customerId}`);
    assert.equal(page.status, 200);
    assert.equal(page.body.wish.id, wishId);
    assert.deepEqual(
      page.body.wish.cars.map((c: any) => c.id),
      [coreCar, otherCar],
    );
    assert.equal(page.body.wish.contacts.length, 1);

    await call(anna, 'POST', '/api/sales', sale(otherCar, { customerName: 'Wish Nobody' }));
    const nobody = (await call(anna, 'GET', '/api/customers')).body.find((c: any) => c.name === 'Wish Nobody');
    assert.equal((await call(anna, 'GET', `/api/customers/${nobody.id}`)).body.wish, null);

    assert.equal((await call(admin, 'DELETE', `/api/customers/${customerId}`)).status, 204);
    assert.equal(await entryOf(wishId), undefined);
    const client = db();
    const left = await client.execute({
      sql: 'SELECT count(*) AS n FROM wish_contacts WHERE wish_id = ?',
      args: [wishId],
    });
    client.close();
    assert.equal(Number(left.rows[0].n), 0, 'the contacts are gone too');
    // The name is free again, also for a new entry.
    await add(anna, { customerName: 'Wish Leaver', cars: cars(otherCar) });
  });
});

describe('catalogue order', () => {
  const rowOf = async (id: number) => (await call(admin, 'GET', '/api/sales')).body.find((s: any) => s.id === id);

  test('a car outside the week without a unit is a catalogue order', async () => {
    const carId = await addCar({ name: 'Catalogue Order Car', category: 'core', costPrice: 10_000, margin: 300 });
    const res = await call(admin, 'POST', '/api/sales', sale(carId, { salePrice: 15_000 }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal((await rowOf(res.body.id)).catalogOrder, true);
  });

  test('a week car and a showroom unit are not', async () => {
    const weekCar = await addCar({ name: 'Catalogue Week Car', category: 'core', costPrice: 10_000, margin: 300 });
    assert.equal((await call(admin, 'PUT', `/api/weekly/${weekCar}`, { quota: 2 })).status, 204);
    const a = await call(admin, 'POST', '/api/sales', sale(weekCar, { salePrice: 15_000 }));
    assert.equal(a.status, 201, JSON.stringify(a.body));
    assert.equal((await rowOf(a.body.id)).catalogOrder, false);

    const unitCar = await addCar({ name: 'Catalogue Unit Car', category: 'core', costPrice: 10_000, margin: 300 });
    assert.equal((await addUnit(unitCar, 9_000)).status, 204);
    const unitId = (await call(admin, 'GET', '/api/catalog')).body.find((c: any) => c.id === unitCar).units[0].id;
    const b = await call(admin, 'POST', '/api/sales', sale(unitCar, { salePrice: 15_000, showroomUnitId: unitId }));
    assert.equal(b.status, 201, JSON.stringify(b.body));
    assert.equal((await rowOf(b.body.id)).catalogOrder, false);
  });

  test('an order of a Lagerfahrzeug outside the week (unit not chosen) is not', async () => {
    const carId = await addCar({ name: 'Catalogue Stock Car', category: 'core', costPrice: 10_000, margin: 300 });
    assert.equal((await addUnit(carId, 9_000)).status, 204);
    const res = await call(admin, 'POST', '/api/sales', sale(carId, { salePrice: 13_000 }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal((await rowOf(res.body.id)).catalogOrder, false);
  });

  test('a restock of a week car with its quota used up is not', async () => {
    const carId = await addCar({ name: 'Catalogue Restock Car', category: 'core', costPrice: 10_000, margin: 300 });
    assert.equal((await call(admin, 'PUT', `/api/weekly/${carId}`, { quota: 1 })).status, 204);
    const first = await call(admin, 'POST', '/api/sales', sale(carId, { salePrice: 15_000 }));
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const res = await call(
      admin,
      'POST',
      '/api/sales',
      sale(carId, { salePrice: 15_000, customerName: 'Restock Kunde' }),
    );
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const row = await rowOf(res.body.id);
    assert.equal(row.restock, true);
    assert.equal(row.catalogOrder, false);
  });

  test('a business-price sale of a car outside the week without units is one', async () => {
    const carId = await addCar({
      name: 'Catalogue Business Car',
      category: 'core',
      costPrice: 10_000,
      margin: 300,
      businessPrice: 14_000,
    });
    const res = await call(
      admin,
      'POST',
      '/api/sales',
      sale(carId, { salePrice: 14_000, businessPrice: true, licenceShown: true, status: 'ordered' }),
    );
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal((await rowOf(res.body.id)).catalogOrder, true);
  });
});

describe('seller name', () => {
  const db = () => createClient({ url: `file:${join(dir, 'test.db').replaceAll('\\', '/')}` });
  /** VK Woche 12 000 (EK 10 000, 20 %), sold at list price: no approval. */
  const sellOne = async (carName: string, customerName: string) => {
    const carId = await addCar({ name: carName, category: 'core', costPrice: 10_000, margin: 200 });
    assert.equal((await call(admin, 'PUT', `/api/weekly/${carId}`, { quota: 1 })).status, 204);
    const res = await call(anna, 'POST', '/api/sales', sale(carId, { customerName, salePrice: 12_000 }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.id as number;
  };

  test("a new sale stores its seller's name", async () => {
    const id = await sellOne('Seller Name Car A', 'Seller Name Kunde A');
    const client = db();
    const rs = await client.execute({ sql: 'SELECT seller_name FROM sales WHERE id = ?', args: [id] });
    client.close();
    assert.equal(rs.rows[0].seller_name, 'Anna');
  });

  test('a stored seller name wins over the account name in the list', async () => {
    const id = await sellOne('Seller Name Car B', 'Seller Name Kunde B');
    const client = db();
    await client.execute({ sql: "UPDATE sales SET seller_name = 'Hank' WHERE id = ?", args: [id] });
    client.close();
    const s = (await call(admin, 'GET', '/api/sales')).body.find((x: any) => x.id === id);
    assert.equal(s.sellerName, 'Hank');
  });
});

describe('merging customers', () => {
  let carA = 0;
  let carB = 0;
  let carC = 0;
  const customers = async () => (await call(admin, 'GET', '/api/customers')).body as any[];
  const byName = async (name: string) => (await customers()).find((c) => c.name === name);
  const sell = async (o: Record<string, unknown>) => {
    const res = await call(anna, 'POST', '/api/sales', sale(carA, { plate: '', salePrice: 12_000, ...o }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.id as number;
  };
  const wish = async (body: Record<string, unknown>) => {
    const res = await call(anna, 'POST', '/api/merkliste', body);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.id as number;
  };
  const merge = (cookie: string, id: number, intoId: unknown) =>
    call(cookie, 'POST', `/api/customers/${id}/merge`, { intoId });
  const detail = async (id: number) => (await call(admin, 'GET', `/api/customers/${id}`)).body;

  before(async () => {
    // VK Woche 12 000, EK 10 000.
    carA = await addCar({ name: 'Merge Car A', category: 'core', costPrice: 10_000, margin: 200 });
    carB = await addCar({ name: 'Merge Car B', category: 'core', costPrice: 10_000, margin: 200 });
    carC = await addCar({ name: 'Merge Car C', category: 'core', costPrice: 10_000, margin: 200 });
    assert.equal((await call(admin, 'PUT', `/api/weekly/${carA}`, { quota: 50 })).status, 204);
  });

  test('the sales move with their stored names; the merged client is gone, the kept one has all purchases', async () => {
    await sell({ customerName: 'Merge Keep Karl', phone: '' });
    const moved = await sell({ customerName: 'Merge Karl Dup', phone: '015-433-6060' });
    await sell({ customerName: 'Merge Karl Dup', phone: '' });
    const keep = await byName('Merge Keep Karl');
    const dup = await byName('Merge Karl Dup');
    assert.equal((await call(admin, 'PATCH', `/api/customers/${dup.id}`, { note: 'Ruft abends an' })).status, 204);
    assert.equal(keep.phone, '');
    assert.equal((await merge(admin, dup.id, keep.id)).status, 204);
    assert.equal(await byName('Merge Karl Dup'), undefined);
    assert.equal((await call(admin, 'GET', `/api/customers/${dup.id}`)).status, 404);
    const after = await byName('Merge Keep Karl');
    assert.equal(after.purchases, 3);
    assert.equal(after.revenue, 36_000);
    const s = (await call(admin, 'GET', '/api/sales')).body.find((x: any) => x.id === moved);
    assert.equal(s.customerId, keep.id);
    assert.equal(s.customerName, 'Merge Karl Dup', 'the name as at the sale stays');
    assert.equal(s.phone, '015-433-6060');
    // An empty phone and note are filled from the merged client.
    assert.equal(after.phone, '015-433-6060');
    assert.equal(after.note, 'Ruft abends an');
  });

  test('a kept phone is not replaced', async () => {
    await sell({ customerName: 'Merge Phone Keep', phone: '017-111-2222' });
    await sell({ customerName: 'Merge Phone Dup', phone: '017-333-4444' });
    const keep = await byName('Merge Phone Keep');
    const dup = await byName('Merge Phone Dup');
    assert.equal((await merge(admin, dup.id, keep.id)).status, 204);
    assert.equal((await byName('Merge Phone Keep')).phone, '017-111-2222');
  });

  test('only the merged client has a Merkliste entry: it moves over', async () => {
    await sell({ customerName: 'Merge Wish Keep' });
    const wishId = await wish({ customerName: 'Merge Wish Dup', cars: [{ carId: carB }], note: 'Blau' });
    const keep = await byName('Merge Wish Keep');
    const dup = await byName('Merge Wish Dup');
    assert.equal((await merge(admin, dup.id, keep.id)).status, 204);
    const w = (await detail(keep.id)).wish;
    assert.equal(w.id, wishId);
    assert.equal(w.customerId, keep.id);
    assert.deepEqual(
      w.cars.map((c: any) => c.id),
      [carB],
    );
    assert.equal(w.note, 'Blau');
  });

  test('both have entries: the kept rows stay, the merged open cars follow, contacts move, notes joined', async () => {
    const keptWish = await wish({
      customerName: 'Merge Both Keep',
      cars: [{ carId: carA }, { carId: carB }],
      note: 'Rot',
    });
    const dupWish = await wish({
      customerName: 'Merge Both Dup',
      cars: [{ carId: carB }, { carId: carC }],
      note: 'Schnell',
    });
    const carPatch = (id: number, carId: number, body: unknown) =>
      call(anna, 'PATCH', `/api/merkliste/${id}/cars/${carId}`, body);
    const contact = (id: number, carId: number) =>
      call(anna, 'POST', `/api/merkliste/${id}/cars/${carId}/contacts`, {
        channel: 'phone',
        outcome: 'waiting',
        callbackOn: '2030-01-02',
      });
    assert.equal((await carPatch(keptWish, carB, { status: 'contacted', callbackOn: '2030-01-01' })).status, 204);
    assert.equal((await contact(keptWish, carA)).status, 201);
    assert.equal((await contact(dupWish, carB)).status, 201);
    assert.equal((await contact(dupWish, carC)).status, 201);
    const keep = await byName('Merge Both Keep');
    const dup = await byName('Merge Both Dup');
    assert.equal((await merge(admin, dup.id, keep.id)).status, 204);
    const w = (await detail(keep.id)).wish;
    assert.equal(w.id, keptWish);
    assert.deepEqual(
      w.cars.map((c: any) => [c.id, c.status, c.callbackOn]),
      [
        [carA, 'contacted', '2030-01-02'],
        [carB, 'contacted', '2030-01-01'], // the kept row, not the merged one (2030-01-02)
        [carC, 'contacted', '2030-01-02'], // with its own state
      ],
    );
    assert.equal(w.note, 'Rot / Schnell');
    assert.deepEqual(w.contacts.map((c: any) => c.carId).sort(), [carA, carB, carC].sort());
    const list = (await call(admin, 'GET', '/api/merkliste')).body.entries as any[];
    assert.equal(
      list.some((e) => e.id === dupWish),
      false,
      'the merged entry is gone',
    );
  });

  test('combined cars are not capped: [A,B] + [C,D] gives [A,B,C,D]', async () => {
    const carD = await addCar({ name: 'Merge Car D', category: 'core', costPrice: 10_000, margin: 200 });
    await wish({ customerName: 'Merge Cap Keep', cars: [{ carId: carA }, { carId: carB }] });
    await wish({ customerName: 'Merge Cap Dup', cars: [{ carId: carC }, { carId: carD }] });
    const keep = await byName('Merge Cap Keep');
    const dup = await byName('Merge Cap Dup');
    assert.equal((await merge(admin, dup.id, keep.id)).status, 204);
    assert.deepEqual(
      (await detail(keep.id)).wish.cars.map((c: any) => c.id),
      [carA, carB, carC, carD],
    );
  });

  test('a sold car has left the entry before the merge', async () => {
    await wish({ customerName: 'Merge Sold Keep', cars: [{ carId: carA }] });
    await wish({ customerName: 'Merge Sold Dup', cars: [{ carId: carB }] });
    assert.equal((await call(admin, 'PUT', `/api/weekly/${carB}`, { quota: 50 })).status, 204);
    const res = await call(
      anna,
      'POST',
      '/api/sales',
      sale(carB, { plate: '', salePrice: 12_000, customerName: 'Merge Sold Dup' }),
    );
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const keep = await byName('Merge Sold Keep');
    const dup = await byName('Merge Sold Dup');
    assert.equal((await detail(dup.id)).wish, null);
    assert.equal((await merge(admin, dup.id, keep.id)).status, 204);
    assert.deepEqual(
      (await detail(keep.id)).wish.cars.map((c: any) => c.id),
      [carA],
    );
  });

  test('hasWish marks clients with a Merkliste entry, in the list and the detail', async () => {
    await wish({ customerName: 'Merge Has Wish', cars: [{ carId: carB }] });
    await sell({ customerName: 'Merge Has None' });
    const has = await byName('Merge Has Wish');
    const none = await byName('Merge Has None');
    assert.equal(has.hasWish, true);
    assert.equal(none.hasWish, false);
    assert.equal((await detail(has.id)).hasWish, true);
    assert.equal((await detail(none.id)).hasWish, false);
  });

  test('itself is 400, a missing client 404, a salesman 403; nothing changes', async () => {
    await sell({ customerName: 'Merge Guard Keep' });
    await sell({ customerName: 'Merge Guard Dup' });
    const keep = await byName('Merge Guard Keep');
    const dup = await byName('Merge Guard Dup');
    assert.equal((await merge(admin, dup.id, dup.id)).status, 400);
    assert.equal((await merge(admin, dup.id, 99_999)).status, 404);
    assert.equal((await merge(admin, 99_999, keep.id)).status, 404);
    assert.equal((await merge(admin, dup.id, 'x')).status, 400);
    assert.equal((await merge(anna, dup.id, keep.id)).status, 403);
    assert.equal((await byName('Merge Guard Dup')).purchases, 1);
    assert.equal((await byName('Merge Guard Keep')).purchases, 1);
  });

  test('saleCount counts every sale, also a reservation', async () => {
    await sell({ customerName: 'Merge Count Rita', status: 'reserved' });
    const rita = await byName('Merge Count Rita');
    assert.equal(rita.purchases, 0);
    assert.equal(rita.saleCount, 1);
    await wish({ customerName: 'Merge Count Empty', cars: [{ carId: carB }] });
    assert.equal((await byName('Merge Count Empty')).saleCount, 0);
  });
});

describe('activity log', () => {
  test('log() stores the area of the kind and the time', async () => {
    const { ActivityService } = await import('../dist/activity/activity.service.js');
    const { CatalogService } = await import('../dist/catalog.service.js');
    const db = app.get(CatalogService).db; // private in TypeScript, plain at runtime
    await app.get(ActivityService).log(db, annaId, 'wish.contact', 'log() direct test', '/merkliste');
    const client = createClient({ url: process.env.DATABASE_URL! });
    const rows = (
      await client.execute({
        sql: 'select * from activities where user_id = ? and text = ?',
        args: [annaId, 'log() direct test'],
      })
    ).rows;
    client.close();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].area, 'merkliste');
    assert.equal(rows[0].link, '/merkliste');
    assert.ok(!Number.isNaN(Date.parse(String(rows[0].at))));
  });

  const adminId = async () => (await call(admin, 'GET', '/api/auth/me')).body.id as number;
  const timeline = async (userId: number) => {
    const res = await call(admin, 'GET', `/api/users/${userId}/profile`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.activities as { id: number; kind: string; area: string; text: string; link: string | null }[];
  };
  const count = async () => {
    const client = createClient({ url: process.env.DATABASE_URL! });
    const n = Number((await client.execute('select count(*) as n from activities')).rows[0].n);
    client.close();
    return n;
  };
  const logCar = (name: string) => addCar({ name, category: 'core', costPrice: 10_000, margin: 1000 });

  test('a sale logs create and status with a link to the client', async () => {
    const carId = await logCar('Log Sale Car');
    assert.equal((await call(admin, 'PUT', `/api/weekly/${carId}`, { quota: 5 })).status, 204);
    const res = await call(ben, 'POST', '/api/sales', sale(carId, { customerName: 'Log Sale Kunde', status: 'paid' }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const customerId = (await call(ben, 'GET', '/api/customers')).body.find((c: any) => c.name === 'Log Sale Kunde').id;
    assert.equal((await call(ben, 'PATCH', `/api/sales/${res.body.id}/status`, { status: 'ordered' })).status, 204);
    const [status, created] = await timeline(benId);
    assert.equal(created.kind, 'sale.create');
    assert.equal(created.area, 'sales');
    assert.equal(created.text, `Verkauf #${res.body.id}: Log Sale Car an Log Sale Kunde`);
    assert.equal(created.link, `/kunden/${customerId}`);
    assert.equal(status.kind, 'sale.status');
    assert.equal(status.text, `Verkauf #${res.body.id} Log Sale Car: Bestellt`);
    assert.equal(status.link, `/kunden/${customerId}`);
  });

  test('merkliste logs create, contact and removal', async () => {
    const a = await logCar('Log Wish Car A');
    const b = await logCar('Log Wish Car B');
    const add = await call(ben, 'POST', '/api/merkliste', {
      customerName: 'Log Wish Kunde',
      cars: [{ carId: a }, { carId: b }],
    });
    assert.equal(add.status, 201, JSON.stringify(add.body));
    const customerId = (await call(ben, 'GET', '/api/customers')).body.find((c: any) => c.name === 'Log Wish Kunde').id;
    let [last] = await timeline(benId);
    assert.equal(last.kind, 'wish.create');
    assert.equal(last.area, 'merkliste');
    assert.equal(last.text, 'Merkliste Log Wish Kunde: 2 Autos hinzugefügt');
    assert.equal(last.link, `/kunden/${customerId}`);

    const before = await count();
    const again = await call(ben, 'POST', '/api/merkliste', { customerName: 'Log Wish Kunde', cars: [{ carId: a }] });
    assert.deepEqual(again.body, { id: add.body.id, added: 0 });
    assert.equal(await count(), before);

    const contact = await call(ben, 'POST', `/api/merkliste/${add.body.id}/cars/${a}/contacts`, {
      channel: 'phone',
      outcome: 'no_interest',
    });
    assert.equal(contact.status, 201, JSON.stringify(contact.body));
    [last] = await timeline(benId);
    assert.equal(last.kind, 'wish.contact');
    assert.equal(last.text, 'Log Wish Kunde, Log Wish Car A: Telefon – Kein Interesse');

    assert.equal((await call(ben, 'DELETE', `/api/merkliste/${add.body.id}/cars/${a}`)).status, 200);
    [last] = await timeline(benId);
    assert.equal(last.kind, 'wish.remove');
    assert.equal(last.text, 'Merkliste Log Wish Kunde: Log Wish Car A entfernt');
    assert.equal(last.link, `/kunden/${customerId}`);
  });

  test('customers log edit and merge', async () => {
    const carId = await logCar('Log Customer Car');
    for (const customerName of ['Log Kunde Alt', 'Log Kunde Neu']) {
      assert.equal((await call(ben, 'POST', '/api/merkliste', { customerName, cars: [{ carId }] })).status, 201);
    }
    const all = (await call(ben, 'GET', '/api/customers')).body;
    const from = all.find((c: any) => c.name === 'Log Kunde Alt').id;
    const into = all.find((c: any) => c.name === 'Log Kunde Neu').id;
    assert.equal((await call(ben, 'PATCH', `/api/customers/${into}`, { note: 'VIP' })).status, 204);
    let [last] = await timeline(benId);
    assert.equal(last.kind, 'customer.update');
    assert.equal(last.area, 'customers');
    assert.equal(last.text, 'Kunde Log Kunde Neu bearbeitet');
    assert.equal(last.link, `/kunden/${into}`);

    assert.equal((await call(admin, 'POST', `/api/customers/${from}/merge`, { intoId: into })).status, 204);
    [last] = await timeline(await adminId());
    assert.equal(last.kind, 'customer.merge');
    assert.equal(last.text, 'Log Kunde Alt mit Log Kunde Neu zusammengeführt');
    assert.equal(last.link, `/kunden/${into}`);
  });

  test('management car actions log under cars', async () => {
    const carId = await logCar('Log Admin Car');
    assert.equal((await call(admin, 'PUT', `/api/weekly/${carId}`, { quota: 3 })).status, 204);
    assert.equal((await addUnit(carId, 9_000, { plate: 'log 1', usedPurchase: true })).status, 204);
    const [unit, week, car] = await timeline(await adminId());
    assert.deepEqual([car.kind, week.kind, unit.kind], ['car.create', 'week.set', 'unit.add']);
    for (const a of [car, week, unit]) assert.equal(a.area, 'cars');
    assert.equal(car.text, 'Fahrzeug Log Admin Car angelegt');
    assert.equal(car.link, `/fahrzeuge/${carId}`);
    assert.equal(week.text, 'Wochensortiment: Log Admin Car, Kontingent 3');
    assert.equal(week.link, '/wochensortiment');
    assert.equal(unit.text, 'Aussteller Log Admin Car LOG 1 (Ankauf)');
    assert.equal(unit.link, '/fahrzeuge');
  });

  test('a refused action logs nothing', async () => {
    const before = await count();
    const bad = await call(ben, 'POST', '/api/sales', { carId: 'x' });
    assert.equal(bad.status, 400);
    assert.equal((await call(ben, 'POST', '/api/sales', sale(999_999))).status, 404);
    assert.equal((await call(ben, 'DELETE', '/api/sales/1')).status, 403);
    assert.equal((await call(ben, 'PATCH', '/api/customers/999999', { note: 'x' })).status, 404);
    assert.equal((await call(admin, 'PUT', '/api/weekly/999999', {})).status, 400);
    assert.equal(await count(), before);
  });

  test('the SMS sweep logs nothing', async () => {
    const carId = await logCar('Log Sms Car');
    const add = await call(ben, 'POST', '/api/merkliste', { customerName: 'Log Sms Kunde', cars: [{ carId }] });
    assert.equal(add.status, 201);
    assert.equal(
      (
        await call(ben, 'POST', `/api/merkliste/${add.body.id}/cars/${carId}/contacts`, {
          channel: 'sms',
          outcome: 'sms_sent',
        })
      ).status,
      201,
    );
    const client = createClient({ url: process.env.DATABASE_URL! });
    await client.execute({
      sql: 'UPDATE wish_cars SET sms_sent_at = ? WHERE wish_id = ?',
      args: [new Date(Date.now() - 49 * 3_600_000).toISOString(), add.body.id],
    });
    client.close();
    const before = await count();
    const list = (await call(ben, 'GET', '/api/merkliste')).body;
    assert.equal(list.entries.find((e: any) => e.id === add.body.id).cars[0].status, 'cancelled');
    assert.equal(await count(), before);
  });
});

describe('team profiles', () => {
  const db = () => createClient({ url: process.env.DATABASE_URL! });
  const activityCount = async () => {
    const client = db();
    const n = Number((await client.execute('select count(*) as n from activities')).rows[0].n);
    client.close();
    return n;
  };

  test('everyone lists the team; only management sees email and iban', async () => {
    const mine = await call(anna, 'GET', '/api/users');
    assert.equal(mine.status, 200);
    assert.ok(mine.body.length > 1);
    for (const u of mine.body) {
      assert.deepEqual(Object.keys(u).sort(), ['active', 'id', 'name', 'phone', 'role']);
    }
    const names = mine.body.map((u: any) => u.name);
    assert.deepEqual(names, [...names].sort());
    const full = (await call(admin, 'GET', '/api/users')).body;
    assert.ok('email' in full[0] && 'iban' in full[0]);
  });

  test('own profile: phone and iban, nothing else', async () => {
    const res = await call(anna, 'PATCH', '/api/profile', {
      phone: '0154336060',
      iban: ' 12 345 ',
      role: 'management',
      name: 'X',
    });
    assert.equal(res.status, 204, JSON.stringify(res.body));
    const me = (await call(anna, 'GET', '/api/profile')).body;
    assert.equal(me.phone, '015-433-6060');
    assert.equal(me.iban, '12345');
    assert.equal(me.role, 'sales');
    assert.equal(me.name, 'Anna');
    assert.equal(me.id, annaId);
  });

  test('iban must be 5 or 6 digits', async () => {
    for (const iban of ['1234', '1234567', '12a45']) {
      const res = await call(ben, 'PATCH', '/api/profile', { iban });
      assert.equal(res.status, 400, iban);
      assert.equal(res.body.message, 'IBAN: 5 oder 6 Ziffern.');
    }
    assert.equal((await call(ben, 'PATCH', '/api/profile', { iban: '654321' })).status, 204);
    assert.equal((await call(ben, 'GET', '/api/profile')).body.iban, '654321');
    assert.equal((await call(ben, 'PATCH', '/api/profile', { iban: '' })).status, 204);
    assert.equal((await call(ben, 'GET', '/api/profile')).body.iban, '');
  });

  test('management edits a member; not their own role', async () => {
    await call(admin, 'POST', '/api/users', { email: 'edit@example.test', name: 'Edit', role: 'sales' });
    const id = (await call(admin, 'GET', '/api/users')).body.find((u: any) => u.email === 'edit@example.test').id;
    const res = await call(admin, 'PATCH', `/api/users/${id}`, {
      name: ' Brian ',
      role: 'management',
      phone: '0154336061',
      iban: '11 111',
    });
    assert.equal(res.status, 204, JSON.stringify(res.body));
    const row = (await call(admin, 'GET', '/api/users')).body.find((u: any) => u.id === id);
    assert.equal(row.name, 'Brian');
    assert.equal(row.role, 'management');
    assert.equal(row.phone, '015-433-6061');
    assert.equal(row.iban, '11111');
    const timeline = (
      await call(admin, 'GET', `/api/users/${(await call(admin, 'GET', '/api/auth/me')).body.id}/activities`)
    ).body;
    assert.equal(timeline[0].kind, 'user.update');
    assert.equal(timeline[0].link, `/team/${id}`);
    assert.doesNotMatch(timeline[0].text, /11111/);
    assert.match(timeline[0].text, /IBAN geändert/);

    const me = (await call(admin, 'GET', '/api/auth/me')).body;
    const own = await call(admin, 'PATCH', `/api/users/${me.id}`, { role: 'sales' });
    assert.equal(own.status, 400);
    assert.equal(own.body.message, 'Du kannst deine eigene Rolle nicht ändern.');
    assert.equal((await call(admin, 'PATCH', `/api/users/${id}`, { name: '   ' })).status, 400);
    const unknown = await call(admin, 'PATCH', '/api/users/99999', { name: 'X' });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.message, 'Mitarbeiter nicht gefunden.');
  });

  test('the Ehemalige account cannot be edited', async () => {
    await call(admin, 'POST', '/api/users', { email: 'former@benefactor.invalid', name: 'Ehemalige 2', role: 'sales' });
    const id = (await call(admin, 'GET', '/api/users')).body.find(
      (u: any) => u.email === 'former@benefactor.invalid',
    ).id;
    const res = await call(admin, 'PATCH', `/api/users/${id}`, { name: 'X' });
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Dieses Konto kann nicht bearbeitet werden.');
    assert.equal((await call(admin, 'PATCH', `/api/users/${id}`, { active: false })).status, 204);
  });

  test('management changes an e-mail address', async () => {
    await call(admin, 'POST', '/api/users', { email: 'oldmail@example.test', name: 'Oldmail', role: 'sales' });
    const id = (await call(admin, 'GET', '/api/users')).body.find((u: any) => u.email === 'oldmail@example.test').id;
    const pending = await requestLink('oldmail@example.test');
    const res = await call(admin, 'PATCH', `/api/users/${id}`, { email: ' Neu@Example.test ' });
    assert.equal(res.status, 204, JSON.stringify(res.body));
    const row = (await call(admin, 'GET', '/api/users')).body.find((u: any) => u.id === id);
    assert.equal(row.email, 'neu@example.test');
    // A link requested before the change no longer signs in.
    assert.equal((await consume(pending.browser, pending.token)).status, 401);
    // Same answer for the old address, but no mail; the new address gets a link.
    const sent = loginMails('oldmail@example.test').length;
    assert.equal((await call(null, 'POST', '/api/auth/magic-link', { email: 'oldmail@example.test' })).status, 202);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(loginMails('oldmail@example.test').length, sent);
    await requestLink('neu@example.test');
    const meId = (await call(admin, 'GET', '/api/auth/me')).body.id;
    const timeline = (await call(admin, 'GET', `/api/users/${meId}/activities`)).body;
    assert.equal(timeline[0].kind, 'user.update');
    assert.match(timeline[0].text, /E-Mail geändert/);
    assert.doesNotMatch(timeline[0].text, /neu@example/i);
    // Unchanged: no second log line.
    assert.equal((await call(admin, 'PATCH', `/api/users/${id}`, { email: 'NEU@example.test' })).status, 204);
    assert.equal((await call(admin, 'GET', `/api/users/${meId}/activities`)).body[0].id, timeline[0].id);
    assert.equal((await call(admin, 'PATCH', `/api/users/${id}`, { email: 'no-address' })).status, 400);
  });

  test('an address in use is refused', async () => {
    await call(admin, 'POST', '/api/users', { email: 'taken1@example.test', name: 'Taken1', role: 'sales' });
    await call(admin, 'POST', '/api/users', { email: 'taken2@example.test', name: 'Taken2', role: 'sales' });
    const id = (await call(admin, 'GET', '/api/users')).body.find((u: any) => u.email === 'taken2@example.test').id;
    const res = await call(admin, 'PATCH', `/api/users/${id}`, { email: 'Taken1@example.test' });
    assert.equal(res.status, 409);
    assert.equal(res.body.message, 'Diese E-Mail-Adresse hat schon ein anderes Konto.');
  });

  test('the stand-in domain is refused as a new address', async () => {
    await call(admin, 'POST', '/api/users', { email: 'standin1@example.test', name: 'Standin1', role: 'sales' });
    const id = (await call(admin, 'GET', '/api/users')).body.find((u: any) => u.email === 'standin1@example.test').id;
    const res = await call(admin, 'PATCH', `/api/users/${id}`, { email: 'Ehemalige9@Benefactor.invalid' });
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Diese E-Mail-Adresse ist nicht erlaubt.');
    const row = (await call(admin, 'GET', '/api/users')).body.find((u: any) => u.id === id);
    assert.equal(row.email, 'standin1@example.test');
  });

  test('a salesman cannot change addresses', async () => {
    assert.equal((await call(anna, 'PATCH', `/api/users/${annaId}`, { email: 'anna-new@example.test' })).status, 403);
    assert.equal((await call(anna, 'PATCH', '/api/profile', { email: 'anna-new@example.test' })).status, 204);
    const row = (await call(admin, 'GET', '/api/users')).body.find((u: any) => u.id === annaId);
    assert.notEqual(row.email, 'anna-new@example.test');
  });

  test('the stand-in account refuses an address', async () => {
    await call(admin, 'POST', '/api/users', {
      email: 'former3@benefactor.invalid',
      name: 'Ehemalige 3',
      role: 'sales',
    });
    const id = (await call(admin, 'GET', '/api/users')).body.find(
      (u: any) => u.email === 'former3@benefactor.invalid',
    ).id;
    const res = await call(admin, 'PATCH', `/api/users/${id}`, { email: 'real@example.test' });
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Dieses Konto kann nicht bearbeitet werden.');
  });

  test('profile access', async () => {
    const other = await call(anna, 'GET', `/api/users/${benId}/profile`);
    assert.equal(other.status, 403);
    assert.equal(other.body.message, 'Kein Zugriff.');
    assert.equal((await call(anna, 'GET', `/api/users/${benId}/activities`)).status, 403);
    const own = await call(anna, 'GET', `/api/users/${annaId}/profile`);
    assert.equal(own.status, 200);
    assert.ok('figures' in own.body && 'activities' in own.body);
    assert.ok('week' in own.body.figures && 'total' in own.body.figures);
    assert.equal(own.body.user.iban, '12345');
    assert.equal((await call(admin, 'GET', `/api/users/${benId}/profile`)).status, 200);
    assert.equal((await call(admin, 'GET', '/api/users/99999/profile')).status, 404);
  });

  test("figures count the member's sales, contacts, wishes and pickups", async () => {
    const fiona = await invite('fiona@example.test', 'Fiona');
    const fionaId = (await call(fiona, 'GET', '/api/auth/me')).body.id;
    const carId = await addCar({ name: 'Figures Car', category: 'core', costPrice: 10_000, margin: 1000 });
    const wishCar = await addCar({ name: 'Figures Wish Car', category: 'core', costPrice: 10_000, margin: 1000 });
    assert.equal((await call(admin, 'PUT', `/api/weekly/${carId}`, { quota: 5 })).status, 204);
    const paid = await call(
      fiona,
      'POST',
      '/api/sales',
      sale(carId, { customerName: 'Figures Kunde', salePrice: 20_000 }),
    );
    assert.equal(paid.status, 201, JSON.stringify(paid.body));
    const reserved = await call(
      fiona,
      'POST',
      '/api/sales',
      sale(carId, { customerName: 'Figures Kunde 2', status: 'reserved' }),
    );
    assert.equal(reserved.status, 201, JSON.stringify(reserved.body));
    const wish = await call(fiona, 'POST', '/api/merkliste', {
      customerName: 'Figures Wunsch',
      cars: [{ carId: wishCar }],
    });
    assert.equal(wish.status, 201, JSON.stringify(wish.body));
    const contact = await call(fiona, 'POST', `/api/merkliste/${wish.body.id}/cars/${wishCar}/contacts`, {
      channel: 'phone',
      outcome: 'waiting',
    });
    assert.ok(contact.status < 300, JSON.stringify(contact.body));

    const { figures } = (await call(fiona, 'GET', `/api/users/${fionaId}/profile`)).body;
    for (const f of [figures.total, figures.week]) {
      assert.equal(f.sales, 1);
      assert.equal(f.revenue, 20_000);
      assert.equal(f.contacts, 1);
      assert.equal(f.wishes, 1);
      assert.equal(f.pickups, 0);
      assert.equal(f.paidOut, 0);
    }
  });

  test('timeline pages and filters', async () => {
    await call(admin, 'POST', '/api/users', { email: 'log@example.test', name: 'Log', role: 'sales' });
    const id = (await call(admin, 'GET', '/api/users')).body.find((u: any) => u.email === 'log@example.test').id;
    assert.deepEqual((await call(admin, 'GET', `/api/users/${id}/activities`)).body, []);
    const client = db();
    for (let i = 0; i < 55; i++) {
      const kind = i % 5 === 0 ? 'wish.contact' : 'sale.create';
      await client.execute({
        sql: 'insert into activities (user_id, at, kind, area, text, link) values (?, ?, ?, ?, ?, null)',
        args: [id, new Date().toISOString(), kind, kind === 'wish.contact' ? 'merkliste' : 'sales', `Eintrag ${i}`],
      });
    }
    client.close();
    const first = (await call(admin, 'GET', `/api/users/${id}/activities`)).body;
    assert.equal(first.length, 50);
    for (let i = 1; i < first.length; i++) assert.ok(first[i - 1].id > first[i].id);
    const rest = (await call(admin, 'GET', `/api/users/${id}/activities?before=${first.at(-1).id}`)).body;
    assert.equal(rest.length, 5);
    const wishes = (await call(admin, 'GET', `/api/users/${id}/activities?area=merkliste`)).body;
    assert.equal(wishes.length, 11);
    assert.ok(wishes.every((a: any) => a.area === 'merkliste'));
    assert.equal((await call(admin, 'GET', `/api/users/${id}/activities?area=nope`)).status, 400);
    assert.equal((await call(admin, 'GET', `/api/users/${id}/profile`)).body.activities.length, 50);
  });

  test('a failed profile change logs nothing', async () => {
    const before = await activityCount();
    assert.equal((await call(anna, 'PATCH', '/api/profile', { phone: '0150000000', iban: '1234' })).status, 400);
    assert.equal((await call(admin, 'PATCH', '/api/users/99999', { name: 'X' })).status, 404);
    assert.equal(await activityCount(), before);
    assert.equal((await call(anna, 'GET', '/api/profile')).body.phone, '015-433-6060');
    assert.equal((await call(anna, 'PATCH', '/api/profile', { iban: '12 346' })).status, 204);
    assert.equal(await activityCount(), before + 1);
    const [last] = (await call(anna, 'GET', `/api/users/${annaId}/activities`)).body;
    assert.equal(last.kind, 'profile.update');
    assert.equal(last.text, 'Profil geändert: IBAN');
    assert.equal(last.link, `/team/${annaId}`);
  });

  test("provision shows each seller's iban to management", async () => {
    const res = await call(admin, 'GET', '/api/provision');
    assert.equal(res.status, 200);
    assert.ok(res.body.sellers.length > 0);
    for (const s of res.body.sellers) assert.equal(typeof s.iban, 'string');
    // Give a seller who is in the pool a known IBAN, so the check does not depend on who sold.
    const seller = res.body.sellers[0];
    assert.equal((await call(admin, 'PATCH', `/api/users/${seller.userId}`, { iban: '65432' })).status, 204);
    const again = (await call(admin, 'GET', '/api/provision')).body.sellers.find(
      (s: any) => s.userId === seller.userId,
    );
    assert.equal(again.iban, '65432');
    assert.equal((await call(anna, 'GET', '/api/provision')).body.sellers, undefined);
  });

  test('an IT-Firma account is external: not in the Team for salesmen, the payout or the Grundgehalt', async () => {
    const week = weekStart();
    assert.equal(
      (
        await call(admin, 'POST', '/api/users', {
          email: 'firma@example.test',
          name: 'Firma Konto',
          role: 'management',
        })
      ).status,
      204,
    );
    const firm = ((await call(admin, 'GET', '/api/users')).body as any[]).find((u) => u.email === 'firma@example.test');
    assert.equal(firm.itFirm, false);

    assert.equal((await call(admin, 'PATCH', `/api/users/${firm.id}`, { itFirm: true })).status, 204);
    const full = ((await call(admin, 'GET', '/api/users')).body as any[]).find((u) => u.id === firm.id);
    assert.equal(full.itFirm, true, 'management still sees and edits it');
    assert.ok(!((await call(anna, 'GET', '/api/users')).body as any[]).some((u) => u.id === firm.id));

    const members = (await call(admin, 'GET', `/api/provision?week=${week}`)).body.members as any[];
    assert.ok(!members.some((m) => m.userId === firm.id));
    const pay = await call(
      admin,
      'POST',
      '/api/payouts',
      payoutBody(0, [{ userId: firm.id, kind: 'bonus', amount: 100, note: 'x' }], { payPool: false }),
    );
    assert.equal(pay.status, 400, JSON.stringify(pay.body));

    // The Auswertung's Grundgehalt (estimate) leaves it out. Earlier tests paid this KW, so check the member list.
    const { reportMembers } = await import('../dist/report/report.service.js');
    const client = createClient({ url: process.env.DATABASE_URL! });
    const rows = (await client.execute('select * from users')).rows;
    client.close();
    const people = rows.map((r: any) => ({
      ...r,
      itFirm: Boolean(r.it_firm),
      deletedAt: r.deleted_at,
      employedFrom: r.employed_from,
      employedUntil: r.employed_until,
    }));
    const only = (id: number) => reportMembers(people.filter((p: any) => p.id === id)).length;
    assert.equal(only(firm.id), 0);
    assert.equal(only(annaId), 1);

    // A member cannot flag themselves through the profile.
    assert.equal((await call(anna, 'PATCH', '/api/profile', { itFirm: true })).status, 204);
    const annaNow = ((await call(admin, 'GET', '/api/users')).body as any[]).find((u) => u.id === annaId);
    assert.equal(annaNow.itFirm, false);
  });
});

describe('editing a showroom unit', () => {
  const unitsOf = async (carId: number) =>
    (await call(admin, 'GET', '/api/catalog?all=1')).body.find((c: any) => c.id === carId).units;
  const patch = (cookie: string, id: number, body: Record<string, unknown>) =>
    call(cookie, 'PATCH', `/api/showroom/${id}`, body);
  const lastActivity = async () => {
    const me = (await call(admin, 'GET', '/api/auth/me')).body.id;
    const res = await call(admin, 'GET', `/api/users/${me}/profile`);
    return res.body.activities[0] as { kind: string; area: string; text: string; link: string | null };
  };

  test('management edits Kennzeichen, Tuningstand, EK and Ankauf of a free unit', async () => {
    const carId = await addCar({ name: 'Edit Unit Car', category: 'core', costPrice: 10_000, margin: 300 });
    assert.equal((await addUnit(carId, 10_000, { plate: 'EDIT 1' })).status, 204);
    const [unit] = await unitsOf(carId);

    assert.equal((await patch(admin, unit.id, { tuning: 'stage2' })).status, 204);
    let [edited] = await unitsOf(carId);
    assert.equal(edited.tuning, 'stage2');
    assert.equal(edited.plate, 'EDIT 1', 'fields not sent stay');
    const log = await lastActivity();
    assert.equal(log.kind, 'unit.update');
    assert.equal(log.area, 'cars');
    assert.equal(log.text, 'Aussteller EDIT 1 bearbeitet: Stufe 2');
    assert.equal(log.link, '/fahrzeuge');

    assert.equal(
      (await patch(admin, unit.id, { plate: ' edit 2 ', costPrice: 12_000, usedPurchase: true, margin: 150 })).status,
      204,
    );
    [edited] = await unitsOf(carId);
    assert.equal(edited.plate, 'EDIT 2');
    assert.equal(edited.costPrice, 12_000);
    assert.equal(edited.usedPurchase, true);
    assert.equal(edited.margin, null, 'only Börse units have their own margin');
    assert.equal((await lastActivity()).text, 'Aussteller EDIT 1 bearbeitet: Kennzeichen EDIT 2, EK 12.000 $, Ankauf');
  });

  test('the same rules as adding a unit', async () => {
    const carId = await addCar({ name: 'Edit Rules Car', category: 'core', costPrice: 10_000, margin: 300 });
    await addUnit(carId, 10_000);
    const [unit] = await unitsOf(carId);
    for (const body of [
      { plate: '   ' },
      { plate: 'X'.repeat(13) },
      { plate: 5 },
      { tuning: 'turbo' },
      { costPrice: -1 },
      { costPrice: 1.5 },
      { usedPurchase: 'ja' },
    ]) {
      assert.equal((await patch(admin, unit.id, body)).status, 400, JSON.stringify(body));
    }
    assert.equal((await patch(admin, 999_999, { tuning: 'stage1' })).status, 404);
    assert.equal((await patch(admin, 999_999, { tuning: 'stage1' })).body.message, 'Aussteller nicht gefunden.');
  });

  test('a Börse unit keeps a margin', async () => {
    const carId = await addCar({ name: 'Edit Börse Car', category: 'exchange', costPrice: 10_000, margin: 300 });
    assert.equal((await addUnit(carId, 10_000, { margin: 150 })).status, 204);
    const [unit] = await unitsOf(carId);
    const res = await patch(admin, unit.id, { margin: null });
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Bitte eine Marge angeben.');
    assert.equal((await patch(admin, unit.id, { margin: 20_000 })).status, 400);
    assert.equal((await patch(admin, unit.id, { margin: 225 })).status, 204);
    assert.equal((await unitsOf(carId))[0].margin, 225);
    assert.equal((await lastActivity()).text, `Aussteller ${unit.plate} bearbeitet: Marge 22,5 %`);
  });

  test('only management, and only a unit without a sale', async () => {
    const carId = await addCar({ name: 'Edit Sold Car', category: 'core', costPrice: 10_000, margin: 300 });
    await addUnit(carId, 10_000);
    await addUnit(carId, 10_000);
    const [free, sold] = await unitsOf(carId);
    assert.equal((await patch(anna, free.id, { tuning: 'stage1' })).status, 403);
    assert.equal((await unitsOf(carId))[0].tuning, 'stock');

    const s = await call(anna, 'POST', '/api/sales', sale(carId, { showroomUnitId: sold.id, salePrice: 11_000 }));
    assert.equal(s.status, 201, JSON.stringify(s.body));
    const res = await patch(admin, sold.id, { tuning: 'stage1' });
    assert.equal(res.status, 409);
    assert.equal(res.body.message, 'Aussteller gehört zu einem Verkauf.');
    // Also when the sale was rejected: the sale keeps the unit as it was sold.
    assert.equal(
      (await call(admin, 'PATCH', `/api/sales/${s.body.id}/approval`, { approval: 'rejected' })).status,
      204,
    );
    assert.equal((await patch(admin, sold.id, { tuning: 'stage1' })).status, 409);
  });
});

describe('Nur Gewerbe (Verkauf an, Panel)', () => {
  const entry = async (id: number) => (await call(admin, 'GET', '/api/catalog')).body.find((c: any) => c.id === id);
  const saleById = async (id: number) => (await call(admin, 'GET', '/api/sales')).body.find((s: any) => s.id === id);
  const van = {
    maker: 'Benefactor',
    klass: 'Van',
    category: 'special',
    costPrice: 40_000,
    margin: 200,
    businessPrice: 48_000,
    van: true,
  };
  const REASON = 'Bitte den Grund für die Ausnahme angeben.';

  test('saleTo round-trips, defaults to all and is kept on a PUT without it', async () => {
    const body = { ...van, name: 'Sale To Van' };
    const id = await addCar(body);
    assert.equal((await entry(id)).saleTo, 'all');
    assert.equal((await call(admin, 'PUT', `/api/cars/${id}`, { ...body, saleTo: 'business' })).status, 204);
    assert.equal((await entry(id)).saleTo, 'business');
    assert.equal((await call(admin, 'PUT', `/api/cars/${id}`, body)).status, 204);
    assert.equal((await entry(id)).saleTo, 'business', 'a PUT without saleTo keeps it');
    assert.equal((await call(admin, 'PUT', `/api/cars/${id}`, { ...body, saleTo: 'privat' })).status, 400);
    assert.equal((await call(admin, 'PUT', `/api/cars/${id}`, { ...body, saleTo: 'all' })).status, 204);
    assert.equal((await entry(id)).saleTo, 'all');
  });

  test('a Nur-Gewerbe van: Privat needs a Grund, a salesman then waits on hold for approval', async () => {
    const carId = await addCar({ ...van, name: 'Nur Gewerbe Van', saleTo: 'business' });

    const without = await call(anna, 'POST', '/api/sales', sale(carId, { salePrice: 48_000 }));
    assert.equal(without.status, 400);
    assert.equal(without.body.message, REASON);
    const blank = await call(anna, 'POST', '/api/sales', sale(carId, { salePrice: 48_000, exceptionReason: '  ' }));
    assert.equal(blank.status, 400);
    const tooLong = await call(
      anna,
      'POST',
      '/api/sales',
      sale(carId, { salePrice: 48_000, exceptionReason: 'x'.repeat(301) }),
    );
    assert.equal(tooLong.status, 400);

    const res = await call(
      anna,
      'POST',
      '/api/sales',
      sale(carId, { salePrice: 48_000, status: 'paid', exceptionReason: 'Taxifahrer, privat' }),
    );
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.approval, 'pending');
    const stored = await saleById(res.body.id);
    assert.equal(stored.status, 'onHold', 'no payment before the Freigabe; a van is not reserved');
    assert.equal(stored.reservedUntil, null);
    assert.equal(stored.approvalReason, 'Privatverkauf trotz „Nur Gewerbe“: Taxifahrer, privat');
    // No payment before the Freigabe, also not by management.
    for (const who of [anna, admin]) {
      const moved = await call(who, 'PATCH', `/api/sales/${res.body.id}/status`, { status: 'paid' });
      assert.equal(moved.status, 409, JSON.stringify(moved.body));
      assert.equal(moved.body.message, 'Wartet auf Freigabe der Leitung.');
    }
    assert.equal((await saleById(res.body.id)).status, 'onHold');

    // Rejected and asked again with a new price: still the exception, still pending, still on hold.
    assert.equal(
      (await call(admin, 'PATCH', `/api/sales/${res.body.id}/approval`, { approval: 'rejected' })).status,
      204,
    );
    const whileRejected = await call(anna, 'PATCH', `/api/sales/${res.body.id}/status`, { status: 'paid' });
    assert.equal(whileRejected.status, 409);
    assert.equal(whileRejected.body.message, 'Die Leitung hat abgelehnt.');
    assert.equal((await call(anna, 'PATCH', `/api/sales/${res.body.id}/price`, { salePrice: 47_000 })).status, 204);
    const repriced = await saleById(res.body.id);
    assert.equal(repriced.approval, 'pending');
    assert.equal(repriced.status, 'onHold');
    assert.equal(repriced.reservedUntil, null, 'asking again puts no time limit on a van');
    assert.equal(repriced.approvalReason, 'Privatverkauf trotz „Nur Gewerbe“: Taxifahrer, privat');

    // Management needs the Grund too, but no approval.
    assert.equal((await call(admin, 'POST', '/api/sales', sale(carId, { salePrice: 48_000 }))).body.message, REASON);
    const byManagement = await call(
      admin,
      'POST',
      '/api/sales',
      sale(carId, { salePrice: 48_000, exceptionReason: 'Absprache' }),
    );
    assert.equal(byManagement.status, 201, JSON.stringify(byManagement.body));
    assert.notEqual(byManagement.body.approval, 'pending');
    assert.equal((await saleById(byManagement.body.id)).status, 'paid');

    // At the business price it is a normal sale.
    const business = await call(
      anna,
      'POST',
      '/api/sales',
      sale(carId, { salePrice: 48_000, businessPrice: true, licenceShown: true }),
    );
    assert.equal(business.status, 201, JSON.stringify(business.body));
    assert.equal(business.body.approval, 'none');
    assert.equal((await saleById(business.body.id)).approvalReason, '');
  });

  test('a van sale mit Panel is Nur Gewerbe; panelOption is a car setting', async () => {
    const carId = await addCar({ ...van, name: 'Panel Van', panelOption: true });
    assert.equal((await entry(carId)).panelOption, true);

    const without = await call(anna, 'POST', '/api/sales', sale(carId, { panel: true, salePrice: 48_000 }));
    assert.equal(without.status, 400);
    assert.equal(without.body.message, REASON);
    assert.equal((await call(anna, 'POST', '/api/sales', sale(carId, { panel: 'ja' }))).status, 400);
    // Without the panel the same car is Privat + Gewerbe.
    const plain = await call(anna, 'POST', '/api/sales', sale(carId, { salePrice: 48_000 }));
    assert.equal(plain.status, 201, JSON.stringify(plain.body));
    assert.equal(plain.body.approval, 'none');
    assert.equal((await saleById(plain.body.id)).panel, false);
    // At VK Gewerbe with the Gewerbeschein a panel sale needs nothing.
    const business = await call(
      anna,
      'POST',
      '/api/sales',
      sale(carId, { panel: true, salePrice: 48_000, businessPrice: true, licenceShown: true }),
    );
    assert.equal(business.status, 201, JSON.stringify(business.body));
    assert.equal(business.body.approval, 'none');
    assert.equal((await saleById(business.body.id)).panel, true);

    const res = await call(
      anna,
      'POST',
      '/api/sales',
      sale(carId, { panel: true, salePrice: 48_000, exceptionReason: 'Umzug' }),
    );
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.approval, 'pending');
    const stored = await saleById(res.body.id);
    assert.equal(stored.status, 'onHold');
    assert.equal(stored.panel, true);

    // Rejected and asked again with a new price: the panel exception stays, back to pending.
    assert.equal(
      (await call(admin, 'PATCH', `/api/sales/${res.body.id}/approval`, { approval: 'rejected' })).status,
      204,
    );
    assert.equal((await call(anna, 'PATCH', `/api/sales/${res.body.id}/price`, { salePrice: 47_000 })).status, 204);
    const repriced = await saleById(res.body.id);
    assert.equal(repriced.approval, 'pending');
    assert.equal(repriced.approvalReason, 'Privatverkauf trotz „Nur Gewerbe“: Umzug');

    // A car without the option has no panel sale.
    const other = await addCar({ ...van, name: 'No Panel Van' });
    assert.equal((await entry(other)).panelOption, false);
    const refused = await call(anna, 'POST', '/api/sales', sale(other, { panel: true, salePrice: 48_000 }));
    assert.equal(refused.status, 400);
    assert.equal(refused.body.message, 'Dieses Fahrzeug gibt es nicht mit Panel.');

    // Kept on a PUT without it; a car that is no van loses it.
    const body = { ...van, name: 'Panel Van' };
    assert.equal((await call(admin, 'PUT', `/api/cars/${carId}`, body)).status, 204);
    assert.equal((await entry(carId)).panelOption, true);
    // (with a regular category: without Van a Sondermodell van would become a Sondermodell, which is refused)
    assert.equal(
      (await call(admin, 'PUT', `/api/cars/${carId}`, { ...body, van: false, category: 'core' })).status,
      204,
    );
    assert.equal((await entry(carId)).panelOption, false);
  });

  test('a Börse car cannot be Nur Gewerbe', async () => {
    const body = {
      name: 'Börse Sale To',
      category: 'exchange',
      costPrice: 10_000,
      margin: 0,
      maker: 'Test',
      klass: 'SUV',
    };
    const created = await call(admin, 'POST', '/api/cars', { ...body, saleTo: 'business' });
    assert.equal(created.status, 400);
    assert.equal(created.body.message, 'Börsenfahrzeuge haben keinen Gewerbepreis: „Nur Gewerbe“ geht nicht.');
    const id = await addCar({ ...body, saleTo: 'all' });
    const put = await call(admin, 'PUT', `/api/cars/${id}`, { ...body, saleTo: 'business' });
    assert.equal(put.status, 400);
    assert.equal((await entry(id)).saleTo, 'all');
    // An existing car never becomes a Börse car (also not a Sondermodell): it keeps Nur Gewerbe.
    const regular = await addCar({ ...body, name: 'Sonder To Börse', category: 'special', saleTo: 'business' });
    assert.equal((await entry(regular)).saleTo, 'business');
    assert.equal((await call(admin, 'PUT', `/api/cars/${regular}`, { ...body, name: 'Sonder To Börse' })).status, 409);
    assert.equal((await entry(regular)).saleTo, 'business');
  });
});

describe('vans: order only, Zurückgestellt', () => {
  const entryFor = async (cookie: string, id: number) =>
    (await call(cookie, 'GET', '/api/catalog')).body.find((c: any) => c.id === id);
  const saleById = async (id: number) => (await call(admin, 'GET', '/api/sales')).body.find((s: any) => s.id === id);
  const provision = async () => (await call(admin, 'GET', '/api/provision')).body.pool as number;
  let n = 0;
  const newVan = (extra: Record<string, unknown> = {}) =>
    addCar({
      name: `Order Van ${++n}`,
      maker: 'Benefactor',
      klass: 'Van',
      category: 'special',
      costPrice: 40_000,
      margin: 200,
      businessPrice: 50_000,
      van: true,
      ...extra,
    });

  test('a van is listed for salesmen outside the week, at VK Woche, without quota or restock', async () => {
    const id = await newVan();
    const car = await entryFor(anna, id);
    assert.ok(car, 'a salesman sees the van in Verkaufen');
    assert.equal(car.inWeek, false);
    assert.equal(car.quotaLeft, 0);
    assert.equal(car.restock, false);
    assert.equal(car.listPrice, 48_000, 'EK 40 000 + 20 %');
    assert.equal(car.weekPrice, 48_000);
  });

  test('a showroom unit on a van is refused', async () => {
    const id = await newVan();
    const res = await addUnit(id, 40_000);
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Vans werden nur bestellt, nicht als Aussteller verkauft.');
    assert.equal((await entryFor(admin, id)).units.length, 0);
  });

  test('a van is paid at the sale, ordered outside the week without quota', async () => {
    const id = await newVan();
    const t0 = Date.now();
    const res = await call(anna, 'POST', '/api/sales', sale(id, { salePrice: 48_000 }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.approval, 'none');
    const s = await saleById(res.body.id);
    assert.equal(s.status, 'paid');
    assert.equal(s.paidAt, s.createdAt);
    assert.ok(Date.parse(s.paidAt) >= t0);
    assert.equal(s.reservedUntil, null);
    assert.equal(s.fromQuota, false);
    assert.equal(s.restock, false);
    assert.equal(s.catalogOrder, false, 'a van is no catalogue order, also outside the week');
    assert.equal(s.orderOnly, true);
    assert.equal(s.listPrice, 48_000);
    // Management too: no approval, paid.
    const byManagement = await call(admin, 'POST', '/api/sales', sale(id, { salePrice: 40_000 }));
    assert.equal(byManagement.status, 201, JSON.stringify(byManagement.body));
    assert.equal((await saleById(byManagement.body.id)).status, 'paid');
  });

  test('a van in the week never counts towards the quota', async () => {
    const id = await newVan();
    assert.equal((await call(admin, 'PUT', `/api/weekly/${id}`, { quota: 2 })).status, 204);
    const res = await call(anna, 'POST', '/api/sales', sale(id, { salePrice: 48_000 }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const s = await saleById(res.body.id);
    assert.equal(s.status, 'paid');
    assert.equal(s.fromQuota, false);
    assert.equal(s.catalogOrder, false);
    const car = await entryFor(anna, id);
    assert.equal(car.inWeek, true);
    assert.equal(car.quotaLeft, 0);
    assert.equal(car.soldInWeek, 0);
    assert.equal(car.restock, false);
    assert.equal(car.listPrice, 48_000);
  });

  test('a van cannot be sold unpaid; only vans go on hold', async () => {
    const id = await newVan();
    for (const status of ['reserved', 'onHold', 'ordered']) {
      for (const who of [anna, admin]) {
        const res = await call(who, 'POST', '/api/sales', sale(id, { salePrice: 48_000, status }));
        assert.equal(res.status, 400, status);
        assert.equal(res.body.message, 'Vans werden bei Verkauf bezahlt.');
      }
    }
    const regular = await addCar({ name: 'Not A Van', category: 'core', costPrice: 10_000, margin: 300 });
    assert.equal((await call(admin, 'PUT', `/api/weekly/${regular}`, { quota: 5 })).status, 204);
    const notVan = await call(anna, 'POST', '/api/sales', sale(regular, { salePrice: 13_000, status: 'onHold' }));
    assert.equal(notVan.status, 400);
    assert.equal(notVan.body.message, 'Zurückstellen gibt es nur bei Vans.');
  });

  test('paid → ordered → port, all by anyone; nothing goes back to Zurückgestellt', async () => {
    const id = await newVan();
    const res = await call(anna, 'POST', '/api/sales', sale(id, { salePrice: 48_000 }));
    const path = `/api/sales/${res.body.id}/status`;
    const back = await call(admin, 'PATCH', path, { status: 'onHold' });
    assert.equal(back.status, 400);
    assert.equal(back.body.message, 'Zurück auf „Zurückgestellt“ geht nicht.');
    // Anyone sets "Bestellt" (management places the real order with the server support).
    assert.equal((await call(ben, 'PATCH', path, { status: 'ordered' })).status, 204);
    assert.equal((await call(anna, 'PATCH', path, { status: 'port' })).status, 204);
    assert.equal((await saleById(res.body.id)).status, 'port');
  });

  test('a van with a discount from 10 % is on hold until the Freigabe, which makes it paid', async () => {
    const id = await newVan();
    const before = await provision();
    // 43 200 is 10 % off VK 48 000: Freigabe needed. Profit 3 200, a quarter is exactly 800.
    const res = await call(anna, 'POST', '/api/sales', sale(id, { salePrice: 43_200 }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.approval, 'pending');
    const s = await saleById(res.body.id);
    assert.equal(s.status, 'onHold');
    assert.equal(s.paidAt, null);
    assert.equal(s.reservedUntil, null);
    assert.equal(await provision(), before, 'on hold: not in the pool');
    const moved = await call(anna, 'PATCH', `/api/sales/${res.body.id}/status`, { status: 'paid' });
    assert.equal(moved.status, 409);
    assert.equal(moved.body.message, 'Wartet auf Freigabe der Leitung.');
    assert.equal((await call(admin, 'POST', `/api/sales/${res.body.id}/extend`)).status, 409, 'nothing to extend');

    const t0 = Date.now();
    assert.equal(
      (await call(admin, 'PATCH', `/api/sales/${res.body.id}/approval`, { approval: 'approved' })).status,
      204,
    );
    const approved = await saleById(res.body.id);
    assert.equal(approved.status, 'paid', 'the Freigabe makes it paid');
    assert.equal(approved.approval, 'approved');
    assert.ok(approved.paidAt && Date.parse(approved.paidAt) >= t0);
    assert.equal(await provision(), before, 'paid, not delivered: not in the pool yet');
    assert.equal((await call(ben, 'PATCH', `/api/sales/${res.body.id}/status`, { status: 'delivered' })).status, 204);
    assert.equal(await provision(), before + 800, 'delivered: in the pool');

    const db = createClient({ url: process.env.DATABASE_URL! });
    const { rows } = await db.execute(
      "select text from activities where kind = 'sale.approval' order by id desc limit 1",
    );
    db.close();
    assert.equal(String(rows[0].text), `Verkauf #${res.body.id}: freigegeben, bezahlt`);
  });

  test('a rejected van stays on hold (money back), can be asked again and is then paid', async () => {
    const id = await newVan();
    const res = await call(anna, 'POST', '/api/sales', sale(id, { salePrice: 40_000 }));
    assert.equal(res.body.approval, 'pending');
    assert.equal(
      (await call(admin, 'PATCH', `/api/sales/${res.body.id}/approval`, { approval: 'rejected' })).status,
      204,
    );
    const rejected = await saleById(res.body.id);
    assert.equal(rejected.status, 'onHold');
    assert.equal(rejected.approval, 'rejected');
    assert.equal(rejected.paidAt, null);
    const pay = await call(anna, 'PATCH', `/api/sales/${res.body.id}/status`, { status: 'paid' });
    assert.equal(pay.status, 409);
    assert.equal(pay.body.message, 'Die Leitung hat abgelehnt.');
    // Only its seller asks again.
    assert.equal((await call(ben, 'PATCH', `/api/sales/${res.body.id}/price`, { salePrice: 41_000 })).status, 404);
    assert.equal((await call(anna, 'PATCH', `/api/sales/${res.body.id}/price`, { salePrice: 41_000 })).status, 204);
    const asked = await saleById(res.body.id);
    assert.equal(asked.status, 'onHold');
    assert.equal(asked.approval, 'pending');
    assert.equal(asked.reservedUntil, null);
    assert.equal(
      (await call(admin, 'PATCH', `/api/sales/${res.body.id}/approval`, { approval: 'approved' })).status,
      204,
    );
    const paid = await saleById(res.body.id);
    assert.equal(paid.status, 'paid');
    assert.equal(paid.salePrice, 41_000);
    assert.ok(paid.paidAt);
  });

  test('a rejected van asked again without a big discount is paid at once and counts in the pool once delivered', async () => {
    const id = await newVan();
    const res = await call(anna, 'POST', '/api/sales', sale(id, { salePrice: 40_000 }));
    assert.equal(res.body.approval, 'pending');
    assert.equal(
      (await call(admin, 'PATCH', `/api/sales/${res.body.id}/approval`, { approval: 'rejected' })).status,
      204,
    );
    const before = await provision();
    // 44 000 is 8.3 % off VK 48 000: no Freigabe needed. Profit 4 000, a quarter is 1 000.
    const t0 = Date.now();
    assert.equal((await call(anna, 'PATCH', `/api/sales/${res.body.id}/price`, { salePrice: 44_000 })).status, 204);
    const paid = await saleById(res.body.id);
    assert.equal(paid.approval, 'none');
    assert.equal(paid.status, 'paid', 'on hold only while a Freigabe is pending');
    assert.ok(paid.paidAt && Date.parse(paid.paidAt) >= t0);
    assert.equal(paid.reservedUntil, null);
    assert.equal(paid.salePrice, 44_000);
    assert.equal(await provision(), before, 'paid, not delivered: not in the pool yet');
    assert.equal((await call(ben, 'PATCH', `/api/sales/${res.body.id}/status`, { status: 'delivered' })).status, 204);
    assert.equal(await provision(), before + 1_000, 'delivered: in the pool');

    const db = createClient({ url: process.env.DATABASE_URL! });
    const { rows } = await db.execute("select text from activities where kind = 'sale.price' order by id desc limit 1");
    db.close();
    assert.equal(String(rows[0].text), `Verkauf #${res.body.id}: neuer Preis 44.000 $, bezahlt`);
    // It moves on like any van (back from delivered to ordered too).
    assert.equal((await call(ben, 'PATCH', `/api/sales/${res.body.id}/status`, { status: 'ordered' })).status, 204);
  });

  test('management asking again on a rejected van makes it paid (its price is approved)', async () => {
    const id = await newVan();
    const res = await call(anna, 'POST', '/api/sales', sale(id, { salePrice: 40_000 }));
    assert.equal(
      (await call(admin, 'PATCH', `/api/sales/${res.body.id}/approval`, { approval: 'rejected' })).status,
      204,
    );
    const before = await provision();
    // Still a big discount (16.7 %): management's own price is approved.
    assert.equal((await call(admin, 'PATCH', `/api/sales/${res.body.id}/price`, { salePrice: 40_400 })).status, 204);
    const paid = await saleById(res.body.id);
    assert.equal(paid.approval, 'approved');
    assert.equal(paid.status, 'paid');
    assert.ok(paid.paidAt);
    assert.equal(await provision(), before, 'paid, not delivered: not in the pool yet');
    assert.equal((await call(ben, 'PATCH', `/api/sales/${res.body.id}/status`, { status: 'delivered' })).status, 204);
    assert.equal(await provision(), before + 100, 'profit 400, a quarter is 100');
  });

  test('a van on hold never expires', async () => {
    const id = await newVan();
    const res = await call(anna, 'POST', '/api/sales', sale(id, { salePrice: 40_000 }));
    // Even with a deadline in the past (it never gets one), nothing runs out.
    const db = createClient({ url: process.env.DATABASE_URL! });
    await db.execute({
      sql: 'update sales set reserved_until = ?, created_at = ? where id = ?',
      args: ['2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z', res.body.id],
    });
    db.close();
    const s = await saleById(res.body.id);
    assert.equal(s.status, 'onHold');
    assert.equal(s.reservationExpired, false);
    assert.equal(
      (await call(admin, 'PATCH', `/api/sales/${res.body.id}/approval`, { approval: 'approved' })).status,
      204,
    );
    assert.equal((await saleById(res.body.id)).status, 'paid');
  });

  test('a van on hold is not a purchase or a sale in the figures, and is counted as zurückgestellt', async () => {
    const gina = await invite('gina@example.test', 'Gina');
    const ginaId = (await call(gina, 'GET', '/api/auth/me')).body.id;
    const id = await newVan();
    const res = await call(gina, 'POST', '/api/sales', sale(id, { customerName: 'Hold Kunde', salePrice: 40_000 }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.approval, 'pending');
    const { figures } = (await call(gina, 'GET', `/api/users/${ginaId}/profile`)).body;
    assert.equal(figures.total.sales, 0);
    assert.equal(figures.total.revenue, 0);
    const customer = (await call(admin, 'GET', '/api/customers')).body.find((c: any) => c.name === 'Hold Kunde');
    assert.equal(customer.purchases, 0);
    assert.equal(customer.reserved, 0, 'not a reservation');
    assert.equal(customer.onHold, 1);
    assert.equal(
      (await call(admin, 'PATCH', `/api/sales/${res.body.id}/approval`, { approval: 'approved' })).status,
      204,
    );
    assert.equal((await call(gina, 'GET', `/api/users/${ginaId}/profile`)).body.figures.total.sales, 1);
    const after = (await call(admin, 'GET', '/api/customers')).body.find((c: any) => c.name === 'Hold Kunde');
    assert.equal(after.purchases, 1);
    assert.equal(after.onHold, 0);
  });

  test('a van with a sale on hold cannot be removed until it is decided', async () => {
    const id = await newVan();
    const res = await call(anna, 'POST', '/api/sales', sale(id, { salePrice: 40_000 }));
    assert.equal(res.body.approval, 'pending');
    const refused = await call(admin, 'DELETE', `/api/cars/${id}`);
    assert.equal(refused.status, 409);
    assert.match(refused.body.message, /zurückgestellte Verkäufe/);
    assert.equal(
      (await call(admin, 'PATCH', `/api/sales/${res.body.id}/approval`, { approval: 'rejected' })).status,
      204,
    );
    assert.equal((await call(admin, 'DELETE', `/api/cars/${id}`)).status, 204);
  });
});

describe('documents', () => {
  const NDA_TITLE = 'Geheimhaltungsvereinbarung (NDA)';
  /** Timeline texts of a member, newest first. */
  const timeline = async (id: number) =>
    ((await call(admin, 'GET', `/api/users/${id}/activities`)).body as any[]).map((a) => `${a.kind}|${a.text}`);
  const create = async (doc: Record<string, unknown>) => {
    const res = await call(admin, 'POST', '/api/documents', { requiresApproval: false, ...doc });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.id as number;
  };
  const remove = async (id: number) => assert.equal((await call(admin, 'DELETE', `/api/documents/${id}`)).status, 204);
  const approve = (cookie: string, id: number, version: number) =>
    call(cookie, 'POST', `/api/documents/${id}/approve`, { version });

  test('the seeded NDA gates a new member until they approve it; sign-in routes and the documents still work', async () => {
    assert.equal(
      (await call(admin, 'POST', '/api/users', { email: 'nda@example.test', name: 'Nora', role: 'sales' })).status,
      204,
    );
    const nora = await signInOnly('nda@example.test');

    const me = await call(nora, 'GET', '/api/auth/me');
    assert.equal(me.status, 200);
    for (const path of ['/api/sales', '/api/catalog', '/api/documents', '/api/users', '/api/profile']) {
      const res = await call(nora, 'GET', path);
      assert.equal(res.status, 403, path);
      assert.equal(res.body.code, 'approval_required');
      assert.equal(res.body.message, 'Bitte stimme zuerst den offenen Dokumenten zu.');
    }
    // Writes too, e.g. a change of the own profile.
    assert.equal((await call(nora, 'PATCH', '/api/profile', { phone: '555-0101' })).body.code, 'approval_required');

    const open = await call(nora, 'GET', '/api/documents/open');
    assert.equal(open.status, 200);
    assert.equal(open.body.length, 1);
    const nda = open.body[0];
    assert.equal(nda.title, NDA_TITLE);
    assert.equal(nda.version, 1);
    // The placeholder is the reader's name.
    assert.match(nda.body, /\*\*Nora\*\*, Staatsbürger:in von San Andreas/);
    assert.doesNotMatch(nda.body, /\{\{name\}\}/);
    assert.doesNotMatch(nda.body, /^# /);
    const read = await call(nora, 'GET', `/api/documents/${nda.id}`);
    assert.equal(read.status, 200);
    assert.equal(read.body.open, true);
    assert.equal(read.body.source, undefined);

    const stale = await approve(nora, nda.id, 2);
    assert.equal(stale.status, 409);
    assert.equal(stale.body.message, 'Das Dokument wurde inzwischen geändert. Bitte lies die neue Fassung.');
    assert.equal((await approve(nora, nda.id, 1)).status, 204);
    // Approving again is no new approval.
    assert.equal((await approve(nora, nda.id, 1)).status, 204);
    assert.equal((await call(nora, 'GET', '/api/sales')).status, 200);
    assert.deepEqual((await call(nora, 'GET', '/api/documents/open')).body, []);
    const noraId = me.body.id;
    const lines = await timeline(noraId);
    assert.deepEqual(
      lines.filter((l) => l.startsWith('document.')),
      [`document.approve|${NDA_TITLE} zugestimmt (Fassung 1)`],
    );
    const profile = (await call(nora, 'GET', `/api/users/${noraId}/profile`)).body;
    assert.equal(profile.approvals.length, 1);
    assert.equal(profile.approvals[0].title, NDA_TITLE);
    assert.equal(profile.approvals[0].version, 1);
    assert.equal(profile.approvals[0].current, true);
    assert.ok(Date.parse(profile.approvals[0].approvedAt) > Date.now() - 60_000);
    // Sign-out works while gated too.
    const ina = await signInOnly('nda@example.test');
    assert.equal((await call(ina, 'POST', '/api/auth/logout')).status, 204);
  });

  test('salesmen read documents but cannot create, edit, delete them or see the approvals', async () => {
    const id = await create({ title: 'Code of Conduct', body: 'Sei freundlich.' });
    assert.equal((await call(anna, 'GET', `/api/documents/${id}`)).status, 200);
    assert.ok((await call(anna, 'GET', '/api/documents')).body.some((d: any) => d.id === id));
    const doc = { title: 'X', body: 'Y', requiresApproval: false };
    assert.equal((await call(anna, 'POST', '/api/documents', doc)).status, 403);
    assert.equal((await call(anna, 'PUT', `/api/documents/${id}`, doc)).status, 403);
    assert.equal((await call(anna, 'DELETE', `/api/documents/${id}`)).status, 403);
    assert.equal((await call(anna, 'GET', `/api/documents/${id}/approvals`)).status, 403);
    assert.equal((await call(admin, 'GET', `/api/documents/${id}`)).body.title, 'Code of Conduct');
    // A document without the switch needs no approval.
    assert.equal((await approve(anna, id, 1)).status, 409);
    assert.equal((await call(admin, 'POST', '/api/documents', { ...doc, title: '  ' })).status, 400);
    assert.equal((await call(admin, 'POST', '/api/documents', { ...doc, body: '' })).status, 400);
    assert.equal((await call(admin, 'GET', '/api/documents/99999')).status, 404);
    await remove(id);
    assert.equal((await call(anna, 'GET', `/api/documents/${id}`)).status, 404);
  });

  test('{{name}} is the reader name; nothing else is replaced; management gets the source', async () => {
    const id = await create({ title: 'Hallo', body: 'Hallo **{{name}}**, {{ name }} {{other}} {{name}}.' });
    const asAnna = (await call(anna, 'GET', `/api/documents/${id}`)).body;
    assert.equal(asAnna.body, 'Hallo **Anna**, {{ name }} {{other}} Anna.');
    assert.equal(asAnna.source, undefined);
    const asAdmin = (await call(admin, 'GET', `/api/documents/${id}`)).body;
    assert.equal(asAdmin.body, 'Hallo **Leitung**, {{ name }} {{other}} Leitung.');
    assert.equal(asAdmin.source, 'Hallo **{{name}}**, {{ name }} {{other}} {{name}}.');
    await remove(id);
  });

  /** The document's updatedAt now (the editor's base for a save). GET is allowed while gated. */
  const base = async (id: number) => (await call(admin, 'GET', `/api/documents/${id}`)).body.updatedAt as string;
  /** Saves like the editor: from the current state unless a base is given. */
  const edit = async (id: number, doc: Record<string, unknown>, baseUpdatedAt?: string) =>
    call(admin, 'PUT', `/api/documents/${id}`, { baseUpdatedAt: baseUpdatedAt ?? (await base(id)), ...doc });

  // The document.* lines of the activity log since the last check, oldest first: exactly one per write.
  const activityDb = () => createClient({ url: process.env.DATABASE_URL! });
  let logMark = 0;
  const markLog = async () => {
    const db = activityDb();
    logMark = Number((await db.execute('SELECT coalesce(max(id), 0) AS n FROM activities')).rows[0].n);
    db.close();
  };
  const expectLogged = async (expected: string[]) => {
    const db = activityDb();
    const rows = await db.execute({
      sql: "SELECT kind, text FROM activities WHERE id > ? AND kind LIKE 'document.%' ORDER BY id",
      args: [logMark],
    });
    db.close();
    assert.deepEqual(
      rows.rows.map((r) => `${r.kind}|${r.text}`),
      expected,
    );
    await markLog();
  };

  test('a new version reopens the gate, a Korrektur does not; stale approvals are refused; the overview', async () => {
    await markLog();
    const id = await create({ title: 'Hausordnung', body: 'Fassung eins.', requiresApproval: true });
    await expectLogged(['document.create|Dokument angelegt: Hausordnung']);
    assert.equal((await call(anna, 'GET', '/api/sales')).body.code, 'approval_required');
    assert.equal((await call(admin, 'GET', '/api/sales')).body.code, 'approval_required');
    for (const c of [admin, anna, ben]) assert.equal((await approve(c, id, 1)).status, 204);
    await expectLogged(Array(3).fill('document.approve|Hausordnung zugestimmt (Fassung 1)'));
    assert.equal((await call(anna, 'GET', '/api/sales')).status, 200);

    const put = (doc: Record<string, unknown>) => edit(id, { title: 'Hausordnung', requiresApproval: true, ...doc });
    // A changed text needs the choice; nothing is written without it.
    const missing = await put({ body: 'Fassung eins, korrigiert.' });
    assert.equal(missing.status, 400);
    assert.equal(missing.body.message, 'Bitte „Korrektur“ oder „Neue Fassung“ wählen.');
    await expectLogged([]);
    const fix = await put({ body: 'Fassung eins, korrigiert.', newVersion: false });
    assert.equal(fix.status, 200);
    assert.equal(fix.body.version, 1);
    await expectLogged(['document.update|Dokument geändert: Hausordnung']);
    assert.equal((await call(anna, 'GET', '/api/sales')).status, 200);
    // Only the title: no choice needed, the version stays.
    const retitled = await edit(id, {
      title: 'Hausordnung 2027',
      body: 'Fassung eins, korrigiert.',
      requiresApproval: true,
    });
    assert.equal(retitled.status, 200, JSON.stringify(retitled.body));
    assert.equal(retitled.body.version, 1);
    await expectLogged(['document.update|Dokument geändert: Hausordnung 2027']);
    // A save without changes logs nothing and keeps the version.
    const noop = await edit(id, {
      title: 'Hausordnung 2027',
      body: 'Fassung eins, korrigiert.',
      requiresApproval: true,
    });
    assert.deepEqual([noop.status, noop.body.version], [200, 1]);
    await expectLogged([]);
    const back = await put({ body: 'Fassung eins, korrigiert.' });
    assert.equal(back.status, 200);
    await expectLogged(['document.update|Dokument geändert: Hausordnung']);

    const next = await put({ body: 'Fassung zwei.', newVersion: true });
    assert.equal(next.body.version, 2);
    await expectLogged(['document.update|Dokument geändert: Hausordnung (neue Fassung 2)']);
    const gated = await call(anna, 'GET', '/api/sales');
    assert.equal(gated.status, 403);
    assert.equal(gated.body.code, 'approval_required');
    const open = (await call(anna, 'GET', '/api/documents/open')).body;
    assert.deepEqual(
      open.map((d: any) => [d.id, d.version, d.body]),
      [[id, 2, 'Fassung zwei.']],
    );
    assert.equal((await approve(anna, id, 1)).status, 409);
    assert.equal((await approve(anna, id, 2)).status, 204);
    assert.equal((await approve(anna, id, 2)).status, 204);
    await expectLogged(['document.approve|Hausordnung zugestimmt (Fassung 2)']);
    assert.equal((await call(anna, 'GET', '/api/sales')).status, 200);
    const listed = (await call(anna, 'GET', '/api/documents')).body.find((d: any) => d.id === id);
    assert.equal(listed.open, false);
    assert.equal(listed.myApproval.version, 2);

    // Management sees who approved which version (after approving it themselves); the open ones come first.
    assert.equal((await call(admin, 'GET', `/api/documents/${id}/approvals`)).body.code, 'approval_required');
    assert.equal((await approve(admin, id, 2)).status, 204);
    await expectLogged(['document.approve|Hausordnung zugestimmt (Fassung 2)']);
    const overview = await call(admin, 'GET', `/api/documents/${id}/approvals`);
    assert.equal(overview.status, 200);
    assert.equal(overview.body.document.version, 2);
    const members = overview.body.members as any[];
    const ben_ = members.find((m) => m.userId === benId);
    const anna_ = members.find((m) => m.userId === annaId);
    assert.deepEqual([ben_.version, ben_.current], [1, false]);
    assert.deepEqual([anna_.version, anna_.current], [2, true]);
    assert.ok(anna_.approvedAt);
    assert.ok(members.findIndex((m) => !m.current) < members.findIndex((m) => m.current));
    assert.ok(!members.some((m) => m.name === 'Ehemalige'));

    // History: both approvals of Anna stay.
    const annaApprovals = async () =>
      (await call(anna, 'GET', `/api/users/${annaId}/profile`)).body.approvals
        .filter((a: any) => a.documentId === id)
        .map((a: any) => [a.version, a.current]);
    assert.deepEqual(await annaApprovals(), [
      [2, true],
      [1, false],
    ]);
    // The other member's profile is not Anna's to see.
    assert.equal((await call(anna, 'GET', `/api/users/${benId}/profile`)).status, 403);

    // With the switch off, approvals are history only.
    const off = await edit(id, { title: 'Hausordnung', body: 'Fassung zwei.', requiresApproval: false });
    assert.equal(off.status, 200);
    await expectLogged(['document.update|Dokument geändert: Hausordnung (Zustimmung nicht mehr erforderlich)']);
    assert.deepEqual(await annaApprovals(), [
      [2, false],
      [1, false],
    ]);
    const after = (await call(admin, 'GET', `/api/documents/${id}/approvals`)).body.members as any[];
    assert.ok(after.every((m) => !m.current));

    await remove(id);
    await expectLogged(['document.delete|Dokument gelöscht: Hausordnung']);
    assert.equal((await call(ben, 'GET', '/api/sales')).status, 200);
  });

  test('a save on top of another one is refused (409), also a Korrektur on top of a Korrektur', async () => {
    const id = await create({ title: 'Regeln', body: 'Eins.\nZwei.', requiresApproval: true });
    for (const c of [admin, anna, ben]) assert.equal((await approve(c, id, 1)).status, 204);
    // The same text with Windows line ends (as a textarea may send it) is no change: no choice needed.
    await markLog();
    const crlf = await edit(id, { title: 'Regeln', body: 'Eins.\r\nZwei.', requiresApproval: true });
    assert.deepEqual([crlf.status, crlf.body.version], [200, 1]);
    await expectLogged([]);
    const opened = await base(id);
    // Another manager saves a Korrektur meanwhile: same version, new updatedAt.
    const other = await edit(id, { title: 'Regeln', body: 'Eins!', requiresApproval: true, newVersion: false });
    assert.deepEqual([other.status, other.body.version], [200, 1]);
    await markLog();
    for (const doc of [
      { title: 'Regeln', body: 'Eins?', requiresApproval: true, newVersion: false },
      { title: 'Neuer Titel', body: 'Eins.', requiresApproval: true },
    ]) {
      const stale = await edit(id, doc, opened);
      assert.equal(stale.status, 409);
      assert.equal(stale.body.message, 'Das Dokument wurde inzwischen geändert. Bitte neu laden.');
    }
    await expectLogged([]);
    const current = (await call(admin, 'GET', `/api/documents/${id}`)).body;
    assert.deepEqual([current.title, current.source, current.version], ['Regeln', 'Eins!', 1]);
    assert.equal(
      (await call(admin, 'PUT', `/api/documents/${id}`, { title: 'X', body: 'Y', requiresApproval: true })).status,
      400,
    );
    await remove(id);
  });

  test('turning approval on asks everyone to approve the current version', async () => {
    const id = await create({ title: 'Leitfaden', body: 'Text.' });
    await markLog();
    const on = await edit(id, { title: 'Leitfaden', body: 'Text.', requiresApproval: true });
    assert.equal(on.body.version, 1);
    await expectLogged(['document.update|Dokument geändert: Leitfaden (Zustimmung erforderlich)']);
    assert.equal((await call(ben, 'GET', '/api/sales')).body.code, 'approval_required');
    for (const c of [admin, anna, ben]) assert.equal((await approve(c, id, 1)).status, 204);
    // Off and on again: the earlier approvals of version 1 do not count, the version rises.
    await edit(id, { title: 'Leitfaden', body: 'Text.', requiresApproval: false });
    await markLog();
    const again = await edit(id, { title: 'Leitfaden', body: 'Text.', requiresApproval: true });
    assert.equal(again.body.version, 2);
    await expectLogged(['document.update|Dokument geändert: Leitfaden (neue Fassung 2, Zustimmung erforderlich)']);
    assert.equal((await call(ben, 'GET', '/api/sales')).body.code, 'approval_required');
    // Management too, even to delete it: they approve first.
    assert.equal((await call(admin, 'DELETE', `/api/documents/${id}`)).body.code, 'approval_required');
    for (const c of [admin, anna, ben]) assert.equal((await approve(c, id, 2)).status, 204);
    // Off, then on with a new text: no choice needed (everyone approves anyway), one line.
    await edit(id, { title: 'Leitfaden', body: 'Text.', requiresApproval: false });
    await markLog();
    const changed = await edit(id, { title: 'Leitfaden', body: 'Neuer Text.', requiresApproval: true });
    assert.deepEqual([changed.status, changed.body.version], [200, 3]);
    await expectLogged(['document.update|Dokument geändert: Leitfaden (neue Fassung 3, Zustimmung erforderlich)']);
    const open = (await call(anna, 'GET', '/api/documents/open')).body;
    assert.deepEqual(
      open.map((d: any) => [d.id, d.version, d.body]),
      [[id, 3, 'Neuer Text.']],
    );
    assert.equal((await approve(admin, id, 3)).status, 204);
    await remove(id);
    assert.equal((await call(ben, 'GET', '/api/sales')).status, 200);
  });
});

describe('rule guards before release', () => {
  const entryOf = async (id: number) => (await call(admin, 'GET', '/api/catalog')).body.find((c: any) => c.id === id);
  const saleById = async (id: number) => (await call(admin, 'GET', '/api/sales')).body.find((s: any) => s.id === id);
  const lastActivity = async (kind: string) => {
    const db = createClient({ url: process.env.DATABASE_URL! });
    const { rows } = await db.execute({
      sql: 'select text from activities where kind = ? order by id desc limit 1',
      args: [kind],
    });
    db.close();
    return rows[0] ? String(rows[0].text) : null;
  };
  let n = 0;
  const carBody = (o: Record<string, unknown> = {}) => ({
    name: `Guard Car ${++n}`,
    maker: 'Test',
    klass: 'SUV',
    category: 'core',
    costPrice: 10_000,
    margin: 300,
    ...o,
  });
  const newCar = async (o: Record<string, unknown> = {}) => {
    const body = carBody(o);
    const id = await addCar(body);
    return { id, body };
  };
  const unitSale = async (carId: number) => {
    assert.equal((await addUnit(carId, 9_000)).status, 204);
    const unit = (await entryOf(carId)).units.at(-1);
    const res = await call(anna, 'POST', '/api/sales', sale(carId, { showroomUnitId: unit.id, salePrice: 13_000 }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.id as number;
  };
  const UNIT_STEPS = 'Ein Aussteller ist schon am Autohaus: „Bezahlt“, „Bestellt“ und „Am Hafen“ gibt es dafür nicht.';

  test('a showroom unit sale is never set to paid, ordered or port; dealer and delivered work', async () => {
    const { id: carId } = await newCar();
    const id = await unitSale(carId);
    assert.equal((await saleById(id)).status, 'dealer');
    for (const status of ['paid', 'ordered', 'port']) {
      for (const who of [anna, admin]) {
        const res = await call(who, 'PATCH', `/api/sales/${id}/status`, { status });
        assert.equal(res.status, 400, status);
        assert.equal(res.body.message, UNIT_STEPS);
      }
    }
    assert.equal((await saleById(id)).status, 'dealer');
    assert.equal((await call(ben, 'PATCH', `/api/sales/${id}/status`, { status: 'delivered' })).status, 204);
    // Going back to Am Autohaus stays possible.
    assert.equal((await call(ben, 'PATCH', `/api/sales/${id}/status`, { status: 'dealer' })).status, 204);
    assert.equal((await saleById(id)).status, 'dealer');
  });

  test('an older unit sale at Bestellt still moves on to the dealership, not to the port', async () => {
    const { id: carId } = await newCar();
    const id = await unitSale(carId);
    const db = createClient({ url: process.env.DATABASE_URL! });
    await db.execute({ sql: "update sales set status = 'ordered' where id = ?", args: [id] });
    db.close();
    assert.equal((await call(anna, 'PATCH', `/api/sales/${id}/status`, { status: 'port' })).status, 400);
    assert.equal((await call(anna, 'PATCH', `/api/sales/${id}/status`, { status: 'dealer' })).status, 204);
    const s = await saleById(id);
    assert.equal(s.status, 'dealer');
    assert.equal(s.pickedUpByName, null, 'nobody picked a unit up at the port');
    assert.equal((await call(anna, 'PATCH', `/api/sales/${id}/status`, { status: 'delivered' })).status, 204);
  });

  test('a car with a showroom unit cannot become a van', async () => {
    const { id, body } = await newCar();
    assert.equal((await addUnit(id, 9_000)).status, 204);
    const res = await call(admin, 'PUT', `/api/cars/${id}`, { ...body, van: true });
    assert.equal(res.status, 409);
    assert.equal(res.body.message, 'Das Fahrzeug hat noch Aussteller. Vans werden nur bestellt.');
    assert.equal((await entryOf(id)).van, false);
    // Also not while a reservation holds the unit.
    const unit = (await entryOf(id)).units[0];
    const reserved = await call(anna, 'POST', '/api/sales', sale(id, { showroomUnitId: unit.id, status: 'reserved' }));
    assert.equal(reserved.status, 201, JSON.stringify(reserved.body));
    assert.equal((await call(admin, 'PUT', `/api/cars/${id}`, { ...body, van: true })).status, 409);
    // Once the unit is sold, nothing is left to sell as a unit.
    assert.equal(
      (await call(anna, 'PATCH', `/api/sales/${reserved.body.id}/status`, { status: 'dealer' })).status,
      204,
    );
    assert.equal((await call(admin, 'PUT', `/api/cars/${id}`, { ...body, van: true })).status, 204);
    assert.equal((await entryOf(id)).van, true);
    // Other edits of a car with units still work.
    const { id: other, body: otherBody } = await newCar();
    assert.equal((await addUnit(other, 9_000)).status, 204);
    assert.equal((await call(admin, 'PUT', `/api/cars/${other}`, { ...otherBody, margin: 400 })).status, 204);
    // Exchange cars with van ticked are no vans (Börse), so a Börse car with units may keep the flag.
    const { id: boerse, body: boerseBody } = await newCar({ category: 'exchange' });
    assert.equal((await addUnit(boerse, 9_000, { margin: 100 })).status, 204);
    assert.equal((await call(admin, 'PUT', `/api/cars/${boerse}`, { ...boerseBody, van: true })).status, 204);
  });

  test('an existing car never becomes a Sondermodell or Börse car; created as one, or changed away, it may', async () => {
    const INTO =
      'Ein Fahrzeug kann nicht nachträglich zum Sondermodell oder Börsenfahrzeug werden. Bitte als neues Fahrzeug mit eigenem Namen anlegen.';
    for (const from of ['core', 'upscale', 'top']) {
      const { id, body } = await newCar({ category: from });
      for (const category of ['special', 'exchange']) {
        for (const van of [false, true]) {
          const res = await call(admin, 'PUT', `/api/cars/${id}`, { ...body, category, van });
          assert.equal(res.status, 409, `${from} → ${category}${van ? ' (van)' : ''}`);
          assert.equal(res.body.message, INTO);
        }
      }
      assert.equal((await entryOf(id)).category, from);
      // Another quota category is fine.
      assert.equal((await call(admin, 'PUT', `/api/cars/${id}`, { ...body, category: 'top' })).status, 204);
    }
    // Between the two as well.
    const { id: special, body: specialBody } = await newCar({ category: 'special' });
    assert.equal(
      (await call(admin, 'PUT', `/api/cars/${special}`, { ...specialBody, category: 'exchange' })).status,
      409,
    );
    const { id: boerse, body: boerseBody } = await newCar({ category: 'exchange' });
    assert.equal((await call(admin, 'PUT', `/api/cars/${boerse}`, { ...boerseBody, category: 'special' })).status, 409);
    // Keeping the category, and other edits, still work; so does changing away from special or exchange.
    assert.equal((await call(admin, 'PUT', `/api/cars/${special}`, { ...specialBody, margin: 400 })).status, 204);
    assert.equal((await call(admin, 'PUT', `/api/cars/${boerse}`, { ...boerseBody, costPrice: 12_000 })).status, 204);
    assert.equal((await call(admin, 'PUT', `/api/cars/${special}`, { ...specialBody, category: 'core' })).status, 204);
    assert.equal((await entryOf(special)).category, 'core');
    assert.equal((await call(admin, 'PUT', `/api/cars/${boerse}`, { ...boerseBody, category: 'upscale' })).status, 204);
    assert.equal((await entryOf(boerse)).category, 'upscale');
  });

  test('unticking Van on a Sondermodell van is refused like a change into a Sondermodell', async () => {
    const INTO =
      'Ein Fahrzeug kann nicht nachträglich zum Sondermodell oder Börsenfahrzeug werden. Bitte als neues Fahrzeug mit eigenem Namen anlegen.';
    const { id, body } = await newCar({ category: 'special', van: true });
    assert.equal((await entryOf(id)).van, true);
    const res = await call(admin, 'PUT', `/api/cars/${id}`, { ...body, van: false });
    assert.equal(res.status, 409);
    assert.equal(res.body.message, INTO);
    assert.equal((await entryOf(id)).van, true);
    // Unticking it together with a regular category is fine; a Börse van stays Börse either way.
    assert.equal((await call(admin, 'PUT', `/api/cars/${id}`, { ...body, van: false, category: 'core' })).status, 204);
    const { id: boerse, body: boerseBody } = await newCar({ category: 'exchange', van: true });
    assert.equal((await call(admin, 'PUT', `/api/cars/${boerse}`, { ...boerseBody, van: false })).status, 204);
  });

  test('a removed car does not come back as a van while a leftover unit is unsold', async () => {
    const { id, body } = await newCar();
    assert.equal((await addUnit(id, 9_000)).status, 204);
    const unit = (await entryOf(id)).units[0];
    const asked = await call(anna, 'POST', '/api/sales', sale(id, { showroomUnitId: unit.id, salePrice: 9_500 }));
    assert.equal(asked.body.approval, 'pending');
    assert.equal(
      (await call(admin, 'PATCH', `/api/sales/${asked.body.id}/approval`, { approval: 'rejected' })).status,
      204,
    );
    // The rejected sale keeps the unit; the car can go, but not come back as a van.
    assert.equal((await call(admin, 'DELETE', `/api/cars/${id}`)).status, 204);
    const res = await call(admin, 'POST', '/api/cars', { ...body, van: true });
    assert.equal(res.status, 409);
    assert.equal(res.body.message, 'Das Fahrzeug hat noch Aussteller. Vans werden nur bestellt.');
    assert.equal(await entryOf(id), undefined, 'still removed');
    // Without the van flag it comes back; a removed car without such a unit may come back as a van.
    assert.deepEqual((await call(admin, 'POST', '/api/cars', body)).body, { id, restored: true });
    const { id: plain, body: plainBody } = await newCar();
    assert.equal((await call(admin, 'DELETE', `/api/cars/${plain}`)).status, 204);
    assert.deepEqual((await call(admin, 'POST', '/api/cars', { ...plainBody, van: true })).body, {
      id: plain,
      restored: true,
    });
    assert.equal((await entryOf(plain)).van, true);
  });

  test('a removed car does not come back as a Sondermodell or Börse car it was not', async () => {
    const BACK =
      'Ein gelöschtes Fahrzeug kann nicht als Sondermodell oder Börsenfahrzeug zurückkommen. Bitte einen neuen Namen wählen.';
    const { id, body } = await newCar();
    assert.equal((await call(admin, 'DELETE', `/api/cars/${id}`)).status, 204);
    for (const category of ['special', 'exchange']) {
      const res = await call(admin, 'POST', '/api/cars', { ...body, category });
      assert.equal(res.status, 409, category);
      assert.equal(res.body.message, BACK);
    }
    assert.equal(await entryOf(id), undefined, 'still removed');
    // With a regular category it comes back (same car, its sales stay with it).
    const back = await call(admin, 'POST', '/api/cars', { ...body, category: 'upscale' });
    assert.equal(back.status, 201);
    assert.deepEqual(back.body, { id, restored: true });
    // A removed Sondermodell may come back as one, and a Börse car as one; not the other way round.
    const { id: special, body: specialBody } = await newCar({ category: 'special' });
    assert.equal((await call(admin, 'DELETE', `/api/cars/${special}`)).status, 204);
    assert.equal((await call(admin, 'POST', '/api/cars', { ...specialBody, category: 'exchange' })).status, 409);
    assert.deepEqual((await call(admin, 'POST', '/api/cars', specialBody)).body, { id: special, restored: true });
    const { id: boerse, body: boerseBody } = await newCar({ category: 'exchange' });
    assert.equal((await call(admin, 'DELETE', `/api/cars/${boerse}`)).status, 204);
    assert.equal((await call(admin, 'POST', '/api/cars', { ...boerseBody, category: 'special' })).status, 409);
    assert.deepEqual((await call(admin, 'POST', '/api/cars', boerseBody)).body, { id: boerse, restored: true });
    // A removed Sondermodell van does not come back without "Van" (that would make it a Sondermodell).
    const { id: van, body: vanBody } = await newCar({ category: 'special', van: true });
    assert.equal((await call(admin, 'DELETE', `/api/cars/${van}`)).status, 204);
    assert.equal((await call(admin, 'POST', '/api/cars', { ...vanBody, van: false })).status, 409);
    assert.deepEqual((await call(admin, 'POST', '/api/cars', vanBody)).body, { id: van, restored: true });
  });

  test('a car with a unit no sale refers to is not removed; sold, rejected or expired units do not hold it', async () => {
    const FREE = 'Das Fahrzeug hat noch freie Aussteller. Erst verkaufen oder entfernen.';
    const { id } = await newCar();
    assert.equal((await addUnit(id, 9_000)).status, 204);
    const before = await lastActivity('car.delete');
    const res = await call(admin, 'DELETE', `/api/cars/${id}`);
    assert.equal(res.status, 409);
    assert.equal(res.body.message, FREE);
    assert.equal(await lastActivity('car.delete'), before, 'a refusal logs nothing');
    // A unit whose only sale was rejected no longer holds the car: the car goes, the unit and the sale stay.
    const unit = (await entryOf(id)).units[0];
    const asked = await call(anna, 'POST', '/api/sales', sale(id, { showroomUnitId: unit.id, salePrice: 9_500 }));
    assert.equal(asked.status, 201, JSON.stringify(asked.body));
    assert.equal(asked.body.approval, 'pending');
    assert.equal(
      (await call(admin, 'PATCH', `/api/sales/${asked.body.id}/approval`, { approval: 'rejected' })).status,
      204,
    );
    assert.equal((await call(admin, 'DELETE', `/api/showroom/${unit.id}`)).status, 409, 'the sale keeps its unit');
    assert.equal((await call(admin, 'DELETE', `/api/cars/${id}`)).status, 204);
    assert.equal(await entryOf(id), undefined);
    const kept = await saleById(asked.body.id);
    assert.equal(kept.showroomUnitId, unit.id);
    assert.equal(kept.approval, 'rejected');
    assert.ok(kept.carName.startsWith('Guard Car'));
    const db = createClient({ url: process.env.DATABASE_URL! });
    const { rows } = await db.execute({
      sql: 'select count(*) as n from showroom_units where id = ?',
      args: [unit.id],
    });
    db.close();
    assert.equal(Number(rows[0].n), 1, 'the unit row stays');
    // An expired reservation of a unit does not hold the car either.
    const { id: expiredCar } = await newCar();
    assert.equal((await addUnit(expiredCar, 9_000)).status, 204);
    const expiredUnit = (await entryOf(expiredCar)).units[0];
    const reserved = await call(
      anna,
      'POST',
      '/api/sales',
      sale(expiredCar, { showroomUnitId: expiredUnit.id, status: 'reserved', salePrice: 13_000 }),
    );
    assert.equal(reserved.status, 201, JSON.stringify(reserved.body));
    assert.equal(
      (await call(admin, 'DELETE', `/api/cars/${expiredCar}`)).status,
      409,
      'a running reservation holds it',
    );
    const db2 = createClient({ url: process.env.DATABASE_URL! });
    await db2.execute({
      sql: 'update sales set reserved_until = ? where id = ?',
      args: ['2020-01-01T00:00:00.000Z', reserved.body.id],
    });
    db2.close();
    assert.equal((await call(admin, 'DELETE', `/api/cars/${expiredCar}`)).status, 204);
    assert.equal((await saleById(reserved.body.id)).status, 'reserved');
    // Sold, the unit no longer holds the car.
    const { id: soldCar } = await newCar();
    await unitSale(soldCar);
    assert.equal((await call(admin, 'DELETE', `/api/cars/${soldCar}`)).status, 204);
    // A free unit removed first: the car can go.
    const { id: freed } = await newCar();
    assert.equal((await addUnit(freed, 9_000)).status, 204);
    assert.equal((await call(admin, 'DELETE', `/api/cars/${freed}`)).status, 409);
    const freeUnit = (await entryOf(freed)).units[0];
    assert.equal((await call(admin, 'DELETE', `/api/showroom/${freeUnit.id}`)).status, 204);
    assert.equal((await call(admin, 'DELETE', `/api/cars/${freed}`)).status, 204);
  });

  test('a unit a sale refers to is not removed, and the refusal logs nothing', async () => {
    const { id: carId } = await newCar();
    const id = await unitSale(carId);
    const unitId = (await saleById(id)).showroomUnitId;
    const before = await lastActivity('unit.remove');
    const res = await call(admin, 'DELETE', `/api/showroom/${unitId}`);
    assert.equal(res.status, 409);
    assert.equal(res.body.message, 'Aussteller gehört zu einem Verkauf.');
    assert.equal(await lastActivity('unit.remove'), before);
    assert.equal((await call(admin, 'DELETE', '/api/showroom/999999')).status, 404);
  });

  test('removing a car whose activity line fails changes nothing (one batch)', async () => {
    const { id, body } = await newCar();
    assert.equal((await call(admin, 'PUT', `/api/weekly/${id}`, {})).status, 204);
    const db = createClient({ url: process.env.DATABASE_URL! });
    await db.execute(
      "create trigger no_car_log before insert on activities when new.kind = 'car.delete' begin select raise(abort, 'no log'); end",
    );
    try {
      assert.equal((await call(admin, 'DELETE', `/api/cars/${id}`)).status, 500);
      const car = await entryOf(id);
      assert.ok(car, 'still listed');
      assert.equal(car.inWeek, true);
    } finally {
      await db.execute('drop trigger no_car_log');
      db.close();
    }
    assert.equal((await call(admin, 'DELETE', `/api/cars/${id}`)).status, 204);
    assert.equal(await entryOf(id), undefined);
    assert.equal(await lastActivity('car.delete'), `Fahrzeug ${body.name} gelöscht`);
  });

  test('money fields and the quota have an upper bound', async () => {
    const TOO_MUCH = 'Der Betrag ist zu hoch (höchstens 100.000.000 $).';
    const big = await call(admin, 'POST', '/api/cars', carBody({ costPrice: 100_000_001 }));
    assert.equal(big.status, 400);
    assert.deepEqual(big.body.message, [TOO_MUCH]);
    assert.equal((await call(admin, 'POST', '/api/cars', carBody({ costPrice: 1e21 }))).status, 400);
    assert.equal((await call(admin, 'POST', '/api/cars', carBody({ businessPrice: 100_000_001 }))).status, 400);
    // The bound itself is allowed.
    const { id, body } = await newCar({ costPrice: 100_000_000 });
    assert.equal((await call(admin, 'PUT', `/api/cars/${id}`, { ...body, costPrice: 100_000_001 })).status, 400);
    assert.equal((await addUnit(id, 100_000_001)).status, 400);
    assert.equal((await addUnit(id, 1_000)).status, 204);
    const unit = (await entryOf(id)).units[0];
    assert.equal((await call(admin, 'PATCH', `/api/showroom/${unit.id}`, { costPrice: 100_000_001 })).status, 400);
    const sold = await call(admin, 'POST', '/api/sales', sale(id, { showroomUnitId: unit.id, salePrice: 100_000_001 }));
    assert.equal(sold.status, 400);
    assert.deepEqual(sold.body.message, [TOO_MUCH]);
    assert.equal((await call(admin, 'PATCH', '/api/sales/1/price', { salePrice: 100_000_001 })).status, 400);
    const payout = await call(admin, 'POST', '/api/payouts', payoutBody(0, [provisionLine(annaId, 1e9)]));
    assert.equal(payout.status, 400);
    assert.equal((await call(admin, 'POST', '/api/payouts', payoutBody(1e9, []))).status, 400);
    const wish = await call(anna, 'POST', '/api/merkliste', {
      customerName: 'Budget Kunde',
      cars: [{ carId: id, budget: 100_000_001 }],
    });
    assert.equal(wish.status, 400);
    // Quota: up to 1 000.
    assert.equal((await call(admin, 'PUT', `/api/weekly/${id}`, { quota: 1_001 })).status, 400);
    assert.equal((await call(admin, 'PUT', `/api/weekly/${id}`, { quota: 1_000 })).status, 204);
    assert.equal((await call(admin, 'DELETE', `/api/weekly/${id}`)).status, 204);
    assert.equal((await call(admin, 'DELETE', `/api/showroom/${unit.id}`)).status, 204);
    assert.equal((await call(admin, 'DELETE', `/api/cars/${id}`)).status, 204);
  });

  test('a write waits while another process holds the write lock, instead of failing', async () => {
    const db = createClient({ url: process.env.DATABASE_URL! });
    const { rows } = await db.execute('pragma journal_mode');
    db.close();
    assert.equal(String(rows[0].journal_mode), 'wal');
    // Another process (an import, a backup): BEGIN IMMEDIATE, 300 ms, commit. The driver waits synchronously, so
    // the lock must be held outside this process.
    const holder = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { createClient } from '@libsql/client';
         const c = createClient({ url: process.argv[1] });
         const tx = await c.transaction('write');
         await tx.execute("update settings set value = value where key = 'no such key'");
         console.log('locked');
         setTimeout(async () => { await tx.commit(); c.close(); }, 300);`,
        process.env.DATABASE_URL!,
      ],
      { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'inherit'] },
    );
    const exited = new Promise<number | null>((resolve) => holder.on('exit', resolve));
    await new Promise<void>((resolve, reject) => {
      holder.stdout.on('data', (d) => String(d).includes('locked') && resolve());
      holder.on('exit', () => reject(new Error('the lock holder ended early')));
    });
    const markup = (await call(admin, 'GET', '/api/settings')).body.catalogMarkup;
    const t0 = Date.now();
    const res = await call(admin, 'PUT', '/api/settings', { catalogMarkup: markup });
    assert.equal(res.status, 204, JSON.stringify(res.body));
    assert.ok(Date.now() - t0 >= 150, 'the write waited for the lock');
    assert.equal(await exited, 0);
  });
});

describe('deleting a locked member', () => {
  test('only a locked member is deleted: gone from the team, the sales stay flagged, the address is free again', async () => {
    const dora = await invite('dora@example.test', 'Dora');
    const doraId = (await call(dora, 'GET', '/api/auth/me')).body.id;
    const carId = await addCar({ name: 'Dora Car', category: 'core', costPrice: 10_000, margin: 1000 });
    assert.equal((await call(admin, 'PUT', `/api/weekly/${carId}`, { quota: 5 })).status, 204);
    const sold = await call(dora, 'POST', '/api/sales', sale(carId, { status: 'delivered' }));
    assert.equal(sold.status, 201, JSON.stringify(sold.body));
    const meId = (await call(admin, 'GET', '/api/auth/me')).body.id;

    assert.equal((await call(anna, 'DELETE', `/api/users/${doraId}`)).status, 403);
    const active = await call(admin, 'DELETE', `/api/users/${doraId}`);
    assert.equal(active.status, 409);
    assert.equal(active.body.message, 'Nur gesperrte Mitarbeiter können gelöscht werden.');
    assert.equal((await call(admin, 'DELETE', `/api/users/${meId}`)).status, 400);

    assert.equal((await call(admin, 'PATCH', `/api/users/${doraId}`, { active: false })).status, 204);
    // A locked member is no longer asked to approve: not in any document's Zustimmungen.
    const docs = (await call(admin, 'GET', '/api/documents')).body as any[];
    const locked = new Set(
      ((await call(admin, 'GET', '/api/users')).body as any[]).filter((u) => !u.active).map((u) => u.id),
    );
    assert.ok(locked.has(doraId));
    for (const d of docs) {
      const members = (await call(admin, 'GET', `/api/documents/${d.id}/approvals`)).body.members as any[];
      assert.ok(!members.some((m) => locked.has(m.userId)), d.title);
    }

    assert.equal((await call(admin, 'DELETE', `/api/users/${doraId}`)).status, 204);
    assert.equal((await call(admin, 'DELETE', `/api/users/${doraId}`)).status, 404);
    assert.equal((await call(admin, 'PATCH', `/api/users/${doraId}`, { active: true })).status, 404);
    assert.equal((await call(admin, 'GET', `/api/users/${doraId}/profile`)).status, 404);
    for (const cookie of [admin, anna]) {
      const team = (await call(cookie, 'GET', '/api/users')).body as any[];
      assert.ok(!team.some((u) => u.id === doraId));
      assert.ok(team.every((u) => !('deletedAt' in u)));
    }

    const sales = (await call(anna, 'GET', '/api/sales')).body as any[];
    const kept = sales.find((s) => s.id === sold.body.id);
    assert.deepEqual([kept.sellerName, kept.sellerDeleted], ['Dora', true]);
    assert.ok(sales.filter((s) => s.sellerId !== doraId).every((s) => s.sellerDeleted === false));
    // Their delivered sale still counts; management sees the seller flagged in Buchhaltung.
    const seller = (await call(admin, 'GET', '/api/provision')).body.sellers.find((s: any) => s.userId === doraId);
    assert.equal(seller.deleted, true);

    const db = createClient({ url: process.env.DATABASE_URL! });
    const { rows } = await db.execute({ sql: 'select email, phone from users where id = ?', args: [doraId] });
    const { rows: log } = await db.execute("select text from activities where kind = 'user.delete' order by id desc");
    db.close();
    assert.equal(String(rows[0].email), `geloescht-${doraId}@benefactor.invalid`);
    assert.equal(String(rows[0].phone), '');
    assert.equal(String(log[0].text), 'Gelöscht: Dora');

    // The address can be invited again, as a new account.
    assert.equal(
      (await call(admin, 'POST', '/api/users', { email: 'dora@example.test', name: 'Dora', role: 'sales' })).status,
      204,
    );
  });

  test('the stand-in account for former sellers cannot be deleted', async () => {
    const standIn = ((await call(admin, 'GET', '/api/users')).body as any[]).find((u) =>
      u.email.endsWith('@benefactor.invalid'),
    );
    assert.ok(standIn);
    assert.equal((await call(admin, 'DELETE', `/api/users/${standIn.id}`)).status, 400);
  });
});

describe('spesen', () => {
  const DAY = '2026-11-10';
  const expense = (o: Record<string, unknown> = {}) => ({
    day: DAY,
    category: 'Tuning',
    description: 'Tuning Sultan',
    amount: 2150,
    ...o,
  });
  const activityCount = async () => {
    const client = createClient({ url: process.env.DATABASE_URL! });
    const n = Number(
      (await client.execute("select count(*) as n from activities where kind like 'expense.%'")).rows[0].n,
    );
    client.close();
    return n;
  };
  const withIban = async (cookie: string, iban: string) =>
    assert.equal((await call(cookie, 'PATCH', '/api/profile', { iban })).status, 204);
  const create = async (cookie: string, o: Record<string, unknown> = {}) => {
    const res = await call(cookie, 'POST', '/api/expenses', expense(o));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.id as number;
  };
  const find = async (cookie: string, id: number) =>
    ((await call(cookie, 'GET', '/api/expenses')).body as any[]).find((e) => e.id === id);

  test('a day that does not exist is 400, not a server error', async () => {
    for (const day of ['2026-13-01', '2026-02-30', '10.11.2026']) {
      assert.equal((await call(anna, 'POST', '/api/expenses', expense({ day }))).status, 400, day);
    }
    const id = await create(anna);
    assert.equal((await call(anna, 'PATCH', `/api/expenses/${id}`, { day: '2026-13-01' })).status, 400);
  });

  test('a seller creates their own entry (open); another payer or Firmenkasse is refused', async () => {
    const before = await activityCount();
    const id = await create(anna);
    const row = await find(anna, id);
    assert.equal(row.status, 'open');
    assert.equal(row.paidBy.id, annaId);
    assert.equal(row.mine, true);
    assert.equal(row.amount, 2150);
    assert.equal(await activityCount(), before + 1);
    // Explicit own id is fine.
    await create(anna, { paidBy: annaId });
    assert.equal((await call(anna, 'POST', '/api/expenses', expense({ paidBy: benId }))).status, 403);
    assert.equal((await call(anna, 'POST', '/api/expenses', expense({ paidBy: null }))).status, 403);
  });

  test('management enters for Firmenkasse (company) or a member (open); unknown payer is 400', async () => {
    const company = await create(admin, { paidBy: null });
    assert.equal((await find(admin, company)).status, 'company');
    assert.equal((await find(admin, company)).paidBy, null);
    const open = await create(admin, { paidBy: benId });
    assert.equal((await find(admin, open)).status, 'open');
    assert.equal((await call(admin, 'POST', '/api/expenses', expense({ paidBy: 999_999 }))).status, 400);
  });

  test('with the default start (KW 1/2027) no day before it can be entered', async () => {
    const real = process.env.SYSTEM_START;
    delete process.env.SYSTEM_START;
    try {
      const res = await call(anna, 'POST', '/api/expenses', expense({ day: DAY }));
      assert.equal(res.status, 400);
      assert.match(res.body.message, /Beginn der Aufzeichnung/);
    } finally {
      process.env.SYSTEM_START = real;
    }
  });

  test('validation: future day, before the history, category, description, amount', async () => {
    const future = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    for (const bad of [
      { day: future },
      { day: '2026-11-08' },
      { day: '10.11.2026' },
      { day: '2026-02-30' },
      { category: 'Miete' },
      { description: '' },
      { description: 'x'.repeat(201) },
      { amount: 0 },
      { amount: 1.5 },
      { amount: 100_000_001 },
    ]) {
      const res = await call(anna, 'POST', '/api/expenses', expense(bad));
      assert.equal(res.status, 400, JSON.stringify(bad));
    }
  });

  test('everyone lists all; IBAN only for management and the payer', async () => {
    await withIban(anna, '123456');
    await withIban(ben, '654321');
    const a = await create(anna);
    const b = await create(ben);
    const asAnna = (await call(anna, 'GET', '/api/expenses')).body as any[];
    assert.ok(asAnna.some((e) => e.id === b));
    assert.equal(asAnna.find((e) => e.id === a).paidBy.iban, (await call(anna, 'GET', '/api/profile')).body.iban);
    assert.equal(asAnna.find((e) => e.id === b).mine, false);
    assert.ok(!('iban' in asAnna.find((e) => e.id === b).paidBy));
    const asAdmin = (await call(admin, 'GET', '/api/expenses')).body as any[];
    assert.ok(asAdmin.find((e) => e.id === b).paidBy.iban);
    const days = asAdmin.map((e) => e.day);
    assert.deepEqual(days, [...days].sort().reverse());
  });

  test('a seller edits and deletes only their own open or rejected entries', async () => {
    const mine = await create(anna);
    const theirs = await create(ben);
    const before = await activityCount();
    assert.equal((await call(anna, 'PATCH', `/api/expenses/${theirs}`, { amount: 5 })).status, 403);
    assert.equal((await call(anna, 'DELETE', `/api/expenses/${theirs}`)).status, 403);
    assert.equal((await call(anna, 'PATCH', `/api/expenses/${mine}`, { paidBy: benId })).status, 403);
    assert.equal((await call(anna, 'PATCH', `/api/expenses/${mine}`, { amount: 3000, note: 'neu' })).status, 204);
    const row = await find(anna, mine);
    assert.deepEqual([row.amount, row.note], [3000, 'neu']);
    assert.equal(await activityCount(), before + 1);
    assert.equal((await call(anna, 'DELETE', `/api/expenses/${mine}`)).status, 204);
    assert.equal(await find(anna, mine), undefined);
    assert.equal((await call(anna, 'DELETE', `/api/expenses/${mine}`)).status, 404);
    assert.equal(await activityCount(), before + 2);
  });

  test('a reimbursed entry is locked for the seller (409); management may still edit', async () => {
    const id = await create(anna);
    assert.equal((await call(admin, 'POST', '/api/expenses/reimburse', { ids: [id] })).status, 204);
    const res = await call(anna, 'PATCH', `/api/expenses/${id}`, { amount: 1 });
    assert.equal(res.status, 409);
    assert.equal((await call(anna, 'DELETE', `/api/expenses/${id}`)).status, 409);
    assert.equal((await call(admin, 'PATCH', `/api/expenses/${id}`, { note: 'ok' })).status, 204);
  });

  test('management reimburses several at once; all must be open', async () => {
    const one = await create(anna);
    const two = await create(ben);
    const company = await create(admin, { paidBy: null });
    const before = await activityCount();
    assert.equal((await call(anna, 'POST', '/api/expenses/reimburse', { ids: [one] })).status, 403);
    assert.equal((await call(admin, 'POST', '/api/expenses/reimburse', { ids: [one, company] })).status, 409);
    assert.equal((await find(admin, one)).status, 'open');
    assert.equal((await call(admin, 'POST', '/api/expenses/reimburse', { ids: [] })).status, 400);
    assert.equal((await call(admin, 'POST', '/api/expenses/reimburse', { ids: [one, two] })).status, 204);
    for (const id of [one, two]) {
      const row = await find(admin, id);
      assert.equal(row.status, 'reimbursed');
      assert.ok(row.reimbursedAt);
    }
    assert.equal(await activityCount(), before + 1);
    assert.equal((await call(admin, 'POST', '/api/expenses/reimburse', { ids: [one] })).status, 409);
  });

  test('management rejects with a reason and reopens; the seller may edit a rejected one back to open', async () => {
    const id = await create(anna);
    assert.equal((await call(anna, 'PATCH', `/api/expenses/${id}/reject`, { reason: 'x' })).status, 403);
    assert.equal((await call(admin, 'PATCH', `/api/expenses/${id}/reject`, {})).status, 400);
    assert.equal((await call(admin, 'PATCH', `/api/expenses/${id}/reject`, { reason: '  ' })).status, 400);
    const before = await activityCount();
    assert.equal((await call(admin, 'PATCH', `/api/expenses/${id}/reject`, { reason: 'Kein Beleg' })).status, 204);
    const row = await find(anna, id);
    assert.deepEqual([row.status, row.rejectReason], ['rejected', 'Kein Beleg']);
    assert.equal(await activityCount(), before + 1);
    assert.equal((await call(anna, 'POST', `/api/expenses/${id}/reopen`)).status, 403);
    assert.equal((await call(admin, 'POST', `/api/expenses/${id}/reopen`)).status, 204);
    assert.equal((await find(anna, id)).status, 'open');
    assert.equal((await call(admin, 'POST', `/api/expenses/${id}/reopen`)).status, 409);
    await call(admin, 'PATCH', `/api/expenses/${id}/reject`, { reason: 'Nochmal' });
    assert.equal((await call(anna, 'PATCH', `/api/expenses/${id}`, { description: 'Beleg dabei' })).status, 204);
    assert.equal((await find(anna, id)).status, 'open');
    assert.equal((await call(admin, 'POST', '/api/expenses/reimburse', { ids: [id] })).status, 204);
    assert.equal((await call(admin, 'PATCH', `/api/expenses/${id}/reject`, { reason: 'spät' })).status, 409);
    assert.equal((await call(admin, 'PATCH', '/api/expenses/999999/reject', { reason: 'x' })).status, 404);
  });

  test('the log line names category and amount and links to /spesen', async () => {
    const client = createClient({ url: process.env.DATABASE_URL! });
    const row = (
      await client.execute(
        "select text, link, user_id from activities where kind = 'expense.create' order by id limit 1",
      )
    ).rows[0];
    client.close();
    assert.equal(row.text, 'Spesen eingetragen: Tuning 2.150 $');
    assert.equal(row.link, '/spesen');
  });
});

describe('auswertung', () => {
  const fetchReport = async (by = 'week') => {
    const res = await call(admin, 'GET', `/api/report?by=${by}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body as { periods: any[]; kpis: any };
  };
  const floor100 = (n: number) => Math.floor(n / 100) * 100;

  test('the Auswertung starts at SYSTEM_START (default KW 1/2027); there is no setting for it', async () => {
    assert.equal((await call(admin, 'GET', '/api/settings')).body.reportFrom, undefined);
    assert.equal((await call(admin, 'PUT', '/api/settings', { reportFrom: '2026-11-09' })).status, 400);
    const real = process.env.SYSTEM_START;
    delete process.env.SYSTEM_START; // the app's default
    try {
      if (berlinDay() < '2027-01-04')
        assert.deepEqual((await fetchReport('week')).periods, [], 'nothing before the start');
    } finally {
      process.env.SYSTEM_START = real;
    }
    // The tests below need the history from KW 46.
    const periods = (await fetchReport('week')).periods;
    assert.equal(periods.at(-1).key, '2026-11-09');
  });

  test('a salesman gets 403, a bad grouping 400', async () => {
    assert.equal((await call(anna, 'GET', '/api/report')).status, 403);
    assert.equal((await call(admin, 'GET', '/api/report?by=year')).status, 400);
    assert.equal((await call(admin, 'GET', '/api/report')).status, 200);
  });

  test('a sale, a Spesen and a payout base show up in the current KW and month', async () => {
    const week = weekStart();
    const month = berlinDay().slice(0, 7);
    const beforeWeek = (await fetchReport('week')).periods.find((p) => p.key === week);
    const beforeMonth = (await fetchReport('month')).periods.find((p) => p.key === month);
    assert.ok(beforeWeek?.running);
    assert.ok(beforeMonth?.running);

    const carId = await addCar({ name: 'Auswertung Car', category: 'core', costPrice: 100_000, margin: 200 });
    assert.equal((await addUnit(carId, 100_000)).status, 204);
    const unit = ((await call(admin, 'GET', '/api/catalog')).body as any[]).find((c) => c.id === carId).units[0];
    const sold = await call(anna, 'POST', '/api/sales', sale(carId, { showroomUnitId: unit.id, salePrice: 120_000 }));
    assert.equal(sold.status, 201, JSON.stringify(sold.body));
    const exp = await call(admin, 'POST', '/api/expenses', {
      day: berlinDay(),
      category: 'Tuning',
      description: 'Auswertung',
      amount: 1_000,
      paidBy: null,
    });
    assert.equal(exp.status, 201, JSON.stringify(exp.body));
    // A member nobody has paid yet this KW.
    assert.equal(
      (await call(admin, 'POST', '/api/users', { email: 'ausw@example.test', name: 'Ausw', role: 'sales' })).status,
      204,
    );
    const member = ((await call(admin, 'GET', '/api/users')).body as any[]).find(
      (u) => u.email === 'ausw@example.test',
    );
    const payout = await call(
      admin,
      'POST',
      '/api/payouts',
      payoutBody(0, [{ userId: member.id, kind: 'base', weekStart: week, amount: 5_000 }], { payPool: false }),
    );
    assert.equal(payout.status, 201, JSON.stringify(payout.body));

    for (const [by, key, was] of [
      ['week', week, beforeWeek],
      ['month', month, beforeMonth],
    ] as const) {
      const now = (await fetchReport(by)).periods.find((p) => p.key === key);
      assert.equal(now.revenue - was.revenue, 120_000, by);
      assert.equal(now.cost - was.cost, 100_000, by);
      assert.equal(now.gross - was.gross, 20_000, by);
      assert.equal(now.expenses - was.expenses, 1_000, by);
      // The estimated base of the running KW is replaced by the real line.
      assert.equal(now.baseEstimated, false, by);
      assert.ok(now.provision - was.provision >= 4_900 && now.provision - was.provision <= 5_100, by);
      assert.equal(now.result, now.gross - now.provision - now.base - now.bonus - now.expenses, by);
      assert.equal(now.provision, floor100(now.provision));
      assert.equal(now.expensesByCategory.Tuning - was.expensesByCategory.Tuning, 1_000, by);
      assert.ok(
        now.bySeller.some((s: any) => s.name === 'Anna'),
        by,
      );
    }
    const { kpis } = await fetchReport();
    assert.equal(typeof kpis.tiedCapital, 'number');
    assert.equal(typeof kpis.unitsInStock, 'number');
  });
});

describe('support', () => {
  const ticket = (o: Record<string, unknown> = {}) => ({
    type: 'bug',
    title: 'Knopf geht nicht',
    body: 'Beim Speichern passiert nichts.',
    ...o,
  });
  const create = async (cookie: string, o: Record<string, unknown> = {}) => {
    const res = await call(cookie, 'POST', '/api/support', ticket(o));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.id as number;
  };
  const board = async (cookie: string) => (await call(cookie, 'GET', '/api/support')).body;
  const detail = async (cookie: string, id: number) => (await call(cookie, 'GET', `/api/support/${id}`)).body;
  const ticketLines = async (userId: number) => {
    const client = createClient({ url: process.env.DATABASE_URL! });
    const rows = (
      await client.execute({
        sql: "select kind from activities where user_id = ? and kind like 'ticket.%' order by id",
        args: [userId],
      })
    ).rows.map((r) => r.kind);
    client.close();
    return rows;
  };

  test('anyone reports a ticket; everyone sees it', async () => {
    const before = (await ticketLines(annaId)).length;
    const id = await create(anna);
    const mine = (await board(anna)).tickets.find((t: any) => t.id === id);
    assert.equal(mine.status, 'new');
    assert.equal(mine.priority, 'normal');
    assert.equal('votes' in mine, false, 'no +1');
    assert.equal(mine.mine, true);
    assert.equal('page' in mine, false);
    assert.deepEqual(mine.author, { id: annaId, name: 'Anna', firm: false });
    assert.equal((await board(ben)).tickets.find((t: any) => t.id === id).mine, false);
    assert.equal((await board(ben)).firmName, 'Benefactor IT-Consulting');
    assert.equal((await call(anna, 'POST', `/api/support/${id}/comments`, { body: 'Noch da.' })).status, 201);
    assert.equal((await ticketLines(annaId)).length - before, 2, 'one line per write');
  });

  test('bad input is refused', async () => {
    assert.equal((await call(anna, 'POST', '/api/support', ticket({ title: ' ' }))).status, 400);
    assert.equal((await call(anna, 'POST', '/api/support', ticket({ title: 'x'.repeat(121) }))).status, 400);
    assert.equal((await call(anna, 'POST', '/api/support', ticket({ type: 'wish' }))).status, 400);
    assert.equal((await call(anna, 'POST', '/api/support', ticket({ body: '' }))).status, 400);
    // There is no Seite field: the whitelist strips it.
    const stripped = await call(anna, 'POST', '/api/support', ticket({ page: 'Spesen' }));
    assert.equal(stripped.status, 201);
    assert.equal('page' in (await call(anna, 'GET', `/api/support/${stripped.body.id}`)).body, false);
  });

  test('the author edits while Neu, management always; others never', async () => {
    const id = await create(anna);
    assert.equal((await call(ben, 'PATCH', `/api/support/${id}`, { title: 'Ben' })).status, 403);
    assert.equal((await call(anna, 'PATCH', `/api/support/${id}`, { title: 'Neu formuliert' })).status, 204);
    assert.equal((await detail(anna, id)).title, 'Neu formuliert');
    assert.equal((await call(admin, 'POST', `/api/support/${id}/status`, { status: 'accepted' })).status, 204);
    assert.equal((await call(anna, 'PATCH', `/api/support/${id}`, { title: 'Zu spät' })).status, 403);
    assert.equal((await call(admin, 'PATCH', `/api/support/${id}`, { type: 'change' })).status, 204);
    assert.equal((await detail(anna, id)).type, 'change');
  });

  test('salesmen cannot work the board', async () => {
    const id = await create(anna);
    assert.equal((await call(ben, 'POST', `/api/support/${id}/status`, { status: 'done' })).status, 403);
    assert.equal((await call(anna, 'POST', `/api/support/${id}/priority`, { priority: 'urgent' })).status, 403);
    assert.equal((await call(anna, 'DELETE', `/api/support/${id}`)).status, 403);
    assert.equal((await call(admin, 'POST', `/api/support/${id}/priority`, { priority: 'urgent' })).status, 204);
    assert.equal((await detail(anna, id)).priority, 'urgent');
  });

  test('rejecting needs a Grund; the status line tells it', async () => {
    const id = await create(anna);
    const reject = (reason?: string) =>
      call(admin, 'POST', `/api/support/${id}/status`, { status: 'rejected', reason });
    assert.equal((await reject()).status, 400);
    assert.equal((await reject('   ')).status, 400);
    assert.equal((await reject(' doppelt ')).status, 204);
    const d = await detail(anna, id);
    assert.equal(d.status, 'rejected');
    assert.equal(d.rejectReason, 'doppelt');
    assert.equal(d.thread.at(-1).kind, 'status');
    assert.equal(d.thread.at(-1).body, 'Status: Abgelehnt – doppelt');
    assert.equal((await reject('nochmal')).status, 409);
    assert.equal((await call(admin, 'POST', `/api/support/${id}/status`, { status: 'new' })).status, 204);
    assert.equal((await detail(anna, id)).rejectReason, '');
  });

  test('an IT-Firma member speaks as the firm; the real name never reaches the client', async () => {
    assert.equal(
      (await call(admin, 'POST', '/api/users', { email: 'it@example.test', name: 'Geheimer Name', role: 'management' }))
        .status,
      204,
    );
    const it = await signIn('it@example.test');
    const itId = ((await call(admin, 'GET', '/api/users')).body as any[]).find((u) => u.email === 'it@example.test').id;
    assert.equal((await call(admin, 'PATCH', `/api/users/${itId}`, { itFirm: true })).status, 204);
    const id = await create(it, { title: 'Wartung' });
    assert.equal((await call(it, 'POST', `/api/support/${id}/comments`, { body: 'Wir prüfen das.' })).status, 201);
    assert.equal((await call(it, 'POST', `/api/support/${id}/status`, { status: 'in_progress' })).status, 204);
    const res = await call(anna, 'GET', `/api/support/${id}`);
    const firm = { id: null, name: 'Benefactor IT-Consulting', firm: true };
    assert.deepEqual(res.body.author, firm);
    for (const line of res.body.thread) assert.deepEqual(line.author, firm);
    assert.ok(!JSON.stringify(res.body).includes('Geheimer Name'));
    // A document the firm writes shows the firm as its last editor, not the member's name.
    const doc = await call(it, 'POST', '/api/documents', {
      title: 'Release Notes',
      body: 'Neu.',
      requiresApproval: false,
    });
    assert.equal(doc.status, 201, JSON.stringify(doc.body));
    const read = await call(anna, 'GET', `/api/documents/${doc.body.id}`);
    assert.equal(read.body.updatedByName, 'Benefactor IT-Consulting');
    assert.equal((await call(it, 'DELETE', `/api/documents/${doc.body.id}`)).status, 204);
    // Its activity lines sit in the Support area of the timeline.
    const lines = (await call(admin, 'GET', `/api/users/${itId}/activities?area=support`)).body;
    assert.ok(lines.length >= 3 && lines.every((l: any) => l.area === 'support' && l.kind.startsWith('ticket.')));
    assert.ok(!JSON.stringify((await call(anna, 'GET', '/api/support')).body).includes('Geheimer Name'));
    assert.equal((await detail(it, id)).thread[0].mine, true);
  });

  test('comments: own or management; status lines are not edited', async () => {
    const id = await create(anna);
    const c = await call(anna, 'POST', `/api/support/${id}/comments`, { body: 'Mehr Infos' });
    assert.equal(c.status, 201);
    const cid = c.body.id;
    assert.equal((await call(ben, 'PATCH', `/api/support/comments/${cid}`, { body: 'Ben' })).status, 403);
    assert.equal((await call(anna, 'PATCH', `/api/support/comments/${cid}`, { body: 'Noch mehr' })).status, 204);
    const line = (await detail(ben, id)).thread.find((l: any) => l.id === cid);
    assert.equal(line.body, 'Noch mehr');
    assert.ok(line.editedAt);
    assert.equal((await call(admin, 'POST', `/api/support/${id}/status`, { status: 'done' })).status, 204);
    const status = (await detail(ben, id)).thread.find((l: any) => l.kind === 'status');
    assert.equal((await call(admin, 'PATCH', `/api/support/comments/${status.id}`, { body: 'x' })).status, 409);
    assert.equal((await call(ben, 'DELETE', `/api/support/comments/${cid}`)).status, 403);
    assert.equal((await call(admin, 'DELETE', `/api/support/comments/${cid}`)).status, 204);
    assert.equal((await detail(ben, id)).comments, 0);
  });

  test('management deletes a ticket with its comments', async () => {
    const id = await create(anna);
    assert.equal((await call(ben, 'POST', `/api/support/${id}/comments`, { body: 'Ich auch' })).status, 201);
    assert.equal((await call(admin, 'DELETE', `/api/support/${id}`)).status, 204);
    assert.equal((await call(anna, 'GET', `/api/support/${id}`)).status, 404);
    assert.ok(!(await board(anna)).tickets.some((t: any) => t.id === id));
  });
});
