import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { type Provision } from '../lib/api.ts';
import { apiQuery } from '../lib/query.ts';
import { Button } from '../ui/Button.tsx';
import { ErrorState, Loading, PageHeader } from '../ui/display.tsx';
import { SellIcon, WishAddIcon } from '../ui/icons.ts';
import { ProvisionCards } from './ProvisionCards.tsx';
import { SalesOverview } from './Sales.tsx';
import { WishDialog } from './WishDialog.tsx';

/** The start page after signing in: the provision on top, below it all sales of the team. */
export function Dashboard() {
  const provision = useQuery(apiQuery<Provision>('provision'));
  const navigate = useNavigate();
  const location = useLocation();
  const [wishing, setWishing] = useState(false);
  // A sale just saved on Verkaufen arrives in the router state. It is kept here and cleared from the
  // history entry, so a reload does not pulse again.
  const [highlightSale] = useState<number | undefined>(
    () => (location.state as { highlightSale?: number } | null)?.highlightSale,
  );
  useEffect(() => {
    if ((location.state as { highlightSale?: number } | null)?.highlightSale !== undefined) {
      navigate('.', { replace: true, state: null });
    }
  }, [location.state, navigate]);

  return (
    <>
      <PageHeader
        title="Dashboard"
        subtitle="Provision und alle Verkäufe des Teams"
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" icon={WishAddIcon} onClick={() => setWishing(true)}>
              Auf die Merkliste
            </Button>
            <Button icon={SellIcon} onClick={() => navigate('/verkaufen')}>
              Neuer Verkauf
            </Button>
          </div>
        }
      />
      {provision.error ? (
        <ErrorState text={provision.error.message} />
      ) : provision.isLoading || !provision.data ? (
        <Loading />
      ) : (
        <ProvisionCards data={provision.data} />
      )}
      <SalesOverview highlightId={highlightSale} />
      {wishing && <WishDialog onClose={() => setWishing(false)} />}
    </>
  );
}
