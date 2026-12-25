import { NavLink } from 'react-router';
import { useApi, type Sale, type WishList } from '../lib/api.ts';
import { ROLE } from '../lib/format.ts';
import { isManagement, useSession } from '../lib/session.tsx';
import { dueCount } from '../lib/wishes.ts';
import { useAct } from '../ui/overlays.tsx';

interface Item {
  to: string;
  label: string;
  end?: boolean;
  badge?: number;
  badgeTitle?: string;
}

const SALES: Item[] = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/verkaufen', label: 'Verkaufen' },
  { to: '/fahrzeuge', label: 'Fahrzeuge' },
  { to: '/kunden', label: 'Kunden' },
  { to: '/merkliste', label: 'Merkliste' },
  { to: '/boerse', label: 'Börse' },
  { to: '/team', label: 'Team' },
];

function Group({ title, items, onNavigate }: { title: string; items: Item[]; onNavigate?: () => void }) {
  return (
    <div>
      <p className="mb-2 px-4 text-[10px] font-semibold uppercase tracking-[0.22em] text-white/30">{title}</p>
      <ul className="space-y-0.5">
        {items.map((item) => (
          <li key={item.to}>
            <NavLink
              to={item.to}
              end={item.end}
              onClick={onNavigate}
              className={({ isActive }) =>
                `relative flex items-center justify-between rounded-r-[3px] py-2 pr-3 pl-4 text-sm transition ${
                  isActive
                    ? 'bg-gold/[0.08] text-gold before:absolute before:inset-y-1 before:left-0 before:w-[2px] before:bg-gold'
                    : 'text-white/65 hover:bg-white/[0.04] hover:text-white'
                }`
              }
            >
              {item.label}
              {item.badge ? (
                <span
                  title={item.badgeTitle}
                  className="min-w-5 rounded-full bg-gold px-1.5 text-center text-[11px] font-semibold leading-5 text-ink"
                >
                  {item.badge}
                </span>
              ) : null}
            </NavLink>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The round arrow button on the sidebar's right border, level with the logo (desktop). It sits outside the
 * sidebar, which clips its content while it shrinks.
 */
export function SidebarToggle({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const label = collapsed ? 'Seitenleiste ausklappen' : 'Seitenleiste einklappen';
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={label}
      title={label}
      aria-expanded={!collapsed}
      className={`fixed top-[38px] z-30 hidden h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-ink text-white/60 shadow-lg shadow-black/40 transition-[left,color,border-color] duration-200 hover:border-gold/60 hover:text-gold focus-visible:outline-2 focus-visible:outline-gold lg:flex ${
        collapsed ? 'left-14' : 'left-64'
      }`}
    >
      <svg
        viewBox="0 0 16 16"
        aria-hidden
        className={`h-3.5 w-3.5 transition-transform duration-200 ${collapsed ? 'rotate-180' : ''}`}
      >
        <path
          d="M10 3.5 5.5 8l4.5 4.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}

/**
 * Left navigation. `onNavigate` closes the mobile drawer. On desktop `collapsed` is set: the full
 * sidebar keeps its width while its box shrinks (so no text wraps on the way) and fades out, and a
 * narrow rail with the number of open items fades in. SidebarToggle opens and closes it.
 */
export function Sidebar({ onNavigate, collapsed }: { onNavigate?: () => void; collapsed?: boolean }) {
  const { user, logout } = useSession();
  const { act, busy } = useAct();
  const management = isManagement(user);
  // Management: requests to decide. Everyone: their own approved reservations, to call the customer about.
  const sales = useApi<Sale[]>('sales');
  const open = (s: Sale) => s.status === 'reserved' && !s.reservationExpired;
  const pending = sales.data?.filter((s) => open(s) && s.approval === 'pending').length ?? 0;
  const approved =
    sales.data?.filter((s) => open(s) && s.approval === 'approved' && s.sellerId === user.id).length ?? 0;
  // Everyone: the Merkliste cars to call about now for the whole team (a wished car is there, or a callback is due).
  const wishes = useApi<WishList>('merkliste');
  const toCall = wishes.data ? dueCount(wishes.data) : 0;
  const verkauf = SALES.map((item) =>
    item.to === '/'
      ? { ...item, badge: approved, badgeTitle: 'Freigegeben – Kunde kontaktieren' }
      : item.to === '/merkliste'
        ? { ...item, badge: toCall, badgeTitle: 'Jetzt anrufen' }
        : item,
  );
  const leitung: Item[] = [
    { to: '/freigaben', label: 'Freigaben', badge: pending },
    { to: '/buchhaltung', label: 'Buchhaltung' },
    { to: '/wochensortiment', label: 'Wochensortiment' },
  ];

  const waiting = pending + approved + toCall;
  const full = (
    <div className="flex h-full w-64 flex-col">
      <div className="px-4 pt-6 pb-8">
        <p className="whitespace-nowrap font-display text-[28px] leading-none font-semibold tracking-[0.06em] text-white">
          Benefactor
        </p>
        <p className="mt-1.5 whitespace-nowrap text-[10px] font-semibold uppercase tracking-[0.32em] text-gold">
          Cars · CRM
        </p>
      </div>
      <nav className="flex-1 space-y-7 overflow-y-auto" aria-label="Hauptnavigation">
        <Group title="Verkauf" items={verkauf} onNavigate={onNavigate} />
        {management && <Group title="Leitung" items={leitung} onNavigate={onNavigate} />}
      </nav>
      <div className="border-t border-white/10 px-4 py-4">
        <NavLink
          to="/profil"
          onClick={onNavigate}
          title="Mein Profil"
          className={({ isActive }) =>
            `block truncate text-sm underline-offset-4 hover:text-gold hover:underline ${isActive ? 'text-gold' : 'text-white'}`
          }
        >
          {user.name}
        </NavLink>
        <p className="text-xs text-white/40">{ROLE[user.role]}</p>
        <button
          type="button"
          disabled={busy}
          onClick={() => void act(logout)}
          className="mt-3 text-xs text-white/50 underline-offset-4 hover:text-white hover:underline"
        >
          Abmelden
        </button>
      </div>
    </div>
  );
  if (collapsed === undefined) return full; // mobile drawer

  return (
    <div className="relative h-full">
      <div
        inert={collapsed}
        className={`h-full transition-opacity duration-150 ${collapsed ? 'opacity-0' : 'opacity-100 delay-75'}`}
      >
        {full}
      </div>
      <div
        inert={!collapsed}
        className={`absolute inset-y-0 left-0 flex w-14 flex-col items-center gap-4 pt-6 transition-opacity duration-150 ${
          collapsed ? 'opacity-100 delay-100' : 'opacity-0'
        }`}
      >
        {waiting > 0 && (
          <span
            title={
              management
                ? 'Offene Freigaben, Reservierungen und Kunden zum Anrufen'
                : 'Freigegeben oder jetzt anrufen – Kunden kontaktieren'
            }
            className="min-w-5 rounded-full bg-gold px-1.5 text-center text-[11px] font-semibold leading-5 text-ink"
          >
            {waiting}
          </span>
        )}
      </div>
    </div>
  );
}
