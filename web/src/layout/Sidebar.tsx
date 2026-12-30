import { useQuery } from '@tanstack/react-query';
import { Link, type LinkProps } from '@tanstack/react-router';
import { unpaid } from '../../../src/domain/rules.ts';
import { type Sale, type WishList } from '../lib/api.ts';
import { apiQuery } from '../lib/query.ts';
import { isManagement, useSession } from '../lib/session.ts';
import { dueCount } from '../lib/wishes.ts';
import { Icon, type IconType } from '../ui/Icon.tsx';
import {
  AccountingIcon,
  ApprovalIcon,
  CarIcon,
  CollapseIcon,
  CustomersIcon,
  DashboardIcon,
  DocumentIcon,
  ExchangeIcon,
  ExpenseIcon,
  ReportIcon,
  SellIcon,
  SupportIcon,
  TeamIcon,
  WeekIcon,
  WishIcon,
} from '../ui/icons.ts';

const RAIL_LINK =
  'h-10 justify-center outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-gold/70';
// The commit the app was built from (web/vite.config.ts).
const VERSION = __APP_VERSION__;
const SHORT_VERSION = VERSION ? VERSION.slice(0, 7) : 'dev';

interface Item {
  to: LinkProps['to'];
  /** An optional param must be cleared, or the link keeps the one of the open page. */
  params?: LinkProps['params'];
  label: string;
  icon: IconType;
  end?: boolean;
  badge?: number;
  badgeTitle?: string;
}

// The navigation with its icons (the full sidebar and the collapsed rail both use these).
const SALES: Item[] = [
  { to: '/', label: 'Dashboard', icon: DashboardIcon, end: true },
  { to: '/verkaufen/{-$carId}', params: { carId: undefined }, label: 'Verkaufen', icon: SellIcon },
  { to: '/fahrzeuge', label: 'Fahrzeuge', icon: CarIcon },
  { to: '/boerse', label: 'Börse', icon: ExchangeIcon },
  { to: '/merkliste', label: 'Merkliste', icon: WishIcon },
];
const INTERN: Item[] = [
  { to: '/kunden', label: 'Kunden', icon: CustomersIcon },
  { to: '/dokumente', label: 'Dokumente', icon: DocumentIcon },
  { to: '/team', label: 'Team', icon: TeamIcon },
  { to: '/spesen', label: 'Spesen', icon: ExpenseIcon },
  { to: '/support', label: 'Support', icon: SupportIcon },
];
const MANAGEMENT: Item[] = [
  { to: '/freigaben', label: 'Freigaben', icon: ApprovalIcon },
  { to: '/auswertung', label: 'Auswertung', icon: ReportIcon },
  { to: '/buchhaltung', label: 'Buchhaltung', icon: AccountingIcon },
  { to: '/wochensortiment', label: 'Wochensortiment', icon: WeekIcon },
];

const itemClass = (isActive: boolean) =>
  `relative flex items-center rounded-r-[3px] text-sm transition ${
    isActive
      ? 'bg-gold/[0.08] text-gold before:absolute before:inset-y-1 before:left-0 before:w-[2px] before:bg-gold'
      : 'text-white/65 hover:bg-white/[0.04] hover:text-white'
  }`;

function Group({ title, items, onNavigate }: { title: string; items: Item[]; onNavigate?: () => void }) {
  return (
    <div>
      <p className="mb-2 px-4 text-[10px] font-semibold uppercase tracking-[0.22em] text-white/30">{title}</p>
      <ul className="space-y-0.5">
        {items.map((item) => (
          <li key={item.to}>
            <Link
              to={item.to}
              params={item.params}
              activeOptions={{ exact: item.end, includeSearch: false }}
              onClick={onNavigate}
              activeProps={{ className: `${itemClass(true)} gap-3 py-2 pr-3 pl-4` }}
              inactiveProps={{ className: `${itemClass(false)} gap-3 py-2 pr-3 pl-4` }}
            >
              <Icon icon={item.icon} size={18} />
              <span className="flex-1">{item.label}</span>
              {item.badge ? (
                <span
                  title={item.badgeTitle}
                  className="min-w-5 rounded-full bg-gold px-1.5 text-center text-[11px] font-semibold leading-5 text-ink"
                >
                  {item.badge}
                </span>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The collapsed rail's links: icons only, in the same groups, with the badge on the icon. */
function RailGroup({ items }: { items: Item[] }) {
  return (
    <ul className="space-y-0.5">
      {items.map((item) => (
        <li key={item.to}>
          <Link
            to={item.to}
            params={item.params}
            activeOptions={{ exact: item.end, includeSearch: false }}
            title={item.label}
            aria-label={item.badge ? `${item.label} (${item.badge})` : item.label}
            activeProps={{ className: `${itemClass(true)} ${RAIL_LINK}` }}
            inactiveProps={{ className: `${itemClass(false)} ${RAIL_LINK}` }}
          >
            <span className="relative">
              <Icon icon={item.icon} size={18} />
              {item.badge ? (
                <span
                  title={item.badgeTitle}
                  className="absolute -top-2 -right-2.5 min-w-4 rounded-full bg-gold px-1 text-center text-[10px] font-semibold leading-4 text-ink"
                >
                  {item.badge}
                </span>
              ) : null}
            </span>
          </Link>
        </li>
      ))}
    </ul>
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
      className={`fixed top-[44px] z-30 hidden h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-ink text-white/60 shadow-lg shadow-black/40 transition-[left,color,border-color] duration-200 hover:border-gold/60 hover:text-gold focus-visible:outline-2 focus-visible:outline-gold lg:flex ${
        collapsed ? 'left-14' : 'left-64'
      }`}
    >
      <Icon
        icon={CollapseIcon}
        size={14}
        className={`transition-transform duration-200 ${collapsed ? 'rotate-180' : ''}`}
      />
    </button>
  );
}

/**
 * Left navigation. `onNavigate` closes the mobile drawer. On desktop `collapsed` is set: the full
 * sidebar keeps its width while its box shrinks (so no text wraps on the way) and fades out, and a
 * narrow rail with the same links as icons (and their badges) fades in. SidebarToggle opens and closes it.
 */
export function Sidebar({ onNavigate, collapsed }: { onNavigate?: () => void; collapsed?: boolean }) {
  const { user } = useSession();
  const management = isManagement(user);
  // Management: requests to decide. Everyone: their own approved reservations (and vans on hold), to call the
  // customer about.
  const sales = useQuery(apiQuery<Sale[]>('sales'));
  const open = (s: Sale) => unpaid(s.status) && !s.reservationExpired;
  const pending = sales.data?.filter((s) => open(s) && s.approval === 'pending').length ?? 0;
  const approved =
    sales.data?.filter((s) => open(s) && s.approval === 'approved' && s.sellerId === user.id).length ?? 0;
  // Everyone: the Merkliste cars to call about now for the whole team (a wished car is there, or a callback is due).
  const wishes = useQuery(apiQuery<WishList>('merkliste'));
  const toCall = wishes.data ? dueCount(wishes.data) : 0;
  const verkauf = SALES.map((item) =>
    item.to === '/'
      ? { ...item, badge: approved, badgeTitle: 'Freigegeben – Kunde kontaktieren' }
      : item.to === '/merkliste'
        ? { ...item, badge: toCall, badgeTitle: 'Jetzt anrufen' }
        : item,
  );
  const leitung = MANAGEMENT.map((item) => (item.to === '/freigaben' ? { ...item, badge: pending } : item));

  const full = (
    <div className="flex h-full w-64 flex-col">
      <div className="flex items-center gap-3 px-4 pt-6 pb-8">
        <img src="/logo.png" alt="" className="h-10 w-auto shrink-0" />
        <div>
          <p className="whitespace-nowrap font-display text-[24px] leading-none font-semibold tracking-[0.06em] text-white">
            Benefactor
          </p>
          <p className="mt-1.5 whitespace-nowrap text-[10px] font-semibold uppercase tracking-[0.32em] text-gold">
            Cars · CRM
          </p>
        </div>
      </div>
      <nav className="flex-1 space-y-7 overflow-y-auto" aria-label="Hauptnavigation">
        <Group title="Verkauf" items={verkauf} onNavigate={onNavigate} />
        <Group title="Intern" items={INTERN} onNavigate={onNavigate} />
        {management && <Group title="Leitung" items={leitung} onNavigate={onNavigate} />}
      </nav>
      <p
        className="border-t border-white/10 px-4 py-3 font-mono text-[11px] text-white/30"
        title={VERSION ? `Version ${VERSION}` : undefined}
      >
        Version {SHORT_VERSION}
      </p>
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
        className={`absolute inset-y-0 left-0 flex w-14 flex-col transition-opacity duration-150 ${
          collapsed ? 'opacity-100 delay-100' : 'opacity-0'
        }`}
      >
        <img src="/logo.png" alt="" className="absolute top-[44px] left-3 h-6 w-auto -translate-y-1/2" />
        {/* Room for the toggle on the border; the links start about where the full list does. */}
        <nav className="flex-1 space-y-4 overflow-y-auto pt-[84px]" aria-label="Hauptnavigation">
          <RailGroup items={verkauf} />
          <div className="mx-auto h-px w-6 bg-white/10" />
          <RailGroup items={INTERN} />
          {management && (
            <>
              <div className="mx-auto h-px w-6 bg-white/10" />
              <RailGroup items={leitung} />
            </>
          )}
        </nav>
        <p
          className="border-t border-white/10 py-3 text-center font-mono text-[10px] text-white/30"
          title={VERSION ? `Version ${VERSION}` : undefined}
        >
          {SHORT_VERSION}
        </p>
      </div>
    </div>
  );
}
