import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { BASE } from './api.ts';
import type { RuntimeInfo } from './runtimeContext.ts';
import type { SaveStatus } from './runtime/persistence.ts';
import { acquireDatabaseLock } from './runtime/lock.ts';
import { watchForUpdate } from './runtime/swUpdate.ts';
import { restoreSessions } from './session.ts';
import { S } from './strings.ts';
import './styles/tokens.css';
import './styles/app.css';
import './styles/print.css';

type Boot =
  | { kind: 'starting' }
  | { kind: 'ready'; info: RuntimeInfo }
  | { kind: 'busy' }
  | { kind: 'lost' }
  | { kind: 'failed'; message: string };

// The skip link's #main would be read as a route in hash mode, so it moves focus by hand.
document.getElementById('skip-link')?.addEventListener('click', (e) => {
  e.preventDefault();
  document.getElementById('main')?.focus();
});

function Root() {
  const [boot, setBoot] = useState<Boot>({ kind: 'starting' });
  const [saved, setSaved] = useState<SaveStatus>('saved');
  const [update, setUpdate] = useState(false);

  async function start(steal = false) {
    setBoot({ kind: 'starting' });
    const lock = await acquireDatabaseLock({ steal, onLost: () => setBoot({ kind: 'lost' }) });
    if (lock === 'busy') {
      setBoot({ kind: 'busy' });
      return;
    }
    try {
      const { startRuntime } = await import('./runtime/start.ts');
      const rt = await startRuntime({ base: BASE, onStatus: setSaved });
      await restoreSessions();
      document.getElementById('boot')?.remove();
      setBoot({ kind: 'ready', info: { reset: rt.reset, timings: rt.timings, fresh: rt.fresh } });
    } catch (err) {
      console.error(err);
      setBoot({ kind: 'failed', message: err instanceof Error ? err.message : '' });
    }
  }

  useEffect(() => {
    void start();
    if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      navigator.serviceWorker
        .register(`${BASE}sw.js`)
        .then((reg) => watchForUpdate(navigator.serviceWorker, reg, () => setUpdate(true)))
        .catch(() => undefined);
    }
    // Start once.
  }, []);

  if (boot.kind === 'ready') return <App info={boot.info} saved={saved} update={update} />;
  return (
    <main id="main" tabIndex={-1} className="page">
      <h1 id="page-title" tabIndex={-1}>
        {S.app.name}
      </h1>
      {boot.kind === 'starting' && <p role="status">{S.app.starting}</p>}
      {boot.kind === 'failed' && (
        <p role="alert">
          {S.app.startFailed} {boot.message}
        </p>
      )}
      {(boot.kind === 'busy' || boot.kind === 'lost') && (
        <div className="stack" role="alert">
          <h2>{S.banner.otherTabTitle}</h2>
          <p>{S.banner.otherTab}</p>
          <button type="button" className="btn primary" onClick={() => void start(true)}>
            {S.banner.otherTabUse}
          </button>
        </div>
      )}
    </main>
  );
}

const rootEl = document.getElementById('root') as HTMLElement;
createRoot(rootEl).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
