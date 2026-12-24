import { NavLink } from 'react-router';
import { useApi, type Sale } from '../lib/api.ts';
import { ROLE } from '../lib/format.ts';
import { isManagement, useSession } from '../lib/session.tsx';
import { useAct } from '../ui/overlays.tsx';

interface Item { to: string; label: string; end?: boolean; badge?: number; badgeTitle?: string }

const SALES: Item[] = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/verkaufen', label: 'Verkaufen' },
  { to: '/fahrzeuge', label: 'Fahrzeuge' },
  { to: '/kunden', label: 'Kunden' },
  { to: '/boerse', label: 'Börse' },
];

function Group({ title, items, onNavigate }: { title: string; items: Item[]; onNavigate?: () => void }) {
  return (
    <div>
      <p className="mb-2 px-4 text-[10px] font-semibold uppercase tracking-[0.22em] text-white/30">{title}</p>
      <ul className="space-y-0.5">
        {items.map((item) => (
          <li key={item.to}>
            <NavLink to={item.to} end={item.end} onClick={onNavigate}
              className={({ isActive }) =>
                `relative flex items-center justify-between rounded-r-[3px] py-2 pr-3 pl-4 text-sm transition ${
                  isActive
                    ? 'bg-gold/[0.08] text-gold before:absolute before:inset-y-1 before:left-0 before:w-[2px] before:bg-gold'
                    : 'text-white/65 hover:bg-white/[0.04] hover:text-white'
                }`}>
              {item.label}
              {item.badge ? (
                <span title={item.badgeTitle} className="min-w-5 rounded-full bg-gold px-1.5 text-center text-[11px] font-semibold leading-5 text-ink">{item.badge}</span>
              ) : null}
            </NavLink>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Left navigation. `onNavigate` closes the mobile drawer. */
export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { user, logout } = useSession();
  const { act, busy } = useAct();
  const management = isManagement(user);
  // Management: requests to decide. Everyone: their own approved reservations, to call the customer about.
  const sales = useApi<Sale[]>('sales');
  const open = (s: Sale) => s.status === 'reserved' && !s.reservationExpired;
  const pending = sales.data?.filter((s) => open(s) && s.approval === 'pending').length ?? 0;
  const approved = sales.data?.filter((s) => open(s) && s.approval === 'approved' && s.sellerId === user.id).length ?? 0;
  const verkauf = SALES.map((item) => item.to === '/'
    ? { ...item, badge: approved, badgeTitle: 'Freigegeben – Kunde kontaktieren' } : item);
  const leitung: Item[] = [
    { to: '/freigaben', label: 'Freigaben', badge: pending },
    { to: '/buchhaltung', label: 'Buchhaltung' },
    { to: '/wochensortiment', label: 'Wochensortiment' },
    { to: '/team', label: 'Team' },
  ];

  return (
    <div className="flex h-full flex-col">
      <div className="px-4 pt-6 pb-8">
        <p className="font-display text-[28px] leading-none font-semibold tracking-[0.06em] text-white">Benefactor</p>
        <p className="mt-1.5 text-[10px] font-semibold uppercase tracking-[0.32em] text-gold">Cars · CRM</p>
      </div>
      <nav className="flex-1 space-y-7 overflow-y-auto" aria-label="Hauptnavigation">
        <Group title="Verkauf" items={verkauf} onNavigate={onNavigate} />
        {management && <Group title="Leitung" items={leitung} onNavigate={onNavigate} />}
      </nav>
      <div className="border-t border-white/10 px-4 py-4">
        <p className="truncate text-sm text-white">{user.name}</p>
        <p className="text-xs text-white/40">{ROLE[user.role]}</p>
        <button type="button" disabled={busy} onClick={() => void act(logout)} className="mt-3 text-xs text-white/50 underline-offset-4 hover:text-white hover:underline">
          Abmelden
        </button>
      </div>
    </div>
  );
}
