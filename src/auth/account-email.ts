/** The address the request body names, trimmed, lowercased and in Unicode NFC, or `''` (for the throttler). */
export function accountEmail(req: { body?: { email?: unknown } }): string {
  const email = req.body?.email;
  return typeof email === 'string' ? email.trim().normalize('NFC').toLowerCase() : '';
}
