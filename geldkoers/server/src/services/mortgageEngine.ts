import type Database from 'better-sqlite3';
import { parseIsoDateUtc } from '../../../shared/format.js';
import type { MortgagePart, MortgagePartCalculation } from '../../../shared/types.js';

function diffMonths(fromIso: string, toIso: string): number {
  const a = parseIsoDateUtc(fromIso);
  const b = parseIsoDateUtc(toIso);
  const years = b.getUTCFullYear() - a.getUTCFullYear();
  const months = b.getUTCMonth() - a.getUTCMonth();
  let total = years * 12 + months;
  if (b.getUTCDate() < a.getUTCDate()) {
    total -= 1;
  }
  return Math.max(0, total);
}

export function calculateMortgagePart(
  part: MortgagePart,
  asOfIso: string
): MortgagePartCalculation {
  const monthlyRate = part.interest_rate_bps / 10_000 / 12;
  const elapsedSinceReconcile = diffMonths(part.last_reconciled_date, asOfIso);
  const totalRemainingAtReconcile = Math.max(1, diffMonths(part.last_reconciled_date, part.end_date));
  const monthsRemaining = Math.max(0, diffMonths(asOfIso, part.end_date));

  let balance = Math.max(0, part.last_reconciled_balance_cents - part.extra_repayments_cents);
  let monthlyPayment = part.monthly_payment_cents ?? 0;
  let monthlyInterest = 0;
  let monthlyPrincipal = 0;

  if (part.loan_type === 'interest_only') {
    monthlyInterest = Math.round(balance * monthlyRate);
    monthlyPrincipal = 0;
    monthlyPayment = part.monthly_payment_cents ?? monthlyInterest;
  } else if (part.loan_type === 'linear') {
    const fixedPrincipal =
      totalRemainingAtReconcile > 0
        ? Math.round(part.last_reconciled_balance_cents / totalRemainingAtReconcile)
        : 0;
    for (let i = 0; i < elapsedSinceReconcile && balance > 0; i++) {
      balance = Math.max(0, balance - fixedPrincipal);
    }
    monthlyPrincipal = balance > 0 ? Math.min(balance, fixedPrincipal) : 0;
    monthlyInterest = Math.round(balance * monthlyRate);
    monthlyPayment = monthlyPrincipal + monthlyInterest;
  } else {
    // Annuity
    let payment = part.monthly_payment_cents ?? 0;
    if (!payment || payment <= 0) {
      if (monthlyRate === 0) {
        payment = Math.round(part.last_reconciled_balance_cents / totalRemainingAtReconcile);
      } else {
        const factor = Math.pow(1 + monthlyRate, totalRemainingAtReconcile);
        payment = Math.round(
          (part.last_reconciled_balance_cents * (monthlyRate * factor)) / (factor - 1)
        );
      }
    }

    for (let i = 0; i < elapsedSinceReconcile && balance > 0; i++) {
      const interest = Math.round(balance * monthlyRate);
      const principal = Math.min(balance, Math.max(0, payment - interest));
      balance = Math.max(0, balance - principal);
    }

    monthlyInterest = Math.round(balance * monthlyRate);
    monthlyPrincipal = balance > 0 ? Math.min(balance, Math.max(0, payment - monthlyInterest)) : 0;
    monthlyPayment = balance > 0 ? payment : 0;
  }

  const paidOffPct =
    part.original_principal_cents > 0
      ? Math.min(
          100,
          Math.max(
            0,
            Math.round(((part.original_principal_cents - balance) / part.original_principal_cents) * 1000) / 10
          )
        )
      : 0;

  return {
    part,
    current_balance_cents: balance,
    monthly_payment_cents: monthlyPayment,
    monthly_interest_cents: monthlyInterest,
    monthly_principal_cents: monthlyPrincipal,
    months_remaining: monthsRemaining,
    paid_off_pct: paidOffPct,
  };
}

export function listMortgageParts(db: Database.Database, accountId?: number): MortgagePart[] {
  const rows = (
    accountId
      ? db.prepare(`SELECT * FROM mortgage_parts WHERE account_id = ? ORDER BY id ASC`).all(accountId)
      : db.prepare(`SELECT * FROM mortgage_parts ORDER BY account_id ASC, id ASC`).all()
  ) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: Number(r.id),
    account_id: Number(r.account_id),
    name: String(r.name),
    loan_type: String(r.loan_type) as MortgagePart['loan_type'],
    original_principal_cents: Number(r.original_principal_cents),
    interest_rate_bps: Number(r.interest_rate_bps),
    start_date: String(r.start_date),
    end_date: String(r.end_date),
    monthly_payment_cents: r.monthly_payment_cents == null ? null : Number(r.monthly_payment_cents),
    extra_repayments_cents: Number(r.extra_repayments_cents ?? 0),
    last_reconciled_date: String(r.last_reconciled_date),
    last_reconciled_balance_cents: Number(r.last_reconciled_balance_cents),
    notes: r.notes == null ? null : String(r.notes),
  }));
}

export function syncMortgageAccountBalance(
  db: Database.Database,
  accountId: number,
  asOfIso: string
): number {
  const parts = listMortgageParts(db, accountId);
  const totalDebt = parts.reduce(
    (sum, p) => sum + calculateMortgagePart(p, asOfIso).current_balance_cents,
    0
  );
  // Mortgage accounts store debt as a negative balance_cents
  db.prepare(`UPDATE accounts SET balance_cents = ?, updated_at = datetime('now') WHERE id = ?`).run(
    -totalDebt,
    accountId
  );
  return -totalDebt;
}
