import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { InvoiceResult } from '../../server/services/invoicing.ts';
import type { ClassBalanceReport, Dashboard, Structure } from '../../server/services/reports.ts';
import type { ClosingSummary } from '../../server/services/terms.ts';
import { parseAmountInput } from '../../shared/money.ts';
import { downloadCsv, staff } from '../api.ts';
import { dateOnly, dateTime, kes } from '../format.ts';
import { Link } from '../router.tsx';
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
import { OfficePage, useStaff } from './OfficeA.tsx';

// ---- terms ----------------------------------------------------------------------------------------------------------

export function Terms() {
  const user = useStaff();
  const announce = useAnnounce();
  const structure = useResource(() => staff.get<Structure>('structure'), 'structure');
  const dash = useResource(() => staff.get<Dashboard>('dashboard'), 'dashboard');
  const [invoiceResult, setInvoiceResult] = useState<InvoiceResult | null>(null);
  const [summary, setSummary] = useState<ClosingSummary | null>(null);
  const [closeOpen, setCloseOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const summaryRef = useRef<HTMLHeadingElement>(null);

  // The closing dialog hands focus back to the button that opened it; once it has, move focus to the new summary.
  useEffect(() => {
    if (!summary) return;
    const t = setTimeout(() => summaryRef.current?.focus(), 80);
    return () => clearTimeout(t);
  }, [summary]);

  const open = structure.data?.terms.find((t) => t.status === 'open');
  const next = open ? structure.data?.terms.find((t) => t.seq > open.seq) : undefined;

  async function invoice() {
    if (!open) return;
    setBusy(true);
    setError('');
    try {
      const r = await staff.post<InvoiceResult>(`terms/${open.id}/invoice`);
      setInvoiceResult(r);
      announce.say(
        r.linesCreated === 0
          ? S.terms.invoiceNothing
          : S.terms.invoiceDone(r.linesCreated, kes(r.amountInvoiced)),
      );
      dash.reload();
    } catch (e) {
      setError(fieldErrors(e).form || S.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  async function close() {
    if (!open) return;
    setBusy(true);
    setError('');
    try {
      const r = await staff.post<ClosingSummary>(`terms/${open.id}/close`);
      setSummary(r);
      setCloseOpen(false);
      announce.say(S.terms.summaryOf(r.termName));
      structure.reload();
      dash.reload();
    } catch (e) {
      setError(fieldErrors(e).form || S.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  return (
    <OfficePage title={S.terms.title}>
      <div className="stack">
        <H1>{S.terms.title}</H1>
        <p className="muted prose">{S.terms.lede}</p>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      <Async resource={structure}>
        {(st) => (
          <>
            <Table caption={S.terms.caption}>
              <THead>
                <Th>{S.terms.name}</Th>
                <Th>{S.terms.dates}</Th>
                <Th>{S.terms.status}</Th>
                <Th>{S.terms.summary}</Th>
              </THead>
              <TBody>
                {st.terms.map((t) => (
                  <Tr key={t.id}>
                    <Td label={S.terms.name}>{t.name}</Td>
                    <Td label={S.terms.dates}>
                      {dateOnly(t.starts_on)} to {dateOnly(t.ends_on)}
                    </Td>
                    <Td label={S.terms.status}>
                      <Status tone={t.status === 'open' ? 'ok' : t.status === 'closed' ? 'idle' : 'warn'}>
                        {S.terms.statuses[t.status]}
                      </Status>
                    </Td>
                    <Td label={S.terms.summary}>
                      {t.status === 'closed' ? <ClosedSummaryLink termId={t.id} /> : ''}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>

            {open && (
              <div className="grid-2 even">
                <section className="section stack" aria-labelledby="h-inv">
                  <h2 id="h-inv">{S.terms.invoice}</h2>
                  <p className="muted prose">{S.terms.invoiceBody}</p>
                  {user?.role === 'bursar' ? (
                    <div>
                      <button
                        type="button"
                        className="btn primary"
                        disabled={busy}
                        aria-disabled={busy}
                        onClick={() => void invoice()}
                      >
                        {S.terms.invoice}
                      </button>
                    </div>
                  ) : (
                    <p className="muted">{S.setup.readOnly}</p>
                  )}
                  {invoiceResult && (
                    <Alert tone={invoiceResult.classesWithoutStructure.length > 0 ? 'warn' : 'ok'}>
                      <p>
                        {invoiceResult.linesCreated === 0
                          ? S.terms.invoiceNothing
                          : S.terms.invoiceDone(
                              invoiceResult.linesCreated,
                              kes(invoiceResult.amountInvoiced),
                            )}
                      </p>
                      {invoiceResult.creditApplied > 0 && (
                        <p>{S.terms.credit(kes(invoiceResult.creditApplied))}</p>
                      )}
                      {invoiceResult.classesWithoutStructure.length > 0 && (
                        <p>{S.terms.invoiceMissing(invoiceResult.classesWithoutStructure.join(', '))}</p>
                      )}
                    </Alert>
                  )}
                </section>
                <section className="section stack" aria-labelledby="h-close">
                  <h2 id="h-close">{S.terms.close}</h2>
                  <p className="muted prose">{S.terms.closeBody(open.name, next?.name ?? '…')}</p>
                  {!next && <Alert tone="warn">{S.terms.closeNeedNext}</Alert>}
                  {user?.role === 'approver' ? (
                    <div>
                      <button
                        type="button"
                        className="btn danger"
                        disabled={!next}
                        aria-disabled={!next}
                        onClick={() => setCloseOpen(true)}
                      >
                        {S.terms.close}
                      </button>
                    </div>
                  ) : (
                    <p className="muted">{S.terms.onlyOpen} Only an approver closes a term.</p>
                  )}
                </section>
              </div>
            )}

            {summary && <SummaryView summary={summary} headingRef={summaryRef} />}
            {user?.role === 'bursar' && <AddTerm onAdded={() => structure.reload()} />}

            <Dialog
              open={closeOpen}
              onClose={() => setCloseOpen(false)}
              title={open ? S.terms.closeTitle(open.name) : ''}
            >
              {open && (
                <div className="stack">
                  <p>{S.terms.closeBody(open.name, next?.name ?? '…')}</p>
                  {dash.data && <p>{S.terms.closeOwed(kes(dash.data.outstanding))}</p>}
                  {error && <p className="error">{error}</p>}
                  <div className="dialog-actions">
                    <button type="button" className="btn quiet" onClick={() => setCloseOpen(false)}>
                      {S.app.cancel}
                    </button>
                    <button
                      type="button"
                      className="btn danger"
                      disabled={busy}
                      aria-disabled={busy}
                      onClick={() => void close()}
                    >
                      {S.terms.closeDo}
                    </button>
                  </div>
                </div>
              )}
            </Dialog>
          </>
        )}
      </Async>
    </OfficePage>
  );
}

function ClosedSummaryLink({ termId }: { termId: number }) {
  const [open, setOpen] = useState(false);
  const r = useResource(
    () => (open ? staff.get<ClosingSummary>(`terms/${termId}/summary`) : Promise.resolve(null)),
    String(open),
  );
  return (
    <>
      <button type="button" className="btn link" onClick={() => setOpen(true)}>
        {S.terms.summary}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={S.terms.summary}>
        {r.data ? <SummaryBody summary={r.data} /> : <p className="muted">{S.app.loading}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            {S.app.close}
          </button>
        </div>
      </Dialog>
    </>
  );
}

function SummaryView({
  summary,
  headingRef,
}: {
  summary: ClosingSummary;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
}) {
  return (
    <section className="section stack" aria-labelledby="h-sum">
      <h2 id="h-sum" ref={headingRef} tabIndex={-1}>
        {S.terms.summaryOf(summary.termName)}
      </h2>
      <SummaryBody summary={summary} />
    </section>
  );
}

function SummaryBody({ summary }: { summary: ClosingSummary }) {
  return (
    <div className="stack">
      <p className="muted">
        {dateTime(summary.closedAt)}. {summary.nextTermName} is now open.
      </p>
      <dl className="figures">
        <div>
          <dt>{S.terms.billed}</dt>
          <dd className="num">{kes(summary.totals.invoiced)}</dd>
        </div>
        <div>
          <dt>{S.terms.broughtForward}</dt>
          <dd className="num">{kes(summary.totals.broughtForward)}</dd>
        </div>
        <div>
          <dt>{S.terms.paid}</dt>
          <dd className="num">{kes(summary.totals.paid)}</dd>
        </div>
        <div>
          <dt>{S.terms.waived}</dt>
          <dd className="num">{kes(summary.totals.waived)}</dd>
        </div>
        <div className="big">
          <dt>{S.terms.carried}</dt>
          <dd className="num">{kes(summary.totals.carriedForward)}</dd>
        </div>
        <div>
          <dt>{S.terms.studentsCarried}</dt>
          <dd className="num">{summary.studentsCarried}</dd>
        </div>
        <div>
          <dt>{S.terms.creditHeld}</dt>
          <dd className="num">{kes(summary.creditHeld)}</dd>
        </div>
        <div>
          <dt>{S.terms.open}</dt>
          <dd className="num">{summary.openExceptions}</dd>
        </div>
      </dl>
      <Table caption={S.terms.byClass}>
        <THead>
          <Th>{S.overview.class}</Th>
          <Th num>{S.terms.billed}</Th>
          <Th num>{S.terms.paid}</Th>
          <Th num>{S.terms.carried}</Th>
        </THead>
        <TBody>
          {summary.byClass.map((c) => (
            <Tr key={c.className}>
              <Td label={S.overview.class}>{c.className}</Td>
              <Td label={S.terms.billed} num>
                {kes(c.invoiced)}
              </Td>
              <Td label={S.terms.paid} num>
                {kes(c.paid)}
              </Td>
              <Td label={S.terms.carried} num>
                {kes(c.carriedForward)}
              </Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </div>
  );
}

function AddTerm({ onAdded }: { onAdded: () => void }) {
  const announce = useAnnounce();
  const [name, setName] = useState('');
  const [startsOn, setStartsOn] = useState('');
  const [endsOn, setEndsOn] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState('');
  const ref = useRef<HTMLFormElement>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setForm('');
    try {
      await staff.post('terms', { name, startsOn, endsOn });
      setErrors({});
      setName('');
      setStartsOn('');
      setEndsOn('');
      announce.say(S.terms.added);
      onAdded();
    } catch (err) {
      const f = fieldErrors(err);
      setErrors(f.fields);
      setForm(f.form);
      focusFirstInvalid(ref.current);
    }
  }
  return (
    <section className="section stack" aria-labelledby="h-addterm">
      <h2 id="h-addterm">{S.terms.addHead}</h2>
      <form ref={ref} className="stack" onSubmit={(e) => void submit(e)} noValidate>
        <FormError message={form} />
        <div className="form-grid two">
          <TextField
            label={S.terms.termName}
            value={name}
            onChange={(e) => setName(e.target.value)}
            error={errors.name}
            autoComplete="off"
          />
          <TextField
            label={S.terms.starts}
            type="date"
            value={startsOn}
            onChange={(e) => setStartsOn(e.target.value)}
            error={errors.startsOn}
          />
          <TextField
            label={S.terms.ends}
            type="date"
            value={endsOn}
            onChange={(e) => setEndsOn(e.target.value)}
            error={errors.endsOn}
          />
        </div>
        <div>
          <button type="submit" className="btn">
            {S.terms.addDo}
          </button>
        </div>
      </form>
    </section>
  );
}

// ---- set up -------------------------------------------------------------------------------------------------------------------

export function Setup() {
  const user = useStaff();
  const structure = useResource(() => staff.get<Structure>('structure'), 'structure');
  const canEdit = user?.role === 'bursar';
  return (
    <OfficePage title={S.setup.title}>
      <div className="stack">
        <H1>{S.setup.title}</H1>
        <p className="muted prose">{S.setup.lede}</p>
        {!canEdit && <Alert tone="info">{S.setup.readOnly}</Alert>}
      </div>
      <Async resource={structure}>
        {(st) => (
          <>
            <Heads st={st} canEdit={canEdit} onChanged={structure.reload} />
            <Fees st={st} canEdit={canEdit} onChanged={structure.reload} />
            {canEdit && <AddStudent st={st} />}
            {canEdit && <AddClass onAdded={structure.reload} />}
          </>
        )}
      </Async>
    </OfficePage>
  );
}

function Heads({ st, canEdit, onChanged }: { st: Structure; canEdit: boolean; onChanged: () => void }) {
  const announce = useAnnounce();
  const [values, setValues] = useState<Record<number, string>>({});
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [priority, setPriority] = useState('6');
  const [applies, setApplies] = useState('all');
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const addRef = useRef<HTMLFormElement>(null);

  async function save(id: number) {
    try {
      await staff.put(`fee-heads/${id}/priority`, { priority: Number(values[id]) });
      setErrors({ ...errors, [id]: '' });
      announce.say(S.setup.saved);
      onChanged();
    } catch (e) {
      setErrors({ ...errors, [id]: fieldErrors(e).fields.priority ?? fieldErrors(e).form });
    }
  }
  async function add(e: FormEvent) {
    e.preventDefault();
    try {
      await staff.post('fee-heads', { code, name, priority: Number(priority), appliesTo: applies });
      setFieldErr({});
      setCode('');
      setName('');
      announce.say(S.setup.saved);
      onChanged();
    } catch (err) {
      setFieldErr(fieldErrors(err).fields);
      focusFirstInvalid(addRef.current);
    }
  }
  return (
    <section className="section stack" aria-labelledby="h-heads">
      <h2 id="h-heads">{S.setup.headsHead}</h2>
      <p className="muted prose">{S.setup.headsBody}</p>
      <Table caption={S.setup.headsCaption}>
        <THead>
          <Th>{S.setup.code}</Th>
          <Th>{S.setup.name}</Th>
          <Th>{S.setup.appliesTo}</Th>
          <Th>{S.setup.priority}</Th>
        </THead>
        <TBody>
          {st.heads.map((h) => (
            <Tr key={h.id}>
              <Td label={S.setup.code}>
                <span className="mono">{h.code}</span>
              </Td>
              <Td label={S.setup.name}>{h.name}</Td>
              <Td label={S.setup.appliesTo}>{S.setup.applies[h.applies_to]}</Td>
              <Td label={S.setup.priority}>
                {h.system || !canEdit ? (
                  h.system ? (
                    <span className="muted">system</span>
                  ) : (
                    h.priority
                  )
                ) : (
                  <span className="row">
                    <TextField
                      label={`${S.setup.priority}: ${h.name}`}
                      inputMode="numeric"
                      autoComplete="off"
                      value={values[h.id] ?? String(h.priority)}
                      onChange={(e) => setValues({ ...values, [h.id]: e.target.value })}
                      error={errors[h.id]}
                    />
                    <button type="button" className="btn quiet" onClick={() => void save(h.id)}>
                      {S.setup.save}
                    </button>
                  </span>
                )}
              </Td>
            </Tr>
          ))}
        </TBody>
      </Table>
      {canEdit && (
        <form ref={addRef} className="stack" onSubmit={(e) => void add(e)} noValidate>
          <h3>{S.setup.addHead}</h3>
          <div className="form-grid two">
            <TextField
              label={S.setup.code}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              error={fieldErr.code}
              autoComplete="off"
              autoCapitalize="characters"
            />
            <TextField
              label={S.setup.name}
              value={name}
              onChange={(e) => setName(e.target.value)}
              error={fieldErr.name}
              autoComplete="off"
            />
            <TextField
              label={S.setup.priority}
              hint={S.setup.priorityHint}
              inputMode="numeric"
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
              error={fieldErr.priority}
              autoComplete="off"
            />
            <SelectField
              label={S.setup.appliesTo}
              value={applies}
              onChange={(e) => setApplies(e.target.value)}
              error={fieldErr.appliesTo}
            >
              {Object.entries(S.setup.applies).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </SelectField>
          </div>
          <div>
            <button type="submit" className="btn">
              {S.setup.addDo}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

function Fees({ st, canEdit, onChanged }: { st: Structure; canEdit: boolean; onChanged: () => void }) {
  const announce = useAnnounce();
  const editable = st.terms.filter((t) => t.status !== 'closed');
  const [termId, setTermId] = useState<number>(editable[0]?.id ?? 0);
  const [cells, setCells] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const heads = st.heads.filter((h) => !h.system);
  const key = (c: number, h: number) => `${c}:${h}`;
  const current = (c: number, h: number) =>
    st.fees.find((f) => f.term_id === termId && f.class_id === c && f.fee_head_id === h)?.amount;

  useEffect(() => {
    setCells({});
    setErrors({});
  }, [termId]);

  async function saveRow(classId: number) {
    const next = { ...errors };
    let saved = 0;
    for (const h of heads) {
      const k = key(classId, h.id);
      if (cells[k] === undefined || cells[k] === String(current(classId, h.id) ?? '')) continue;
      const amount = parseAmountInput(cells[k] as string);
      if (cells[k] === '') continue;
      if (amount === null) {
        next[k] = S.parent.amountRequired;
        continue;
      }
      try {
        await staff.put('fees', { termId, classId, feeHeadId: h.id, amount });
        next[k] = '';
        saved += 1;
      } catch (e) {
        next[k] = fieldErrors(e).fields.amount ?? fieldErrors(e).form;
      }
    }
    setErrors(next);
    if (saved > 0) {
      announce.say(S.setup.saved);
      onChanged();
    }
  }

  return (
    <section className="section stack" aria-labelledby="h-fees">
      <h2 id="h-fees">{S.setup.feesHead}</h2>
      <p className="muted prose">{S.setup.feesBody}</p>
      {editable.length === 0 ? (
        <p className="muted">{S.terms.noSummary}</p>
      ) : (
        <>
          <SelectField
            label={S.setup.term}
            value={String(termId)}
            onChange={(e) => setTermId(Number(e.target.value))}
          >
            {editable.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </SelectField>
          <div className="stack">
            {st.classes.map((c) => (
              <fieldset key={c.id}>
                <legend>{c.name}</legend>
                <div className="form-grid two">
                  {heads.map((h) => (
                    <TextField
                      key={h.id}
                      label={S.setup.feeFor(c.name, h.name)}
                      inputMode="numeric"
                      autoComplete="off"
                      disabled={!canEdit}
                      value={cells[key(c.id, h.id)] ?? String(current(c.id, h.id) ?? '')}
                      onChange={(e) => setCells({ ...cells, [key(c.id, h.id)]: e.target.value })}
                      error={errors[key(c.id, h.id)]}
                    />
                  ))}
                </div>
                {canEdit && (
                  <p>
                    <button type="button" className="btn quiet" onClick={() => void saveRow(c.id)}>
                      {S.setup.save}
                    </button>
                  </p>
                )}
              </fieldset>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function AddStudent({ st }: { st: Structure }) {
  const announce = useAnnounce();
  const [v, setV] = useState({
    admission: '',
    firstName: '',
    lastName: '',
    classId: String(st.classes[0]?.id ?? ''),
    gname: '',
    gphone: '',
  });
  const [boarding, setBoarding] = useState(false);
  const [transport, setTransport] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState('');
  const [flash, setFlash] = useState('');
  const ref = useRef<HTMLFormElement>(null);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) =>
    setV({ ...v, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setForm('');
    setFlash('');
    const wantsGuardian = v.gname.trim() !== '' || v.gphone.trim() !== '';
    try {
      const r = await staff.post<{ id: number }>('students', {
        admission: v.admission,
        firstName: v.firstName,
        lastName: v.lastName,
        classId: Number(v.classId),
        boarding,
        transport,
      });
      if (wantsGuardian) {
        try {
          await staff.post('guardians', { name: v.gname, phone: v.gphone, studentIds: [r.id] });
        } catch (ge) {
          const g = fieldErrors(ge);
          setErrors({
            ...(g.fields.name ? { gname: g.fields.name } : {}),
            ...(g.fields.phone ? { gphone: g.fields.phone } : {}),
          });
          setForm(`${S.setup.studentAdded(v.admission)} ${g.form}`);
          focusFirstInvalid(ref.current);
          return;
        }
      }
      setErrors({});
      setFlash(S.setup.studentAdded(v.admission.toUpperCase()));
      announce.say(S.setup.studentAdded(v.admission.toUpperCase()));
      setV({ ...v, admission: '', firstName: '', lastName: '', gname: '', gphone: '' });
    } catch (err) {
      const f = fieldErrors(err);
      setErrors(f.fields);
      setForm(f.form);
      focusFirstInvalid(ref.current);
    }
  }
  return (
    <section className="section stack" aria-labelledby="h-addstu">
      <h2 id="h-addstu">{S.setup.studentsHead}</h2>
      <p className="muted prose">{S.setup.studentsBody}</p>
      <form ref={ref} className="stack" onSubmit={(e) => void submit(e)} noValidate>
        <FormError message={form} />
        {flash && <Alert tone="ok">{flash}</Alert>}
        <div className="form-grid two">
          <TextField
            label={S.setup.admission}
            value={v.admission}
            onChange={set('admission')}
            error={errors.admission}
            autoComplete="off"
            autoCapitalize="characters"
          />
          <SelectField label={S.setup.classLabel} value={v.classId} onChange={set('classId')}>
            {st.classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectField>
          <TextField
            label={S.setup.firstName}
            value={v.firstName}
            onChange={set('firstName')}
            error={errors.firstName}
            autoComplete="off"
          />
          <TextField
            label={S.setup.lastName}
            value={v.lastName}
            onChange={set('lastName')}
            error={errors.lastName}
            autoComplete="off"
          />
        </div>
        <div className="row">
          <Check
            label={S.setup.boarding}
            checked={boarding}
            onChange={(e) => setBoarding(e.target.checked)}
          />
          <Check
            label={S.setup.transport}
            checked={transport}
            onChange={(e) => setTransport(e.target.checked)}
          />
        </div>
        <fieldset>
          <legend>{S.setup.guardianName}</legend>
          <p className="hint">
            {S.setup.guardianOptional} {S.setup.guardianHint}
          </p>
          <div className="form-grid two">
            <TextField
              label={S.setup.guardianName}
              optional
              value={v.gname}
              onChange={set('gname')}
              error={errors.gname}
              autoComplete="off"
            />
            <TextField
              label={S.setup.guardianPhone}
              optional
              type="tel"
              inputMode="tel"
              value={v.gphone}
              onChange={set('gphone')}
              error={errors.gphone}
              autoComplete="off"
            />
          </div>
        </fieldset>
        <div>
          <button type="submit" className="btn">
            {S.setup.addStudent}
          </button>
        </div>
      </form>
    </section>
  );
}

function AddClass({ onAdded }: { onAdded: () => void }) {
  const announce = useAnnounce();
  const [name, setName] = useState('');
  const [level, setLevel] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const ref = useRef<HTMLFormElement>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await staff.post('classes', { name, level: Number(level) });
      setErrors({});
      setName('');
      setLevel('');
      announce.say(S.setup.classAdded);
      onAdded();
    } catch (err) {
      setErrors(fieldErrors(err).fields);
      focusFirstInvalid(ref.current);
    }
  }
  return (
    <section className="section stack" aria-labelledby="h-addcls">
      <h2 id="h-addcls">{S.setup.classesHead}</h2>
      <form ref={ref} className="stack" onSubmit={(e) => void submit(e)} noValidate>
        <div className="form-grid two">
          <TextField
            label={S.setup.className}
            value={name}
            onChange={(e) => setName(e.target.value)}
            error={errors.name}
            autoComplete="off"
          />
          <TextField
            label={S.setup.classLevel}
            inputMode="numeric"
            value={level}
            onChange={(e) => setLevel(e.target.value)}
            error={errors.level}
            autoComplete="off"
          />
        </div>
        <div>
          <button type="submit" className="btn">
            {S.setup.addClass}
          </button>
        </div>
      </form>
    </section>
  );
}

// ---- reports -------------------------------------------------------------------------------------------------------------------

export function Reports() {
  const structure = useResource(() => staff.get<Structure>('structure'), 'structure');
  const [classId, setClassId] = useState('');
  const [termId, setTermId] = useState('');
  const effectiveClass =
    classId ||
    String(
      structure.data?.classes.find((c) => c.name === 'Form 3')?.id ?? structure.data?.classes[0]?.id ?? '',
    );
  const effectiveTerm = termId || String(structure.data?.terms.find((t) => t.status === 'open')?.id ?? '');
  const report = useResource(
    () =>
      effectiveClass && effectiveTerm
        ? staff.get<ClassBalanceReport>(`reports/class/${effectiveClass}?term=${effectiveTerm}`)
        : Promise.resolve(null),
    `${effectiveClass}|${effectiveTerm}`,
  );
  return (
    <OfficePage title={S.reports.title}>
      <div className="stack no-print">
        <H1>{S.reports.title}</H1>
        <p className="muted prose">{S.reports.lede}</p>
      </div>
      <Async resource={structure}>
        {(st) => (
          <form className="form-grid two no-print" onSubmit={(e) => e.preventDefault()}>
            <SelectField
              label={S.reports.class}
              value={effectiveClass}
              onChange={(e) => setClassId(e.target.value)}
            >
              {st.classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label={S.reports.term}
              value={effectiveTerm}
              onChange={(e) => setTermId(e.target.value)}
            >
              {st.terms
                .filter((t) => t.status !== 'upcoming')
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
            </SelectField>
          </form>
        )}
      </Async>
      <Async resource={report}>
        {(r) =>
          r === null ? null : (
            <article className="sheet wide report-sheet" aria-labelledby="report-h">
              <div className="masthead">
                <div>
                  <h2 id="report-h" tabIndex={-1}>
                    {S.reports.heading(r.className, r.term.name)}
                  </h2>
                  <p className="small muted">{S.reports.generated(dateOnly(r.generatedOn))}</p>
                </div>
                <div className="row no-print">
                  <button type="button" className="btn" onClick={() => window.print()}>
                    {S.reports.print}
                  </button>
                  <button
                    type="button"
                    className="btn quiet"
                    onClick={() =>
                      void downloadCsv(
                        `reports/class/${effectiveClass}/csv?term=${effectiveTerm}`,
                        `balances-${r.className.replace(/\W+/g, '-')}.csv`,
                      )
                    }
                  >
                    {S.reports.csv}
                  </button>
                </div>
              </div>
              {r.rows.length === 0 ? (
                <p>{S.reports.none}</p>
              ) : (
                <Table caption={S.reports.caption}>
                  <THead>
                    <Th>{S.reports.admission}</Th>
                    <Th>{S.reports.first}</Th>
                    <Th num>{S.reports.billed}</Th>
                    <Th num>{S.reports.bf}</Th>
                    <Th num>{S.reports.paid}</Th>
                    <Th num>{S.reports.waived}</Th>
                    <Th num>{S.reports.balance}</Th>
                  </THead>
                  <TBody>
                    {r.rows.map((x) => (
                      <Tr key={x.admission}>
                        <Td label={S.reports.admission}>
                          <span className="mono">{x.admission}</span>
                        </Td>
                        <Td label={S.reports.first}>{x.firstName}</Td>
                        <Td label={S.reports.billed} num>
                          {kes(x.invoiced)}
                        </Td>
                        <Td label={S.reports.bf} num>
                          {kes(x.broughtForward)}
                        </Td>
                        <Td label={S.reports.paid} num>
                          {kes(x.paid)}
                        </Td>
                        <Td label={S.reports.waived} num>
                          {kes(x.waived)}
                        </Td>
                        <Td label={S.reports.balance} num>
                          {kes(x.balance)}
                        </Td>
                      </Tr>
                    ))}
                  </TBody>
                  <tfoot>
                    <tr>
                      <th scope="row" colSpan={2}>
                        {S.reports.total}
                      </th>
                      <td className="num">{kes(r.totals.invoiced)}</td>
                      <td className="num">{kes(r.totals.broughtForward)}</td>
                      <td className="num">{kes(r.totals.paid)}</td>
                      <td className="num">{kes(r.totals.waived)}</td>
                      <td className="num">{kes(r.totals.balance)}</td>
                    </tr>
                  </tfoot>
                </Table>
              )}
            </article>
          )
        }
      </Async>
      <p className="muted no-print">
        {S.reports.statementBody} <Link to="/office/students">{S.nav.students}</Link>
      </p>
    </OfficePage>
  );
}

// ---- reminders and activity ------------------------------------------------------------------------------------------------------

interface Draft {
  studentId: number;
  admission: string;
  firstName: string;
  className: string;
  owed: number;
  guardianPhone: string | null;
  text: string;
}

export function Reminders() {
  const list = useResource(() => staff.get<Draft[]>('reminders'), 'reminders');
  const announce = useAnnounce();
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      announce.say(S.app.copied);
    } catch {
      announce.alert('Copying is blocked in this browser. Select the message and copy it by hand.');
    }
  }
  return (
    <OfficePage title={S.reminders.title}>
      <div className="stack">
        <H1>{S.reminders.title}</H1>
        <p className="muted prose">{S.reminders.lede}</p>
      </div>
      <Async resource={list}>
        {(rows) =>
          rows.length === 0 ? (
            <p>{S.reminders.empty}</p>
          ) : (
            <Table caption={S.reminders.caption}>
              <THead>
                <Th>{S.reminders.child}</Th>
                <Th num>{S.reminders.owes}</Th>
                <Th>{S.reminders.guardian}</Th>
                <Th>{S.reminders.text}</Th>
              </THead>
              <TBody>
                {rows.map((d) => (
                  <Tr key={d.studentId}>
                    <Td label={S.reminders.child}>
                      <Link to={`/office/students/${d.studentId}`}>
                        <span className="mono">{d.admission}</span> {d.firstName}
                      </Link>
                    </Td>
                    <Td label={S.reminders.owes} num>
                      {kes(d.owed)}
                    </Td>
                    <Td label={S.reminders.guardian}>
                      <span className="mono">{d.guardianPhone ?? S.reminders.noGuardian}</span>
                    </Td>
                    <Td label={S.reminders.text}>
                      <p className="small">{d.text}</p>
                      <p className="row">
                        <button type="button" className="btn quiet" onClick={() => void copy(d.text)}>
                          {S.reminders.copy}
                        </button>
                        <Status tone="idle">{S.reminders.notSent}</Status>
                      </p>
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

interface AuditData {
  intact: boolean;
  items: {
    id: number;
    at: number;
    actor_kind: string;
    actor_name: string;
    action: string;
    entity_type: string;
    entity_id: number | null;
    detail: string;
  }[];
}

export function Activity() {
  const data = useResource(() => staff.get<AuditData>('audit?limit=100'), 'audit');
  return (
    <OfficePage title={S.audit.title}>
      <div className="stack">
        <H1>{S.audit.title}</H1>
        <p className="muted prose">{S.audit.lede}</p>
      </div>
      <Async resource={data}>
        {(d) => (
          <div className="stack">
            <p>
              <Status tone={d.intact ? 'ok' : 'bad'}>{d.intact ? S.audit.intact : S.audit.broken}</Status>
            </p>
            <Table caption={S.audit.caption}>
              <THead>
                <Th>{S.audit.when}</Th>
                <Th>{S.audit.who}</Th>
                <Th>{S.audit.action}</Th>
                <Th>{S.audit.what}</Th>
                <Th>{S.audit.detail}</Th>
              </THead>
              <TBody>
                {d.items.map((a) => (
                  <Tr key={a.id}>
                    <Td label={S.audit.when}>{dateTime(a.at)}</Td>
                    <Td label={S.audit.who}>{a.actor_name}</Td>
                    <Td label={S.audit.action}>
                      <span className="mono">{a.action}</span>
                    </Td>
                    <Td label={S.audit.what}>
                      {a.entity_type}
                      {a.entity_id !== null ? ` ${a.entity_id}` : ''}
                    </Td>
                    <Td label={S.audit.detail}>
                      <span className="mono small">{a.detail}</span>
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </div>
        )}
      </Async>
    </OfficePage>
  );
}
