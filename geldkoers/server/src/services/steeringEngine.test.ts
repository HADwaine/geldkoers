import { describe, expect, it } from 'vitest';
import {
  calculateBonusNetEurCents,
  calculateGoalProjections,
  calculateMonthlyPace,
  calculateTwelveMonthProjection,
  getCycleBounds,
} from './steeringEngine.js';
import type { Account, BonusItem, Category, Goal, PlannedItem, Settings, Transaction } from '../../../shared/types.js';

const baseSettings: Settings = {
  month_start_day: 1,
  min_buffer_cents: 200000,
  pace_warn_threshold_pct: 10,
  budget_warn_threshold_pct: 90,
  notify_target: 'persistent_notification',
  monthly_summary_hour: 9,
  sync_interval_hours: 6,
  enable_banking_app_id: '',
  enable_banking_redirect_url: 'https://ha.example.com/local/geldkoers-callback.html',
  privacy_mode_default: false,
  usd_eur_rate: 0.92,
  gbp_eur_rate: 1.17,
  default_bonus_tax_pct: 49.5,
};

const categories: Category[] = [
  { id: 1, name: 'Interne overboeking', kind: 'internal_transfer', monthly_budget_cents: 0, color: '#64748b', icon: 'x', is_system: true },
  { id: 2, name: 'Salaris', kind: 'income', monthly_budget_cents: 0, color: '#10b981', icon: 'x', is_system: true },
  { id: 3, name: 'Wonen', kind: 'fixed_expense', monthly_budget_cents: 0, color: '#6366f1', icon: 'x', is_system: false },
  { id: 4, name: 'Boodschappen', kind: 'variable_expense', monthly_budget_cents: 50000, color: '#22c55e', icon: 'x', is_system: false },
  { id: 5, name: 'Uit eten', kind: 'variable_expense', monthly_budget_cents: 20000, color: '#f97316', icon: 'x', is_system: false },
  { id: 6, name: 'Sparen', kind: 'goal_contribution', monthly_budget_cents: 0, color: '#0ea5e9', icon: 'x', is_system: false },
];

describe('steeringEngine', () => {
  it('calculates cycle bounds for calendar month and payday-to-payday cycles', () => {
    const cal = getCycleBounds('2026-02-15', 1);
    expect(cal.start).toBe('2026-02-01');
    expect(cal.end).toBe('2026-02-28');
    expect(cal.total_days).toBe(28);
    expect(cal.elapsed_days).toBe(15);

    const leap = getCycleBounds('2028-02-10', 1);
    expect(leap.end).toBe('2028-02-29');
    expect(leap.total_days).toBe(29);

    const payday = getCycleBounds('2026-03-10', 25);
    expect(payday.start).toBe('2026-02-25');
    expect(payday.end).toBe('2026-03-24');
  });

  it('computes Safe to Spend, pace status, excludes internal transfers & optional income', () => {
    const planned: PlannedItem[] = [
      { id: 1, kind: 'income', name: 'Salaris', amount_cents: 400000, frequency: 'monthly', due_day: 25, due_month: null, start_date: '2026-01-01', end_date: null, certainty: 'certain', category_id: 2, account_id: 1, account_hint: null, active: true, notes: null },
      { id: 2, kind: 'income', name: 'Optionele bonus', amount_cents: 100000, frequency: 'one_time', due_day: 15, due_month: null, start_date: '2026-04-15', end_date: null, certainty: 'optional', category_id: 2, account_id: 1, account_hint: null, active: true, notes: null },
      { id: 3, kind: 'fixed_expense', name: 'Hypotheek', amount_cents: 150000, frequency: 'monthly', due_day: 1, due_month: null, start_date: '2026-01-01', end_date: null, certainty: 'certain', category_id: 3, account_id: 1, account_hint: null, active: true, notes: null },
      { id: 4, kind: 'sinking_fund', name: 'Belasting jaar', amount_cents: 120000, frequency: 'yearly', due_day: 1, due_month: 3, start_date: '2026-01-01', end_date: null, certainty: 'certain', category_id: null, account_id: 1, account_hint: null, active: true, notes: null },
    ];

    const goals: Goal[] = [
      { id: 1, name: 'Noodbuffer', goal_type: 'target_savings', target_amount_cents: 1000000, target_date: '2028-01-01', monthly_contribution_cents: 50000, priority: 1, tracking_mode: 'linked_account', allocation_mode: 'fixed', linked_account_id: 2, virtual_balance_cents: 0, notes: null, archived: false },
    ];

    const txs: Transaction[] = [
      { id: 1, account_id: 1, external_id: null, dedupe_hash: 'h1', booking_date: '2026-04-05', value_date: null, amount_cents: -80000, currency: 'EUR', counterparty_name: 'Eigen spaar', counterparty_iban: 'NL02', description: 'Sparen', category_id: 1, categorized_by: 'transfer_auto', is_internal_transfer: true, notes: null },
      { id: 2, account_id: 1, external_id: null, dedupe_hash: 'h2', booking_date: '2026-04-06', value_date: null, amount_cents: -45000, currency: 'EUR', counterparty_name: 'AH', counterparty_iban: null, description: 'Boodschappen', category_id: 4, categorized_by: 'rule', is_internal_transfer: false, notes: null },
    ];

    const pace = calculateMonthlyPace({
      referenceIso: '2026-04-10',
      settings: baseSettings,
      categories,
      plannedItems: planned,
      goals,
      transactions: txs,
    });

    expect(pace.planned_income_cents).toBe(400000);
    expect(pace.optional_income_cents).toBe(100000);
    expect(pace.sinking_fund_monthly_cents).toBe(10000);
    expect(pace.variable_budget_cents).toBe(70000);
    expect(pace.actual_variable_spent_cents).toBe(45000);
    expect(pace.safe_to_spend_remaining_cents).toBe(25000);
    expect(pace.pace_status).toBe('let_op');
  });

  it('converts USD stock vesting bonuses to net EUR with Dutch special tax rate', () => {
    const usdStock = calculateBonusNetEurCents(
      {
        gross_amount_cents: 1000000, // $10,000
        currency: 'USD',
        fx_rate_override: null,
        tax_pct_override: null,
        net_manual_cents: null,
      },
      baseSettings
    );
    // 10000 * 0.92 = 9200 EUR gross * 0.505 = 4646 EUR net
    expect(usdStock.effective_fx_rate).toBe(0.92);
    expect(usdStock.effective_tax_pct).toBe(49.5);
    expect(usdStock.net_eur_cents).toBe(464600);
  });

  it('projects 12 months with seasonal income & flags buffer dips', () => {
    const accounts: Account[] = [
      { id: 1, connection_id: null, external_uid: null, institution_name: 'bunq', iban: 'NL01', name: 'Betaal', account_type: 'checking', source: 'manual', balance_cents: 220000, currency: 'EUR', default_category_id: null, include_in_safe_to_spend: true, include_in_net_worth: true, archived: false, updated_at: '2026-01-01' },
    ];
    const planned: PlannedItem[] = [
      { id: 1, kind: 'income', name: 'Salaris', amount_cents: 300000, frequency: 'monthly', due_day: 25, due_month: null, start_date: '2026-01-01', end_date: null, certainty: 'certain', category_id: 2, account_id: 1, account_hint: null, active: true, notes: null },
      { id: 2, kind: 'income', name: 'Vakantiegeld', amount_cents: 250000, frequency: 'yearly', due_day: 25, due_month: 5, start_date: '2026-01-01', end_date: null, certainty: 'certain', category_id: 2, account_id: 1, account_hint: null, active: true, notes: null },
      { id: 3, kind: 'fixed_expense', name: 'Vaste lasten', amount_cents: 250000, frequency: 'monthly', due_day: 1, due_month: null, start_date: '2026-01-01', end_date: null, certainty: 'certain', category_id: 3, account_id: 1, account_hint: null, active: true, notes: null },
      { id: 4, kind: 'sinking_fund', name: 'Grote jaarrekening', amount_cents: 150000, frequency: 'yearly', due_day: 10, due_month: 3, start_date: '2026-01-01', end_date: null, certainty: 'certain', category_id: null, account_id: 1, account_hint: null, active: true, notes: null },
    ];

    const pace = calculateMonthlyPace({
      referenceIso: '2026-01-15',
      settings: baseSettings,
      categories,
      plannedItems: planned,
      goals: [],
      transactions: [],
    });

    const proj = calculateTwelveMonthProjection({
      referenceIso: '2026-01-15',
      settings: baseSettings,
      accounts,
      plannedItems: planned,
      goals: [],
      pace,
    });

    expect(proj).toHaveLength(12);
    const march = proj.find((m) => m.cycle_start === '2026-03-01')!;
    expect(march.below_min_buffer).toBe(true);
    const may = proj.find((m) => m.cycle_start === '2026-05-01')!;
    expect(may.planned_income_cents).toBe(550000);
  });

  it('evaluates surplus_rest goals with assigned bonuses accurately', () => {
    const goals: Goal[] = [
      { id: 10, name: 'Hypotheekbuffer', goal_type: 'target_savings', target_amount_cents: 10000000, target_date: '2027-06-30', monthly_contribution_cents: 0, priority: 1, tracking_mode: 'virtual_allocation', allocation_mode: 'surplus_rest', linked_account_id: null, virtual_balance_cents: 8000000, notes: null, archived: false },
    ];
    const bonuses: BonusItem[] = [
      { id: 1, name: 'RSU Vesting', bonus_type: 'rsu_vesting', payout_date: '2027-01-25', gross_amount_cents: 3600000, currency: 'EUR', fx_rate_override: null, tax_pct_override: null, net_manual_cents: null, goal_id: 10, certainty: 'expected', active: true, notes: null },
    ];

    const res = calculateGoalProjections({
      referenceIso: '2026-11-27',
      goals,
      accounts: [],
      transactions: [],
      cycle: getCycleBounds('2026-11-27', 1),
      bonuses,
      settings: baseSettings,
      monthlySurplusForRestGoalsCents: 100000,
    });

    expect(res[0].effective_monthly_contribution_cents).toBe(100000);
    expect(res[0].assigned_bonuses_12m_net_cents).toBe(1818000);
    expect(res[0].on_track).toBe(true);
    expect(res[0].projected_completion_date).toBe('2027-01-31');
  });
});
