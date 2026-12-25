import type { ActivityArea } from '../../../src/domain/rules.ts';

/** The timeline filter labels. */
export const AREA_LABEL: Record<ActivityArea, string> = {
  sales: 'Verkäufe',
  merkliste: 'Merkliste',
  customers: 'Kunden',
  cars: 'Fahrzeuge',
  team: 'Team',
};

/** "24.12. 14:05" in Berlin time. */
export function activityTime(at: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('de-DE', {
      timeZone: 'Europe/Berlin',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(at))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.day}.${parts.month}. ${parts.hour}:${parts.minute}`;
}
