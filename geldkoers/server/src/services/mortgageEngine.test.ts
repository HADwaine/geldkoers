import { describe, expect, it } from 'vitest';
import { calculateMortgagePart } from './mortgageEngine.js';
import type { MortgagePart } from '../../../shared/types.js';

describe('mortgageEngine (mijnFlorius leningdelen)', () => {
  it('amortizes annuity loan part month by month and respects extra repayments', () => {
    const part: MortgagePart = {
      id: 1,
      account_id: 1,
      name: 'Florius Annuïtair',
      loan_type: 'annuity',
      original_principal_cents: 24000000,
      interest_rate_bps: 360, // 3.60% -> 0.3% per month
      start_date: '2021-01-01',
      end_date: '2051-01-01',
      monthly_payment_cents: 110000, // €1.100/mnd
      extra_repayments_cents: 0,
      last_reconciled_date: '2026-01-01',
      last_reconciled_balance_cents: 20000000, // €200.000
      notes: null,
    };

    // After 1 month: interest = 200000 * 0.003 = €600, principal = €500 -> €199.500
    const after1Month = calculateMortgagePart(part, '2026-02-01');
    expect(after1Month.current_balance_cents).toBe(19950000);
    expect(after1Month.monthly_interest_cents).toBe(59850); // 199500 * 0.003
    expect(after1Month.monthly_principal_cents).toBe(50150);

    // With €10.000 extra repayment
    const withExtra = calculateMortgagePart({ ...part, extra_repayments_cents: 1000000 }, '2026-01-01');
    expect(withExtra.current_balance_cents).toBe(19000000);
  });

  it('calculates linear and interest-only parts accurately', () => {
    const linear: MortgagePart = {
      id: 2,
      account_id: 1,
      name: 'Lineair',
      loan_type: 'linear',
      original_principal_cents: 12000000,
      interest_rate_bps: 400,
      start_date: '2026-01-01',
      end_date: '2036-01-01', // 120 months -> €1000/mo principal
      monthly_payment_cents: null,
      extra_repayments_cents: 0,
      last_reconciled_date: '2026-01-01',
      last_reconciled_balance_cents: 12000000,
      notes: null,
    };

    const linearAfter3 = calculateMortgagePart(linear, '2026-04-01');
    expect(linearAfter3.current_balance_cents).toBe(11700000);
    expect(linearAfter3.monthly_principal_cents).toBe(100000);

    const io: MortgagePart = {
      ...linear,
      id: 3,
      loan_type: 'interest_only',
      last_reconciled_balance_cents: 6000000,
      interest_rate_bps: 360,
    };
    const ioAfter12 = calculateMortgagePart(io, '2027-01-01');
    expect(ioAfter12.current_balance_cents).toBe(6000000);
    expect(ioAfter12.monthly_principal_cents).toBe(0);
    expect(ioAfter12.monthly_interest_cents).toBe(18000);
  });
});
