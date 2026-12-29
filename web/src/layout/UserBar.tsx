import { Menu } from '@base-ui/react/menu';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { weekStart } from '../../../src/domain/rules.ts';
import { isoWeek, ROLE } from '../lib/format.ts';
import { useSession } from '../lib/session.ts';
import { Icon } from '../ui/Icon.tsx';
import { ChevronDownIcon, LogoutIcon, ProfileIcon } from '../ui/icons.ts';
import { useAct } from '../ui/overlays.tsx';

const CLOCK = new Intl.DateTimeFormat('de-DE', {
  timeZone: 'Europe/Berlin',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const DATE = new Intl.DateTimeFormat('de-DE', {
  timeZone: 'Europe/Berlin',
  weekday: 'short',
  day: '2-digit',
  month: '2-digit',
});

const MENU_ITEM =
  'flex cursor-default items-center gap-2.5 rounded-[3px] px-3 py-2 text-sm text-white/80 outline-none select-none data-[highlighted]:bg-white/[0.07] data-[highlighted]:text-white';

/** The current time, updated at every full minute. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setTimeout(() => setNow(new Date()), 60_000 - (now.getTime() % 60_000) + 50);
    return () => clearTimeout(timer);
  }, [now]);
  return now;
}

/** "JM" for "Jerome Meier", "JE" for "Jerome". */
function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

/**
 * Top right of every page: the Berlin date, KW and time, and the signed-in member's menu (Mein Profil, Abmelden).
 * `compact` (mobile bar): only the time and the avatar.
 */
export function UserBar({ compact = false }: { compact?: boolean }) {
  const { user, logout } = useSession();
  const { act, busy } = useAct();
  const navigate = useNavigate();
  const now = useNow();

  return (
    <div className="flex items-center gap-5">
      <p className="flex items-baseline gap-2 whitespace-nowrap tabular-nums" title="Aktuelle Zeit (Berlin)">
        {!compact && (
          <span className="text-xs text-white/40">
            {DATE.format(now)} · KW {isoWeek(weekStart(now))}
          </span>
        )}
        <span className="text-sm text-white/80">{CLOCK.format(now)}</span>
      </p>
      <Menu.Root>
        <Menu.Trigger
          aria-label={`Konto: ${user.name}`}
          className="group flex items-center gap-2 rounded-full border border-white/10 py-1 pr-2.5 pl-1 text-sm text-white/85 outline-none transition hover:border-white/20 hover:bg-white/[0.04] focus-visible:ring-2 focus-visible:ring-gold/70 data-[popup-open]:border-gold/40 data-[popup-open]:bg-white/[0.04]"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-gold/15 text-[10px] font-semibold tracking-wide text-gold">
            {initials(user.name)}
          </span>
          {!compact && <span className="max-w-40 truncate">{user.name}</span>}
          <Icon
            icon={ChevronDownIcon}
            size={14}
            className="text-white/40 transition-transform group-data-[popup-open]:rotate-180"
          />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner sideOffset={6} align="end" className="z-50 outline-none">
            <Menu.Popup className="min-w-52 rounded-[4px] border border-white/12 bg-panel p-1 shadow-xl shadow-black/50 outline-none transition data-[ending-style]:opacity-0 data-[starting-style]:opacity-0">
              <div className="px-3 pt-2 pb-2.5">
                <p className="truncate text-sm text-white">{user.name}</p>
                <p className="text-xs text-white/40">{ROLE[user.role]}</p>
              </div>
              <div className="mx-1 mb-1 h-px bg-white/10" />
              <Menu.Item className={MENU_ITEM} onClick={() => void navigate({ to: '/profil' })}>
                <Icon icon={ProfileIcon} size={16} className="text-white/50" />
                Mein Profil
              </Menu.Item>
              <Menu.Item className={MENU_ITEM} disabled={busy} onClick={() => void act(logout)}>
                <Icon icon={LogoutIcon} size={16} className="text-white/50" />
                Abmelden
              </Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </div>
  );
}
