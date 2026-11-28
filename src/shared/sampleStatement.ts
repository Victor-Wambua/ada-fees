import { NAIROBI_OFFSET_MS } from './time.ts';

/**
 * A synthetic paybill statement for the demo and the tests. Every receipt is made up, no row names a person, and the
 * times are spread over the three days before `nowMs`. It is built to show each outcome the importer has:
 * exact matches, a wrong admission number that is one edit away, a letter typed for a digit, a number that matches
 * nobody, a blank account, a repeated receipt, a payment already made by prompt, money going out, a failed row
 * and an amount with cents.
 */
export const SAMPLE_KNOWN_PROMPT_RECEIPT = 'SEEDPRM001';

const pad = (n: number) => String(n).padStart(2, '0');
function stamp(ms: number): string {
  const d = new Date(ms + NAIROBI_OFFSET_MS);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

export function sampleStatement(nowMs: number): string {
  const H = 3_600_000;
  const rows: [string, number, string, string, string, string, string][] = [
    // receipt, hours ago, status, paid in, withdrawn, account, payer (masked)
    ['SMP0000001', 70, 'Completed', '4,000.00', '', '1021', '2547****011'],
    ['SMP0000002', 62, 'Completed', '6,500.00', '', '1034', '2547****007'],
    ['SMP0000003', 55, 'Completed', '3,000.00', '', 'adm/1058', '2547****007'],
    ['SMP0000004', 48, 'Completed', '5,000.00', '', '1O45', '2547****019'],
    ['SMP0000005', 41, 'Completed', '2,500.00', '', '1330', '2547****023'],
    ['SMP0000006', 36, 'Completed', '1,200.00', '', '', '2547****031'],
    ['SMP0000001', 70, 'Completed', '4,000.00', '', '1021', '2547****011'],
    [SAMPLE_KNOWN_PROMPT_RECEIPT, 30, 'Completed', '1,000.00', '', '1034', '2547****007'],
    ['SMP0000007', 26, 'Completed', '', '35.00', '', ''],
    ['SMP0000008', 20, 'Failed', '800.00', '', '1040', '2547****041'],
    ['SMP0000009', 12, 'Completed', '1,500.50', '', '1050', '2547****043'],
    ['SMP0000010', 6, 'Completed', '7,000.00', '', '1067', '2547****029'],
  ];
  const header =
    'Receipt No.,Completion Time,Details,Transaction Status,Paid In,Withdrawn,A/C No.,Other Party Info';
  const lines = rows.map(([receipt, ago, status, paid, out, acc, payer]) =>
    [
      receipt,
      stamp(nowMs - ago * H),
      out ? 'Charges' : 'Pay Bill',
      status,
      paid ? `"${paid}"` : '',
      out,
      acc,
      payer,
    ].join(','),
  );
  return [header, ...lines].join('\n') + '\n';
}
