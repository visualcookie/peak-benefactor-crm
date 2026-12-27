import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { weekStart } from '../../../src/domain/rules.ts';
import { type Sale } from '../lib/api.ts';
import { berlinDay, isoWeek, weekRange } from '../lib/format.ts';
import { apiQuery } from '../lib/query.ts';
import { isManagement, useSession } from '../lib/session.tsx';
import { addWeeks, inWeek } from '../lib/weeks.ts';
import { Button } from '../ui/Button.tsx';
import { Empty, ErrorState, Loading, Switch } from '../ui/display.tsx';
import { Icon } from '../ui/Icon.tsx';
import { NextIcon, PreviousIcon, SellIcon } from '../ui/icons.ts';
import { label, panel } from '../ui/styles.ts';
import { isClosed } from './SaleStatus.tsx';
import { SalesTable } from './SalesTable.tsx';

const HIDE_DELIVERED = 'dashboard.hideDelivered';

/** The switch "Ausgelieferte ausblenden", kept in this browser. */
function useHideDelivered() {
  const [hide, setHide] = useState(() => {
    try {
      return localStorage.getItem(HIDE_DELIVERED) === '1';
    } catch {
      return false;
    }
  });
  const change = (on: boolean) => {
    setHide(on);
    try {
      localStorage.setItem(HIDE_DELIVERED, on ? '1' : '0');
    } catch {
      /* storage blocked: only for this visit */
    }
  };
  return [hide, change] as const;
}

const arrow =
  'flex size-8 items-center justify-center rounded-full border border-white/15 text-white/70 transition hover:border-white/35 hover:text-white';

/**
 * The team's sales one week at a time (Monday to Sunday, Berlin), opening on this week. On this week the
 * sales of earlier weeks that are not delivered yet are listed above. The figures per seller are in Buchhaltung.
 */
export function SalesOverview({ highlightId }: { highlightId?: number }) {
  const { user } = useSession();
  const management = isManagement(user);
  const { data, error, isLoading } = useQuery(apiQuery<Sale[]>('sales'));
  // The shown week is an offset from the current one, so it follows the calendar when the tab stays open.
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);
  const current = weekStart();
  const [offset, setOffset] = useState(0);
  const week = addWeeks(current, offset);
  const [hideDelivered, setHideDelivered] = useHideDelivered();
  const isCurrent = offset === 0;

  const { open, shown } = useMemo(() => {
    const visible = (data ?? []).filter((s) => !(hideDelivered && s.status === 'delivered'));
    return {
      open: isCurrent
        ? visible.filter((s) => s.status !== 'delivered' && !isClosed(s) && berlinDay(s.createdAt) < week)
        : [],
      shown: visible.filter((s) => inWeek(s.createdAt, week)),
    };
  }, [data, week, isCurrent, hideDelivered]);

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <h2 className="font-display text-2xl">Verkäufe</h2>
        <Switch checked={hideDelivered} onCheckedChange={setHideDelivered}>
          Ausgelieferte ausblenden
        </Switch>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" className={arrow} aria-label="Woche zurück" onClick={() => setOffset((o) => o - 1)}>
            <Icon icon={PreviousIcon} />
          </button>
          <span className="min-w-[13rem] text-center text-sm tabular-nums text-white/80">
            KW {isoWeek(week)} · {weekRange(week)}
          </span>
          <button type="button" className={arrow} aria-label="Woche vor" onClick={() => setOffset((o) => o + 1)}>
            <Icon icon={NextIcon} />
          </button>
        </div>
        {!isCurrent && (
          <Button variant="ghost" size="sm" onClick={() => setOffset(0)}>
            Diese Woche
          </Button>
        )}
      </div>

      {error ? (
        <ErrorState text={error.message} />
      ) : isLoading ? (
        <Loading />
      ) : (
        <div className="flex flex-col gap-6">
          {open.length > 0 && (
            <section className="flex flex-col gap-2">
              <h3 className={label}>Noch offen aus früheren Wochen</h3>
              <div className={panel}>
                <SalesTable sales={open} management={management} highlightId={highlightId} />
              </div>
            </section>
          )}
          {shown.length === 0 ? (
            <Empty text="Keine Verkäufe in dieser Woche." icon={SellIcon} />
          ) : (
            <section className={panel}>
              <SalesTable sales={shown} management={management} highlightId={highlightId} />
            </section>
          )}
        </div>
      )}
    </>
  );
}
