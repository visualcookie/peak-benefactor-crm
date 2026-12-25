import { Link, useRouteError } from 'react-router';
import { errorText, isChunkLoadError } from '../lib/errors.ts';
import { BUTTON_ICON, Button, buttonClass } from '../ui/Button.tsx';
import { ErrorState } from '../ui/display.tsx';
import { Icon } from '../ui/Icon.tsx';
import { DashboardIcon, ReloadIcon } from '../ui/icons.ts';
import { panel } from '../ui/styles.ts';

/**
 * Error page of a route (its errorElement). Inside the app it replaces only the page, so the sidebar
 * stays; on the root and the login route it fills the screen (`fullScreen`).
 */
export function RouteError({ fullScreen = false }: { fullScreen?: boolean }) {
  const error = useRouteError();
  // After a new deploy the old page files are gone: a reload fetches the new ones.
  const outdated = isChunkLoadError(error);
  const detail = outdated ? '' : errorText(error);

  const content = (
    <section className={`${panel} mx-auto flex max-w-xl flex-col gap-4 p-6`}>
      <ErrorState text={outdated ? 'Die App wurde aktualisiert. Bitte neu laden.' : 'Etwas ist schiefgelaufen.'} />
      {detail && <p className="text-xs break-words text-white/40">{detail}</p>}
      <div className="flex flex-wrap gap-2">
        <Button icon={ReloadIcon} onClick={() => location.reload()}>
          Neu laden
        </Button>
        {!outdated && (
          // A plain link: the router may be what failed, and a full load starts it clean.
          <Link to="/" reloadDocument className={buttonClass('outline')}>
            <Icon icon={DashboardIcon} size={BUTTON_ICON.md} />
            Zur Startseite
          </Link>
        )}
      </div>
    </section>
  );
  return fullScreen ? <div className="px-4 py-20">{content}</div> : <div className="py-10">{content}</div>;
}
