import { useMemo, useState } from 'react';
import { useApi, type Sale } from '../lib/api.ts';
import { berlinDay } from '../lib/format.ts';
import { isManagement, useSession } from '../lib/session.tsx';
import { Button } from '../ui/Button.tsx';
import { Empty, ErrorState, Loading } from '../ui/display.tsx';
import { TextField } from '../ui/fields.tsx';
import { panel } from '../ui/styles.ts';
import { SalesTable } from './SalesTable.tsx';

/** All sales of the team with a date filter. The figures per seller are in Buchhaltung. */
export function SalesOverview() {
  const { user } = useSession();
  const management = isManagement(user);
  const { data, error, loading } = useApi<Sale[]>('sales');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const sales = useMemo(() => (data ?? []).filter((s) => {
    const day = berlinDay(s.createdAt);
    return (!from || day >= from) && (!to || day <= to);
  }), [data, from, to]);

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <h2 className="mr-auto font-display text-2xl">Verkäufe</h2>
        <TextField label="Von" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-44" />
        <TextField label="Bis" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-44" />
        {(from || to) && <Button variant="ghost" onClick={() => { setFrom(''); setTo(''); }}>Zurücksetzen</Button>}
      </div>

      {error ? <ErrorState text={error} /> : loading ? <Loading /> : (
        <>
          {sales.length === 0
            ? <Empty text={from || to ? 'Keine Verkäufe in diesem Zeitraum.' : 'Noch keine Verkäufe.'} />
            : (
              <section className={panel}>
                <SalesTable sales={sales} management={management} />
              </section>
            )}
        </>
      )}
    </>
  );
}
