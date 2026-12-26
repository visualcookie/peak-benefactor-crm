import 'reflect-metadata';
import { mkdirSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './setup.js';

if (!process.env.APP_URL) throw new Error('APP_URL is not set (see .env.example)');
// Session cookies are Secure (__Host-) only on https: refuse a plain-HTTP address in production.
if (process.env.NODE_ENV === 'production' && new URL(process.env.APP_URL).protocol !== 'https:') {
  throw new Error(`APP_URL must be an https address in production (got ${process.env.APP_URL})`);
}
mkdirSync('data', { recursive: true });

const app = await NestFactory.create<NestExpressApplication>(AppModule);
await configureApp(app, process.env.APP_URL);
app.enableShutdownHooks();

await app.listen(Number(process.env.PORT ?? 3000), '0.0.0.0');
