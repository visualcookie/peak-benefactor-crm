import { Dialog } from '@base-ui/react/dialog';
import { useQuery } from '@tanstack/react-query';
import { Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { lazy, Suspense, useEffect, useState } from 'react';
import { APPROVAL_REQUIRED, type OpenDocument } from '../lib/api.ts';
import { apiQuery, queryClient } from '../lib/query.ts';
import { useUser } from '../lib/session.ts';
import { Loading } from '../ui/display.tsx';
import { Icon } from '../ui/Icon.tsx';
import { MenuIcon } from '../ui/icons.ts';
import { Sidebar, SidebarToggle } from './Sidebar.tsx';
import { UserBar } from './UserBar.tsx';

const SIDEBAR_KEY = 'sidebar';
// Loaded only when needed, with the Markdown renderer.
const ApprovalGate = lazy(async () => ({ default: (await import('../pages/ApprovalGate.tsx')).ApprovalGate }));

/** Signed-in frame: sidebar on the left (a drawer below 1024 px), page on the right, UserBar top right. */
export function AppLayout() {
  const user = useUser();
  const navigate = useNavigate();
  // The page on screen, not a pending navigation: while the move to /anmelden is pending, the router's location is
  // already /anmelden, and sending that as `redirect` nested it again on every render until the tab ran out of memory.
  const shownHref = useRouterState({ select: (s) => (s.resolvedLocation ?? s.location).href });
  const [menuOpen, setMenuOpen] = useState(false);
  // Desktop only: the sidebar collapsed to a narrow rail, remembered in this browser.
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(SIDEBAR_KEY) === 'collapsed');
  useEffect(() => {
    if (collapsed) localStorage.setItem(SIDEBAR_KEY, 'collapsed');
    else localStorage.removeItem(SIDEBAR_KEY);
  }, [collapsed]);

  // Documents waiting for the member's approval: until they are approved, only the approval screen. Loaded again
  // when the API refuses with approval_required (a new version came out while the app was open).
  const open = useQuery(apiQuery<OpenDocument[]>(user ? 'documents/open' : null));
  // Signed out (Abmelden, a 401 anywhere): once to sign-in, back to this page afterwards.
  const signedOut = user === null;
  useEffect(() => {
    if (signedOut) void navigate({ to: '/anmelden', search: { redirect: shownHref }, replace: true });
  }, [signedOut, navigate, shownHref]);
  useEffect(() => {
    const reloadOpen = () => void queryClient.invalidateQueries({ queryKey: apiQuery('documents/open').queryKey });
    window.addEventListener(APPROVAL_REQUIRED, reloadOpen);
    return () => window.removeEventListener(APPROVAL_REQUIRED, reloadOpen);
  }, []);

  if (user === undefined) return <Loading />;
  if (user === null) return null;
  // On an error the app shows: the API still refuses everything else, and its refusal loads the list again.
  if (open.data === undefined && !open.error) return <Loading />;
  if (open.data?.length) {
    return (
      <Suspense fallback={<Loading />}>
        <ApprovalGate docs={open.data} />
      </Suspense>
    );
  }

  return (
    <div className={`min-h-screen transition-[padding] duration-200 ${collapsed ? 'lg:pl-14' : 'lg:pl-64'}`}>
      <aside
        className={`fixed inset-y-0 left-0 hidden overflow-hidden border-r border-white/10 bg-black/40 backdrop-blur transition-[width] duration-200 lg:block ${
          collapsed ? 'w-14' : 'w-64'
        }`}
      >
        <Sidebar collapsed={collapsed} />
      </aside>
      <SidebarToggle collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} />

      <div className="sticky top-0 z-30 flex items-center gap-3 border-b border-white/10 bg-ink/90 px-4 py-3 backdrop-blur lg:hidden">
        <Dialog.Root open={menuOpen} onOpenChange={(o) => setMenuOpen(o)}>
          <Dialog.Trigger
            className="inline-flex items-center gap-2 rounded-full border border-white/15 px-3 py-1.5 text-sm text-white/80"
            aria-label="Menü öffnen"
          >
            <Icon icon={MenuIcon} />
            Menü
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/60 transition-opacity data-[starting-style]:opacity-0 data-[ending-style]:opacity-0" />
            <Dialog.Popup className="fixed inset-y-0 left-0 z-50 w-72 border-r border-white/10 bg-ink transition-transform data-[starting-style]:-translate-x-full data-[ending-style]:-translate-x-full">
              <Dialog.Title className="sr-only">Navigation</Dialog.Title>
              <Sidebar onNavigate={() => setMenuOpen(false)} />
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
        <span className="flex items-center gap-2 font-display text-xl font-semibold tracking-[0.06em]">
          <img src="/logo.png" alt="" className="h-7 w-auto" />
          Benefactor
        </span>
        <div className="ml-auto">
          <UserBar compact />
        </div>
      </div>

      {/* Desktop: time and the signed-in member, top right above the page. */}
      <header className="mx-auto hidden max-w-[2400px] justify-end px-[clamp(1rem,3vw,3rem)] pt-4 lg:flex">
        <UserBar />
      </header>

      {/* Fluid: the page uses the whole width; padding grows with the screen (16 px to 48 px).
          Only very wide screens get a cap, so lines and tables stay readable. */}
      <main className="mx-auto max-w-[2400px] px-[clamp(1rem,3vw,3rem)] py-[clamp(1.5rem,3vw,2.5rem)] lg:pt-4">
        <Suspense fallback={<Loading />}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}
