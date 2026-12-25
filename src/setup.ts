import { join } from 'node:path';
import { ValidationPipe } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { migrate } from 'drizzle-orm/libsql/migrator';
import express, { type NextFunction, type Request, type Response } from 'express';
import { carImagesDir } from './images/storage.js';

const IMAGE_TYPES = ['image/webp', 'image/jpeg', 'image/png'];

/** Migrations, middleware and pipes. Shared by main.ts and the API tests. */
export async function configureApp(app: NestExpressApplication, appUrl: string) {
  const origin = new URL(appUrl).origin;
  await migrate(app.get(getDrizzleToken()), { migrationsFolder: join(process.cwd(), 'drizzle') });

  // Reject writes coming from other sites. Allowed: APP_URL, and the address the request was sent to
  // (npm start serves the app on its own port, while APP_URL may name the Vite dev server).
  const sameSite = (from: string, host: string | undefined) => {
    if (from === origin) return true;
    try {
      return new URL(from).host === host;
    } catch {
      return false;
    }
  };
  app.use((req: Request, res: Response, next: NextFunction) => {
    const from = req.headers.origin;
    if (req.method !== 'GET' && req.method !== 'HEAD' && from && !sameSite(from, req.headers.host)) {
      res.status(403).end();
      return;
    }
    next();
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  // Picture uploads come as the raw body. body-parser drains a too-large request before the error, so the
  // client gets the answer instead of a reset connection.
  app.use(
    '/api/cars/:id/image',
    // Cheap check before reading up to 8 MB: without a session cookie the guard would refuse anyway.
    (req: Request, res: Response, next: NextFunction) => {
      if (req.method === 'PUT' && !/(^|;\s*)session=/.test(req.headers.cookie ?? '')) {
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
