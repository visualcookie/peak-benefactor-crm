import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** True when the module with this import.meta.url is the script node was started with (not imported by another one). */
export function isMain(moduleUrl: string): boolean {
  const script = process.argv[1];
  if (!script) return false;
  const norm = (path: string) => {
    try {
      path = realpathSync(path);
    } catch {
      path = resolve(path);
    }
    return process.platform === 'win32' ? path.toLowerCase() : path;
  };
  return norm(fileURLToPath(moduleUrl)) === norm(script);
}
