import { rm } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { Database } from '../db/database.js';
import { cars, users } from '../db/schema.js';
import { importSheet, readFolder, type Sheet } from '../import/import-all.js';
import { importImages } from '../import/import-images.js';
import { reconcile } from '../import/reconcile.js';
import { hasActiveManagement, NO_ACTIVE_MANAGEMENT } from './active-management.js';
import { clearInstallDir, csvFolder, trialPath } from './install-files.js';
import type { TrialJob, TrialResult } from './trial-worker.js';

/** A trial that has not finished by then is stopped (a hung worker would keep the wizard busy for good). */
const TRIAL_TIMEOUT_MS = 10 * 60_000;

type Importer = typeof importSheet;

/** The trial run and the real import of the wizard. In memory: a restart needs a new trial run. */
@Injectable()
export class InstallImport {
  /** Whether a trial run succeeded since the last upload. */
  private trialOk = false;
  /** Raised by every upload, so a trial that was running during one does not count. */
  private generation = 0;
  private busy = false;

  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** A file changed: the trial run no longer covers what would be imported. */
  invalidateTrial(): void {
    this.trialOk = false;
    this.generation++;
  }

  /** Imports the uploaded files into a throwaway database (trial-worker.ts) and compares it with the sheet. */
  async trial(): Promise<{ lines: string[]; mismatches: number }> {
    if (this.busy) throw new ConflictException('Der Import läuft schon.');
    this.busy = true;
    // Only a trial that succeeds counts, and only on the files it read.
    this.trialOk = false;
    const generation = this.generation;
    try {
      const job: TrialJob = { path: trialPath(), sheet: this.readSheet() };
      let result: TrialResult;
      try {
        result = await runTrialWorker(job);
      } catch (e) {
        throw new InternalServerErrorException(`Probelauf fehlgeschlagen: ${(e as Error).message}`);
      }
      // The import would refuse these files: fix them first.
      if ('refused' in result) throw new BadRequestException(result.refused);
      const report = result;
      if (generation === this.generation) this.trialOk = true;
      return report;
    } finally {
      try {
        for (const suffix of ['', '-wal', '-shm', '-journal'])
          await rm(`${trialPath()}${suffix}`, { force: true, maxRetries: 5, retryDelay: 50 });
      } finally {
        this.busy = false;
      }
    }
  }

  /**
   * Imports the uploaded files into the app's database, in one transaction (the importer's own transactions become
   * savepoints): a failure leaves the database empty and the files in place for a retry. Then the pictures, if a
   * graphics app is given (not fatal). The files are deleted afterwards.
   */
  async run(
    imagesUrl?: string,
    importer: Importer = importSheet,
  ): Promise<{ lines: string[]; mismatches: number; images: string[] | null }> {
    if (!this.trialOk) throw new ConflictException('Bitte zuerst den Probelauf starten.');
    if (this.busy) throw new ConflictException('Der Import läuft schon.');
    this.busy = true;
    try {
      const sheet = this.readSheet();
      let input: Awaited<ReturnType<Importer>>;
      try {
        input = await this.db.transaction(async (tx) => {
          const [user] = await tx.select({ id: users.id }).from(users).limit(1);
          const [car] = await tx.select({ id: cars.id }).from(cars).limit(1);
          if (user || car) throw new ConflictException('Die Datenbank enthält schon Daten.');
          const imported = await importer(tx as unknown as Database, sheet);
          // Without an active Leitung nobody could finish the setup, and the app would stay closed for good.
          if (!(await hasActiveManagement(tx))) throw new BadRequestException(NO_ACTIVE_MANAGEMENT);
          return imported;
        });
      } catch (e) {
        if (e instanceof HttpException) throw e;
        throw new InternalServerErrorException(`Import fehlgeschlagen: ${(e as Error).message}`);
      }
      const report = reconcile(input);
      let images: string[] | null = null;
      if (imagesUrl) {
        try {
          images = (await importImages(this.db, imagesUrl)).lines;
        } catch (e) {
          images = [(e as Error).message];
        }
      }
      try {
        clearInstallDir();
      } catch (e) {
        new Logger('Einrichtung').error(`Installationsordner nicht gelöscht: ${(e as Error).message}`);
      }
      this.trialOk = false;
      return { ...report, images };
    } finally {
      this.busy = false;
    }
  }

  private readSheet(): Sheet {
    try {
      return readFolder(csvFolder());
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }
}

/** Runs the trial in a worker and resolves once it has exited (its database file is free then). */
function runTrialWorker(job: TrialJob): Promise<TrialResult> {
  return new Promise((resolve, reject) => {
    let report: TrialResult | undefined;
    let failure: unknown;
    const worker = new Worker(new URL('./trial-worker.js', import.meta.url), { workerData: job });
    const timer = setTimeout(() => {
      failure = new Error('Zeitüberschreitung.');
      void worker.terminate();
    }, TRIAL_TIMEOUT_MS);
    worker.on('message', (m: TrialResult) => {
      report = m;
    });
    worker.on('error', (e) => {
      failure = e;
    });
    worker.on('exit', (code) => {
      clearTimeout(timer);
      if (report) resolve(report);
      else reject(failure ?? new Error(`Probelauf abgebrochen (Code ${code}).`));
    });
  });
}
