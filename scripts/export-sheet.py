"""Writes the CSV files that `npm run import:all` reads from an xlsx download of the sheet.

Usage: python -I scripts/export-sheet.py <Benefactor CRM.xlsx> <folder>

Cells are written as the sheet shows their values (data_only=True: formulas give their last result).
Dates become DD.MM.YYYY, whole numbers lose their ".0", booleans become TRUE/FALSE.
"""
import csv
import datetime
import os
import sys

import openpyxl

# Tab name in the sheet -> file name import:all expects.
TABS = {
    'Gesamtsortiment 2.0': 'gesamtsortiment-2.0.csv',
    'Autobörse': 'autoboerse.csv',
    'Stammdaten': 'stammdaten.csv',
    'Kunden': 'kunden.csv',
    'Wochensortiment 2.0': 'wochensortiment-2.0.csv',
    'Lager Kapital': 'lager-kapital.csv',
    'Kundenkartei Gesamt': 'kundenkartei-gesamt.csv',
    'Reservierungen 2.0': 'merkliste.csv',
    'Komplett': 'komplett.csv',
    'Bestellungen': 'bestellungen.csv',
    'Spesen': 'spesen.csv',
    'Auswertung 2.0': 'auswertung.csv',
    'Dashboard': 'dashboard.csv',
}


def text(value):
    if value is None:
        return ''
    if isinstance(value, bool):
        return 'TRUE' if value else 'FALSE'
    if isinstance(value, (datetime.datetime, datetime.date)):
        return value.strftime('%d.%m.%Y')
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def main():
    if len(sys.argv) != 3:
        print('Aufruf: python -I scripts/export-sheet.py <Datei.xlsx> <Ordner>', file=sys.stderr)
        return 2
    source, folder = sys.argv[1], sys.argv[2]
    os.makedirs(folder, exist_ok=True)
    book = openpyxl.load_workbook(source, data_only=True, read_only=True)
    missing = [tab for tab in TABS if tab not in book.sheetnames]
    for tab, name in TABS.items():
        if tab in missing:
            continue
        rows = [[text(v) for v in row] for row in book[tab].iter_rows(values_only=True)]
        # Drop empty cells at the end of each row and empty rows at the end of the tab.
        rows = [row[:max((i + 1 for i, v in enumerate(row) if v != ''), default=0)] for row in rows]
        while rows and not rows[-1]:
            rows.pop()
        with open(os.path.join(folder, name), 'w', newline='', encoding='utf-8') as f:
            csv.writer(f).writerows(rows)
        print(f'{tab} -> {name} ({len(rows)} Zeilen)')
    for tab in missing:
        print(f'Reiter fehlt: {tab}', file=sys.stderr)
    return 1 if missing else 0


if __name__ == '__main__':
    sys.exit(main())
