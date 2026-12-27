import '@fontsource-variable/cormorant-garamond';
import '@fontsource-variable/manrope';
import './styles.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { type ComponentType, lazy, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import { AppLayout, RequireManagement } from './layout/AppLayout.tsx';
import { queryClient } from './lib/query.ts';
import { SessionProvider } from './lib/session.tsx';
import { Login } from './pages/Login.tsx';
import { NotFound } from './pages/NotFound.tsx';
import { RouteError } from './pages/RouteError.tsx';
import { ConfirmProvider, ToastProvider } from './ui/overlays.tsx';

/** Loads a page module on first visit. */
const page = (load: () => Promise<Record<string, ComponentType>>, name: string) => {
  const Page = lazy(async () => ({ default: (await load())[name] }));
  return <Page />;
};

// Errors: a page's error shows inside the layout (the pathless route below), so the sidebar stays; the
// layout's own and the login page's errors fill the screen; the root catches anything else.
const router = createBrowserRouter([
  {
    errorElement: <RouteError fullScreen />,
    children: [
      { path: '/anmelden', element: <Login />, errorElement: <RouteError fullScreen /> },
      // The install wizard: only until the app is set up (the API's 503 sends every page here).
      {
        path: '/einrichtung',
        element: page(() => import('./pages/Install.tsx'), 'Install'),
        errorElement: <RouteError fullScreen />,
      },
      {
        element: <AppLayout />,
        errorElement: <RouteError fullScreen />,
        children: [
          {
            errorElement: <RouteError />,
            children: [
              { index: true, element: page(() => import('./pages/Dashboard.tsx'), 'Dashboard') },
              // One route for grid and panel, so opening a car does not remount the grid.
              { path: 'verkaufen/:carId?', element: page(() => import('./pages/Sell.tsx'), 'Sell') },
              // Verkäufe and Provision are on the dashboard now; old bookmarks land there.
              { path: 'verkaeufe', element: <Navigate to="/" replace /> },
              { path: 'provision', element: <Navigate to="/" replace /> },
              { path: 'kunden', element: page(() => import('./pages/Customers.tsx'), 'Customers') },
              { path: 'kunden/:id', element: page(() => import('./pages/CustomerDetail.tsx'), 'CustomerDetail') },
              { path: 'merkliste', element: page(() => import('./pages/Merkliste.tsx'), 'Merkliste') },
              { path: 'boerse', element: page(() => import('./pages/Boerse.tsx'), 'Boerse') },
              // The list is for everyone (read-only for salesmen); editing a car is for management.
              { path: 'fahrzeuge', element: page(() => import('./pages/Cars.tsx'), 'Cars') },
              // Team is a phone list for salesmen; a profile is open to its member and to management.
              { path: 'dokumente', element: page(() => import('./pages/Documents.tsx'), 'Documents') },
              { path: 'dokumente/:id', element: page(() => import('./pages/DocumentView.tsx'), 'DocumentView') },
              { path: 'team', element: page(() => import('./pages/Team.tsx'), 'Team') },
              { path: 'team/:id', element: page(() => import('./pages/Profile.tsx'), 'Profile') },
              { path: 'profil', element: page(() => import('./pages/Profile.tsx'), 'Profile') },
              {
                element: <RequireManagement />,
                children: [
                  { path: 'freigaben', element: page(() => import('./pages/Approvals.tsx'), 'Approvals') },
                  { path: 'buchhaltung', element: page(() => import('./pages/Accounting.tsx'), 'Accounting') },
                  { path: 'fahrzeuge/neu', element: page(() => import('./pages/CarEdit.tsx'), 'CarEdit') },
                  { path: 'fahrzeuge/:id', element: page(() => import('./pages/CarEdit.tsx'), 'CarEdit') },
                  { path: 'dokumente/neu', element: page(() => import('./pages/DocumentEdit.tsx'), 'DocumentEdit') },
                  {
                    path: 'dokumente/:id/bearbeiten',
                    element: page(() => import('./pages/DocumentEdit.tsx'), 'DocumentEdit'),
                  },
                  { path: 'wochensortiment', element: page(() => import('./pages/Weekly.tsx'), 'Weekly') },
                ],
              },
              { path: '*', element: <NotFound /> },
            ],
          },
        ],
      },
    ],
  },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <ConfirmProvider>
          <SessionProvider>
            <RouterProvider router={router} />
          </SessionProvider>
        </ConfirmProvider>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
