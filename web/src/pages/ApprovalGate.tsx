import { useState } from 'react';
import { api, type OpenDocument } from '../lib/api.ts';
import { refresh } from '../lib/query.ts';
import { useSession } from '../lib/session.tsx';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/display.tsx';
import { AgreeIcon, LogoutIcon } from '../ui/icons.ts';
import { Markdown } from '../ui/Markdown.tsx';
import { useAct } from '../ui/overlays.tsx';
import { panel } from '../ui/styles.ts';

/**
 * Instead of the app while documents wait for the member's approval: one after another. Approving reloads the
 * list (useAct refreshes); after the last one the layout shows the app.
 */
export function ApprovalGate({ docs }: { docs: OpenDocument[] }) {
  // How many were open at the start, for "1 von 2".
  const [total, setTotal] = useState(docs.length);
  if (docs.length > total) setTotal(docs.length);
  const doc = docs[0];
  return <GateStep key={`${doc.id}|${doc.version}`} doc={doc} step={total - docs.length + 1} total={total} />;
}

function GateStep({ doc, step, total }: { doc: OpenDocument; step: number; total: number }) {
  const { logout } = useSession();
  const [agreed, setAgreed] = useState(false);
  const approve = useAct();
  const signOut = useAct();

  return (
    <div className="min-h-screen px-[clamp(1rem,3vw,3rem)] py-[clamp(1.5rem,4vw,3rem)]">
      <div className="mx-auto max-w-3xl">
        <p className="font-display text-2xl font-semibold tracking-[0.06em] text-white">Benefactor</p>
        <p className="mt-1 text-[10px] font-semibold uppercase tracking-[0.32em] text-gold">Bitte zustimmen</p>
        <h1 className="mt-8 text-4xl">{doc.title}</h1>
        <p className="mt-1 text-sm text-white/50">
          {total > 1 ? `Dokument ${step} von ${total} · ` : ''}Fassung {doc.version}. Bitte lies das Dokument und stimme
          zu, um die App zu nutzen.
        </p>
        <article className={`${panel} mt-6 px-5 py-6 sm:px-8`}>
          <Markdown>{doc.body}</Markdown>
        </article>
        <div className={`${panel} mt-6 flex flex-wrap items-center gap-4 p-4`}>
          <div className="flex-1">
            <Checkbox checked={agreed} onCheckedChange={setAgreed}>
              Ich habe die Vereinbarung gelesen und stimme zu
            </Checkbox>
          </div>
          <Button variant="ghost" icon={LogoutIcon} disabled={signOut.busy} onClick={() => void signOut.act(logout)}>
            Abmelden
          </Button>
          <Button
            icon={AgreeIcon}
            disabled={!agreed || approve.busy}
            onClick={async () => {
              const ok = await approve.act(
                () => api(`documents/${doc.id}/approve`, 'POST', { version: doc.version }),
                'Zugestimmt.',
              );
              // E.g. a new version came out meanwhile (409): load what is open now.
              if (!ok) refresh();
            }}
          >
            Zustimmen
          </Button>
        </div>
      </div>
    </div>
  );
}
