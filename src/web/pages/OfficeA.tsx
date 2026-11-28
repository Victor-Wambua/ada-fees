import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Dashboard, ReceiptView, StudentLedger, StudentListRow } from '../../server/services/reports.ts';
import { parseAmountInput } from '../../shared/money.ts';
import { staff } from '../api.ts';
import { OfficeNav } from '../components/Frame.tsx';
import { ReceiptSheet, StatementSheet } from '../components/Sheets.tsx';
import { dateOnly, dateTime, kes, pct, receiptNo } from '../format.ts';
import { Link, navigate, useLocation, usePageTitle } from '../router.tsx';
import { useSession, type StaffUser } from '../session.ts';
import { S } from '../strings.ts';
import {
  Alert,
  Async,
  Check,
  Dialog,
  fieldErrors,
  focusFirstInvalid,
  FormError,
  H1,
  SelectField,
  Status,
  statusTone,
  Table,
  TBody,
  Td,
  TextAreaField,
  TextField,
  Th,
  THead,
  Tr,
  useAnnounce,
  useResource,
} from '../ui.tsx';

/** Every office page sits in the same frame: the menu beside (or above) the content. Signed-out visitors are sent to sign in. */
export function OfficePage({ children, title }: { children: ReactNode; title: string }) {
  const { path } = useLocation();
  usePageTitle(title, path);
  const session = useSession();
  useEffect(() => {
    if (session.checked && !session.staff) navigate(`/office/signin?next=${encodeURIComponent(path)}`, true);
  }, [session.checked, session.staff, path]);
  if (!session.staff) return null;
  return (
    <div className="page">
      <div className="shell">
        <OfficeNav />
        <main id="main" tabIndex={-1} className="stack-lg">
          {children}
        </main>
      </div>
    </div>
  );
}

export const useStaff = (): StaffUser | null => useSession().staff;

// ---- overview ----------------------------------------------------------------------------------------------------

export function Overview() {
  const d = useResource(() => staff.get<Dashboard>('dashboard'), 'dashboard');
  return (
    <OfficePage title={S.overview.title}>
      <div className="stack">
        <H1>{S.overview.title}</H1>
        <Async resource={d}>
          {(x) =>
            x.term ? (
              <p className="muted">
                {S.overview.termLine(x.term.name, dateOnly(x.term.startsOn), dateOnly(x.term.endsOn))}.{' '}
                {S.overview.asOf(dateOnly(x.asOf))}
              </p>
            ) : (
              <Alert tone="warn">{S.overview.noTerm}</Alert>
            )
          }
        </Async>
      </div>
      <Async resource={d}>
        {(x) => (
          <div className="stack-lg">
            <div className="grid-2">
              <section className="section" aria-labelledby="h-collected">
                <h2 id="h-collected" className="vh">
                  {S.overview.collectedTerm}
                </h2>
                <dl className="figures">
                  <div className="big">
                    <dt>{S.overview.outstanding}</dt>
                    <dd className="num">{kes(x.outstanding)}</dd>
                  </div>
                  <div>
                    <dt>{S.overview.collectedToday}</dt>
                    <dd className="num">{kes(x.collected.today)}</dd>
                  </div>
                  <div>
                    <dt>{S.overview.collectedWeek}</dt>
                    <dd className="num">{kes(x.collected.week)}</dd>
                  </div>
                  <div>
                    <dt>{S.overview.collectedTerm}</dt>
                    <dd className="num">{kes(x.collected.term)}</dd>
                  </div>
                  <div>
                    <dt>{S.overview.invoiced}</dt>
                    <dd className="num">{kes(x.invoiced)}</dd>
                  </div>
                  <div>
                    <dt>{S.overview.unidentified}</dt>
                    <dd className="num">{kes(x.unidentified)}</dd>
                  </div>
                  <div>
                    <dt>{S.overview.credit}</dt>
                    <dd className="num">{kes(x.creditHeld)}</dd>
                  </div>
                </dl>
              </section>

              <div className="stack-lg">
                <section className="section" aria-labelledby="h-needs">
                  <h2 id="h-needs">{S.overview.needs}</h2>
                  {x.exceptionsOpen === 0 && x.waiversPending === 0 ? (
                    <p className="muted">{S.overview.needsNone}</p>
                  ) : (
                    <ul className="stack plain">
                      {x.exceptionsOpen > 0 && (
                        <li>
                          <Link to="/office/check">{S.overview.needsExceptions(x.exceptionsOpen)}</Link>
                        </li>
                      )}
                      {x.waiversPending > 0 && (
                        <li>
                          <Link to="/office/bursaries">{S.overview.needsWaivers(x.waiversPending)}</Link>
                        </li>
                      )}
                    </ul>
                  )}
                </section>
                <section className="section stack" aria-labelledby="h-ledger">
                  <h2 id="h-ledger">{S.overview.ledger}</h2>
                  <p>
                    <Status tone={x.ledger.sound ? 'ok' : 'bad'}>
                      {x.ledger.sound ? 'Balanced' : 'Does not agree'}
                    </Status>
                  </p>
                  <p className="muted">{x.ledger.sound ? S.overview.ledgerOk : S.overview.ledgerBad}</p>
                </section>
              </div>
            </div>

            <section className="section" aria-labelledby="h-byclass">
              <h2 id="h-byclass">{S.overview.byClass}</h2>
              {x.byClass.length === 0 ? (
                <p className="muted">{S.overview.empty}</p>
              ) : (
                <Table caption={S.overview.byClassCaption}>
                  <THead>
                    <Th>{S.overview.class}</Th>
                    <Th num>{S.overview.students}</Th>
                    <Th num>{S.overview.billed}</Th>
                    <Th num>{S.overview.paid}</Th>
                    <Th num>{S.overview.owed}</Th>
                    <Th>{S.overview.share}</Th>
                  </THead>
                  <TBody>
                    {x.byClass.map((c) => (
                      <Tr key={c.classId}>
                        <Td label={S.overview.class}>
                          <Link to={`/office/students?class=${c.classId}`}>{c.className}</Link>
                        </Td>
                        <Td label={S.overview.students} num>
                          {c.students}
                        </Td>
                        <Td label={S.overview.billed} num>
                          {kes(c.invoiced)}
                        </Td>
                        <Td label={S.overview.paid} num>
                          {kes(c.paid)}
                        </Td>
                        <Td label={S.overview.owed} num>
                          {kes(c.outstanding)}
                        </Td>
                        <Td label={S.overview.share}>
                          <Bar value={pct(c.outstanding, c.invoiced)} />
                        </Td>
                      </Tr>
                    ))}
                  </TBody>
                </Table>
              )}
            </section>

            <div className="grid-2 even">
              <section className="section" aria-labelledby="h-top">
                <h2 id="h-top">{S.overview.top}</h2>
                {x.topArrears.length === 0 ? (
                  <p className="muted">{S.overview.empty}</p>
                ) : (
                  <Table caption={S.overview.topCaption}>
                    <THead>
                      <Th>{S.students.admission}</Th>
                      <Th>{S.students.name}</Th>
                      <Th>{S.overview.class}</Th>
                      <Th num>{S.overview.owed}</Th>
                    </THead>
                    <TBody>
                      {x.topArrears.map((t) => (
                        <Tr key={t.studentId}>
                          <Td label={S.students.admission}>
                            <Link to={`/office/students/${t.studentId}`} className="mono">
                              {t.admission}
                            </Link>
                          </Td>
                          <Td label={S.students.name}>{t.firstName}</Td>
                          <Td label={S.overview.class}>{t.className}</Td>
                          <Td label={S.overview.owed} num>
                            {kes(t.owed)}
                          </Td>
                        </Tr>
                      ))}
                    </TBody>
                  </Table>
                )}
              </section>

              <section className="section" aria-labelledby="h-channels">
                <h2 id="h-channels">{S.overview.channels}</h2>
                {x.channels.length === 0 ? (
                  <p className="muted">{S.payments.none}</p>
                ) : (
                  <Table caption={S.overview.channelCaption}>
                    <THead>
                      <Th>{S.overview.channel}</Th>
                      <Th num>{S.overview.count}</Th>
                      <Th num>{S.overview.amount}</Th>
                    </THead>
                    <TBody>
                      {x.channels.map((c) => (
                        <Tr key={c.channel}>
                          <Td label={S.overview.channel}>
                            {S.overview.channelNames[c.channel] ?? c.channel}
                          </Td>
                          <Td label={S.overview.count} num>
                            {c.count}
                          </Td>
                          <Td label={S.overview.amount} num>
                            {kes(c.amount)}
                          </Td>
                        </Tr>
                      ))}
                    </TBody>
                  </Table>
                )}
              </section>
            </div>

            <p className="no-print">
              <Link to="/office/reports">{S.overview.print}</Link>
            </p>
          </div>
        )}
      </Async>
    </OfficePage>
  );
}

function Bar({ value }: { value: number }) {
  return (
    <span className="bar" role="img" aria-label={`${value}%`}>
      <span style={{ width: `${value}%` }} />
    </span>
  );
}

// ---- students ----------------------------------------------------------------------------------------------------

const LIST_LIMIT = 200;

export function Students() {
  const { query } = useLocation();
  const [q, setQ] = useState('');
  const [classId, setClassId] = useState(query.get('class') ?? '');
  const [owing, setOwing] = useState(false);
  const structure = useResource(
    () => staff.get<{ classes: { id: number; name: string }[] }>('structure'),
    'structure',
  );
  const list = useResource(
    () =>
      staff.get<StudentListRow[]>(
        `students?${new URLSearchParams({ ...(q ? { q } : {}), ...(classId ? { classId } : {}), ...(owing ? { owing: '1' } : {}) })}`,
      ),
    `${q}|${classId}|${owing}`,
  );
  return (
    <OfficePage title={S.students.title}>
      <H1>{S.students.title}</H1>
      <form className="form-grid two" role="search" onSubmit={(e) => e.preventDefault()}>
        <TextField
          label={S.students.search}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoComplete="off"
          enterKeyHint="search"
        />
        <SelectField label={S.students.class} value={classId} onChange={(e) => setClassId(e.target.value)}>
          <option value="">{S.app.all}</option>
          {structure.data?.classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </SelectField>
        <Check label={S.students.owingOnly} checked={owing} onChange={(e) => setOwing(e.target.checked)} />
      </form>
      <Async resource={list}>
        {(rows) => (
          <div className="stack">
            <p className="muted" role="status">
              {S.students.count(rows.length)}
            </p>
            {rows.length === 0 ? (
              <p>{S.students.none}</p>
            ) : (
              <Table caption={S.students.caption}>
                <THead>
                  <Th>{S.students.admission}</Th>
                  <Th>{S.students.name}</Th>
                  <Th>{S.overview.class}</Th>
                  <Th num>{S.students.owes}</Th>
                  <Th num>{S.students.credit}</Th>
                </THead>
                <TBody>
                  {rows.slice(0, LIST_LIMIT).map((s) => (
                    <Tr key={s.id}>
                      <Td label={S.students.admission}>
                        <Link to={`/office/students/${s.id}`} className="mono">
                          {s.admission}
                        </Link>
                      </Td>
                      <Td label={S.students.name}>
                        {s.name}
                        {s.status === 'left' && <span className="muted"> ({S.students.left})</span>}
                      </Td>
                      <Td label={S.overview.class}>{s.className}</Td>
                      <Td label={S.students.owes} num>
                        {kes(s.owed)}
                      </Td>
                      <Td label={S.students.credit} num>
                        {s.credit > 0 ? kes(s.credit) : ''}
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            )}
            {rows.length > LIST_LIMIT && (
              <p className="muted">{`Showing the first ${LIST_LIMIT} of ${rows.length}. Search or choose a class to narrow the list.`}</p>
            )}
          </div>
        )}
      </Async>
    </OfficePage>
  );
}

export function StudentDetail({ id }: { id: string }) {
  const user = useStaff();
  const ledger = useResource(() => staff.get<StudentLedger>(`students/${id}`), id);
  return (
    <OfficePage
      title={
        ledger.data ? `${ledger.data.student.firstName} (${ledger.data.student.admission})` : S.students.title
      }
    >
      <div className="stack">
        <Link to="/office/students" className="no-print">
          {S.student.back}
        </Link>
        <Async resource={ledger}>
          {(l) => (
            <>
              <div className="stack">
                <H1>
                  {l.student.name} <span className="mono muted">({l.student.admission})</span>
                </H1>
                <p className="muted">
                  {l.student.className}
                  {l.student.boarding ? ` · ${S.student.boarder}` : ''}
                  {l.student.transport ? ` · ${S.student.transport}` : ''}
                </p>
              </div>
              <dl className="figures">
                <div className="big">
                  <dt>{S.students.owes}</dt>
                  <dd className="num">{kes(l.owed)}</dd>
                </div>
                {l.credit > 0 && (
                  <div>
                    <dt>{S.student.creditHead}</dt>
                    <dd className="num">{kes(l.credit)}</dd>
                  </div>
                )}
              </dl>
              {l.credit > 0 && <p className="muted">{S.student.creditBody}</p>}
              <section className="section" aria-labelledby="h-led">
                <h2 id="h-led">{S.student.ledgerHead}</h2>
                <Table caption={S.student.ledgerCaption}>
                  <THead>
                    <Th>{S.student.term}</Th>
                    <Th>{S.student.head}</Th>
                    <Th num>{S.student.billed}</Th>
                    <Th num>{S.student.paid}</Th>
                    <Th num>{S.student.waived}</Th>
                    <Th num>{S.student.carried}</Th>
                    <Th num>{S.student.balance}</Th>
                  </THead>
                  <TBody>
                    {l.lines.map((x) => (
                      <Tr key={x.lineId}>
                        <Td label={S.student.term}>{x.term}</Td>
                        <Td label={S.student.head}>{x.head}</Td>
                        <Td label={S.student.billed} num>
                          {kes(x.invoiced)}
                        </Td>
                        <Td label={S.student.paid} num>
                          {kes(x.paid)}
                        </Td>
                        <Td label={S.student.waived} num>
                          {kes(x.waived)}
                        </Td>
                        <Td label={S.student.carried} num>
                          {kes(x.carried)}
                        </Td>
                        <Td label={S.student.balance} num>
                          {kes(x.balance)}
                        </Td>
                      </Tr>
                    ))}
                  </TBody>
                </Table>
                <p className="no-print">
                  <Link to={`/office/statement/${l.student.id}`}>{S.student.statement}</Link>
                </p>
              </section>

              <section className="section" aria-labelledby="h-rec">
                <h2 id="h-rec">{S.student.receiptsHead}</h2>
                {l.receipts.length === 0 ? (
                  <p className="muted">{S.student.noReceipts}</p>
                ) : (
                  <Table caption={S.student.receiptsCaption}>
                    <THead>
                      <Th>{S.student.receipt}</Th>
                      <Th>{S.student.date}</Th>
                      <Th num>{S.student.total}</Th>
                      <Th num>{S.student.forChild}</Th>
                    </THead>
                    <TBody>
                      {l.receipts.map((r) => (
                        <Tr key={r.number}>
                          <Td label={S.student.receipt}>
                            <Link to={`/office/receipts/${r.number}`} className="mono">
                              {receiptNo(r.number)}
                            </Link>
                            {r.voided && <span className="muted"> ({S.student.voided})</span>}
                          </Td>
                          <Td label={S.student.date}>{dateTime(r.issuedAt)}</Td>
                          <Td label={S.student.total} num>
                            {kes(r.amount)}
                          </Td>
                          <Td label={S.student.forChild} num>
                            {kes(r.toThisChild)}
                          </Td>
                        </Tr>
                      ))}
                    </TBody>
                  </Table>
                )}
              </section>

              <section className="section" aria-labelledby="h-wv">
                <h2 id="h-wv">{S.student.waiversHead}</h2>
                {l.waivers.length === 0 ? (
                  <p className="muted">{S.student.noWaivers}</p>
                ) : (
                  <Table caption={S.student.waiversHead}>
                    <THead>
                      <Th>{S.waivers.what}</Th>
                      <Th num>{S.waivers.amount}</Th>
                      <Th>{S.waivers.reason}</Th>
                      <Th>{S.waivers.status}</Th>
                    </THead>
                    <TBody>
                      {l.waivers.map((w) => (
                        <Tr key={w.id}>
                          <Td label={S.waivers.what}>
                            {S.student.kinds[w.kind]}: {w.term}, {w.head}
                          </Td>
                          <Td label={S.waivers.amount} num>
                            {kes(w.amount)}
                          </Td>
                          <Td label={S.waivers.reason}>{w.reason}</Td>
                          <Td label={S.waivers.status}>
                            <Status tone={statusTone(w.status)}>{S.status[w.status]}</Status>
                            {w.decider && <span className="muted small"> {w.decider}</span>}
                          </Td>
                        </Tr>
                      ))}
                    </TBody>
                  </Table>
                )}
              </section>

              {user?.role === 'bursar' && <WaiverRequest ledger={l} onSent={ledger.reload} />}
              {user?.role === 'approver' && <PrivacyTools ledger={l} onDone={ledger.reload} />}
              {user?.role === 'bursar' && l.student.status === 'active' && (
                <LeftTool id={l.student.id} onDone={ledger.reload} />
              )}
            </>
          )}
        </Async>
      </div>
    </OfficePage>
  );
}

function WaiverRequest({ ledger, onSent }: { ledger: StudentLedger; onSent: () => void }) {
  const announce = useAnnounce();
  const open = ledger.lines.filter((l) => l.termStatus === 'open' && l.balance > 0);
  const [kind, setKind] = useState('bursary');
  const [line, setLine] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLFormElement>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next: Record<string, string> = {};
    const chosen = line || String(open[0]?.lineId ?? '');
    const n = parseAmountInput(amount);
    if (!chosen) next.line = S.student.nothingToWaive;
    if (n === null) next.amount = S.parent.amountRequired;
    if (reason.trim().length < 5) next.reason = S.student.reasonHint;
    setErrors(next);
    setForm('');
    setDone(false);
    if (Object.keys(next).length > 0) {
      focusFirstInvalid(ref.current);
      announce.alert(S.errors.fixFields);
      return;
    }
    setBusy(true);
    try {
      await staff.post('waivers', { invoiceLineId: Number(chosen), kind, amount: n, reason });
      setDone(true);
      setAmount('');
      setReason('');
      announce.say(S.student.sent);
      onSent();
    } catch (err) {
      const f = fieldErrors(err);
      setErrors(f.fields);
      setForm(f.form);
      focusFirstInvalid(ref.current);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="section stack no-print" aria-labelledby="h-req">
      <h2 id="h-req">{S.student.requestHead}</h2>
      <p className="muted">{S.student.requestBody}</p>
      {open.length === 0 ? (
        <p>{S.student.nothingToWaive}</p>
      ) : (
        <form ref={ref} className="stack" onSubmit={(e) => void submit(e)} noValidate>
          <FormError message={form} />
          {done && <Alert tone="ok">{S.student.sent}</Alert>}
          <div className="form-grid two">
            <SelectField label={S.student.kind} value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="bursary">{S.student.kinds.bursary}</option>
              <option value="waiver">{S.student.kinds.waiver}</option>
            </SelectField>
            <SelectField
              label={S.student.line}
              value={line || String(open[0]?.lineId ?? '')}
              onChange={(e) => setLine(e.target.value)}
              error={errors.line}
            >
              {open.map((l) => (
                <option key={l.lineId} value={l.lineId}>
                  {l.term}, {l.head} ({kes(l.balance)})
                </option>
              ))}
            </SelectField>
            <TextField
              label={S.student.amount}
              inputMode="numeric"
              autoComplete="off"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              error={errors.amount}
            />
          </div>
          <TextAreaField
            label={S.student.reason}
            hint={S.student.reasonHint}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            error={errors.reason}
            maxLength={200}
            rows={3}
            className="plain-text"
          />
          <button type="submit" className="btn primary" disabled={busy} aria-disabled={busy}>
            {S.student.submit}
          </button>
        </form>
      )}
    </section>
  );
}

function LeftTool({ id, onDone }: { id: number; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="section stack no-print" aria-labelledby="h-left">
      <h2 id="h-left">{S.student.markLeft}</h2>
      <p className="muted prose">{S.student.markLeftBody}</p>
      <div>
        <button type="button" className="btn quiet" onClick={() => setOpen(true)}>
          {S.student.markLeft}
        </button>
      </div>
      <Dialog open={open} onClose={() => setOpen(false)} title={S.student.markLeft}>
        <p>{S.student.markLeftBody}</p>
        <div className="dialog-actions">
          <button type="button" className="btn quiet" onClick={() => setOpen(false)}>
            {S.app.cancel}
          </button>
          <button
            type="button"
            className="btn primary"
            onClick={() =>
              void staff.post(`students/${id}/left`).then(() => {
                setOpen(false);
                onDone();
              })
            }
          >
            {S.student.markLeft}
          </button>
        </div>
      </Dialog>
    </section>
  );
}

function PrivacyTools({ ledger, onDone }: { ledger: StudentLedger; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const gone = ledger.student.anonymised;
  const canAnonymise = ledger.student.status === 'left' && !gone;
  async function download() {
    const data = await staff.get(`students/${ledger.student.id}/export`);
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `student-${ledger.student.admission}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  return (
    <section className="section stack no-print" aria-labelledby="h-priv">
      <h2 id="h-priv">{S.student.privacyHead}</h2>
      <div className="row">
        <button type="button" className="btn quiet" onClick={() => void download()}>
          {S.student.export}
        </button>
        {canAnonymise && (
          <button type="button" className="btn quiet" onClick={() => setOpen(true)}>
            {S.student.anonymise}
          </button>
        )}
        {gone && <span className="muted">{S.student.gone}</span>}
      </div>
      <p className="muted prose">{S.student.anonymiseBody}</p>
      <Dialog open={open} onClose={() => setOpen(false)} title={S.student.anonymiseConfirm}>
        <p>{S.student.anonymiseBody}</p>
        {error && <p className="error">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn quiet" onClick={() => setOpen(false)}>
            {S.app.cancel}
          </button>
          <button
            type="button"
            className="btn danger"
            onClick={() =>
              void staff.post(`students/${ledger.student.id}/anonymise`).then(
                () => {
                  setOpen(false);
                  onDone();
                },
                (e: Error) => setError(e.message),
              )
            }
          >
            {S.student.anonymiseDo}
          </button>
        </div>
      </Dialog>
    </section>
  );
}

// ---- payments and receipts -----------------------------------------------------------------------------------------

interface PaymentRow {
  id: number;
  receiptNumber: number | null;
  amount: number;
  channel: string;
  provider: string;
  mpesaReceipt: string;
  receivedAt: number;
  voided: boolean;
  status: string;
  admissions: string[];
}

export function Payments() {
  const list = useResource(() => staff.get<PaymentRow[]>('payments'), 'payments');
  return (
    <OfficePage title={S.payments.title}>
      <div className="stack">
        <H1>{S.payments.title}</H1>
        <p className="muted prose">{S.payments.lede}</p>
      </div>
      <Async resource={list}>
        {(rows) =>
          rows.length === 0 ? (
            <p>{S.payments.none}</p>
          ) : (
            <Table caption={S.payments.caption}>
              <THead>
                <Th>{S.payments.date}</Th>
                <Th num>{S.payments.amount}</Th>
                <Th>{S.payments.channel}</Th>
                <Th>{S.payments.mpesa}</Th>
                <Th>{S.payments.receipt}</Th>
                <Th>{S.payments.children}</Th>
                <Th>{S.payments.status}</Th>
              </THead>
              <TBody>
                {rows.map((p) => (
                  <Tr key={p.id}>
                    <Td label={S.payments.date}>{dateTime(p.receivedAt)}</Td>
                    <Td label={S.payments.amount} num>
                      {kes(p.amount)}
                    </Td>
                    <Td label={S.payments.channel}>
                      {S.overview.channelNames[p.channel] ?? p.channel}
                      {p.provider === 'simulator' && (
                        <span className="muted small"> ({S.payments.simulated})</span>
                      )}
                    </Td>
                    <Td label={S.payments.mpesa}>
                      <span className="mono">{p.mpesaReceipt}</span>
                    </Td>
                    <Td label={S.payments.receipt}>
                      {p.receiptNumber ? (
                        <Link to={`/office/receipts/${p.receiptNumber}`} className="mono">
                          {receiptNo(p.receiptNumber)}
                        </Link>
                      ) : (
                        ''
                      )}
                    </Td>
                    <Td label={S.payments.children}>
                      <span className="mono">{p.admissions.join(', ')}</span>
                    </Td>
                    <Td label={S.payments.status}>
                      {p.voided ? (
                        <Status tone="bad">{S.payments.voided}</Status>
                      ) : p.status === 'unidentified' ? (
                        <Link to="/office/check">
                          <Status tone="warn">{S.payments.unidentified}</Status>
                        </Link>
                      ) : (
                        <Status tone="ok">{S.payments.applied}</Status>
                      )}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          )
        }
      </Async>
    </OfficePage>
  );
}

export function ReceiptPage({ n }: { n: string }) {
  const user = useStaff();
  const r = useResource(() => staff.get<ReceiptView>(`receipts/${n}`), n);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const announce = useAnnounce();

  async function doVoid(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await staff.post(`receipts/${n}/void`, { reason });
      setOpen(false);
      setReason('');
      announce.say(S.receipt.voidDone);
      r.reload();
    } catch (err) {
      setError(fieldErrors(err).form || fieldErrors(err).fields.reason || S.errors.generic);
    }
  }

  return (
    <OfficePage title={S.receipt.title(receiptNo(Number(n)))}>
      <div className="stack">
        <div className="row no-print">
          <Link to="/office/payments">{S.nav.payments}</Link>
          <button type="button" className="btn" onClick={() => window.print()}>
            {S.receipt.printReceipt}
          </button>
          {user?.role === 'approver' && r.data && !r.data.voided && (
            <button type="button" className="btn danger" onClick={() => setOpen(true)}>
              {S.receipt.void}
            </button>
          )}
        </div>
        <Async resource={r}>{(v) => <ReceiptSheet view={v} />}</Async>
      </div>
      <Dialog open={open} onClose={() => setOpen(false)} title={S.receipt.voidHead}>
        <form className="stack" onSubmit={(e) => void doVoid(e)}>
          <p>{S.receipt.voidBody}</p>
          <TextField
            label={S.receipt.voidReasonLabel}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={200}
            error={error}
            autoComplete="off"
          />
          <div className="dialog-actions">
            <button type="button" className="btn quiet" onClick={() => setOpen(false)}>
              {S.app.cancel}
            </button>
            <button type="submit" className="btn danger">
              {S.receipt.voidDo}
            </button>
          </div>
        </form>
      </Dialog>
    </OfficePage>
  );
}

export function StatementPage({ id }: { id: string }) {
  const l = useResource(() => staff.get<StudentLedger>(`students/${id}`), id);
  return (
    <OfficePage title={S.statement.title}>
      <div className="stack">
        <div className="row no-print">
          <Link to={`/office/students/${id}`}>{S.app.back}</Link>
          <button type="button" className="btn" onClick={() => window.print()}>
            {S.app.print}
          </button>
        </div>
        <Async resource={l}>{(x) => <StatementSheet ledger={x} preparedOn={Date.now()} />}</Async>
      </div>
    </OfficePage>
  );
}
