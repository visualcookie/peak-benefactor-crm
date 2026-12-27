// Pure helpers for the install wizard (/einrichtung). No browser globals or React: test/install-web.test.ts runs
// them in Node. The requests are in installApi.ts (it needs ApiError from api.ts, which type stripping cannot load).

/** The API's code for "the app is not set up yet" (503 on every route but the install routes). */
export const INSTALL_REQUIRED = 'install_required';
/** The install routes' code for a wrong or missing Einrichtungscode (403). */
export const INSTALL_CODE_INVALID = 'install_code_invalid';
/** sessionStorage key of the code: it survives a reload, not the closed tab. */
export const CODE_KEY = 'benefactor:install-code';
/** The wizard's path; the API's 503 sends every other page there. */
export const INSTALL_PATH = '/einrichtung';

export const isInstallRequired = (status: number, code?: string) => status === 503 && code === INSTALL_REQUIRED;
export const isInstallCodeInvalid = (status: number, code?: string) => status === 403 && code === INSTALL_CODE_INVALID;

/** GET /api/install/files: one entry per file the import reads, with what has been uploaded. */
export interface InstallFile {
  name: string;
  label: string;
  optional: boolean;
  present: boolean;
  size: number;
}

/** POST /api/install/trial; the import adds the picture lines (null without a graphics app). */
export interface ImportReport {
  lines: string[];
  mismatches: number;
  images?: string[] | null;
}

/** GET /api/install/managers: who can sign in first. */
export interface InstallManager {
  id: number;
  name: string;
  email: string;
}

/** "Weiter" after the uploads: every file the import needs is there (the optional ones may be missing). */
export const filesReady = (files: InstallFile[]) => files.length > 0 && files.every((f) => f.optional || f.present);

/** "vorhanden", "fehlt" or "optional" for a file row. */
export const fileState = (f: InstallFile) => (f.present ? 'vorhanden' : f.optional ? 'optional' : 'fehlt');

/** "1,2 MB" / "640 KB" / "12 B". */
export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`;
}

/** "Keine Abweichungen" / "1 Abweichung" / "3 Abweichungen". */
export const mismatchText = (n: number) =>
  n === 0 ? 'Keine Abweichungen' : n === 1 ? '1 Abweichung' : `${n} Abweichungen`;
