// tsc does not copy the mail templates (src/mail/templates/*.html); the app reads them from dist/mail/templates.
import { cpSync, rmSync } from 'node:fs';

rmSync('dist/mail/templates', { recursive: true, force: true });
cpSync('src/mail/templates', 'dist/mail/templates', { recursive: true });
