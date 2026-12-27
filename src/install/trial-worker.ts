// The wizard's trial run, in a worker thread: freshDatabase, importSheet, reconcile on the throwaway database.
// A worker because libSQL frees a closed database's file only once its statements are garbage-collected; on Windows
// the file cannot be deleted until then. A finished worker frees everything, so the caller can delete it at once.
import { parentPort, workerData } from 'node:worker_threads';
import { freshDatabase, importSheet, type Sheet } from '../import/import-all.js';
import { reconcile } from '../import/reconcile.js';
import { hasActiveManagement, NO_ACTIVE_MANAGEMENT } from './active-management.js';

export interface TrialJob {
  path: string;
  sheet: Sheet;
}

/** The worker's answer: the report, or why the files would be refused by the import (a 400 for the caller). */
export type TrialResult = { lines: string[]; mismatches: number } | { refused: string };

const { path, sheet } = workerData as TrialJob;
const db = await freshDatabase(path);
try {
  const input = await importSheet(db, sheet);
  const result: TrialResult = (await hasActiveManagement(db)) ? reconcile(input) : { refused: NO_ACTIVE_MANAGEMENT };
  parentPort!.postMessage(result);
} finally {
  db.$client.close();
}
