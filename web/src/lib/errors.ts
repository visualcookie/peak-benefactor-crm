// Pure error helpers. No browser globals: test/errors-web.test.ts runs them in Node.

/** Messages browsers give when a lazily loaded page file is gone (usually after a new deploy). */
const CHUNK_LOAD = [
  /Failed to fetch dynamically imported module/i, // Chrome, Edge
  /error loading dynamically imported module/i, // Firefox
  /Importing a module script failed/i, // Safari
  /Unable to preload CSS/i, // Vite's preload helper
];

/** Whether the error is a failed lazy page load, which a reload fixes. */
export function isChunkLoadError(e: unknown): boolean {
  if (!(e instanceof Error) && (typeof e !== 'object' || e === null)) return false;
  const message = (e as { message?: unknown }).message;
  return typeof message === 'string' && CHUNK_LOAD.some((re) => re.test(message));
}

/** A short text for any thrown value, for the error page. */
export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'object' && e !== null) {
    const { status, statusText, data } = e as { status?: unknown; statusText?: unknown; data?: unknown };
    if (typeof status === 'number')
      return [status, statusText, typeof data === 'string' ? data : ''].filter(Boolean).join(' ');
  }
  return typeof e === 'string' ? e : '';
}
