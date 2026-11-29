import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from '../router.tsx';
import { staffSignOut, useSession } from '../session.ts';
import { S } from '../strings.ts';
import { useResource } from '../ui.tsx';
import { staff } from '../api.ts';
import { Dialog } from '../ui.tsx';

/** The slim banner that says what is simulated, with Reset and the guided path. Never hidden. */
export function Banner({
  onReset,
  saved,
}: {
  onReset: () => Promise<void>;
  saved: 'saved' | 'unsaved' | 'unavailable';
}) {
  const [confirm, setConfirm] = useState(false);
  const [open, setOpen] = useState(false);
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return (
    <>
      <div className="banner" role="region" aria-label={S.banner.detailsLabel}>
        <div className="banner-line">
          <p>{S.banner.short}</p>
          <button
            type="button"
            className="btn link"
            aria-expanded={open}
            aria-controls="banner-details"
            onClick={() => setOpen(!open)}
          >
            {S.banner.details}
          </button>
        </div>
        <div id="banner-details" className="banner-details" hidden={!open}>
          <p>{S.banner.text}</p>
          <div className="row">
            <Link to="/guide">{S.banner.guide}</Link>
            <button type="button" className="btn quiet" onClick={() => setConfirm(true)}>
              {S.banner.reset}
            </button>
          </div>
        </div>
      </div>
      {saved === 'unavailable' && (
        <p className="notice-bar" role="status">
          {S.banner.unsaved}
        </p>
      )}
      {!online && (
        <p className="notice-bar" role="status">
          {S.banner.offline}
        </p>
      )}
      <Dialog open={confirm} onClose={() => setConfirm(false)} title={S.banner.resetTitle}>
        <p>{S.banner.resetBody}</p>
        <div className="dialog-actions">
          <button type="button" className="btn quiet" onClick={() => setConfirm(false)}>
            {S.app.cancel}
          </button>
          <button type="button" className="btn danger" onClick={() => void onReset()}>
            {S.banner.resetDo}
          </button>
        </div>
      </Dialog>
    </>
  );
}

export function UpdateBar({ onReload, onLater }: { onReload: () => void; onLater: () => void }) {
  return (
    <div className="update-bar" role="status">
      <p>{S.banner.update}</p>
      <button type="button" className="btn" onClick={onReload}>
        {S.app.reload}
      </button>
      <button type="button" className="btn" onClick={onLater}>
        {S.app.later}
      </button>
    </div>
  );
}

export function SiteHeader({ area }: { area: 'office' | 'parent' | 'public' }) {
  const session = useSession();
  return (
    <header className="page-head">
      <div className="inner">
        <Link to="/" className="brand" aria-label={S.nav.homeLabel}>
          Ada<span>.</span>Fees
        </Link>
        <div className="who">
          {area === 'office' && session.staff && (
            <>
              <span>
                {session.staff.name} <span className="muted">({S.roles[session.staff.role]})</span>
              </span>
              <button type="button" className="btn quiet" onClick={() => void staffSignOut()}>
                {S.nav.signOut}
              </button>
            </>
          )}
          {area !== 'office' && (
            <nav aria-label="Entrances" className="row">
              <Link to="/office">{S.nav.office}</Link>
              <Link to="/pay">{S.nav.parents}</Link>
              <Link to="/guide">{S.nav.guide}</Link>
            </nav>
          )}
        </div>
      </div>
    </header>
  );
}

interface NavItem {
  to: string;
  label: string;
  badge?: number | undefined;
  roles?: ('bursar' | 'approver' | 'viewer')[];
}

/** The office sections. On a phone the list opens from a Menu button; from 56rem it is a column beside the page. */
export function OfficeNav() {
  const { path } = useLocation();
  const session = useSession();
  const [open, setOpen] = useState(false);
  const counts = useResource(
    () => staff.get<{ exceptionsOpen: number; waiversPending: number }>('counts'),
    path,
  );
  useEffect(() => setOpen(false), [path]);
  const role = session.staff?.role;
  const items: NavItem[] = [
    { to: '/office', label: S.nav.overview },
    { to: '/office/students', label: S.nav.students },
    { to: '/office/payments', label: S.nav.payments },
    { to: '/office/imports', label: S.nav.imports },
    { to: '/office/check', label: S.nav.check, badge: counts.data?.exceptionsOpen },
    { to: '/office/bursaries', label: S.nav.bursaries, badge: counts.data?.waiversPending },
    { to: '/office/terms', label: S.nav.terms },
    { to: '/office/setup', label: S.nav.setup },
    { to: '/office/reports', label: S.nav.reports },
    { to: '/office/reminders', label: S.nav.reminders, roles: ['bursar', 'approver'] },
    { to: '/office/activity', label: S.nav.activity, roles: ['approver'] },
  ];
  const visible = items.filter((i) => !i.roles || (role && i.roles.includes(role)));
  return (
    <nav className="nav no-print" aria-label={S.nav.main} data-open={open}>
      <button
        type="button"
        className="btn quiet nav-toggle"
        aria-expanded={open}
        aria-controls="office-menu"
        onClick={() => setOpen(!open)}
      >
        {S.nav.menu}
      </button>
      <ul id="office-menu">
        {visible.map((i) => {
          const current =
            i.to === '/office' ? path === '/office' : path === i.to || path.startsWith(`${i.to}/`);
          return (
            <li key={i.to}>
              <Link to={i.to} {...(current ? { 'aria-current': 'page' as const } : {})}>
                <span>{i.label}</span>
                {i.badge ? (
                  <span className="count" aria-label={`${i.badge} waiting`}>
                    {i.badge}
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <main id="main" tabIndex={-1} className={`page ${className ?? ''}`}>
      {children}
    </main>
  );
}
