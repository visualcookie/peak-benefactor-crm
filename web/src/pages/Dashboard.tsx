import { Link } from 'react-router';
import { useApi, type Provision } from '../lib/api.ts';
import { isManagement, useSession } from '../lib/session.tsx';
import { ErrorState, Loading, PageHeader } from '../ui/display.tsx';
import { ProvisionCards } from './ProvisionCards.tsx';
import { SalesOverview } from './Sales.tsx';

/** The start page after signing in: the provision on top, below it all sales of the team. */
export function Dashboard() {
  const { user } = useSession();
  const provision = useApi<Provision>('provision');
  return (
    <>
      <PageHeader title="Dashboard" subtitle="Provision und alle Verkäufe des Teams"
        actions={isManagement(user) && (
          <Link to="/buchhaltung" className="text-sm text-white/60 transition hover:text-gold">Zur Buchhaltung →</Link>
        )} />
      {provision.error ? <ErrorState text={provision.error} />
        : provision.loading || !provision.data ? <Loading />
        : <ProvisionCards data={provision.data} />}
      <SalesOverview />
    </>
  );
}
