import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { ApiError, api, type DocumentApprovals, type DocumentDetail } from '../lib/api.ts';
import { approvalText } from '../lib/documents.ts';
import { ROLE } from '../lib/format.ts';
import { apiQuery } from '../lib/query.ts';
import { isManagement, useSession } from '../lib/session.ts';
import { BUTTON_ICON, Button, buttonClass } from '../ui/Button.tsx';
import { Badge, ErrorState, Loading, PageHeader } from '../ui/display.tsx';
import { Icon } from '../ui/Icon.tsx';
import { DeleteIcon, EditIcon } from '../ui/icons.ts';
import { Markdown } from '../ui/Markdown.tsx';
import { useAct, useConfirm } from '../ui/overlays.tsx';
import { panel, table, td, th } from '../ui/styles.ts';
import { ApprovalBadge } from './DocumentParts.tsx';
import { NotFound } from './NotFound.tsx';

/** One document to read. Management: edit, delete, and who has approved it. */
export function DocumentView() {
  const { id: param } = useParams({ strict: false });
  const id = Number(param);
  const valid = Number.isInteger(id) && id > 0;
  const { user } = useSession();
  const management = isManagement(user);
  const { data, error, isLoading } = useQuery(apiQuery<DocumentDetail>(valid ? `documents/${id}` : null));
  const confirm = useConfirm();
  const { act, busy } = useAct();
  const navigate = useNavigate();

  if (!valid) return <NotFound />;
  if (error)
    return error instanceof ApiError && error.status === 404 ? <NotFound /> : <ErrorState text={error.message} />;
  if (isLoading || !data) return <Loading />;

  const remove = async () => {
    const text = data.requiresApproval ? `„${data.title}“ mit allen Zustimmungen löschen?` : `„${data.title}“ löschen?`;
    if (!(await confirm(text, { danger: true, confirmLabel: 'Löschen' }))) return;
    if (await act(() => api(`documents/${id}`, 'DELETE'), 'Dokument gelöscht.')) navigate({ to: '/dokumente' });
  };

  return (
    <>
      <p className="mb-2 text-sm">
        <Link to="/dokumente" className="text-white/50 hover:text-gold">
          ← Dokumente
        </Link>
      </p>
      <PageHeader
        title={data.title}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            {data.requiresApproval && <Badge tone="gold">Zustimmung erforderlich · Fassung {data.version}</Badge>}
            <ApprovalBadge doc={data} />
          </span>
        }
        actions={
          management && (
            <>
              <Link to="/dokumente/$id/bearbeiten" params={{ id: String(id) }} className={buttonClass('outline')}>
                <Icon icon={EditIcon} size={BUTTON_ICON.md} />
                Bearbeiten
              </Link>
              <Button variant="danger" icon={DeleteIcon} disabled={busy} onClick={remove}>
                Löschen
              </Button>
            </>
          )
        }
      />
      <article className={`${panel} px-5 py-6 sm:px-8`}>
        <Markdown>{data.body}</Markdown>
      </article>
      {management && data.requiresApproval && <ApprovalOverview id={id} />}
    </>
  );
}

/** Who approved which version and when; the open ones first, highlighted. */
function ApprovalOverview({ id }: { id: number }) {
  const { data, error, isLoading } = useQuery(apiQuery<DocumentApprovals>(`documents/${id}/approvals`));
  if (error) return <ErrorState text={error.message} />;
  if (isLoading || !data) return <Loading />;
  const open = data.members.filter((m) => !m.current).length;

  return (
    <section className={`${panel} mt-8`}>
      <h2 className="px-4 pt-4 font-display text-2xl">Zustimmungen</h2>
      <p className="px-4 pb-3 text-sm text-white/50">
        Fassung {data.document.version}:{' '}
        {open === 0 ? 'alle haben zugestimmt.' : `${open} von ${data.members.length} noch offen.`}
      </p>
      <div className="overflow-x-auto">
        <table className={table}>
          <thead>
            <tr>
              <th className={th}>Mitarbeiter</th>
              <th className={th}>Rolle</th>
              <th className={th}>Zustimmung</th>
            </tr>
          </thead>
          <tbody>
            {data.members.map((m) => (
              <tr key={m.userId} className={m.current ? '' : 'bg-amber-400/[0.06]'}>
                <td className={td}>
                  <Link
                    to="/team/$id"
                    params={{ id: String(m.userId) }}
                    className="underline-offset-4 hover:text-gold hover:underline"
                  >
                    {m.name}
                  </Link>
                </td>
                <td className={`${td} text-white/60`}>{ROLE[m.role]}</td>
                <td className={`${td} tabular-nums ${m.current ? 'text-emerald-300' : 'text-amber-300'}`}>
                  {approvalText(m)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
