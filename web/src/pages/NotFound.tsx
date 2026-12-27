import { Link } from '@tanstack/react-router';
import { BUTTON_ICON, buttonClass } from '../ui/Button.tsx';
import { Icon } from '../ui/Icon.tsx';
import { DashboardIcon } from '../ui/icons.ts';

export function NotFound() {
  return (
    <div className="py-20 text-center">
      <p className="font-display text-6xl text-white/20">404</p>
      <h1 className="mt-2 text-3xl">Seite nicht gefunden</h1>
      <Link to="/" className={buttonClass('outline', 'md', 'mt-8')}>
        <Icon icon={DashboardIcon} size={BUTTON_ICON.md} />
        Zum Dashboard
      </Link>
    </div>
  );
}
