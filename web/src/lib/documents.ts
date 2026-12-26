// Pure helpers for the documents and the approval gate (tested in test/documents-web.test.ts).
export { fillPlaceholders, NAME_PLACEHOLDER } from '../../../src/domain/rules.ts';

/** The API's code for "approve the open documents first" (403). */
export const APPROVAL_CODE = 'approval_required';

export const isApprovalRequired = (status: number, code: string | undefined) =>
  status === 403 && code === APPROVAL_CODE;

/**
 * The editor asks "Korrektur oder Neue Fassung?" only when the document required approval before and still does,
 * and its text changed. Turning approval on asks everyone anyway; without approval the version does not matter.
 */
export const needsVersionChoice = (o: { wasRequired: boolean; requiresApproval: boolean; bodyChanged: boolean }) =>
  o.wasRequired && o.requiresApproval && o.bodyChanged;

/** Line ends as the API stores them (LF). */
export const normalizeLineEnds = (text: string) => text.replace(/\r\n?/g, '\n');
/** Whether the text changed, as the API decides it (line ends do not count). */
export const textChanged = (before: string, after: string) => normalizeLineEnds(before) !== normalizeLineEnds(after);

/** "26.12.2026, 14:05" in Berlin time. */
export function approvalDate(at: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('de-DE', {
      timeZone: 'Europe/Berlin',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(at))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.day}.${parts.month}.${parts.year}, ${parts.hour}:${parts.minute}`;
}

/** A member's line in the approvals overview: the approved version and date, or "Offen". */
export function approvalText(m: { version: number | null; approvedAt: string | null; current: boolean }): string {
  if (m.current && m.approvedAt) return `Fassung ${m.version} · ${approvalDate(m.approvedAt)}`;
  if (m.version !== null) return `Offen (zuletzt Fassung ${m.version})`;
  return 'Offen';
}
