import type { Provision } from '../lib/api.ts';
import { money } from '../lib/format.ts';
import { useSession } from '../lib/session.tsx';
import { StatCard } from '../ui/display.tsx';

/** Pool and own expected share, as two cards side by side (not stretched across wide screens). */
export function ProvisionCards({ data }: { data: Provision }) {
  const { user } = useSession();
  const myShare = data.myShare ?? data.sellers?.find((s) => s.userId === user.id)?.share ?? 0;
  return (
    <div className="mb-8 grid max-w-2xl gap-4 sm:grid-cols-2">
      <StatCard label="Provisionstopf" value={money(data.pool)} />
      <StatCard label="Mein Anteil" value={money(myShare)} hint="Voraussichtlich" />
    </div>
  );
}
