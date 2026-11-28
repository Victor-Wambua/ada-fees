import type { ReceiptView, StudentLedger } from '../../server/services/reports.ts';
import { dateTime, dateOnly, kes, receiptNo } from '../format.ts';
import { S } from '../strings.ts';
import { Table, TBody, Td, Th, THead, Tr } from '../ui.tsx';

const channelName = (r: ReceiptView['payment']) =>
  r.channel === 'paybill'
    ? 'M-Pesa paybill'
    : r.provider === 'simulator'
      ? 'M-Pesa prompt (simulated)'
      : 'M-Pesa prompt';

/** The receipt as a page of paper: A5 when printed. Names are admission number and first name only. */
export function ReceiptSheet({ view }: { view: ReceiptView }) {
  const simulated = view.payment.provider === 'simulator' || view.payment.provider === 'gateway_mock';
  return (
    <article className="sheet receipt-sheet" aria-labelledby="page-title">
      <div className="masthead">
        <div>
          <p className="small muted">{view.school.name}</p>
          <h1 id="page-title" tabIndex={-1}>
            {S.receipt.heading}
          </h1>
        </div>
        <div className="right">
          <p className="small muted">{S.receipt.number}</p>
          <p className="mono">
            <strong>{receiptNo(view.number)}</strong>
          </p>
          {view.voided && <p className="void-mark">Void</p>}
        </div>
      </div>
      {view.voided && (
        <p>
          {S.receipt.voidedOn(dateTime(view.voided.at))}. {S.receipt.voidReason}: {view.voided.reason}
        </p>
      )}
      <dl className="figures">
        <div>
          <dt>{S.receipt.date}</dt>
          <dd className="small">{dateTime(view.issuedAt)}</dd>
        </div>
        <div>
          <dt>{S.receipt.channel}</dt>
          <dd className="small">{channelName(view.payment)}</dd>
        </div>
        <div>
          <dt>{S.receipt.mpesa}</dt>
          <dd className="small mono">{view.payment.mpesaReceipt}</dd>
        </div>
        {view.payment.payerMasked && (
          <div>
            <dt>{S.receipt.paidBy}</dt>
            <dd className="small mono">{view.payment.payerMasked}</dd>
          </div>
        )}
        <div className="big">
          <dt>{S.receipt.amount}</dt>
          <dd className="num">{kes(view.payment.amount)}</dd>
        </div>
      </dl>
      {view.children.map((c) => (
        <section key={c.studentId} aria-label={`${c.firstName}, ${c.admission}`}>
          <h2 className="small">
            {S.receipt.child}: {c.firstName} ({c.admission}), {c.className}
          </h2>
          <Table caption={S.receipt.covered} stack={false}>
            <THead>
              <Th>{S.receipt.termHead}</Th>
              <Th num>{S.receipt.paidNow}</Th>
              <Th num>{S.receipt.leftOnLine}</Th>
            </THead>
            <TBody>
              {c.lines.map((l) => (
                <Tr key={`${l.lineId}`}>
                  <Td label={S.receipt.termHead}>
                    {l.term}, {l.head}
                  </Td>
                  <Td label={S.receipt.paidNow} num>
                    {kes(l.amount)}
                  </Td>
                  <Td label={S.receipt.leftOnLine} num>
                    {kes(l.balanceAfter)}
                  </Td>
                </Tr>
              ))}
              {c.creditAdded > 0 && (
                <Tr>
                  <Td label={S.receipt.termHead}>{S.receipt.credit}</Td>
                  <Td label={S.receipt.paidNow} num>
                    {kes(c.creditAdded)}
                  </Td>
                  <Td label={S.receipt.leftOnLine} num>
                    {''}
                  </Td>
                </Tr>
              )}
            </TBody>
          </Table>
          <p className="small">
            {S.receipt.balanceAfter}: <strong className="num">{kes(c.balanceAfter)}</strong>
            {c.creditAfter > 0 && (
              <>
                . {S.receipt.creditAfter}: <strong className="num">{kes(c.creditAfter)}</strong>
              </>
            )}
          </p>
        </section>
      ))}
      <p className="small muted">{S.receipt.footer}</p>
      {simulated && <p className="small muted">{S.receipt.simulatedNote}</p>}
    </article>
  );
}

/** A child's fee statement: A4 when printed. Admission number and first name only. */
export function StatementSheet({ ledger, preparedOn }: { ledger: StudentLedger; preparedOn: number }) {
  const total = ledger.lines.reduce(
    (a, l) => ({
      billed: a.billed + l.invoiced,
      paid: a.paid + l.paid,
      waived: a.waived + l.waived,
      balance: a.balance + l.balance,
    }),
    { billed: 0, paid: 0, waived: 0, balance: 0 },
  );
  return (
    <article className="sheet wide statement-sheet" aria-labelledby="page-title">
      <div className="masthead">
        <div>
          <p className="small muted">{ledger.school.name}</p>
          <h1 id="page-title" tabIndex={-1}>
            {S.statement.title}
          </h1>
        </div>
        <div className="right">
          <p>
            <strong>{ledger.student.firstName}</strong>{' '}
            <span className="mono">({ledger.student.admission})</span>
          </p>
          <p className="small muted">
            {ledger.student.className} ·{' '}
            {S.statement.prepared(dateOnly(new Date(preparedOn + 3 * 3_600_000).toISOString().slice(0, 10)))}
          </p>
        </div>
      </div>
      <Table caption={S.statement.title}>
        <THead>
          <Th>{S.student.term}</Th>
          <Th>{S.statement.line}</Th>
          <Th num>{S.statement.billed}</Th>
          <Th num>{S.statement.paid}</Th>
          <Th num>{S.statement.waived}</Th>
          <Th num>{S.statement.balance}</Th>
        </THead>
        <TBody>
          {ledger.lines.map((l) => (
            <Tr key={l.lineId}>
              <Td label={S.student.term}>{l.term}</Td>
              <Td label={S.statement.line}>
                {l.head}
                {l.carried > 0 && (
                  <span className="small muted"> ({S.statement.carriedOn(kes(l.carried))})</span>
                )}
              </Td>
              <Td label={S.statement.billed} num>
                {kes(l.invoiced)}
              </Td>
              <Td label={S.statement.paid} num>
                {kes(l.paid)}
              </Td>
              <Td label={S.statement.waived} num>
                {kes(l.waived)}
              </Td>
              <Td label={S.statement.balance} num>
                {kes(l.balance)}
              </Td>
            </Tr>
          ))}
        </TBody>
        <tfoot>
          <tr>
            <th scope="row" colSpan={2}>
              {S.reports.total}
            </th>
            <td className="num">{kes(total.billed)}</td>
            <td className="num">{kes(total.paid)}</td>
            <td className="num">{kes(total.waived)}</td>
            <td className="num">{kes(total.balance)}</td>
          </tr>
        </tfoot>
      </Table>
      <dl className="figures">
        <div className="big">
          <dt>{S.statement.owedNow}</dt>
          <dd className="num">{kes(ledger.owed)}</dd>
        </div>
        {ledger.credit > 0 && (
          <div>
            <dt>{S.statement.creditNow}</dt>
            <dd className="num">{kes(ledger.credit)}</dd>
          </div>
        )}
      </dl>
      {ledger.receipts.length > 0 && (
        <Table caption={S.statement.receipts} stack={false}>
          <THead>
            <Th>{S.student.receipt}</Th>
            <Th>{S.student.date}</Th>
            <Th num>{S.student.forChild}</Th>
          </THead>
          <TBody>
            {ledger.receipts.map((r) => (
              <Tr key={r.number}>
                <Td label={S.student.receipt}>
                  <span className="mono">{receiptNo(r.number)}</span>
                  {r.voided ? ` (${S.student.voided})` : ''}
                </Td>
                <Td label={S.student.date}>{dateTime(r.issuedAt)}</Td>
                <Td label={S.student.forChild} num>
                  {kes(r.toThisChild)}
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
      <p>{S.statement.pay(ledger.school.paybill, ledger.student.admission)}</p>
      <p className="small muted">{S.statement.queries}</p>
      <p className="small muted">{S.statement.dataNote}</p>
    </article>
  );
}
