import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { GuardianOverview, RequestView } from '../../server/services/guardian.ts';
import type { ReceiptView } from '../../server/services/reports.ts';
import { DEMO_FAMILY } from '../../shared/demoAccounts.ts';
import { parseAmountInput } from '../../shared/money.ts';
import { ApiError, guardian } from '../api.ts';
import { Page } from '../components/Frame.tsx';
import { ReceiptSheet, StatementSheet } from '../components/Sheets.tsx';
import { kes, num, receiptNo, testReceiptNo } from '../format.ts';
import { Link, navigate, useLocation, usePageTitle } from '../router.tsx';
import { runtimeOrMessage, useStartRuntime } from '../runtimeHost.ts';
import { guardianSignIn, guardianSignOut, useSession } from '../session.ts';
import { S } from '../strings.ts';
import {
  Alert,
  Async,
  Check,
  fieldErrors,
  focusFirstInvalid,
  FormError,
  H1,
  Loading,
  SelectField,
  Status,
  statusTone,
  Table,
  TBody,
  Td,
  TextField,
  Th,
  THead,
  Tr,
  useAnnounce,
  useResource,
} from '../ui.tsx';

/** The phone the guardian typed to open the balance. Kept in memory only, and never used to fill the sandbox form. */
let sessionPhone = '';
type Method = 'gateway_mock' | 'simulator' | 'gateway_sandbox';
const MOCK_CAP = 1000;

export function ParentSignIn() {
  const { path } = useLocation();
  usePageTitle(S.parent.title, path);
  const session = useSession();
  const announce = useAnnounce();
  useStartRuntime();
  const [admission, setAdmission] = useState('');
  const [phone, setPhone] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (session.guardian) navigate('/pay/balance', true);
  }, [session.guardian]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const root = e.currentTarget;
    const next: Record<string, string> = {};
    if (!admission.trim()) next.admission = S.parent.admissionRequired;
    if (!/^(?:\+?254|0)[17]\d{8}$/.test(phone.replace(/[\s-]/g, ''))) next.phone = S.parent.phoneInvalid;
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
      sessionPhone = phone;
      await guardianSignIn(admission, phone);
      navigate('/pay/balance');
    } catch (err) {
      const f = fieldErrors(err);
      setErrors({});
      setForm(f.form || (err instanceof ApiError ? err.message : S.errors.generic));
      announce.alert(err instanceof ApiError ? err.message : S.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page className="parent-wrap">
      <div className="stack-lg">
        <div className="stack">
          <H1>{S.parent.title}</H1>
          <p className="lede">{S.parent.lede}</p>
        </div>
        <div className="grid-2">
          <form className="stack" onSubmit={(e) => void submit(e)} noValidate>
            <FormError message={form} />
            <TextField
              label={S.parent.admission}
              hint={S.parent.admissionHint}
              name="admission"
              value={admission}
              onChange={(e) => setAdmission(e.target.value)}
              error={errors.admission}
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
            />
            <TextField
              label={S.parent.phone}
              hint={S.parent.phoneHint}
              name="phone"
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              error={errors.phone}
              autoComplete="tel"
              enterKeyHint="go"
            />
            <button type="submit" className="btn primary" disabled={busy} aria-disabled={busy}>
              {busy ? S.parent.working : S.parent.submit}
            </button>
            <p className="hint">{S.parent.safe}</p>
          </form>
          <section className="section stack" aria-labelledby="h-sample">
            <h2 id="h-sample">{S.parent.sampleHead}</h2>
            <p className="prose">{S.parent.sampleBody}</p>
            <button
              type="button"
              className="btn quiet"
              onClick={() => {
                setAdmission(DEMO_FAMILY.admission);
                setPhone('0700 000 007');
                setErrors({});
                announce.say(S.parent.sampleHead);
              }}
            >
              {S.parent.sampleFill}
            </button>
          </section>
        </div>
      </div>
    </Page>
  );
}

function useRequireGuardian(): boolean {
  const session = useSession();
  useEffect(() => {
    if (session.checked && !session.guardian) navigate('/pay', true);
  }, [session.checked, session.guardian]);
  return Boolean(session.guardian);
}

export function ParentBalance() {
  const { path } = useLocation();
  usePageTitle(S.parent.title, path);
  const ok = useRequireGuardian();
  const overview = useResource(() => guardian.get<GuardianOverview>('guardian/overview'), ok ? 'go' : 'none');
  if (!ok) return null;
  return (
    <Page className="parent-wrap">
      <div className="stack-lg">
        <div className="row between">
          <div className="stack">
            <H1>
              {overview.data
                ? S.parent.balanceTitle(overview.data.children.map((c) => c.student.firstName).join(' and '))
                : S.parent.title}
            </H1>
            {overview.data && <p className="muted">{S.parent.guardianLine(overview.data.children.length)}</p>}
          </div>
          <button type="button" className="btn quiet" onClick={() => void guardianSignOut()}>
            {S.parent.signOut}
          </button>
        </div>
        <Async resource={overview}>
          {(o) => (
            <div className="grid-2">
              <div className="stack-lg">
                {o.children.map((c) => (
                  <ChildLedger key={c.student.id} ledger={c} />
                ))}
              </div>
              <PayPanel overview={o} onChanged={overview.reload} />
            </div>
          )}
        </Async>
      </div>
    </Page>
  );
}

function ChildLedger({ ledger }: { ledger: GuardianOverview['children'][number] }) {
  const s = ledger.student;
  const [showPaid, setShowPaid] = useState(false);
  // Lines grouped by term, in the order the server sent them (oldest term first).
  const terms: { name: string; lines: typeof ledger.lines }[] = [];
  for (const l of ledger.lines) {
    const last = terms.at(-1);
    if (last && last.name === l.term) last.lines.push(l);
    else terms.push({ name: l.term, lines: [l] });
  }
  const paidCount = ledger.lines.filter((l) => l.balance === 0).length;
  return (
    <section className="section stack" id={`ledger-${s.id}`} aria-labelledby={`child-${s.id}`}>
      <h2 id={`child-${s.id}`}>
        {s.firstName} <span className="mono muted">({s.admission})</span>, {s.className}
      </h2>
      <dl className="figures">
        <div className="big">
          <dt>{S.parent.owes}</dt>
          <dd className="num">{kes(ledger.owed)}</dd>
        </div>
        {ledger.credit > 0 && (
          <div>
            <dt>{S.parent.credit}</dt>
            <dd className="num">{kes(ledger.credit)}</dd>
          </div>
        )}
      </dl>
      {ledger.owed === 0 && <p className="muted">{S.parent.nothingOwed}</p>}
      {terms.map((t) => {
        const shown = t.lines.filter((l) => showPaid || l.balance > 0);
        const owed = t.lines.reduce((a, l) => a + l.balance, 0);
        return (
          <div key={t.name} className="term-block">
            <div className="term-head">
              <h3>{t.name}</h3>
              <p className={owed > 0 ? 'num' : 'muted'}>
                {owed > 0 ? S.parent.termOwed(kes(owed)) : S.parent.allPaid}
              </p>
            </div>
            {shown.length > 0 && (
              <Table caption={`${t.name}: ${s.firstName}`} stack={false} compact>
                <THead>
                  <Th>{S.student.head}</Th>
                  <Th num>
                    {S.student.billed} {S.parent.inKes}
                  </Th>
                  <Th num>
                    {S.student.paid} {S.parent.inKes}
                  </Th>
                  <Th num>
                    {S.student.balance} {S.parent.inKes}
                  </Th>
                </THead>
                <TBody>
                  {shown.map((l) => (
                    <Tr key={l.lineId}>
                      <Td label={S.student.head}>
                        {l.head}
                        {l.waived > 0 && (
                          <span className="muted"> ({S.parent.waivedNote(kes(l.waived))})</span>
                        )}
                        {l.carried > 0 && (
                          <span className="muted"> ({S.parent.carriedNote(kes(l.carried))})</span>
                        )}
                      </Td>
                      <Td label={S.student.billed} num>
                        {num(l.invoiced)}
                      </Td>
                      <Td label={S.student.paid} num>
                        {num(l.paid)}
                      </Td>
                      <Td label={S.student.balance} num>
                        {num(l.balance)}
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            )}
          </div>
        );
      })}
      {paidCount > 0 && (
        <p>
          <button
            type="button"
            className="btn quiet"
            aria-expanded={showPaid}
            aria-controls={`ledger-${s.id}`}
            onClick={() => setShowPaid(!showPaid)}
          >
            {showPaid ? S.parent.hidePaid : S.parent.showPaid(paidCount)}
          </button>
        </p>
      )}
      <p>
        <Link to={`/pay/statement/${s.id}`}>{S.parent.statement}</Link>
        {ledger.receipts.length > 0 && (
          <>
            {' · '}
            {ledger.receipts.slice(0, 3).map((r, i) => (
              <span key={r.number}>
                {i > 0 && ', '}
                <Link to={`/pay/receipt/${r.number}`}>{receiptNo(r.number)}</Link>
              </span>
            ))}
          </>
        )}
      </p>
    </section>
  );
}

// ---- paying ------------------------------------------------------------------------------------------------------

const IN_FLIGHT = new Set(['sending', 'awaiting', 'created']);

function PayPanel({ overview, onChanged }: { overview: GuardianOverview; onChanged: () => void }) {
  const announce = useAnnounce();
  const children = overview.children;
  const owed = children.reduce((a, c) => a + c.owed, 0);
  const [method, setMethod] = useState<Method>('gateway_mock');
  const [amountText, setAmountText] = useState(() => String(Math.max(1, Math.min(owed || 1000, MOCK_CAP))));
  const [touched, setTouched] = useState(false);
  const [splitOn, setSplitOn] = useState(false);
  const [splitText, setSplitText] = useState<Record<number, string>>({});
  const [phone, setPhone] = useState(sessionPhone);
  const [scenario, setScenario] = useState('success');
  const [ack, setAck] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState('');
  const [busy, setBusy] = useState(false);
  const [tracking, setTracking] = useState<string | null>(null);
  const attempt = useRef(crypto.randomUUID());
  const formRef = useRef<HTMLFormElement>(null);
  const recent = useResource(() => guardian.get<RequestView[]>('guardian/payments'), 'recent');

  const sandbox = method === 'gateway_sandbox';

  // Pick up a payment that was in flight when the page was reloaded or reopened.
  const resumed = useRef(false);
  useEffect(() => {
    const first = recent.data?.[0];
    if (!resumed.current && first && IN_FLIGHT.has(first.state)) {
      resumed.current = true;
      setTracking(first.id);
    }
  }, [recent.data]);

  const pickMethod = (m: Method) => {
    setMethod(m);
    setErrors({});
    setAck(false);
    if (m === 'gateway_sandbox') setPhone('');
    else if (!phone) setPhone(sessionPhone);
    if (!touched)
      setAmountText(
        String(Math.max(1, m === 'gateway_mock' ? Math.min(owed || 1000, MOCK_CAP) : owed || 1000)),
      );
  };

  const splitTotal = children.reduce((a, c) => a + (parseAmountInput(splitText[c.student.id] ?? '') ?? 0), 0);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const next: Record<string, string> = {};
    let amount = sandbox ? 1 : parseAmountInput(amountText);
    const split =
      splitOn && !sandbox
        ? children
            .map((c) => ({
              studentId: c.student.id,
              amount: parseAmountInput(splitText[c.student.id] ?? '') ?? 0,
            }))
            .filter((s) => s.amount > 0)
        : undefined;
    if (!sandbox) {
      if (split) {
        amount = split.reduce((a, s) => a + s.amount, 0);
        if (amount <= 0) next.split = S.parent.amountRequired;
      } else if (amount === null) next.amount = S.parent.amountRequired;
      if (amount !== null && method === 'gateway_mock' && amount > MOCK_CAP)
        next.amount = S.parent.amountMax(kes(MOCK_CAP));
    }
    if (!/^(?:\+?254|0)[17]\d{8}$/.test(phone.replace(/[\s-]/g, ''))) next.phone = S.parent.phoneInvalid;
    if (sandbox && !ack) next.acknowledge = S.parent.sandboxAckRequired;
    setErrors(next);
    setForm('');
    if (Object.keys(next).length > 0) {
      focusFirstInvalid(formRef.current);
      announce.alert(S.errors.fixFields);
      return;
    }
    setBusy(true);
    try {
      sessionPhone = sandbox ? sessionPhone : phone;
      const r = await guardian.post<RequestView>('guardian/payments', {
        amount,
        phone,
        provider: method,
        createKey: attempt.current,
        ...(split ? { split } : {}),
        ...(sandbox ? { acknowledgedSandbox: ack } : { scenario }),
      });
      setAck(false); // never remembered: the next sandbox prompt asks again
      setTracking(r.id);
      announce.say(S.parent.sendingState);
    } catch (err) {
      const f = fieldErrors(err);
      setErrors(f.fields);
      setForm(f.form);
      focusFirstInvalid(formRef.current);
      announce.alert(f.form || Object.values(f.fields)[0] || S.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  if (tracking) {
    return (
      <Tracker
        id={tracking}
        phone={phone}
        onDone={() => {
          onChanged();
          recent.reload();
        }}
        onAgain={() => {
          attempt.current = crypto.randomUUID();
          setTracking(null);
          setErrors({});
          onChanged();
          recent.reload();
        }}
      />
    );
  }

  return (
    <section className="section stack" aria-labelledby="h-pay">
      <h2 id="h-pay">{S.parent.payHead}</h2>
      <form ref={formRef} className="stack" onSubmit={(e) => void submit(e)} noValidate>
        <FormError message={form} />
        <fieldset>
          <legend>{S.parent.method}</legend>
          <div className="stack">
            {(['gateway_mock', 'simulator', 'gateway_sandbox'] as const).map((m) => (
              <div className="check" key={m}>
                <input
                  type="radio"
                  name="method"
                  id={`m-${m}`}
                  value={m}
                  checked={method === m}
                  onChange={() => pickMethod(m)}
                  aria-describedby={`m-${m}-h`}
                />
                <div>
                  <label htmlFor={`m-${m}`}>{S.parent.methods[m].label}</label>
                  <p className="hint" id={`m-${m}-h`}>
                    {S.parent.methods[m].hint}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </fieldset>

        {sandbox ? (
          <div className="alert warn">
            <h3>{S.parent.sandboxWarnHead}</h3>
            <p>{S.parent.sandboxWarn}</p>
            <p>{S.parent.sandboxFlat}</p>
          </div>
        ) : (
          <>
            {!splitOn && (
              <TextField
                label={S.parent.amount}
                hint={S.parent.amountHint}
                name="amount"
                inputMode="numeric"
                enterKeyHint="next"
                autoComplete="off"
                className="amount-input"
                value={amountText}
                onChange={(e) => {
                  setTouched(true);
                  setAmountText(e.target.value);
                }}
                error={errors.amount}
              />
            )}
            {!splitOn && owed > 0 && (
              <div className="row">
                {method === 'gateway_mock' && owed > MOCK_CAP && (
                  <button
                    type="button"
                    className="btn quiet"
                    onClick={() => {
                      setTouched(true);
                      setAmountText(String(MOCK_CAP));
                    }}
                  >
                    {kes(MOCK_CAP)}
                  </button>
                )}
                <button
                  type="button"
                  className="btn quiet"
                  onClick={() => {
                    setTouched(true);
                    setAmountText(String(owed));
                  }}
                >
                  {S.parent.payAll(kes(owed))}
                </button>
              </div>
            )}
            {children.length > 1 && (
              <Check
                label={S.parent.split}
                hint={S.parent.splitHint}
                checked={splitOn}
                onChange={(e) => {
                  setSplitOn(e.target.checked);
                  setErrors({});
                }}
              />
            )}
            {splitOn && (
              <fieldset>
                <legend>{S.parent.split}</legend>
                <div className="form-grid">
                  {children.map((c) => (
                    <TextField
                      key={c.student.id}
                      label={S.parent.splitFor(c.student.firstName)}
                      hint={`${S.parent.owes}: ${kes(c.owed)}`}
                      inputMode="numeric"
                      autoComplete="off"
                      value={splitText[c.student.id] ?? ''}
                      onChange={(e) => setSplitText({ ...splitText, [c.student.id]: e.target.value })}
                    />
                  ))}
                  <p aria-live="polite">
                    <strong className="num">{kes(splitTotal)}</strong>
                  </p>
                  {errors.split && <p className="error">{errors.split}</p>}
                  <button type="button" className="btn link" onClick={() => setSplitOn(false)}>
                    {S.parent.splitReset}
                  </button>
                </div>
              </fieldset>
            )}
          </>
        )}

        <TextField
          label={S.parent.phoneForPrompt}
          hint={
            sandbox
              ? `${S.parent.phoneForPromptHint} ${S.parent.sandboxNoPrefill}`
              : S.parent.phoneForPromptHint
          }
          name="prompt-phone"
          type="tel"
          inputMode="tel"
          autoComplete={sandbox ? 'off' : 'tel'}
          enterKeyHint="send"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          error={errors.phone}
        />

        {!sandbox && (
          <SelectField
            label={S.parent.scenario}
            value={scenario}
            onChange={(e) => setScenario(e.target.value)}
          >
            {Object.entries(S.parent.scenarios).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </SelectField>
        )}

        {sandbox && (
          <Check
            label={S.parent.sandboxAck}
            checked={ack}
            onChange={(e) => setAck(e.target.checked)}
            error={errors.acknowledge}
          />
        )}

        <button type="submit" className="btn primary" disabled={busy} aria-disabled={busy}>
          {busy ? S.parent.sending : sandbox ? S.parent.sendTest : S.parent.send}
        </button>
      </form>

      {recent.data && recent.data.length > 0 && (
        <section className="stack" aria-labelledby="h-recent">
          <h3 id="h-recent">{S.parent.recent}</h3>
          <ul className="stack plain">
            {recent.data.map((r) => (
              <li key={r.id} className="row">
                <Status tone={statusTone(r.state)}>{S.status[r.state] ?? r.state}</Status>
                <span className="num">{kes(r.amount)}</span>
                {r.receiptNumber && (
                  <Link to={`/pay/receipt/${r.receiptNumber}`}>{receiptNo(r.receiptNumber)}</Link>
                )}
                {r.testReceiptNumber && <span className="mono">{testReceiptNo(r.testReceiptNumber)}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}

/** Asks for the payment's state about every 1.5 s (slowing down), and not at all while the tab is hidden. */
function useRequestPoll(id: string, phone: string, onView: (v: RequestView) => void): void {
  const cb = useRef(onView);
  cb.current = onView;
  const phoneRef = useRef(phone);
  phoneRef.current = phone;
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const tick = async () => {
      if (stop) return;
      if (document.hidden) {
        timer = setTimeout(() => void tick(), 1000);
        return;
      }
      try {
        const v = await guardian.get<RequestView>(`guardian/payments/${id}`);
        if (stop) return;
        cb.current(v);
        if (!IN_FLIGHT.has(v.state) || v.needsRetry) return;
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return;
      }
      const waited = Date.now() - started;
      timer = setTimeout(() => void tick(), waited < 20_000 ? 1500 : waited < 60_000 ? 3000 : 5000);
    };
    void tick();
    const wake = () => {
      if (!document.hidden) {
        clearTimeout(timer);
        void tick();
      }
    };
    document.addEventListener('visibilitychange', wake);
    return () => {
      stop = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [id]);
}

function Tracker({
  id,
  phone,
  onDone,
  onAgain,
}: {
  id: string;
  phone: string;
  onDone: () => void;
  onAgain: () => void;
}) {
  const announce = useAnnounce();
  const [view, setView] = useState<RequestView | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [stopped, setStopped] = useState(false);
  const [retryPhone, setRetryPhone] = useState(phone);
  const [busy, setBusy] = useState(false);
  const lastState = useRef('');
  const started = useRef(Date.now());

  const onView = useCallback(
    (v: RequestView) => {
      setView(v);
      if (v.state !== lastState.current) {
        lastState.current = v.state;
        if (!IN_FLIGHT.has(v.state)) {
          onDone();
          announce.say(titleFor(v));
        }
      }
    },
    [announce, onDone],
  );
  useRequestPoll(id, phone, onView);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  async function retry() {
    setBusy(true);
    try {
      const v = await guardian.post<RequestView>(`guardian/payments/${id}/retry`, { phone: retryPhone });
      setView(v);
      if (IN_FLIGHT.has(v.state) && !v.needsRetry) lastState.current = v.state;
    } finally {
      setBusy(false);
    }
  }

  if (!view) {
    return (
      <section className="section stack" aria-labelledby="h-track">
        <h2 id="h-track">{S.parent.progressTitle}</h2>
        <Loading label={S.parent.sendingState} />
      </section>
    );
  }

  const inFlight = IN_FLIGHT.has(view.state);
  const sandbox = view.provider === 'gateway_sandbox';
  const elapsed = Math.max(0, Math.round((now - started.current) / 1000));
  const step = view.state === 'sending' ? 0 : inFlight ? 2 : 3;

  return (
    <section className="section stack" aria-labelledby="h-track" aria-busy={inFlight}>
      <h2 id="h-track">{S.parent.progressTitle}</h2>
      <ol className="progress-steps" aria-label={S.parent.progressTitle}>
        {[S.parent.steps.sent, S.parent.steps.approve, S.parent.steps.confirm, S.parent.steps.receipt].map(
          (label, i) => (
            <li key={label} data-done={i < step} {...(i === step ? { 'aria-current': 'step' as const } : {})}>
              {label}
            </li>
          ),
        )}
      </ol>

      {view.needsRetry ? (
        <Alert tone="warn" title={S.parent.retryTitle}>
          <p>{S.parent.retry}</p>
          <TextField
            label={S.parent.phoneForPrompt}
            type="tel"
            inputMode="tel"
            value={retryPhone}
            onChange={(e) => setRetryPhone(e.target.value)}
            autoComplete={sandbox ? 'off' : 'tel'}
          />
          <button type="button" className="btn primary" disabled={busy} onClick={() => void retry()}>
            {S.parent.tryAgain}
          </button>
        </Alert>
      ) : inFlight ? (
        <Alert tone="info" title={S.parent.awaitingTitle}>
          <p>{sandbox ? S.parent.awaitingSandbox : S.parent.awaiting(kes(view.charge), view.phoneMasked)}</p>
          <p className="muted" aria-hidden="true">
            <span className="spinner" /> {S.parent.elapsed(elapsed)}
          </p>
          {stopped ? (
            <p>{S.parent.stopped}</p>
          ) : (
            <button type="button" className="btn quiet" onClick={() => setStopped(true)}>
              {S.parent.stopWaiting}
            </button>
          )}
        </Alert>
      ) : (
        <Outcome view={view} />
      )}

      {!inFlight && (
        <button type="button" className="btn" onClick={onAgain}>
          {view.state === 'recorded' || view.state === 'test_succeeded'
            ? S.parent.newPayment
            : S.parent.tryAgain}
        </button>
      )}
    </section>
  );
}

function titleFor(v: RequestView): string {
  switch (v.state) {
    case 'recorded':
      return S.parent.recordedTitle;
    case 'test_succeeded':
      return S.parent.testTitle;
    case 'cancelled':
      return S.parent.cancelledTitle;
    case 'timed_out':
      return S.parent.timedOutTitle;
    case 'needs_review':
    case 'mismatch':
      return S.parent.reviewTitle;
    default:
      return S.parent.failedTitle;
  }
}

function Outcome({ view }: { view: RequestView }) {
  const title = titleFor(view);
  if (view.state === 'recorded') {
    return (
      <Alert tone="ok" title={title}>
        <p>{S.parent.recorded(kes(view.amount))}</p>
        {view.receiptNumber && (
          <Link to={`/pay/receipt/${view.receiptNumber}`}>
            {S.parent.viewReceipt(receiptNo(view.receiptNumber))}
          </Link>
        )}
      </Alert>
    );
  }
  if (view.state === 'test_succeeded') {
    return (
      <Alert tone="ok" title={title}>
        <p>{S.parent.tested}</p>
        {view.testReceiptNumber && (
          <p className="mono">{S.parent.testReceipt(testReceiptNo(view.testReceiptNumber))}</p>
        )}
      </Alert>
    );
  }
  if (view.inReview) {
    return (
      <Alert tone="warn" title={title}>
        <p>{S.parent.review}</p>
      </Alert>
    );
  }
  return (
    <Alert tone="danger" title={title}>
      <p>{view.state === 'timed_out' ? S.parent.timedOut : S.parent.failed}</p>
      {view.resultText && <p className="muted">{view.resultText}</p>}
    </Alert>
  );
}

// ---- parent receipt and statement --------------------------------------------------------------------------------------

export function ParentReceipt({ n }: { n: string }) {
  const { path } = useLocation();
  usePageTitle(S.receipt.title(receiptNo(Number(n))), path);
  const ok = useRequireGuardian();
  const r = useResource(() => guardian.get<ReceiptView>(`guardian/receipts/${n}`), `${ok}${n}`);
  if (!ok) return null;
  return (
    <Page>
      <div className="stack">
        <div className="row no-print">
          <Link to="/pay/balance">{S.app.back}</Link>
          <button type="button" className="btn" onClick={() => window.print()}>
            {S.receipt.printReceipt}
          </button>
        </div>
        <Async resource={r}>{(v) => <ReceiptSheet view={v} />}</Async>
      </div>
    </Page>
  );
}

export function ParentStatement({ id }: { id: string }) {
  const { path } = useLocation();
  usePageTitle(S.statement.title, path);
  const ok = useRequireGuardian();
  const o = useResource(() => guardian.get<GuardianOverview>('guardian/overview'), `${ok}`);
  if (!ok) return null;
  return (
    <Page>
      <div className="stack">
        <div className="row no-print">
          <Link to="/pay/balance">{S.app.back}</Link>
          <button type="button" className="btn" onClick={() => window.print()}>
            {S.app.print}
          </button>
        </div>
        <Async resource={o}>
          {(ov) => {
            const ledger = ov.children.find((c) => String(c.student.id) === id);
            return ledger ? (
              <StatementSheet ledger={ledger} preparedOn={Date.now()} />
            ) : (
              <Alert tone="danger" title={S.app.notFoundTitle} />
            );
          }}
        </Async>
      </div>
    </Page>
  );
}
