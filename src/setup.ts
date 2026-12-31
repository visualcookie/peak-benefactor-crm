import { join } from 'node:path';
import type { Client } from '@libsql/client';
import { ValidationPipe } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/libsql/migrator';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import type { Database } from './db/database.js';
import { carImagesDir } from './images/storage.js';
import { installGate } from './install/install-gate.js';
import { InstallState } from './install/install-state.service.js';

const IMAGE_TYPES = ['image/webp', 'image/jpeg', 'image/png'];

/** Migrations, middleware and pipes. Shared by main.ts and the API tests. */
export async function configureApp(app: NestExpressApplication, appUrl: string) {
  const origin = new URL(appUrl).origin;
  // Behind a proxy (TRUST_PROXY=1 for Dokploy's Traefik, set in docker-compose.yml): req.ip is the client from
  // X-Forwarded-For, for the rate limits. Never without a proxy: anyone could then pick their IP.
  const trustProxy = process.env.TRUST_PROXY?.trim();
  if (trustProxy) app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);
  // Security headers (helmet): HSTS, nosniff, Referrer-Policy, X-Frame-Options DENY, and no X-Powered-By.
  // The CSP keeps scripts strict ('self', no inline) — the real XSS defence — while allowing inline styles and
  // data:/blob: images, which the app needs at runtime: Base UI / Recharts set element styles, and the
  // Wochensortiment poster export (html-to-image) builds a data/blob image in the browser. frame-ancestors 'none'
  // also closes clickjacking. The Vite build has no inline <script>, so 'self' does not break the SPA.
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          fontSrc: ["'self'"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          frameAncestors: ["'none'"],
          formAction: ["'self'"],
        },
      },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      // Legacy header to match CSP frame-ancestors 'none' (both forbid framing) for older browsers.
      frameguard: { action: 'deny' },
    }),
  );
  // Refuse state-changing requests from other sites (Fetch Metadata, else Origin against Host): before any
  // middleware below. Allowed: the app's own address (npm start serves the web app on the API's port) and APP_URL
  // (the Vite dev server, which proxies /api). The session cookie follows the same rule (session.trustedOrigins).
  app.enableCsrfProtection({ trustedOrigins: [origin] });
  // Until the install wizard has run, every API route but /api/install* and /api/health answers 503.
  app.use('/api', installGate(app.get(InstallState)));
  const db = app.get<Database & { $client: Client }>(getDrizzleToken());
  // WAL: readers don't wait for a writer, and a writer in another process blocks only other writers. The mode is
  // stored in the database file, so this only changes something the first time. Recent writes may sit in the -wal
  // file next to the database: a backup copies it too (with the API stopped), or uses sqlite3 .backup / VACUUM INTO.
  if (db.$client.protocol === 'file') await db.run(sql`PRAGMA journal_mode = WAL`);
  await migrate(db, { migrationsFolder: join(process.cwd(), 'drizzle') });

  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  // Picture uploads come as the raw body. body-parser drains a too-large request before the error, so the
  // client gets the answer instead of a reset connection.
  app.use(
    '/api/cars/:id/image',
    // Cheap check before reading up to 8 MB: without a session cookie (__Host-sid, or sid on plain HTTP) the
    // guard would refuse anyway.
    (req: Request, res: Response, next: NextFunction) => {
      if (req.method === 'PUT' && !/(^|;\s*)(__Host-)?sid=/.test(req.headers.cookie ?? '')) {
        res.status(401).json({ message: 'Unauthorized', statusCode: 401 });
      } else next();
    },
    express.raw({ type: IMAGE_TYPES, limit: '8mb' }),
    (err: { type?: string } | undefined, _req: Request, res: Response, next: NextFunction) => {
      if (err?.type === 'entity.too.large') {
        res.status(413).json({ message: 'Datei ist zu groß (max. 8 MB).', statusCode: 413 });
      } else next(err);
    },
  );

  // The wizard's CSV upload: raw body like the picture upload. Before reading up to 16 MB, the same checks as
  // InstallCodeGuard (which stays on the route): gone once set up, else only with the code.
  const installState = app.get(InstallState);
  app.use(
    '/api/install/files',
    (req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'PUT') return next();
      const header = req.headers['x-install-code'];
      if (installState.done) res.status(404).json({ message: 'Not Found', statusCode: 404 });
      else if (!installState.matches(typeof header === 'string' ? header : undefined)) {
        res
          .status(403)
          .json({ message: 'Der Einrichtungscode stimmt nicht.', code: 'install_code_invalid', statusCode: 403 });
      } else next();
    },
    express.raw({ type: 'text/csv', limit: '16mb' }),
    (err: { type?: string } | undefined, _req: Request, res: Response, next: NextFunction) => {
      if (err?.type === 'entity.too.large') {
        res.status(413).json({ message: 'Datei ist zu groß (max. 16 MB).', statusCode: 413 });
      } else next(err);
    },
  );

  // Pictures are not secret and their names change with the content, so they are cached for long.
  app.use(
    '/media/cars',
    express.static(carImagesDir(), { maxAge: '365d', immutable: true, fallthrough: false, index: false }),
    (err: { status?: number; statusCode?: number } | undefined, _req: Request, res: Response, _next: NextFunction) => {
      const status = err?.status ?? err?.statusCode ?? 500;
      res.status(status).json({ message: status === 404 ? 'Bild nicht gefunden.' : 'Fehler.', statusCode: status });
    },
  );

  const webDir = join(process.cwd(), 'web', 'dist');
  app.useStaticAssets(webDir);
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'GET' && !req.path.startsWith('/api') && !req.path.startsWith('/media'))
      res.sendFile(join(webDir, 'index.html'));
    else next();
  });
}
