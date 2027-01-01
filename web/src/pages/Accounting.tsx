import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { percentText, weekStart } from '../../../src/domain/rules.ts';
import type { Provision as ProvisionData, Settings } from '../lib/api.ts';
import { kwLabel } from '../lib/expenses.ts';
import { apiQuery } from '../lib/query.ts';
import { recentWeeks } from '../lib/weeks.ts';
import { Button } from '../ui/Button.tsx';
import { ErrorState, Loading, PageHeader } from '../ui/display.tsx';
import { Select } from '../ui/fields.tsx';
import { EditIcon } from '../ui/icons.ts';
import { PayoutHistory } from './PayoutHistory.tsx';
import { PayoutTable } from './PayoutTable.tsx';
import { ProvisionRateDialog } from './ProvisionRateDialog.tsx';
import { SalaryRatesDialog } from './SalaryRatesDialog.tsx';

/** How many past KW the picker offers besides the current one. */
const PAST_WEEKS = 8;

/** The oldest KW the picker offers: KW 53/2026, the first the app pays out (older ones were paid in the sheet). */
const PICKER_FROM = '2026-12-28';

/** Buchhaltung (management): the weekly payout (Grundgehalt, Provision, Bonus) and the record of past payouts. */
export function Accounting() {
  const current = weekStart();
  const [week, setWeek] = useState(current);
  const [ratesOpen, setRatesOpen] = useState(false);
  const [provisionOpen, setProvisionOpen] = useState(false);
  // No placeholder data: after a KW switch the old week's amounts must not stay on screen (and payable).
  const { data, error, isLoading } = useQuery(apiQuery<ProvisionData>(`provision?week=${week}`));
  const { data: settings } = useQuery(apiQuery<Settings>('settings'));

  return (
    <>
      <PageHeader
        title="Buchhaltung"
        subtitle="Grundgehalt, Provision und Bonus auszahlen"
        actions={
          <>
            <Button variant="outline" icon={EditIcon} disabled={!settings} onClick={() => setProvisionOpen(true)}>
              Provision{settings ? ` ${percentText(settings.provisionRate.rate)}` : ''}
            </Button>
            <Button variant="outline" icon={EditIcon} disabled={!settings} onClick={() => setRatesOpen(true)}>
              Gehälter
            </Button>
          </>
        }
      />
      {error ? (
        <ErrorState text={error.message} />
      ) : isLoading || !data ? (
        <Loading />
      ) : (
        <>
          <div className="mb-4 max-w-xs">
            <Select
              label="Auszahlung für"
              value={week}
              onValueChange={setWeek}
              options={recentWeeks(current, PAST_WEEKS, PICKER_FROM).map((w) => ({ value: w, label: kwLabel(w) }))}
            />
          </div>
          <PayoutTable key={week} data={data} week={week} />
          <PayoutHistory history={data.history ?? []} />
        </>
      )}
      {settings && <SalaryRatesDialog open={ratesOpen} onOpenChange={setRatesOpen} rates={settings.salaryRates} />}
      {settings && (
        <ProvisionRateDialog open={provisionOpen} onOpenChange={setProvisionOpen} rate={settings.provisionRate.rate} />
      )}
    </>
  );
}
