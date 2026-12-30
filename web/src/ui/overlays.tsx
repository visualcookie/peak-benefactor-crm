import { AlertDialog } from '@base-ui/react/alert-dialog';
import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { Toast } from '@base-ui/react/toast';
import { createContext, type ReactNode, useCallback, useContext, useRef, useState } from 'react';
import { refresh } from '../lib/query.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';
import { CloseIcon, ErrorIcon, SuccessIcon } from './icons.ts';

// No backdrop-filter: a blur over the whole page (big tables behind it) is repainted on every frame of
// the fade and made opening a dialog stutter. A plain, stronger dim instead. Only opacity and scale are
// animated (Tailwind 4's scale-95 is the `scale` property, not `transform`).
const backdrop =
  'fixed inset-0 z-40 bg-black/70 transition-opacity duration-150 data-[starting-style]:opacity-0 data-[ending-style]:opacity-0';
const popup =
  'fixed left-1/2 top-1/2 z-50 w-[min(32rem,calc(100vw-2rem))] max-h-[calc(100vh-2rem)] overflow-y-auto ' +
  '-translate-x-1/2 -translate-y-1/2 rounded-[6px] border border-white/12 bg-panel p-6 shadow-2xl shadow-black/60 ' +
  'transition-[opacity,scale] duration-150 data-[starting-style]:scale-95 data-[starting-style]:opacity-0 data-[ending-style]:scale-95 data-[ending-style]:opacity-0';

/** Modal dialog. Escape and the backdrop close it. */
export function Dialog({
  open,
  onOpenChange,
  title,
  children,
  footer,
  className = '',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Usually text; a node for a title that is edited in place. */
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <BaseDialog.Root open={open} onOpenChange={(o) => onOpenChange(o)}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={backdrop} />
        <BaseDialog.Popup className={`${popup} ${className}`}>
          <BaseDialog.Title className="mb-4 font-display text-2xl font-semibold text-white">{title}</BaseDialog.Title>
          {children}
          {footer && <div className="mt-6 flex justify-end gap-2">{footer}</div>}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

// ---------- Confirmation ----------

interface ConfirmRequest {
  text: string;
  confirmLabel: string;
  danger: boolean;
  resolve: (ok: boolean) => void;
}
type ConfirmFn = (text: string, options?: { confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
const ConfirmContext = createContext<ConfirmFn>(async () => false);

/** Replaces window.confirm: `if (await confirm('Verkauf löschen?')) …` */
export const useConfirm = () => useContext(ConfirmContext);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  // The last request stays after closing: the popup still shows its text and button while it fades out.
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const [open, setOpen] = useState(false);
  const confirm = useCallback<ConfirmFn>(
    (text, options) =>
      new Promise((resolve) => {
        setRequest({ text, confirmLabel: options?.confirmLabel ?? 'Ja', danger: options?.danger ?? false, resolve });
        setOpen(true);
      }),
    [],
  );
  const close = (ok: boolean) => {
    if (!open) return;
    request?.resolve(ok);
    setOpen(false);
  };

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <AlertDialog.Root
        open={open}
        onOpenChange={(o) => {
          if (!o) close(false);
        }}
      >
        <AlertDialog.Portal>
          <AlertDialog.Backdrop className={backdrop} />
          <AlertDialog.Popup className={popup}>
            <AlertDialog.Title className="font-display text-xl font-semibold text-white">
              Bitte bestätigen
            </AlertDialog.Title>
            <AlertDialog.Description className="mt-2 text-sm text-white/70">{request?.text}</AlertDialog.Description>
            <div className="mt-6 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => close(false)}>
                Abbrechen
              </Button>
              <Button variant={request?.danger ? 'danger' : 'primary'} onClick={() => close(true)}>
                {request?.confirmLabel}
              </Button>
            </div>
          </AlertDialog.Popup>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </ConfirmContext.Provider>
  );
}

// ---------- Toasts ----------

const toastManager = Toast.createToastManager();

/** Usable anywhere, also outside components. */
export const toast = {
  success: (title: string) => toastManager.add({ title, type: 'success', timeout: 3500 }),
  error: (title: string) => toastManager.add({ title, type: 'error', timeout: 7000 }),
  warning: (title: string) => toastManager.add({ title, type: 'warning', timeout: 7000 }),
};

function ToastList() {
  const { toasts } = Toast.useToastManager();
  return toasts.map((t) => (
    <Toast.Root
      key={t.id}
      toast={t}
      className="flex items-start gap-3 rounded-[4px] border border-white/12 bg-panel px-4 py-3 shadow-xl shadow-black/50 transition data-[starting-style]:translate-y-2 data-[starting-style]:opacity-0 data-[ending-style]:opacity-0"
    >
      <Icon
        icon={t.type === 'error' || t.type === 'warning' ? ErrorIcon : SuccessIcon}
        size={18}
        className={t.type === 'error' ? 'text-red-300' : 'text-gold'}
      />
      <Toast.Title className="flex-1 text-sm text-white/90" />
      <Toast.Close className="text-white/40 hover:text-white" aria-label="Schließen" title="Schließen">
        <Icon icon={CloseIcon} size={16} />
      </Toast.Close>
    </Toast.Root>
  ));
}

export function ToastProvider({ children }: { children: ReactNode }) {
  return (
    <Toast.Provider toastManager={toastManager} limit={4}>
      {children}
      <Toast.Portal>
        <Toast.Viewport className="fixed bottom-4 right-4 z-[60] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2">
          <ToastList />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}

/**
 * Runs a change: on success shows `success` (if given) and reloads all data, on failure shows the error.
 * Returns whether it worked. While one change runs, `busy` is true.
 */
export function useAct() {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const act = useCallback(async (action: () => Promise<unknown>, success?: string): Promise<boolean> => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    try {
      await action();
      if (success) toast.success(success);
      refresh();
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  return { act, busy };
}
