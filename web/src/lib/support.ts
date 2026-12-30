// Pure helpers of the support board. No browser globals: test/support-web.test.ts runs them in Node.
import type { TicketPriority, TicketStatus } from '../../../src/domain/rules.ts';
import type { TicketSummary } from './api.ts';

/** The board's columns, left to right; Abgelehnt sits collapsed below. */
export const BOARD_COLUMNS: TicketStatus[] = ['new', 'accepted', 'in_progress', 'done'];

/** Erledigt tickets older than this are hidden behind "Ältere anzeigen". */
const DONE_SHOWN_MS = 30 * 24 * 3_600_000;

const PRIORITY_RANK: Record<TicketPriority, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

/** Priority (Dringend first), then the oldest first. */
export function sortTickets(list: TicketSummary[]): TicketSummary[] {
  return [...list].sort(
    (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.createdAt.localeCompare(b.createdAt),
  );
}

export interface Board {
  columns: Record<TicketStatus, TicketSummary[]>;
  /** Erledigt tickets left out because they are old. */
  hiddenDone: number;
}

/** The sorted tickets per status; old Erledigt ones only with `showOld`. */
export function boardColumns(list: TicketSummary[], now: Date, showOld: boolean): Board {
  const columns: Record<TicketStatus, TicketSummary[]> = {
    new: [],
    accepted: [],
    in_progress: [],
    done: [],
    rejected: [],
  };
  let hiddenDone = 0;
  for (const t of sortTickets(list)) {
    if (t.status === 'done' && !showOld && now.getTime() - Date.parse(t.statusChangedAt) > DONE_SHOWN_MS) {
      hiddenDone++;
      continue;
    }
    columns[t.status].push(t);
  }
  return { columns, hiddenDone };
}

/** Management always; the author while the ticket is Neu. */
export const mayEditTicket = (t: TicketSummary, management: boolean): boolean =>
  management || (t.mine && t.status === 'new');
