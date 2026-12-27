// The tiny sheet the import tests share: one CSV per file in FILES (src/import/import-all.ts).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { berlinDay } from '../../dist/domain/rules.js';

const today = berlinDay().split('-').reverse().join('.');
export const files: Record<string, string[]> = {
  'gesamtsortiment-2.0.csv': [
    'GESAMTSORTIMENT 2.0',
    'Bild,Fahrzeug,Hersteller,Klasse,Kategorie,Sitze,Kofferraum,Status,EK,Marge %,VK Woche,VK Katalog,VK Gewerbe,Woche,Aussteller,Sonder-VK,Tuning,Kundentyp',
    ',Panto,Benefactor,Kompaktwagen,Kernmodell,2,50 kg,,6.000$,30,,,,TRUE,TRUE,,,',
    ',Dubsta,Benefactor,SUV,Kernmodell,4,,,50.000$,20,,,,FALSE,FALSE,,,',
  ],
  'autoboerse.csv': ['Fahrzeug,Hersteller,Spawnname,EK', 'Rhapsody,Declasse,rhapsody,10000'],
  'stammdaten.csv': [
    'Personalliste Aktuell + Ehemalige,Rang,Letzter Tag',
    'Brian,Leitung,',
    'Gerd,Ceo,24.12.2026',
    'Sven,Verkäufer,',
  ],
  'kunden.csv': ['Name,Telefonnummer,Anzahl gekaufte Fahrzeuge', 'Klaus Tahler,015-111,1', 'Derek Ofsmaw,,1'],
  'wochensortiment-2.0.csv': [
    'Wochensortiment,,,,,,,,,',
    'Fahrzeugname,Hersteller,Klasse,Sitze,Kofferraum,VK Preis,VK Gewerbe,Infos,Wochen-Kontingent,Noch bestellbar',
    'Panto,Benefactor,Kompaktwagen,2,50,8000,—,Aussteller vor Ort,5,4',
  ],
  'lager-kapital.csv': ['Bild,Fahrzeugname,Hersteller,EK / Ausstellerpreis,Tuning', ',Panto,Benefactor,,Stufe1'],
  'kundenkartei-gesamt.csv': [
    'Kunde,Fahrzeug,Kennzeichen,Telefon,Datum,Status,Verkäufer,VK Preis,Sonder-EK,Sonder-EK Preis,Bemerkung,Buchhaltung,Zählt,Umsatz,Einkauf (EK),Woche ab,Monat ab',
    `Jane Doe,Panto,XY1,,${today},Bezahlt,Brian,8000,FALSE,,,OFFEN,1,8000,,,`,
    'Klaus Tahler,Dubsta,AB1,,01.11.2026,Ausgeliefert,Gerd,60000,FALSE,,,ERFOLGT,1,60000,50000,,',
    'Derek Ofsmaw,Washington,,,,Ausgeliefert,,,FALSE,,Eigenbedarf,ERFOLGT,1,,,,',
    `Cat Alog,Dubsta,CA1,,${today},Bezahlt,Brian,60000,FALSE,,,OFFEN,1,60000,50000,,`,
    `Show Room,Dubsta,SR1,,${today},Bezahlt,Brian,60000,FALSE,,Aussteller,OFFEN,1,60000,50000,,`,
  ],
  'merkliste.csv': [
    'Aktion,Datum,Kunde,Telefon,Wunschauto 1,Wunschauto 2,Wunschauto 3,Budget,Verkäufer,Status,Rückruf am,Notiz',
    ',01.12.2026,Klaus Tahler,,Panto,,,,Brian,Offen,,',
  ],
  'komplett.csv': ['Fahrzeugname,Hersteller,Spawnname', 'Washington,Albany,washington'],
  'bestellungen.csv': ['Kunde,Fahrzeug,Kennzeichen', 'Klaus Tahler,dubsta,AB1', 'Old Man,Panto,', ',,'],
};

/** Writes every file of the sheet into the folder (created when missing). */
export function writeSheet(folder: string): void {
  mkdirSync(folder, { recursive: true });
  for (const [name, lines] of Object.entries(files)) writeFileSync(join(folder, name), lines.join('\n'));
}
