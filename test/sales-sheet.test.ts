import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSalesCsv } from '../dist/import/sales-sheet.js';

const HEADER =
  'Kunde,Fahrzeug,Kennzeichen,Telefon,Datum,Status,Verkäufer,VK Preis,Sonder-EK,Sonder-EK Preis,Bemerkung,Buchhaltung,Zählt,Umsatz,Einkauf (EK),Woche ab,Monat ab';
const csv = (...rows: string[]) => [HEADER, ...rows].join('\n');

test('reads a normal row', () => {
  const { sales, problems } = parseSalesCsv(
    csv(
      'Klaus Tahler,Sentinel XS4,72we9dn8,184674648,23.12.2026,Ausgeliefert,Brian,75000,FALSE,,Wird abgeholt,ERFOLGT,1,75000,65000,21.12.2026,01.12.2026',
    ),
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(sales, [
    {
      line: 2,
      customer: 'Klaus Tahler',
      car: 'Sentinel XS4',
      plate: '72WE9DN8',
      phone: '0184674648',
      date: '2026-12-23',
      status: 'delivered',
      seller: 'Brian',
      salePrice: 75_000,
      costPrice: 65_000,
      note: 'Wird abgeholt',
      settled: true,
      showroomSale: false,
    },
  ]);
});

test('Sonder-EK replaces the cost price; Aussteller in the note marks a showroom sale', () => {
  const { sales } = parseSalesCsv(
    csv(
      'Derek Ofsmaw,Envisage,,,2026-12-23,Ausgeliefert,Jerome,180000,TRUE,150000,Aussteller,ERFOLGT,1,180000.0,170000.0,,',
      'A,B,,,23.12.2026,Ausgeliefert,Jerome,1000,x,500,ein lagerfahrzeug,ERFOLGT,1,,900,,',
      'C,D,,,23.12.2026,Ausgeliefert,Jerome,1000,WAHR,,,ERFOLGT,1,,900,,',
    ),
  );
  assert.equal(sales[0].costPrice, 150_000);
  assert.equal(sales[0].showroomSale, true);
  assert.equal(sales[1].costPrice, 500);
  assert.equal(sales[1].showroomSale, true);
  assert.equal(sales[2].costPrice, null);
});

test('maps the status, drops Finanzierung, reads OFFEN', () => {
  const { sales, problems } = parseSalesCsv(
    csv(
      'A,X,,,,Ausgeliefert,Brian,1000,FALSE,,,ERFOLGT,1,,900,,',
      'B,X,,,,"Ausgeliefert, Finanzierung",Brian,1000,FALSE,,,ERFOLGT,1,,900,,',
      'C,X,,,,"Finanzierung, Ausgeliefert",Brian,1000,FALSE,,,ERFOLGT,1,,900,,',
      'D,X,,,,"Bestellt, Bezahlt",Gerd,2000,FALSE,,,OFFEN,1,,1500,,',
      'E,X,,,,Bezahlt,Gerd,2000,FALSE,,,OFFEN,1,,1500,,',
      // The order of the parts does not matter (the sheet has both).
      'F,X,,,,"Bezahlt, Bestellt",Steve,2000,FALSE,,,OFFEN,1,,1500,,',
      'G,X,,,,"Bezahlt, Finanzierung, Bestellt",Steve,2000,FALSE,,,OFFEN,1,,1500,,',
    ),
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(
    sales.map((s) => [s.status, s.settled]),
    [
      ['delivered', true],
      ['delivered', true],
      ['delivered', true],
      ['ordered', false],
      ['paid', false],
      ['ordered', false],
      ['ordered', false],
    ],
  );
});

test('an empty VK Preis is null, an empty seller is an empty string', () => {
  const { sales, problems } = parseSalesCsv(csv('A,X,,,,Bezahlt,,,FALSE,,,OFFEN,1,,1500,,'));
  assert.deepEqual(problems, []);
  assert.equal(sales[0].salePrice, null);
  assert.equal(sales[0].seller, '');
  assert.equal(sales[0].date, null);
});

test('an unknown status is a problem and the row is skipped', () => {
  const { sales, problems } = parseSalesCsv(
    csv(
      'A,X,,,,Storniert,Brian,1000,FALSE,,,ERFOLGT,1,,900,,',
      'B,X,,,,Bezahlt,Brian,1000,FALSE,,,ERFOLGT,1,,900,,',
      ',,,,,,,,,,,,,,,,',
    ),
  );
  assert.deepEqual(
    sales.map((s) => s.customer),
    ['B'],
  );
  assert.equal(problems.length, 1);
  assert.equal(problems[0].line, 2);
});

test('a missing header is an error', () => {
  assert.throws(() => parseSalesCsv('a,b\n1,2'), /VK Preis/);
});
