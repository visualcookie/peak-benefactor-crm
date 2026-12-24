import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useApi, type Provision } from '../lib/api.ts';
import { isManagement, useSession } from '../lib/session.tsx';
import { Button } from '../ui/Button.tsx';
import { ErrorState, Loading, PageHeader } from '../ui/display.tsx';
import { ProvisionCards } from './ProvisionCards.tsx';
import { SalesOverview } from './Sales.tsx';
import { WishDialog } from './WishDialog.tsx';

/** The start page after signing in: the provision on top, below it all sales of the team. */
export function Dashboard() {
  const { user } = useSession();
  const provision = useApi<Provision>('provision');
  const navigate = useNavigate();
  const location = useLocation();
  const [wishing, setWishing] = useState(false);
  // A sale just saved on Verkaufen arrives in the router state. It is kept here and cleared from the
  // history entry, so a reload does not pulse again.
  const [highlightSale] = useState<number | undefined>(
    () => (location.state as { highlightSale?: number } | null)?.highlightSale);
  useEffect(() => {
    if ((location.state as { highlightSale?: number } | null)?.highlightSale !== undefined) {
      navigate('.', { replace: true, state: null });
    }
  }, [location.state, navigate]);

  return (
    <>
      <PageHeader title="Dashboard" subtitle="Provision und alle Verkäufe des Teams"
        actions={(
          <div className="flex flex-wrap items-center gap-3">
            {isManagement(user) && (
              <Link to="/buchhaltung" className="text-sm text-white/60 transition hover:text-gold">Zur Buchhaltung →</Link>
            )}
            <Button variant="outline" onClick={() => setWishing(true)}>Auf die Merkliste</Button>
            <Button onClick={() => navigate('/verkaufen')}>Neuer Verkauf</Button>
          </div>
        )} />
      {provision.error ? <ErrorState text={provision.error} />
        : provision.loading || !provision.data ? <Loading />
        : <ProvisionCards data={provision.data} />}
      <SalesOverview highlightId={highlightSale} />
      {wishing && <WishDialog onClose={() => setWishing(false)} />}
    </>
  );
}
