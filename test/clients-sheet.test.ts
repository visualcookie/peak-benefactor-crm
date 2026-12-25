import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseClientsCsv } from '../dist/import/clients-sheet.js';

const HEADER = 'Name,Telefonnummer,Anzahl gekaufte Fahrzeuge,,,,,,';

test('reads name and phone, fixes a 9-digit phone, skips nameless rows', () => {
  const { clients, problems } = parseClientsCsv(
    [
      HEADER,
      'Naomi Rose Andrew,015-433-6060,2',
      'Jackson Blacke,193126717,1.0,,,WICHTIG,,,',
      ',015-000-0000,1',
      'Timo Neutz,,1',
    ].join('\n'),
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(clients, [
    { line: 2, name: 'Naomi Rose Andrew', phone: '015-433-6060', purchases: 2 },
    { line: 3, name: 'Jackson Blacke', phone: '0193126717', purchases: 1 },
    { line: 5, name: 'Timo Neutz', phone: '', purchases: 1 },
  ]);
});

test('purchases are null without the column or with an empty cell', () => {
  const { clients } = parseClientsCsv('Name,Telefonnummer\nA,1\n');
  assert.equal(clients[0].purchases, null);
  const { clients: more } = parseClientsCsv(`${HEADER}\nB,,\n`);
  assert.equal(more[0].purchases, null);
});

test('a missing header is an error', () => {
  assert.throws(() => parseClientsCsv('a,b\n1,2'), /Telefonnummer/);
});
