import { isDay, SYSTEM_START } from './rules.js';

/**
 * The Monday the app's Auswertung, Spesen and Grundgehalt start at. Only under `NODE_ENV=test` may `SYSTEM_START` in
 * the environment move it (the tests cannot move the clock); it must be a Monday, else it is ignored.
 */
export function systemStart(): string {
  const override = process.env.SYSTEM_START;
  const monday = isDay(override) && new Date(`${override}T00:00:00Z`).getUTCDay() === 1;
  return process.env.NODE_ENV === 'test' && monday ? override : SYSTEM_START;
}
