import { Link } from 'react-router';
import { buttonClass } from '../ui/Button.tsx';

export function NotFound() {
  return (
    <div className="py-20 text-center">
      <p className="font-display text-6xl text-white/20">404</p>
      <h1 className="mt-2 text-3xl">Seite nicht gefunden</h1>
      <Link to="/" className={buttonClass('outline', 'md', 'mt-8')}>
        Zum Dashboard
      </Link>
    </div>
  );
}
