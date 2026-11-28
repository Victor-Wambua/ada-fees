import { useState, type FormEvent } from 'react';
import { DEMO_ACCOUNTS } from '../../shared/demoAccounts.ts';
import { Link, navigate, useLocation, usePageTitle } from '../router.tsx';
import { runtimeOrMessage, useStartRuntime, warmRuntime } from '../runtimeHost.ts';
import { staffSignIn, useSession } from '../session.ts';
import { S } from '../strings.ts';
import { Alert, fieldErrors, focusFirstInvalid, FormError, H1, TextField, useAnnounce } from '../ui.tsx';
import { Page } from '../components/Frame.tsx';

export function Home() {
  const { path } = useLocation();
  usePageTitle(S.home.title, path);
  return (
    <Page>
      <div className="stack-lg">
        <div className="stack">
          <H1>{S.home.title}</H1>
          <p className="lede">{S.home.lede}</p>
        </div>
        <div className="grid-2 even">
          <section className="section stack" aria-labelledby="h-office">
            <h2 id="h-office">{S.home.officeHead}</h2>
            <p className="prose">{S.home.officeBody}</p>
            <Link
              to="/office"
              className="btn primary"
              onPointerEnter={warmRuntime}
              onFocus={warmRuntime}
              onTouchStart={warmRuntime}
            >
              {S.home.officeCta}
            </Link>
          </section>
          <section className="section stack" aria-labelledby="h-parent">
            <h2 id="h-parent">{S.home.parentHead}</h2>
            <p className="prose">{S.home.parentBody}</p>
            <Link
              to="/pay"
              className="btn primary"
              onPointerEnter={warmRuntime}
              onFocus={warmRuntime}
              onTouchStart={warmRuntime}
            >
              {S.home.parentCta}
            </Link>
          </section>
        </div>
        <div className="grid-2 even">
          <section className="section stack" aria-labelledby="h-try">
            <h2 id="h-try">{S.home.tryHead}</h2>
            <p className="prose">{S.home.tryBody}</p>
            <Link to="/guide" className="btn">
              {S.home.tryCta}
            </Link>
          </section>
          <section className="section stack" aria-labelledby="h-real">
            <h2 id="h-real">{S.home.realHead}</h2>
            <p className="prose">{S.home.realBody}</p>
          </section>
        </div>
      </div>
    </Page>
  );
}

export function Guide() {
  const { path } = useLocation();
  usePageTitle(S.guide.title, path);
  return (
    <Page>
      <div className="stack-lg">
        <div className="stack">
          <H1>{S.guide.title}</H1>
          <p className="lede">{S.guide.lede}</p>
        </div>
        <ol className="steps">
          {S.guide.steps.map((step) => (
            <li key={step.head}>
              <div className="stack">
                <h2>{step.head}</h2>
                <p className="prose">{step.body}</p>
                <p>
                  <Link to={step.link} className="btn">
                    {step.cta}
                  </Link>
                </p>
              </div>
            </li>
          ))}
        </ol>
        <section className="section stack" aria-labelledby="h-accts">
          <h2 id="h-accts">{S.guide.accountsHead}</h2>
          <p className="prose">{S.guide.accountsBody}</p>
          <div className="table-wrap">
            <table className="stack" role="table">
              <caption className="vh">{S.guide.accountsHead}</caption>
              <thead role="rowgroup">
                <tr role="row">
                  <th scope="col" role="columnheader">
                    {S.signin.username}
                  </th>
                  <th scope="col" role="columnheader">
                    {S.signin.pin}
                  </th>
                  <th scope="col" role="columnheader">
                    Role
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {DEMO_ACCOUNTS.map((a) => (
                  <tr key={a.username} role="row">
                    <td role="cell" data-label={S.signin.username} className="mono">
                      {a.username}
                    </td>
                    <td role="cell" data-label={S.signin.pin} className="mono">
                      {a.pin}
                    </td>
                    <td role="cell" data-label="Role">
                      {S.signin.roles[a.role]}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <div className="grid-2 even">
          <ListSection id="h-sim" head={S.guide.simulatedHead} items={S.guide.simulated} />
          <ListSection id="h-real2" head={S.guide.realHead} items={S.guide.real} />
        </div>
        <ListSection id="h-lim" head={S.guide.limitsHead} items={S.guide.limits} />
      </div>
    </Page>
  );
}

function ListSection({ id, head, items }: { id: string; head: string; items: string[] }) {
  return (
    <section className="section stack" aria-labelledby={id}>
      <h2 id={id}>{head}</h2>
      <ul className="prose">
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </section>
  );
}

export function StaffSignIn() {
  const { path, query } = useLocation();
  usePageTitle(S.signin.staffTitle, path);
  const session = useSession();
  const announce = useAnnounce();
  useStartRuntime();
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const root = e.currentTarget;
    const next: Record<string, string> = {};
    if (!username.trim()) next.username = S.signin.usernameRequired;
    if (!/^\d{6}$/.test(pin)) next.pin = S.signin.pinInvalid;
    setErrors(next);
    setForm('');
    if (Object.keys(next).length > 0) {
      focusFirstInvalid(root);
      announce.alert(S.errors.fixFields);
      return;
    }
    setBusy(true);
    try {
      const unavailable = await runtimeOrMessage();
      if (unavailable) {
        setForm(unavailable);
        announce.alert(unavailable);
        return;
      }
      await staffSignIn(username, pin);
      navigate(query.get('next') || '/office');
    } catch (err) {
      const f = fieldErrors(err);
      setErrors(f.fields);
      setForm(f.form);
      setPin('');
      announce.alert(f.form || S.errors.fixFields);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page className="parent-wrap">
      <div className="stack-lg">
        <H1>{S.signin.staffTitle}</H1>
        {session.notice && <Alert tone="warn">{session.notice}</Alert>}
        <div className="grid-2">
          <form className="stack" onSubmit={(e) => void submit(e)} noValidate>
            <FormError message={form} />
            <TextField
              label={S.signin.username}
              name="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              error={errors.username}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
            />
            <TextField
              label={S.signin.pin}
              hint={S.signin.pinHint}
              name="pin"
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
              error={errors.pin}
              autoComplete="current-password"
              enterKeyHint="go"
            />
            <button type="submit" className="btn primary" disabled={busy} aria-disabled={busy}>
              {busy ? S.signin.working : S.signin.submit}
            </button>
          </form>
          <section className="section stack" aria-labelledby="h-demo">
            <h2 id="h-demo">{S.signin.demoHead}</h2>
            <p className="hint">{S.signin.demoBody}</p>
            <ul className="stack plain">
              {DEMO_ACCOUNTS.map((a) => (
                <li key={a.username}>
                  <button
                    type="button"
                    className="btn quiet"
                    aria-label={S.signin.fill(S.signin.roles[a.role])}
                    onClick={() => {
                      setUsername(a.username);
                      setPin(a.pin);
                      setErrors({});
                      announce.say(`${S.signin.roles[a.role]} account filled in.`);
                    }}
                  >
                    {S.signin.roles[a.role]}
                  </button>
                </li>
              ))}
            </ul>
            <p className="small">
              {S.signin.otherSide} <Link to="/pay">{S.signin.parentLink}</Link>
            </p>
          </section>
        </div>
      </div>
    </Page>
  );
}
