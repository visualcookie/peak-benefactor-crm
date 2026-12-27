// The daily mail cap (MAIL_DAILY_LIMIT) against the compiled app (dist/), in its own process with a cap of 3.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { seedInstalled } from './seed.ts';

const APP_URL = 'http://localhost:5173';
const ADMIN = 'leitung@example.test';
const dir = mkdtempSync(join(tmpdir(), 'benefactor-quota-'));
const mailbox = new InMemoryMailTransport();
let app: any;
let base = '';
let ipNo = 0;

const linkRequest = (email: string) =>
  fetch(`${base}/api/auth/magic-link`, {
    method: 'POST',
    headers: { origin: APP_URL, 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${++ipNo}` },
    body: JSON.stringify({ email }),
  });

const settle = () => new Promise((r) => setTimeout(r, 150));

before(async () => {
  Object.assign(process.env, {
    APP_URL,
    DATABASE_URL: `file:${join(dir, 'test.db').replaceAll('\\', '/')}`,
    SMTP_HOST: '',
    NODE_ENV: 'test',
    IMAGES_DIR: join(dir, 'images'),
    TRUST_PROXY: '1',
    MAIL_DAILY_LIMIT: '3',
  });
  await seedInstalled(process.env.DATABASE_URL!, { email: ADMIN, name: 'Leitung' });
  await import('reflect-metadata');
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../dist/app.module.js');
  const { configureApp } = await import('../dist/setup.js');
  app = await NestFactory.create(AppModule, { logger: false });
  app.get(MailTransport).send = (message: any) => mailbox.send(message);
  await configureApp(app, APP_URL);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app?.close();
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {}
});

test('past the daily mail cap no login mail goes out, and the answer stays the same', async () => {
  const statuses: number[] = [];
  for (let i = 0; i < 5; i++) {
    statuses.push((await linkRequest(ADMIN)).status);
    await settle();
  }
  assert.deepEqual(statuses, [202, 202, 202, 202, 202]);
  assert.equal(mailbox.filter({ to: ADMIN }).length, 3);
});
