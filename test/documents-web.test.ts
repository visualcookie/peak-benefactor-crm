import assert from 'node:assert/strict';
import { test } from 'node:test';
import { escapeMarkdown } from '../src/domain/rules.ts';
import {
  approvalDate,
  approvalText,
  fillPlaceholders,
  isApprovalRequired,
  needsVersionChoice,
  textChanged,
} from '../web/src/lib/documents.ts';

test('fillPlaceholders puts the reader name for every {{name}} and leaves other braces alone', () => {
  assert.equal(fillPlaceholders('**{{name}}**, {{name}}.', 'Anna'), '**Anna**, Anna.');
  assert.equal(fillPlaceholders('{{ name }} {{Name}} {{other}}', 'Anna'), '{{ name }} {{Name}} {{other}}');
  assert.equal(fillPlaceholders('Ohne Platzhalter', 'Anna'), 'Ohne Platzhalter');
});

test('a name is plain text in the Markdown: its punctuation is escaped', () => {
  assert.equal(escapeMarkdown('Anna-Lena'), 'Anna\\-Lena');
  assert.equal(fillPlaceholders('{{name}}', '[x](javascript:alert(1))'), '\\[x\\]\\(javascript\\:alert\\(1\\)\\)');
  assert.equal(fillPlaceholders('{{name}}', 'Jörg Müller'), 'Jörg Müller');
});

test('isApprovalRequired: only a 403 with the code', () => {
  assert.equal(isApprovalRequired(403, 'approval_required'), true);
  assert.equal(isApprovalRequired(403, undefined), false);
  assert.equal(isApprovalRequired(409, 'approval_required'), false);
});

test('the Korrektur / Neue Fassung choice only for a changed text that requires approval before and after', () => {
  assert.equal(needsVersionChoice({ wasRequired: true, requiresApproval: true, bodyChanged: true }), true);
  assert.equal(needsVersionChoice({ wasRequired: true, requiresApproval: true, bodyChanged: false }), false);
  assert.equal(needsVersionChoice({ wasRequired: false, requiresApproval: true, bodyChanged: true }), false);
  assert.equal(needsVersionChoice({ wasRequired: true, requiresApproval: false, bodyChanged: true }), false);
});

test('approvalDate and approvalText in Berlin time', () => {
  assert.equal(approvalDate('2026-12-26T13:05:00.000Z'), '26.12.2026, 14:05');
  const at = '2026-07-01T22:30:00.000Z';
  assert.equal(approvalText({ version: 2, approvedAt: at, current: true }), 'Fassung 2 · 02.07.2026, 00:30');
  assert.equal(approvalText({ version: 1, approvedAt: at, current: false }), 'Offen (zuletzt Fassung 1)');
  assert.equal(approvalText({ version: null, approvedAt: null, current: false }), 'Offen');
});

test('textChanged ignores line ends, as the API does', () => {
  assert.equal(textChanged('Eins\nZwei', 'Eins\r\nZwei'), false);
  assert.equal(textChanged('Eins\nZwei', 'Eins\nZwei!'), true);
});
