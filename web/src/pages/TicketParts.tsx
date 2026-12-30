// Parts shared by the support board (Support.tsx) and the ticket view (TicketView.tsx).
import { Menu } from '@base-ui/react/menu';
import {
  TICKET_STATUS_LABEL,
  TICKET_STATUSES,
  type TicketPriority,
  type TicketStatus,
  type TicketType,
} from '../../../src/domain/rules.ts';
import { api, type TicketSummary } from '../lib/api.ts';
import { Badge, type Tone } from '../ui/display.tsx';
import { Icon } from '../ui/Icon.tsx';
import { MoreIcon } from '../ui/icons.ts';
import { useAct } from '../ui/overlays.tsx';

export const TYPE_TONE: Record<TicketType, Tone> = { bug: 'red', change: 'blue', idea: 'violet' };
export const PRIORITY_TONE: Record<TicketPriority, Tone> = {
  low: 'neutral',
  normal: 'neutral',
  high: 'amber',
  urgent: 'red',
};
export const MENU_ITEM =
  'flex cursor-default items-center rounded-[3px] px-3 py-2 text-sm text-white/80 outline-none select-none data-[highlighted]:bg-white/[0.07] data-[highlighted]:text-white';

/** A name on the board; the IT firm's members show as the firm with a badge. */
export function AuthorName({ author }: { author: TicketSummary['author'] }) {
  return author.firm ? (
    <span className="flex items-center gap-1 text-gold">
      {author.name}
      <Badge tone="gold">IT-Firma</Badge>
    </span>
  ) : (
    <span className="truncate">{author.name}</span>
  );
}

/** Management moves a ticket to any other status; Abgelehnt asks for the Grund first. */
export function StatusMenu({ ticket, onReject }: { ticket: TicketSummary; onReject: () => void }) {
  const { act } = useAct();
  const move = (status: TicketStatus) =>
    status === 'rejected'
      ? onReject()
      : void act(
          () => api(`support/${ticket.id}/status`, 'POST', { status }),
          `Status: ${TICKET_STATUS_LABEL[status]}`,
        );
  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={`Status von #${ticket.id} ändern`}
        className="flex h-7 w-7 items-center justify-center rounded-full text-white/50 hover:bg-white/[0.06] hover:text-white"
      >
        <Icon icon={MoreIcon} size={15} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" sideOffset={4} className="z-50 outline-none">
          <Menu.Popup className="min-w-44 rounded-[4px] border border-white/12 bg-panel p-1 shadow-xl shadow-black/50">
            {TICKET_STATUSES.filter((s) => s !== ticket.status).map((s) => (
              <Menu.Item key={s} className={MENU_ITEM} onClick={() => move(s)}>
                Nach „{TICKET_STATUS_LABEL[s]}“
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
