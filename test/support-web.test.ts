import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TicketSummary } from '../web/src/lib/api.ts';
import { BOARD_COLUMNS, boardColumns, mayEditTicket, sortTickets } from '../web/src/lib/support.ts';

let n = 0;
const t = (o: Partial<TicketSummary>): TicketSummary => ({
  id: ++n,
  type: 'bug',
  title: 'x',
  status: 'new',
  priority: 'normal',
  author: { id: 2, name: 'Ben', firm: false },
  createdAt: '2026-12-01T10:00:00Z',
  statusChangedAt: '2026-12-01T10:00:00Z',
  comments: 0,
  mine: false,
  ...o,
});
const now = new Date('2026-12-31T12:00:00Z');

test('sortTickets: priority first, then oldest', () => {
  const low = t({ priority: 'low', createdAt: '2026-10-01T00:00:00Z' });
  const urgent = t({ priority: 'urgent' });
  const older = t({ createdAt: '2026-11-01T00:00:00Z' });
  const newer = t({ createdAt: '2026-12-10T00:00:00Z' });
  assert.deepEqual(
    sortTickets([low, newer, older, urgent]).map((x) => x.id),
    [urgent, older, newer, low].map((x) => x.id),
  );
});

test('boardColumns: old Erledigt hidden unless asked, rejected apart', () => {
  const old = t({ status: 'done', statusChangedAt: '2026-11-30T11:00:00Z' }); // 31 days
  const recent = t({ status: 'done', statusChangedAt: '2026-12-02T12:00:00Z' }); // 29 days
  const rejected = t({ status: 'rejected' });
  const open = t({ status: 'in_progress' });
  const shown = boardColumns([old, recent, rejected, open], now, false);
  assert.deepEqual(BOARD_COLUMNS, ['new', 'accepted', 'in_progress', 'done']);
  assert.deepEqual(
    shown.columns.done.map((x) => x.id),
    [recent.id],
  );
  assert.equal(shown.hiddenDone, 1);
  assert.deepEqual(
    shown.columns.rejected.map((x) => x.id),
    [rejected.id],
  );
  assert.deepEqual(
    shown.columns.in_progress.map((x) => x.id),
    [open.id],
  );
  assert.deepEqual(shown.columns.new, []);
  const all = boardColumns([old, recent], now, true);
  assert.equal(all.columns.done.length, 2);
  assert.equal(all.hiddenDone, 0);
});

test('mayEditTicket: management always, the author only while Neu', () => {
  assert.equal(mayEditTicket(t({ status: 'done' }), true), true);
  assert.equal(mayEditTicket(t({ mine: true, status: 'new' }), false), true);
  assert.equal(mayEditTicket(t({ mine: true, status: 'accepted' }), false), false);
  assert.equal(mayEditTicket(t({ mine: false, status: 'new' }), false), false);
});
