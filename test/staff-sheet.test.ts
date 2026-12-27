import assert from 'node:assert/strict';
import { test } from 'node:test';
// Runs against dist/ because the parser imports the shared CSV helpers of cars-sheet.js.
import { parseStaffCsv } from '../dist/import/staff-sheet.js';

const HEADER = 'Personalliste Aktuell + Ehemalige,Rang,Letzter Tag,811';

test('reads rank, leaver and email', () => {
  const { staff, problems } = parseStaffCsv(
    [
      HEADER,
      'Gerd,Ceo,24.12.2026,9F',
      'Brian,Leitung,,9F Cabrio',
      'Katelyn <3,Angestellt,,Baller LE',
      'Pepe,Praktikant,,',
    ].join('\n'),
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(staff, [
    {
      line: 2,
      name: 'Gerd',
      role: 'management',
      active: false,
      email: 'gerd@benefactor.test',
      rank: 'leitung',
      lastDay: '2026-12-24',
    },
    {
      line: 3,
      name: 'Brian',
      role: 'management',
      active: true,
      email: 'brian@benefactor.test',
      rank: 'leitung',
      lastDay: null,
    },
    {
      line: 4,
      name: 'Katelyn <3',
      role: 'sales',
      active: true,
      email: 'katelyn@benefactor.test',
      rank: 'angestellt',
      lastDay: null,
    },
    {
      line: 5,
      name: 'Pepe',
      role: 'sales',
      active: true,
      email: 'pepe@benefactor.test',
      rank: 'praktikant',
      lastDay: null,
    },
  ]);
});

test('two names with the same email: the second is dropped and reported', () => {
  const { staff, problems } = parseStaffCsv(
    [HEADER, 'Anna Lee,Angestellt,,', 'anna-lee!,Angestellt,,', 'Zed,Angestellt,,'].join('\n'),
  );
  assert.deepEqual(
    staff.map((s) => s.name),
    ['Anna Lee', 'Zed'],
  );
  assert.equal(problems.length, 1);
  assert.equal(problems[0].line, 3);
});

test('a missing header is an error', () => {
  assert.throws(() => parseStaffCsv('a,b\n1,2'), /Personalliste/);
});

test('reads every rank text; an unknown one is Angestellt with a problem', () => {
  const { staff, problems } = parseStaffCsv(
    [HEADER, 'A,Stellv. Leitung,', 'B,Ceo,', 'C,IT,', 'D,Chef,', 'E,,'].join('\n'),
  );
  assert.deepEqual(
    staff.map((s) => s.rank),
    ['leitung', 'leitung', 'angestellt', 'angestellt', 'angestellt'],
  );
  assert.equal(staff[0].role, 'sales');
  assert.equal(problems.length, 1);
  assert.equal(problems[0].line, 5);
  assert.equal(problems[0].kept, true);
});
