import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BadRequestException, UnsupportedMediaTypeException } from '@nestjs/common';
import { FILE_LABELS, FILES, OPTIONAL } from '../import/import-all.js';

/** Where the wizard keeps its files: the uploaded CSVs and the trial database. */
export const installDir = () => resolve(process.env.INSTALL_DIR ?? 'data/install');
export const csvFolder = () => join(installDir(), 'csv');
export const trialPath = () => join(installDir(), 'trial.db');
export const clearInstallDir = () => rmSync(installDir(), { recursive: true, force: true });

const keys = Object.keys(FILES) as (keyof typeof FILES)[];

/** The files the import needs, in FILES order, with what has been uploaded so far. */
export function listFiles() {
  const present = new Set(safeReaddir(csvFolder()));
  return keys.map((key) => {
    const name = FILES[key];
    const isPresent = present.has(name);
    return {
      name,
      label: FILE_LABELS[key],
      optional: OPTIONAL.includes(key),
      present: isPresent,
      size: isPresent ? statSync(join(csvFolder(), name)).size : 0,
    };
  });
}

function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** Stores one CSV (replacing an earlier upload). Valid UTF-8 text only; a leading BOM is dropped. */
export function saveFile(name: string, body: Buffer | undefined): void {
  if (!(Object.values(FILES) as string[]).includes(name)) throw new BadRequestException('Unbekannte Datei.');
  if (!body) throw new UnsupportedMediaTypeException('Bitte eine CSV-Datei hochladen.');
  const notUtf8 = new UnsupportedMediaTypeException(
    'Die Datei ist keine UTF-8-Textdatei. Bitte mit scripts/export-sheet.py exportieren.',
  );
  let text: string;
  try {
    text = utf8.decode(body, { stream: false });
  } catch {
    throw notUtf8;
  }
  if (text.includes('\0')) throw notUtf8;
  // TextDecoder drops a BOM by default (ignoreBOM false), so the text is already without one.
  mkdirSync(csvFolder(), { recursive: true });
  writeFileSync(join(csvFolder(), name), text, 'utf8');
}
