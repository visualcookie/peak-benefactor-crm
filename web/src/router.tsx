import type { QueryClient } from '@tanstack/react-query';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  redirect,
} from '@tanstack/react-router';
import { AppLayout } from './layout/AppLayout.tsx';
import {
  carsSearch,
  customersSearch,
  expensesSearch,
  loginSearch,
  parseSearch,
  reportSearch,
  sellSearch,
  stringifySearch,
  supportSearch,
} from './lib/navigation.ts';
import { queryClient } from './lib/query.ts';
import { isManagement, meQuery } from './lib/session.ts';
import { Login } from './pages/Login.tsx';
import { NotFound } from './pages/NotFound.tsx';
import { RouteError } from './pages/RouteError.tsx';
import { Loading } from './ui/display.tsx';

// Errors: a page's error shows inside the layout (the default error component), so the sidebar stays; the
// layout's own and the login page's errors fill the screen; the root catches anything else.
const fullScreen = ({ error }: { error: unknown }) => <RouteError error={error} fullScreen />;

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: Outlet,
  errorComponent: fullScreen,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/anmelden',
  component: Login,
  errorComponent: fullScreen,
  validateSearch: loginSearch,
});

// The install wizard: only until the app is set up (the API's 503 sends every page here).
const installRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/einrichtung',
  component: lazyRouteComponent(() => import('./pages/Install.tsx'), 'Install'),
  errorComponent: fullScreen,
});

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  component: AppLayout,
  errorComponent: fullScreen,
  beforeLoad: async ({ context, location }) => {
    const user = await context.queryClient.ensureQueryData(meQuery);
    if (user === null) throw redirect({ to: '/anmelden', search: { redirect: location.href } });
  },
});

const dashboardRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/',
  component: lazyRouteComponent(() => import('./pages/Dashboard.tsx'), 'Dashboard'),
});
// One route for grid and panel (the optional car id), so opening a car does not remount the grid.
const sellRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/verkaufen/{-$carId}',
  component: lazyRouteComponent(() => import('./pages/Sell.tsx'), 'Sell'),
  validateSearch: sellSearch,
});
// Verkäufe and Provision are on the dashboard now; old bookmarks land there.
const toDashboard = () => {
  throw redirect({ to: '/', replace: true });
};
const salesRedirect = createRoute({ getParentRoute: () => appRoute, path: '/verkaeufe', beforeLoad: toDashboard });
const provisionRedirect = createRoute({ getParentRoute: () => appRoute, path: '/provision', beforeLoad: toDashboard });
const customersRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/kunden',
  component: lazyRouteComponent(() => import('./pages/Customers.tsx'), 'Customers'),
  validateSearch: customersSearch,
});
const customerRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/kunden/$id',
  component: lazyRouteComponent(() => import('./pages/CustomerDetail.tsx'), 'CustomerDetail'),
});
const wishlistRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/merkliste',
  component: lazyRouteComponent(() => import('./pages/Merkliste.tsx'), 'Merkliste'),
});
const exchangeRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/boerse',
  component: lazyRouteComponent(() => import('./pages/Boerse.tsx'), 'Boerse'),
});
// The list is for everyone (read-only for salesmen); editing a car is for management.
const carsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/fahrzeuge',
  component: lazyRouteComponent(() => import('./pages/Cars.tsx'), 'Cars'),
  validateSearch: carsSearch,
});
const documentsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/dokumente',
  component: lazyRouteComponent(() => import('./pages/Documents.tsx'), 'Documents'),
});
const documentRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/dokumente/$id',
  component: lazyRouteComponent(() => import('./pages/DocumentView.tsx'), 'DocumentView'),
});
// Spesen: everyone enters and sees them; management reimburses. Filters live in the address.
const expensesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/spesen',
  component: lazyRouteComponent(() => import('./pages/Expenses.tsx'), 'Expenses'),
  validateSearch: expensesSearch,
});
// Support: the IT firm's board of bug reports, change requests and ideas; ?ticket=<id> opens one.
const supportRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/support',
  component: lazyRouteComponent(() => import('./pages/Support.tsx'), 'Support'),
  validateSearch: supportSearch,
});
// Team is a phone list for salesmen; a profile is open to its member and to management.
const teamRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/team',
  component: lazyRouteComponent(() => import('./pages/Team.tsx'), 'Team'),
});
const memberRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/team/$id',
  component: lazyRouteComponent(() => import('./pages/Profile.tsx'), 'Profile'),
});
const profileRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/profil',
  component: lazyRouteComponent(() => import('./pages/Profile.tsx'), 'Profile'),
});

// Management pages: salesmen are sent to the start page.
const managementRoute = createRoute({
  getParentRoute: () => appRoute,
  id: 'management',
  beforeLoad: async ({ context }) => {
    const user = await context.queryClient.ensureQueryData(meQuery);
    if (!user || !isManagement(user)) throw redirect({ to: '/', replace: true });
  },
});
const approvalsRoute = createRoute({
  getParentRoute: () => managementRoute,
  path: '/freigaben',
  component: lazyRouteComponent(() => import('./pages/Approvals.tsx'), 'Approvals'),
});
const reportRoute = createRoute({
  getParentRoute: () => managementRoute,
  path: '/auswertung',
  component: lazyRouteComponent(() => import('./pages/Report.tsx'), 'Report'),
  validateSearch: reportSearch,
});
const accountingRoute = createRoute({
  getParentRoute: () => managementRoute,
  path: '/buchhaltung',
  component: lazyRouteComponent(() => import('./pages/Accounting.tsx'), 'Accounting'),
});
const newCarRoute = createRoute({
  getParentRoute: () => managementRoute,
  path: '/fahrzeuge/neu',
  component: lazyRouteComponent(() => import('./pages/CarEdit.tsx'), 'CarEdit'),
});
const editCarRoute = createRoute({
  getParentRoute: () => managementRoute,
  path: '/fahrzeuge/$id',
  component: lazyRouteComponent(() => import('./pages/CarEdit.tsx'), 'CarEdit'),
});
const newDocumentRoute = createRoute({
  getParentRoute: () => managementRoute,
  path: '/dokumente/neu',
  component: lazyRouteComponent(() => import('./pages/DocumentEdit.tsx'), 'DocumentEdit'),
});
const editDocumentRoute = createRoute({
  getParentRoute: () => managementRoute,
  path: '/dokumente/$id/bearbeiten',
  component: lazyRouteComponent(() => import('./pages/DocumentEdit.tsx'), 'DocumentEdit'),
});
const weekRoute = createRoute({
  getParentRoute: () => managementRoute,
  path: '/wochensortiment',
  component: lazyRouteComponent(() => import('./pages/Weekly.tsx'), 'Weekly'),
});
const notFoundRoute = createRoute({ getParentRoute: () => appRoute, path: '$', component: NotFound });

const routeTree = rootRoute.addChildren([
  loginRoute,
  installRoute,
  appRoute.addChildren([
    dashboardRoute,
    sellRoute,
    salesRedirect,
    provisionRedirect,
    customersRoute,
    customerRoute,
    wishlistRoute,
    exchangeRoute,
    carsRoute,
    documentsRoute,
    documentRoute,
    teamRoute,
    expensesRoute,
    supportRoute,
    memberRoute,
    profileRoute,
    managementRoute.addChildren([
      approvalsRoute,
      reportRoute,
      accountingRoute,
      newCarRoute,
      editCarRoute,
      newDocumentRoute,
      editDocumentRoute,
      weekRoute,
    ]),
    notFoundRoute,
  ]),
]);

export const router = createRouter({
  routeTree,
  context: { queryClient },
  parseSearch,
  stringifySearch,
  scrollRestoration: true,
  defaultPendingComponent: Loading,
  defaultErrorComponent: ({ error }) => <RouteError error={error} />,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
  interface HistoryState {
    highlightSale?: number;
    fromList?: boolean;
  }
}
