import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ExceptionView, ImportSummary } from '../../server/services/imports.ts';
import type { WaiverRow } from '../../server/services/waivers.ts';
import type { StudentListRow } from '../../server/services/reports.ts';
import { sampleStatement } from '../../shared/sampleStatement.ts';
import { staff } from '../api.ts';
import { dateTime, kes, receiptNo } from '../format.ts';
import { Link } from '../router.tsx';
import { S } from '../strings.ts';
import {
  Alert,
  Async,
  Check as CheckBox,
  Dialog,
  fieldErrors,
  H1,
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
import { OfficePage, useStaff } from './OfficeA.tsx';

// ---- statement imports ---------------------------------------------------------------------------------------------

interface ImportRow {
  line_no: number;
  receipt: string | null;
  amount: number | null;
  account_raw: string | null;
  outcome: string;
  note: string | null;
}
interface ImportHistory {
  id: number;
  filename: string;
  uploaded_at: number;
  rows_total: number;
  rows_applied: number;
  rows_exception: number;
  uploaded_by_name: string;
}

const MAX_BYTES = 1_000_000;

export function Imports() {
  const user = useStaff();
  const announce = useAnnounce();
  const history = useResource(() => staff.get<ImportHistory[]>('imports'), 'imports');
  const [text, setText] = useState('');
  const [filename, setFilename] = useState('statement.csv');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportSummary | null>(null);
  const rows = useResource(
    () =>
      result ? staff.get<ImportRow[]>(`imports/${result.importId}/rows`) : Promise.resolve([] as ImportRow[]),
    String(result?.importId ?? 0),
  );
  const resultRef = useRef<HTMLHeadingElement>(null);
  // The result heading takes focus once it has been drawn, so a screen reader reads the outcome.
  useEffect(() => {
    if (result) resultRef.current?.focus();
  }, [result]);

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_BYTES) {
      setError('That file is larger than 1 MB. Split it by month and import each part.');
      return;
    }
    setError('');
    setFilename(file.name);
    setText(await file.text());
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (text.trim() === '') {
      setError(S.imports.chooseFirst);
      announce.alert(S.imports.chooseFirst);
      return;
    }
    setBusy(true);
    try {
      const r = await staff.post<ImportSummary>('imports', { filename, text });
      setResult(r);
      history.reload();
      announce.say(
        `${S.imports.resultHead}: ${r.applied} ${S.imports.applied}, ${r.exception} ${S.imports.exception}`,
      );
    } catch (err) {
      const f = fieldErrors(err);
      setError(f.form || Object.values(f.fields)[0] || S.errors.generic);
      announce.alert(f.form || Object.values(f.fields)[0] || S.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  return (
    <OfficePage title={S.imports.title}>
      <div className="stack">
        <H1>{S.imports.title}</H1>
        <p className="muted prose">{S.imports.lede}</p>
      </div>
      {user?.role === 'bursar' ? (
        <form className="stack" onSubmit={(e) => void submit(e)} noValidate>
          {error && (
            <div className="alert danger" role="alert">
              <p>{error}</p>
            </div>
          )}
          <div className="field">
            <label htmlFor="csv-file">{S.imports.file}</label>
            <p className="hint" id="csv-file-h">
              {S.imports.fileHint}
            </p>
            <input
              id="csv-file"
              type="file"
              accept=".csv,text/csv"
              aria-describedby="csv-file-h"
              onChange={(e) => void onFile(e.target.files?.[0])}
            />
          </div>
          <TextAreaField
            label={S.imports.paste}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={7}
            spellCheck={false}
            autoComplete="off"
          />
          <div className="row">
            <button type="submit" className="btn primary" disabled={busy} aria-disabled={busy}>
              {busy ? S.imports.working : S.imports.submit}
            </button>
            <button
              type="button"
              className="btn quiet"
              onClick={() => {
                setText(sampleStatement(Date.now()));
                setFilename('sample-statement.csv');
                setError('');
              }}
            >
              {S.imports.sample}
            </button>
          </div>
          <p className="hint">{S.imports.sampleNote}</p>
          <p className="hint">{S.imports.again}</p>
        </form>
      ) : (
        <Alert tone="info">Only the bursar imports statements. You can read what was imported below.</Alert>
      )}

      {result && (
        <section className="section stack" aria-labelledby="h-result">
          <h2 id="h-result" ref={resultRef} tabIndex={-1}>
            {S.imports.resultHead}
          </h2>
          <dl className="figures">
            <div>
              <dt>{S.imports.applied}</dt>
              <dd className="num">{result.applied}</dd>
            </div>
            <div>
              <dt>{S.imports.duplicate}</dt>
              <dd className="num">{result.duplicate}</dd>
            </div>
            <div>
              <dt>{S.imports.exception}</dt>
              <dd className="num">{result.exception}</dd>
            </div>
            <div>
              <dt>{S.imports.skipped}</dt>
              <dd className="num">{result.skipped}</dd>
            </div>
            <div>
              <dt>{S.imports.invalid}</dt>
              <dd className="num">{result.invalid}</dd>
            </div>
          </dl>
          {result.exception + result.invalid > 0 && (
            <p>
              <Link to="/office/check" className="btn primary">
                {S.imports.goCheck}
              </Link>
            </p>
          )}
          <Async resource={rows}>
            {(list) => (
              <Table caption={S.imports.rowsHead}>
                <THead>
                  <Th>{S.imports.line}</Th>
                  <Th>{S.imports.receipt}</Th>
                  <Th num>{S.imports.amount}</Th>
                  <Th>{S.imports.account}</Th>
                  <Th>{S.imports.outcome}</Th>
                </THead>
                <TBody>
                  {list.map((r) => (
                    <Tr key={r.line_no}>
                      <Td label={S.imports.line} num>
                        {r.line_no}
                      </Td>
                      <Td label={S.imports.receipt}>
                        <span className="mono">{r.receipt ?? ''}</span>
                      </Td>
                      <Td label={S.imports.amount} num>
                        {r.amount === null ? '' : kes(r.amount)}
                      </Td>
                      <Td label={S.imports.account}>
                        <span className="mono">{r.account_raw ?? ''}</span>
                      </Td>
                      <Td label={S.imports.outcome}>
                        <Status
                          tone={
                            r.outcome === 'applied'
                              ? 'ok'
                              : r.outcome === 'exception' || r.outcome === 'invalid'
                                ? 'warn'
                                : 'idle'
                          }
                        >
                          {S.imports.outcomes[r.outcome] ?? r.outcome}
                        </Status>
                        {r.note && <span className="muted small"> {r.note}</span>}
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            )}
          </Async>
        </section>
      )}

      <section className="section stack" aria-labelledby="h-hist">
        <h2 id="h-hist">{S.imports.historyHead}</h2>
        <Async resource={history}>
          {(list) =>
            list.length === 0 ? (
              <p className="muted">{S.imports.none}</p>
            ) : (
              <Table caption={S.imports.historyCaption}>
                <THead>
                  <Th>{S.imports.when}</Th>
                  <Th>{S.imports.fileName}</Th>
                  <Th num>{S.imports.rows}</Th>
                  <Th>{S.imports.by}</Th>
                </THead>
                <TBody>
                  {list.map((h) => (
                    <Tr key={h.id}>
                      <Td label={S.imports.when}>{dateTime(h.uploaded_at)}</Td>
                      <Td label={S.imports.fileName}>{h.filename}</Td>
                      <Td label={S.imports.rows} num>
                        {h.rows_total}
                      </Td>
                      <Td label={S.imports.by}>{h.uploaded_by_name}</Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            )
          }
        </Async>
        <p className="hint prose">{S.imports.formatNote}</p>
      </section>
    </OfficePage>
  );
}

// ---- to check ----------------------------------------------------------------------------------------------------------

type Action =
  | { kind: 'resolve'; ex: ExceptionView; studentId: number; label: string }
  | { kind: 'park' | 'dismiss'; ex: ExceptionView };

export function Check() {
  const user = useStaff();
  const [all, setAll] = useState(false);
  const list = useResource(
    () => staff.get<ExceptionView[]>(`exceptions${all ? '?status=all' : ''}`),
    String(all),
  );
  const [action, setAction] = useState<Action | null>(null);
  const announce = useAnnounce();
  const [flash, setFlash] = useState('');

  function done(message: string) {
    setAction(null);
    setFlash(message);
    announce.say(message);
    list.reload();
  }

  return (
    <OfficePage title={S.check.title}>
      <div className="stack">
        <H1>{S.check.title}</H1>
        <p className="muted prose">{S.check.lede}</p>
      </div>
      {flash && <Alert tone="ok">{flash}</Alert>}
      <CheckBox label={S.check.showAll} checked={all} onChange={(e) => setAll(e.target.checked)} />
      <Async resource={list}>
        {(items) =>
          items.length === 0 ? (
            <p>{S.check.empty}</p>
          ) : (
            <ul className="stack-lg plain" aria-label={S.check.caption}>
              {items.map((ex) => (
                <li key={ex.id}>
                  <Item ex={ex} canAct={user?.role === 'bursar'} onAction={setAction} />
                </li>
              ))}
            </ul>
          )
        }
      </Async>
      <ActionDialog action={action} onClose={() => setAction(null)} onDone={done} />
    </OfficePage>
  );
}

function Item({
  ex,
  canAct,
  onAction,
}: {
  ex: ExceptionView;
  canAct: boolean;
  onAction: (a: Action) => void;
}) {
  const open = ex.status === 'open';
  const [q, setQ] = useState('');
  const results = useResource(
    () =>
      q.trim().length >= 2
        ? staff.get<StudentListRow[]>(`students?q=${encodeURIComponent(q.trim())}`)
        : Promise.resolve([] as StudentListRow[]),
    `${ex.id}|${q}`,
  );
  const unmatched = ex.kind === 'unmatched_account';
  return (
    <article className="panel stack" aria-labelledby={`ex-${ex.id}`}>
      <div className="row between">
        <h2 id={`ex-${ex.id}`} className="small">
          {S.check.kinds[ex.kind] ?? ex.kind}
        </h2>
        <Status tone={statusTone(ex.status)}>{S.status[ex.status] ?? ex.status}</Status>
      </div>
      <dl className="figures">
        {ex.amount !== null && (
          <div>
            <dt>{S.check.amount}</dt>
            <dd className="num">{kes(ex.amount)}</dd>
          </div>
        )}
        {ex.receipt && (
          <div>
            <dt>{S.check.receipt}</dt>
            <dd className="small mono">{ex.receipt}</dd>
          </div>
        )}
        {unmatched && (
          <div>
            <dt>{S.check.typed}</dt>
            <dd className="small mono">{ex.accountRaw || S.check.blank}</dd>
          </div>
        )}
      </dl>
      <p>{ex.detail}</p>
      {ex.kind === 'gateway_review' && <p className="muted">{S.check.review}</p>}
      {ex.kind === 'gateway_mismatch' && <p className="muted">{S.check.mismatch}</p>}
      {ex.note && (
        <p className="muted">
          {S.check.note}: {ex.note}
        </p>
      )}

      {open && unmatched && (
        <div className="stack">
          <h3 className="small">{S.check.suggestions}</h3>
          {ex.suggestions.length === 0 ? (
            <p className="muted">{S.check.noSuggestions}</p>
          ) : (
            <ul className="stack plain">
              {ex.suggestions.map((s) => (
                <li key={s.studentId} className="row">
                  {canAct ? (
                    <button
                      type="button"
                      className="btn"
                      onClick={() =>
                        onAction({
                          kind: 'resolve',
                          ex,
                          studentId: s.studentId,
                          label: `${s.admission} ${s.firstName}, ${s.className}`,
                        })
                      }
                    >
                      {S.check.choose(s.admission)}
                    </button>
                  ) : (
                    <span className="mono">{s.admission}</span>
                  )}
                  <span>
                    {s.firstName}, {s.className}
                  </span>
                  <span className="muted small">
                    {S.check.reasons[s.reason] ?? s.reason}
                    {s.ambiguous ? `; ${S.check.ambiguous}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {canAct && (
            <div className="stack">
              <TextField
                label={S.check.search}
                hint={S.check.searchHint}
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                autoComplete="off"
              />
              {results.data && results.data.length > 0 && (
                <ul className="stack plain" aria-label={S.check.search}>
                  {results.data.slice(0, 6).map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        className="btn quiet"
                        onClick={() =>
                          onAction({
                            kind: 'resolve',
                            ex,
                            studentId: s.id,
                            label: `${s.admission} ${s.name.split(' ')[0]}, ${s.className}`,
                          })
                        }
                      >
                        <span className="mono">{s.admission}</span> {s.name.split(' ')[0]}, {s.className}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {open && canAct && (
        <div className="row">
          {unmatched ? (
            <button type="button" className="btn quiet" onClick={() => onAction({ kind: 'park', ex })}>
              {S.check.park}
            </button>
          ) : (
            <button type="button" className="btn quiet" onClick={() => onAction({ kind: 'dismiss', ex })}>
              {S.check.dismiss}
            </button>
          )}
        </div>
      )}
    </article>
  );
}

function ActionDialog({
  action,
  onClose,
  onDone,
}: {
  action: Action | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setNote('');
    setError('');
  }, [action]);

  async function go(e: FormEvent) {
    e.preventDefault();
    if (!action) return;
    setBusy(true);
    setError('');
    try {
      if (action.kind === 'resolve') {
        const r = await staff.post<{ receiptNumber: number }>(`exceptions/${action.ex.id}/resolve`, {
          studentId: action.studentId,
          note,
        });
        onDone(S.check.done(receiptNo(r.receiptNumber)));
      } else {
        await staff.post(`exceptions/${action.ex.id}/${action.kind}`, { note });
        onDone(S.waivers.decided);
      }
    } catch (err) {
      setError(fieldErrors(err).form || fieldErrors(err).fields.note || S.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  const title = !action
    ? ''
    : action.kind === 'resolve'
      ? S.check.confirmTitle
      : action.kind === 'park'
        ? S.check.park
        : S.check.dismiss;
  return (
    <Dialog open={action !== null} onClose={onClose} title={title}>
      {action && (
        <form className="stack" onSubmit={(e) => void go(e)}>
          {action.kind === 'resolve' ? (
            <>
              <p>
                {S.check.confirmBody(action.ex.amount === null ? '' : kes(action.ex.amount), action.label)}
              </p>
              <TextField
                label={S.check.note}
                hint={S.app.optional}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={200}
                autoComplete="off"
              />
            </>
          ) : (
            <>
              <p>{action.kind === 'park' ? S.check.parkBody : S.check.dismissBody}</p>
              <TextField
                label={S.check.note}
                hint={S.check.noteHint}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                error={error}
                maxLength={200}
                autoComplete="off"
              />
            </>
          )}
          {error && action.kind === 'resolve' && <p className="error">{error}</p>}
          <div className="dialog-actions">
            <button type="button" className="btn quiet" onClick={onClose}>
              {S.app.cancel}
            </button>
            <button type="submit" className="btn primary" disabled={busy} aria-disabled={busy}>
              {action.kind === 'resolve' ? S.check.confirmDo : S.check.submit}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

// ---- bursaries -------------------------------------------------------------------------------------------------------------

type Waiver = WaiverRow & {
  admission: string;
  first_name: string;
  head: string;
  term: string;
  requester: string;
  decider: string | null;
};

export function Bursaries() {
  const user = useStaff();
  const list = useResource(() => staff.get<Waiver[]>('waivers'), 'waivers');
  const [target, setTarget] = useState<{ w: Waiver; decision: 'approve' | 'reject' } | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const announce = useAnnounce();

  useEffect(() => {
    setNote('');
    setError('');
  }, [target]);

  async function decide(e: FormEvent) {
    e.preventDefault();
    if (!target) return;
    try {
      await staff.post(`waivers/${target.w.id}/decision`, { decision: target.decision, note });
      setTarget(null);
      announce.say(S.waivers.decided);
      list.reload();
    } catch (err) {
      setError(fieldErrors(err).form || fieldErrors(err).fields.note || S.errors.generic);
    }
  }

  return (
    <OfficePage title={S.waivers.title}>
      <div className="stack">
        <H1>{S.waivers.title}</H1>
        <p className="muted prose">{S.waivers.lede}</p>
        {user?.role === 'bursar' && (
          <p>
            <Link to="/office/students">{S.waivers.needRequest}</Link>
          </p>
        )}
      </div>
      <Async resource={list}>
        {(rows) =>
          rows.length === 0 ? (
            <p>{S.waivers.none}</p>
          ) : (
            <Table caption={S.waivers.caption}>
              <THead>
                <Th>{S.waivers.student}</Th>
                <Th>{S.waivers.what}</Th>
                <Th num>{S.waivers.amount}</Th>
                <Th>{S.waivers.reason}</Th>
                <Th>{S.waivers.requestedBy}</Th>
                <Th>{S.waivers.status}</Th>
                <Th>{S.waivers.decision}</Th>
              </THead>
              <TBody>
                {rows.map((w) => (
                  <Tr key={w.id}>
                    <Td label={S.waivers.student}>
                      <Link to={`/office/students/${w.student_id}`}>
                        <span className="mono">{w.admission}</span> {w.first_name}
                      </Link>
                    </Td>
                    <Td label={S.waivers.what}>
                      {S.student.kinds[w.kind]}: {w.term}, {w.head}
                    </Td>
                    <Td label={S.waivers.amount} num>
                      {kes(w.amount)}
                    </Td>
                    <Td label={S.waivers.reason}>{w.reason}</Td>
                    <Td label={S.waivers.requestedBy}>
                      {w.requester}
                      <span className="muted small"> {dateTime(w.requested_at)}</span>
                    </Td>
                    <Td label={S.waivers.status}>
                      <Status tone={statusTone(w.status)}>
                        {w.status === 'requested' ? S.waivers.pending : S.status[w.status]}
                      </Status>
                    </Td>
                    <Td label={S.waivers.decision}>
                      {w.status === 'requested' && user?.role === 'approver' ? (
                        w.requested_by === user.id ? (
                          <span className="muted small">{S.waivers.sameUser}</span>
                        ) : (
                          <span className="row">
                            <button
                              type="button"
                              className="btn"
                              onClick={() => setTarget({ w, decision: 'approve' })}
                            >
                              {S.waivers.approve}
                            </button>
                            <button
                              type="button"
                              className="btn quiet"
                              onClick={() => setTarget({ w, decision: 'reject' })}
                            >
                              {S.waivers.reject}
                            </button>
                          </span>
                        )
                      ) : w.decider ? (
                        <span className="small">
                          {w.decider}
                          {w.decision_note ? `: ${w.decision_note}` : ''}
                        </span>
                      ) : (
                        ''
                      )}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          )
        }
      </Async>
      <Dialog
        open={target !== null}
        onClose={() => setTarget(null)}
        title={target ? S.waivers.decideTitle(S.student.kinds[target.w.kind]!.toLowerCase()) : ''}
      >
        {target && (
          <form className="stack" onSubmit={(e) => void decide(e)}>
            <p>
              <strong className="num">{kes(target.w.amount)}</strong> for{' '}
              <span className="mono">{target.w.admission}</span> {target.w.first_name}: {target.w.reason}
            </p>
            <TextField
              label={S.waivers.decideNote}
              hint={S.waivers.decideNoteHint}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              error={error}
              maxLength={200}
              autoComplete="off"
            />
            <div className="dialog-actions">
              <button type="button" className="btn quiet" onClick={() => setTarget(null)}>
                {S.app.cancel}
              </button>
              <button type="submit" className={`btn ${target.decision === 'approve' ? 'primary' : 'danger'}`}>
                {target.decision === 'approve' ? S.waivers.approveDo : S.waivers.rejectDo}
              </button>
            </div>
          </form>
        )}
      </Dialog>
    </OfficePage>
  );
}
