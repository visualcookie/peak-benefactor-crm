import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type DocumentSummary } from '../lib/api.ts';
import { approvalDate } from '../lib/documents.ts';
import { apiQuery } from '../lib/query.ts';
import { isManagement, useSession } from '../lib/session.ts';
import { BUTTON_ICON, buttonClass } from '../ui/Button.tsx';
import { Badge, Empty, ErrorState, Loading, PageHeader } from '../ui/display.tsx';
import { Icon } from '../ui/Icon.tsx';
import { AddIcon, DocumentIcon } from '../ui/icons.ts';
import { panel } from '../ui/styles.ts';
import { ApprovalBadge } from './DocumentParts.tsx';

/** Dokumente: NDA, Code of Conduct, … for everyone; management adds and edits them. */
export function Documents() {
  const { user } = useSession();
  const { data, error, isLoading } = useQuery(apiQuery<DocumentSummary[]>('documents'));

  return (
    <>
      <PageHeader
        title="Dokumente"
        subtitle="Vereinbarungen und Regeln für das Team"
        actions={
          isManagement(user) && (
            <Link to="/dokumente/neu" className={buttonClass('primary')}>
              <Icon icon={AddIcon} size={BUTTON_ICON.md} />
              Neues Dokument
            </Link>
          )
        }
      />
      {error ? (
        <ErrorState text={error.message} />
      ) : isLoading || !data ? (
        <Loading />
      ) : data.length === 0 ? (
        <Empty text="Noch keine Dokumente." icon={DocumentIcon} />
      ) : (
        <ul className={`${panel} divide-y divide-white/[0.06]`}>
          {data.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <Icon icon={DocumentIcon} size={18} className="text-white/40" />
              <div className="min-w-0 flex-1">
                <Link
                  to="/dokumente/$id"
                  params={{ id: String(d.id) }}
                  className="underline-offset-4 hover:text-gold hover:underline"
                >
                  {d.title}
                </Link>
                <p className="text-xs text-white/40 tabular-nums">
                  {d.requiresApproval && `Fassung ${d.version} · `}Geändert {approvalDate(d.updatedAt)}
                </p>
              </div>
              {d.requiresApproval && <Badge tone="gold">Zustimmung erforderlich</Badge>}
              <ApprovalBadge doc={d} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
