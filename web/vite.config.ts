import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * The commit the app is built from, shown in the sidebar. `GIT_COMMIT` (or Dokploy's `SOURCE_COMMIT`) wins;
 * otherwise it is read from `.git` directly, as the Docker image has no git binary.
 */
function commitHash(): string {
  const fromEnv = process.env.GIT_COMMIT ?? process.env.SOURCE_COMMIT;
  if (fromEnv) return fromEnv.trim();
  try {
    const git = fileURLToPath(new URL('../.git', import.meta.url));
    const head = readFileSync(join(git, 'HEAD'), 'utf8').trim();
    if (!head.startsWith('ref: ')) return head; // detached HEAD
    const ref = head.slice(5);
    if (existsSync(join(git, ref))) return readFileSync(join(git, ref), 'utf8').trim();
    const packed = readFileSync(join(git, 'packed-refs'), 'utf8')
      .split('\n')
      .find((line) => line.endsWith(` ${ref}`));
    return packed?.split(' ')[0] ?? '';
  } catch {
    return '';
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { __APP_VERSION__: JSON.stringify(commitHash()) },
  server: { proxy: { '/api': 'http://localhost:3000', '/media': 'http://localhost:3000' } },
});
