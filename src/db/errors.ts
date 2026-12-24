/** A unique index refused the row. Drizzle wraps the driver's error, so look through `cause`. */
export function isUniqueViolation(e: unknown): boolean {
  for (let err: any = e; err; err = err.cause) {
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE' || /UNIQUE constraint failed/.test(err.message ?? '')) return true;
  }
  return false;
}
