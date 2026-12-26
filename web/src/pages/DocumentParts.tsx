import type { DocumentSummary } from '../lib/api.ts';
import { approvalDate } from '../lib/documents.ts';
import { Badge } from '../ui/display.tsx';

/** The member's state of a document that requires approval. */
export function ApprovalBadge({ doc }: { doc: Pick<DocumentSummary, 'requiresApproval' | 'open' | 'myApproval'> }) {
  if (!doc.requiresApproval) return null;
  if (doc.open) return <Badge tone="amber">Zustimmung offen</Badge>;
  return (
    <Badge tone="green" className="tabular-nums">
      Zugestimmt {doc.myApproval && approvalDate(doc.myApproval.approvedAt)}
    </Badge>
  );
}
