export type AccountSource = 'enable_banking' | 'csv' | 'degiro_csv' | 'manual';

export type AccountType =
  | 'checking'
  | 'savings'
  | 'investment'
  | 'cash'
  | 'mortgage'
  | 'debt'
  | 'asset';

export type CategoryKind =
  | 'income'
  | 'fixed_expense'
  | 'sinking_fund'
  | 'variable_expense'
  | 'goal_contribution'
  | 'internal_transfer';

export type CategorizedBy = 'transfer_auto' | 'rule' | 'account_default' | 'manual' | 'uncategorized';

export type RuleMatchField = 'counterparty_name' | 'counterparty_iban' | 'description' | 'any';
export type RuleMatchType = 'contains' | 'exact' | 'regex';
export type RuleDirection = 'in' | 'out' | 'any';

export type PlannedItemKind = 'income' | 'fixed_expense' | 'sinking_fund';
export type PlannedFrequency = 'monthly' | 'four_weekly' | 'quarterly' | 'yearly' | 'one_time';
export type PlannedCertainty = 'certain' | 'expected' | 'optional';

export type BonusType =
  | 'kwartaalbonus'
  | 'sign_on'
  | 'stay_bonus'
  | 'rsu_vesting'
  | 'dividend'
  | 'anders';

export type BonusCurrency = 'EUR' | 'USD' | 'GBP';

export type GoalType = 'target_savings' | 'monthly_recurring' | 'debt_payoff';
export type GoalTrackingMode = 'linked_account' | 'virtual_allocation';
export type GoalAllocationMode = 'fixed' | 'surplus_rest';

export type MortgageLoanType = 'annuity' | 'linear' | 'interest_only';

export type PaceStatus = 'op_koers' | 'let_op' | 'boven_budget';

export interface Settings {
  month_start_day: number;
  min_buffer_cents: number;
  pace_warn_threshold_pct: number;
  budget_warn_threshold_pct: number;
  notify_target: string;
  monthly_summary_hour: number;
  sync_interval_hours: number;
  enable_banking_app_id: string;
  enable_banking_redirect_url: string;
  privacy_mode_default: boolean;
  usd_eur_rate: number;
  gbp_eur_rate: number;
  default_bonus_tax_pct: number;
}

export interface EnableBankingConfigStatus {
  configured: boolean;
  app_id: string;
  redirect_url: string;
  has_private_key: boolean;
  key_fingerprint: string | null;
}

export interface BankConnection {
  id: number;
  session_id: string;
  aspsp_name: string;
  aspsp_country: string;
  valid_until: string;
  status: 'active' | 'expiring' | 'expired' | 'error';
  last_synced_at: string | null;
  last_error: string | null;
  created_at: string;
  days_remaining: number;
  account_count?: number;
}

export interface Account {
  id: number;
  connection_id: number | null;
  external_uid: string | null;
  institution_name: string;
  iban: string | null;
  name: string;
  account_type: AccountType;
  source: AccountSource;
  balance_cents: number;
  currency: string;
  default_category_id: number | null;
  include_in_safe_to_spend: boolean;
  include_in_net_worth: boolean;
  archived: boolean;
  updated_at: string;
}

export interface Category {
  id: number;
  name: string;
  kind: CategoryKind;
  monthly_budget_cents: number;
  color: string;
  icon: string;
  is_system: boolean;
}

export interface CategorizationRule {
  id: number;
  name: string;
  match_field: RuleMatchField;
  match_type: RuleMatchType;
  pattern: string;
  direction: RuleDirection;
  category_id: number;
  priority: number;
  active: boolean;
}

export interface Transaction {
  id: number;
  account_id: number;
  external_id: string | null;
  dedupe_hash: string;
  booking_date: string;
  value_date: string | null;
  amount_cents: number;
  currency: string;
  counterparty_name: string | null;
  counterparty_iban: string | null;
  description: string;
  category_id: number | null;
  categorized_by: CategorizedBy;
  is_internal_transfer: boolean;
  notes: string | null;
  account_name?: string;
  category_name?: string | null;
  category_color?: string | null;
  category_kind?: CategoryKind | null;
}

export interface PlannedItemTask {
  id: number;
  planned_item_id: number;
  planned_item_name?: string;
  monthly_saving_cents?: number;
  label: string;
  status: 'open' | 'done';
  notes: string | null;
}

export interface PlannedItem {
  id: number;
  kind: PlannedItemKind;
  name: string;
  amount_cents: number;
  frequency: PlannedFrequency;
  due_day: number;
  due_month: number | null;
  start_date: string;
  end_date: string | null;
  certainty: PlannedCertainty;
  category_id: number | null;
  account_id: number | null;
  account_hint: string | null;
  active: boolean;
  notes: string | null;
  tasks?: PlannedItemTask[];
}

export interface BonusItem {
  id: number;
  name: string;
  bonus_type: BonusType;
  payout_date: string;
  gross_amount_cents: number;
  currency: BonusCurrency;
  fx_rate_override: number | null;
  tax_pct_override: number | null;
  net_manual_cents: number | null;
  goal_id: number | null;
  certainty: PlannedCertainty;
  active: boolean;
  notes: string | null;
  effective_fx_rate?: number;
  effective_tax_pct?: number;
  net_eur_cents?: number;
  goal_name?: string | null;
}

export interface Goal {
  id: number;
  name: string;
  goal_type: GoalType;
  target_amount_cents: number;
  target_date: string | null;
  monthly_contribution_cents: number;
  priority: number;
  tracking_mode: GoalTrackingMode;
  allocation_mode: GoalAllocationMode;
  linked_account_id: number | null;
  virtual_balance_cents: number;
  notes: string | null;
  archived: boolean;
}

export interface PortfolioHolding {
  id: number;
  account_id: number;
  product_name: string;
  isin: string | null;
  quantity: number;
  price_cents: number;
  value_cents: number;
  currency: string;
  is_cash: boolean;
  imported_at: string;
}

export interface MortgagePart {
  id: number;
  account_id: number;
  name: string;
  loan_type: MortgageLoanType;
  original_principal_cents: number;
  interest_rate_bps: number;
  start_date: string;
  end_date: string;
  monthly_payment_cents: number | null;
  extra_repayments_cents: number;
  last_reconciled_date: string;
  last_reconciled_balance_cents: number;
  notes: string | null;
}

export interface MortgagePartCalculation {
  part: MortgagePart;
  current_balance_cents: number;
  monthly_payment_cents: number;
  monthly_interest_cents: number;
  monthly_principal_cents: number;
  months_remaining: number;
  paid_off_pct: number;
}

export interface NetWorthSnapshot {
  id: number;
  snapshot_date: string;
  assets_cents: number;
  debts_cents: number;
  net_worth_cents: number;
}

export interface CycleBounds {
  start: string;
  end: string;
  label: string;
  total_days: number;
  elapsed_days: number;
  remaining_days: number;
}

export interface CategoryBudgetProgress {
  category_id: number;
  category_name: string;
  color: string;
  budget_cents: number;
  spent_cents: number;
  remaining_cents: number;
  usage_pct: number;
  status: PaceStatus;
}

export interface MonthlyPaceResult {
  cycle: CycleBounds;
  planned_income_cents: number;
  planned_bonuses_net_cents: number;
  optional_income_cents: number;
  actual_income_cents: number;
  fixed_expenses_planned_cents: number;
  sinking_fund_monthly_cents: number;
  goal_contributions_planned_cents: number;
  monthly_surplus_for_rest_goals_cents: number;
  variable_budget_cents: number;
  actual_variable_spent_cents: number;
  actual_fixed_spent_cents: number;
  safe_to_spend_remaining_cents: number;
  safe_per_day_cents: number;
  safe_per_week_cents: number;
  expected_spent_by_today_cents: number;
  pace_delta_cents: number;
  pace_deviation_pct: number;
  pace_status: PaceStatus;
  projected_end_of_cycle_surplus_cents: number;
  savings_rate_pct: number;
  category_progress: CategoryBudgetProgress[];
}

export interface ProjectionMonth {
  cycle_start: string;
  cycle_end: string;
  label: string;
  planned_income_cents: number;
  bonuses_net_cents: number;
  fixed_and_periodic_cents: number;
  sinking_fund_cents: number;
  variable_budget_cents: number;
  goal_contributions_cents: number;
  net_cashflow_cents: number;
  ending_liquid_balance_cents: number;
  below_min_buffer: boolean;
}

export interface GoalProjection {
  goal: Goal;
  current_amount_cents: number;
  remaining_amount_cents: number;
  progress_pct: number;
  effective_monthly_contribution_cents: number;
  assigned_bonuses_12m_net_cents: number;
  required_monthly_cents: number | null;
  projected_completion_date: string | null;
  on_track: boolean;
  months_delay: number;
  monthly_contributed_this_cycle_cents: number;
}

export interface BucketSummary {
  bucket_name: string;
  account_id: number | null;
  current_balance_cents: number | null;
  monthly_required_cents: number;
  item_count: number;
  shortfall_cents: number | null;
}

export interface SteeringAlert {
  id: string;
  severity: 'info' | 'warning' | 'danger';
  title: string;
  message: string;
}

export interface DashboardPayload {
  as_of_date: string;
  net_worth_cents: number;
  total_assets_cents: number;
  total_debts_cents: number;
  liquid_balance_cents: number;
  investments_total_cents: number;
  mortgage_total_cents: number;
  pace: MonthlyPaceResult;
  projection: ProjectionMonth[];
  goals: GoalProjection[];
  upcoming_bonuses: BonusItem[];
  open_tasks: PlannedItemTask[];
  open_tasks_monthly_saving_cents: number;
  bucket_summaries: BucketSummary[];
  net_worth_history: NetWorthSnapshot[];
  alerts: SteeringAlert[];
  connections: BankConnection[];
  has_any_data: boolean;
  is_demo_loaded: boolean;
  ha_connected: boolean;
}
