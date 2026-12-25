/** A unique index refused the row. Drizzle wraps the driver's error, so look through `cause`. */
export function isUniqueViolation(e: unknown): boolean {
  type Cause = { code?: string; message?: string; cause?: unknown } | undefined;
  for (let err = e as Cause; err; err = err.cause as Cause) {
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE' || /UNIQUE constraint failed/.test(err.message ?? '')) return true;
  }
  return false;
}
