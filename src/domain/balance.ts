import { AppError } from '../shared/errors.ts';

/**
 * What has reduced an invoice line. The balance is `invoiced - settled`, where settled is the sum of all four.
 * Credit applications are kept apart from payments so that "allocations sum to the payment" stays literally true.
 */
export interface LineSettlement {
  invoiced: number;
  allocated: number;
  creditApplied: number;
  waived: number;
  carriedForward: number;
}

export function settled(s: LineSettlement): number {
  return s.allocated + s.creditApplied + s.waived + s.carriedForward;
}

export function lineBalance(s: LineSettlement): number {
  const balance = s.invoiced - settled(s);
  if (balance < 0) {
    throw new AppError('invariant', 'A balance would have gone below zero. Nothing was changed.');
  }
  return balance;
}
