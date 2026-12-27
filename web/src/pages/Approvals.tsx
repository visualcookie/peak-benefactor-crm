import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api, type CatalogCar, type Sale } from '../lib/api.ts';
import { costLabel } from '../lib/carGroups.ts';
import { date, dateTime, money, percent, timeLeft } from '../lib/format.ts';
import { apiQuery } from '../lib/query.ts';
import { Button } from '../ui/Button.tsx';
import { Badge, CarImage, Empty, ErrorState, Loading, PageHeader } from '../ui/display.tsx';
import { ApprovalIcon, CancelIcon, CheckIcon, ExtendIcon } from '../ui/icons.ts';
import { useAct } from '../ui/overlays.tsx';
import { panel } from '../ui/styles.ts';
import { PanelTag } from './UnitParts.tsx';

export function Approvals() {
  const sales = useQuery(apiQuery<Sale[]>('sales'));
  const catalog = useQuery(apiQuery<CatalogCar[]>('catalog'));
  const { act, busy } = useAct();

  const pending = useMemo(
    () => (sales.data ?? []).filter((s) => s.approval === 'pending' && !s.reservationExpired),
    [sales.data],
  );
  /** Open reservations that are not waiting for a decision, the one running out first on top. */
  const reservations = useMemo(
    () =>
      (sales.data ?? [])
        .filter(
          (s) =>
            s.status === 'reserved' && !s.reservationExpired && s.approval !== 'pending' && s.approval !== 'rejected',
        )
        .sort((a, b) => Date.parse(a.reservedUntil!) - Date.parse(b.reservedUntil!)),
    [sales.data],
  );
  const extend = (s: Sale) => act(() => api(`sales/${s.id}/extend`, 'POST'), 'Reservierung um 48 h verlängert.');
  const cars = useMemo(() => new Map((catalog.data ?? []).map((c) => [c.id, c])), [catalog.data]);

  const decide = (s: Sale, approval: 'approved' | 'rejected') =>
    act(
      () => api(`sales/${s.id}/approval`, 'PATCH', { approval }),
      approval === 'approved' ? 'Verkauf freigegeben.' : 'Verkauf abgelehnt.',
    );

  return (
    <>
      <PageHeader title="Freigaben" subtitle="Verkäufe, die auf die Entscheidung der Leitung warten" />
      {sales.error ? (
        <ErrorState text={sales.error.message} />
      ) : sales.isLoading ? (
        <Loading />
      ) : pending.length === 0 ? (
        <Empty text="Keine offenen Freigaben." icon={ApprovalIcon} />
      ) : (
        <ul className="flex flex-col gap-4">
          {pending.map((s) => {
            const car = cars.get(s.carId);
            const discount = s.listPrice > 0 ? Math.round(((s.listPrice - s.salePrice) * 1000) / s.listPrice) : 0;
            return (
              <li key={s.id} className={`${panel} flex flex-col overflow-hidden sm:flex-row`}>
                <div className="sm:w-64 sm:shrink-0">
                  <CarImage car={car ?? { imageUrl: null, name: s.carName, maker: '' }} className="h-full" />
                </div>
                <div className="flex flex-1 flex-col gap-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="flex flex-wrap items-center gap-2 font-display text-2xl leading-tight">
                        {s.carName}
                        {s.panel && <PanelTag />}
                      </h2>
                      <p className="text-sm text-white/50">
                        {car?.maker && <>{car.maker} · </>}
                        {date(s.createdAt)}
                        {s.status === 'onHold' ? (
                          <> · zurückgestellt</>
                        ) : (
                          s.reservedUntil && <> · reserviert, noch {timeLeft(s.reservedUntil) ?? '0 min'}</>
                        )}
                      </p>
                    </div>
                    <Badge tone="gold">Wartet auf Freigabe</Badge>
                  </div>

                  <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm md:grid-cols-3 xl:grid-cols-6">
                    <div>
                      <dt className="text-xs uppercase tracking-[0.12em] text-white/40">Verkäufer</dt>
                      <dd>{s.sellerName}</dd>
                    </div>
                    <div>
                      <dt className="text-xs uppercase tracking-[0.12em] text-white/40">Kunde</dt>
                      <dd>{s.customerName}</dd>
                      {(s.phone || s.plate) && (
                        <dd className="text-xs text-white/40">{[s.phone, s.plate].filter(Boolean).join(' · ')}</dd>
                      )}
                    </div>
                    <div>
                      <dt className="text-xs uppercase tracking-[0.12em] text-white/40">Verkaufspreis</dt>
                      <dd className="tabular-nums text-gold">{money(s.salePrice)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs uppercase tracking-[0.12em] text-white/40">Listenpreis</dt>
                      <dd className="tabular-nums">
                        {money(s.listPrice)}
                        {discount > 0 && <span className="ml-2 text-xs text-red-300">−{percent(discount)}</span>}
                        {discount < 0 && <span className="ml-2 text-xs text-emerald-300">+{percent(-discount)}</span>}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs uppercase tracking-[0.12em] text-white/40">
                        {car ? costLabel(car.category) : 'EK'}
                      </dt>
                      <dd className="tabular-nums">{s.costPrice === undefined ? '—' : money(s.costPrice)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs uppercase tracking-[0.12em] text-white/40">Gewinn</dt>
                      {s.costPrice === undefined ? (
                        <dd>—</dd>
                      ) : (
                        <dd className={`tabular-nums ${s.salePrice - s.costPrice < 0 ? 'text-red-300' : ''}`}>
                          {money(s.salePrice - s.costPrice)}
                          {s.salePrice > 0 && (
                            <span className="ml-2 text-xs text-white/40">
                              {percent(Math.round(((s.salePrice - s.costPrice) * 1000) / s.salePrice))}
                            </span>
                          )}
                        </dd>
                      )}
                    </div>
                  </dl>

                  {s.approvalReason && (
                    <p className="rounded-[3px] border border-gold/20 bg-gold/[0.06] px-3 py-2 text-sm text-white/80">
                      <span className="text-white/45">Grund: </span>
                      {s.approvalReason}
                    </p>
                  )}
                  {s.note && <p className="text-sm text-white/50">Notiz: {s.note}</p>}

                  <div className="mt-auto flex justify-end gap-2">
                    {/* A van on hold has no time limit to extend. */}
                    {s.status === 'reserved' && (
                      <Button variant="ghost" icon={ExtendIcon} disabled={busy} onClick={() => extend(s)}>
                        +48 h
                      </Button>
                    )}
                    <Button variant="outline" icon={CancelIcon} disabled={busy} onClick={() => decide(s, 'rejected')}>
                      Ablehnen
                    </Button>
                    <Button icon={CheckIcon} disabled={busy} onClick={() => decide(s, 'approved')}>
                      Freigeben
                    </Button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <section className="mt-10">
        <h2 className="mb-1 font-display text-2xl">Reservierungen</h2>
        <p className="mb-4 text-sm text-white/50">
          Freigegeben oder ohne Freigabe reserviert, noch nicht bezahlt. Läuft zuerst ab: oben.
        </p>
        {sales.isLoading ? null : reservations.length === 0 ? (
          <Empty text="Keine offenen Reservierungen." />
        ) : (
          <ul className={`${panel} divide-y divide-white/[0.06]`}>
            {reservations.map((s) => {
              const left = timeLeft(s.reservedUntil!);
              const urgent = Date.parse(s.reservedUntil!) - Date.now() < 6 * 3_600_000;
              return (
                <li key={s.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 text-sm">
                  <div className="min-w-[12rem] flex-1">
                    <p className="text-white">{s.carName}</p>
                    <p className="text-xs text-white/45">
                      {s.customerName} · {s.sellerName}
                    </p>
                  </div>
                  <span className="tabular-nums text-white/80">{money(s.salePrice)}</span>
                  {s.approval === 'approved' && <Badge tone="green">Freigegeben</Badge>}
                  <span
                    className={`tabular-nums ${urgent ? 'text-red-300' : 'text-white/60'}`}
                    title={`Bis ${dateTime(s.reservedUntil!)}`}
                  >
                    noch {left ?? '0 min'}
                  </span>
                  <Button size="sm" variant="outline" icon={ExtendIcon} disabled={busy} onClick={() => extend(s)}>
                    +48 h
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
