import type Database from 'better-sqlite3';
import { toIsoDate } from '../../../shared/format.js';
import type {
  Account,
  BonusItem,
  BucketSummary,
  Category,
  DashboardPayload,
  Goal,
  NetWorthSnapshot,
  PlannedItem,
  PlannedItemTask,
  Settings,
  Transaction,
} from '../../../shared/types.js';
import { getSettings } from '../db/client.js';
import { isDemoDataLoaded } from '../db/demoData.js';
import { listBankConnections } from './enableBanking.js';
import { listMortgageParts, syncMortgageAccountBalance } from './mortgageEngine.js';
import {
  buildSteeringAlerts,
  calculateBonusNetEurCents,
  calculateGoalProjections,
  calculateMonthlyPace,
  calculateTwelveMonthProjection,
  getMonthlyReserveCents,
} from './steeringEngine.js';

export function listAccounts(db: Database.Database, includeArchived = false): Account[] {
  const where = includeArchived ? '' : 'WHERE archived = 0';
  const rows = db
    .prepare(`SELECT * FROM accounts ${where} ORDER BY account_type ASC, institution_name ASC, name ASC`)
    .all() as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: Number(r.id),
    connection_id: r.connection_id == null ? null : Number(r.connection_id),
    external_uid: r.external_uid == null ? null : String(r.external_uid),
    institution_name: String(r.institution_name),
    iban: r.iban == null ? null : String(r.iban),
    name: String(r.name),
    account_type: String(r.account_type) as Account['account_type'],
    source: String(r.source) as Account['source'],
    balance_cents: Number(r.balance_cents),
    currency: String(r.currency),
    default_category_id: r.default_category_id == null ? null : Number(r.default_category_id),
    include_in_safe_to_spend: Boolean(r.include_in_safe_to_spend),
    include_in_net_worth: Boolean(r.include_in_net_worth),
    archived: Boolean(r.archived),
    updated_at: String(r.updated_at),
  }));
}

export function listCategories(db: Database.Database): Category[] {
  const rows = db
    .prepare(`SELECT * FROM categories ORDER BY kind ASC, name ASC`)
    .all() as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    kind: String(r.kind) as Category['kind'],
    monthly_budget_cents: Number(r.monthly_budget_cents),
    color: String(r.color),
    icon: String(r.icon),
    is_system: Boolean(r.is_system),
  }));
}

export function listTasks(db: Database.Database, onlyOpen = false): PlannedItemTask[] {
  const where = onlyOpen ? `WHERE t.status = 'open'` : '';
  const rows = db
    .prepare(
      `SELECT t.*, p.name as planned_item_name, p.amount_cents as monthly_saving_cents
       FROM planned_item_tasks t
       JOIN planned_items p ON p.id = t.planned_item_id
       ${where}
       ORDER BY t.status ASC, t.id ASC`
    )
    .all() as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: Number(r.id),
    planned_item_id: Number(r.planned_item_id),
    planned_item_name: String(r.planned_item_name),
    monthly_saving_cents: Number(r.monthly_saving_cents),
    label: String(r.label),
    status: String(r.status) as PlannedItemTask['status'],
    notes: r.notes == null ? null : String(r.notes),
  }));
}

export function listPlannedItems(db: Database.Database): PlannedItem[] {
  const rows = db
    .prepare(`SELECT * FROM planned_items ORDER BY kind ASC, active DESC, due_day ASC, name ASC`)
    .all() as Array<Record<string, unknown>>;
  const allTasks = listTasks(db, false);
  const tasksByItem = new Map<number, PlannedItemTask[]>();
  for (const t of allTasks) {
    const arr = tasksByItem.get(t.planned_item_id) ?? [];
    arr.push(t);
    tasksByItem.set(t.planned_item_id, arr);
  }

  return rows.map((r) => {
    const id = Number(r.id);
    return {
      id,
      kind: String(r.kind) as PlannedItem['kind'],
      name: String(r.name),
      amount_cents: Number(r.amount_cents),
      frequency: String(r.frequency) as PlannedItem['frequency'],
      due_day: Number(r.due_day),
      due_month: r.due_month == null ? null : Number(r.due_month),
      start_date: String(r.start_date),
      end_date: r.end_date == null ? null : String(r.end_date),
      certainty: String(r.certainty) as PlannedItem['certainty'],
      category_id: r.category_id == null ? null : Number(r.category_id),
      account_id: r.account_id == null ? null : Number(r.account_id),
      account_hint: r.account_hint == null ? null : String(r.account_hint),
      active: Boolean(r.active),
      notes: r.notes == null ? null : String(r.notes),
      tasks: tasksByItem.get(id) ?? [],
    };
  });
}

export function listBonuses(db: Database.Database, settings?: Settings): BonusItem[] {
  const effSettings = settings ?? getSettings(db);
  const rows = db
    .prepare(
      `SELECT b.*, g.name as goal_name
       FROM bonuses b
       LEFT JOIN goals g ON g.id = b.goal_id
       ORDER BY b.payout_date ASC, b.id ASC`
    )
    .all() as Array<Record<string, unknown>>;

  return rows.map((r) => {
    const base: BonusItem = {
      id: Number(r.id),
      name: String(r.name),
      bonus_type: String(r.bonus_type) as BonusItem['bonus_type'],
      payout_date: String(r.payout_date),
      gross_amount_cents: Number(r.gross_amount_cents),
      currency: String(r.currency) as BonusItem['currency'],
      fx_rate_override: r.fx_rate_override == null ? null : Number(r.fx_rate_override),
      tax_pct_override: r.tax_pct_override == null ? null : Number(r.tax_pct_override),
      net_manual_cents: r.net_manual_cents == null ? null : Number(r.net_manual_cents),
      goal_id: r.goal_id == null ? null : Number(r.goal_id),
      certainty: String(r.certainty) as BonusItem['certainty'],
      active: Boolean(r.active),
      notes: r.notes == null ? null : String(r.notes),
      goal_name: r.goal_name == null ? null : String(r.goal_name),
    };
    const calc = calculateBonusNetEurCents(base, effSettings);
    return { ...base, ...calc };
  });
}

export function listGoals(db: Database.Database): Goal[] {
  const rows = db
    .prepare(`SELECT * FROM goals WHERE archived = 0 ORDER BY priority ASC, id ASC`)
    .all() as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    goal_type: String(r.goal_type) as Goal['goal_type'],
    target_amount_cents: Number(r.target_amount_cents),
    target_date: r.target_date == null ? null : String(r.target_date),
    monthly_contribution_cents: Number(r.monthly_contribution_cents),
    priority: Number(r.priority),
    tracking_mode: String(r.tracking_mode) as Goal['tracking_mode'],
    allocation_mode: (r.allocation_mode ? String(r.allocation_mode) : 'fixed') as Goal['allocation_mode'],
    linked_account_id: r.linked_account_id == null ? null : Number(r.linked_account_id),
    virtual_balance_cents: Number(r.virtual_balance_cents),
    notes: r.notes == null ? null : String(r.notes),
    archived: Boolean(r.archived),
  }));
}

export function listTransactions(
  db: Database.Database,
  filters: {
    startDate?: string;
    endDate?: string;
    accountId?: number;
    categoryId?: number;
    hideTransfers?: boolean;
    search?: string;
    limit?: number;
  } = {}
): Transaction[] {
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};

  if (filters.startDate) {
    clauses.push('t.booking_date >= @startDate');
    params.startDate = filters.startDate;
  }
  if (filters.endDate) {
    clauses.push('t.booking_date <= @endDate');
    params.endDate = filters.endDate;
  }
  if (filters.accountId) {
    clauses.push('t.account_id = @accountId');
    params.accountId = filters.accountId;
  }
  if (filters.categoryId) {
    clauses.push('t.category_id = @categoryId');
    params.categoryId = filters.categoryId;
  }
  if (filters.hideTransfers) {
    clauses.push('t.is_internal_transfer = 0');
  }
  if (filters.search && filters.search.trim()) {
    clauses.push(
      `(LOWER(COALESCE(t.counterparty_name,'')) LIKE @q OR LOWER(t.description) LIKE @q OR LOWER(COALESCE(t.notes,'')) LIKE @q)`
    );
    params.q = `%${filters.search.trim().toLowerCase()}%`;
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(2000, Math.max(1, filters.limit ?? 500));

  const rows = db
    .prepare(
      `SELECT t.*, a.name as account_name, c.name as category_name, c.color as category_color, c.kind as category_kind
       FROM transactions t
       LEFT JOIN accounts a ON a.id = t.account_id
       LEFT JOIN categories c ON c.id = t.category_id
       ${where}
       ORDER BY t.booking_date DESC, t.id DESC
       LIMIT ${limit}`
    )
    .all(params) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: Number(r.id),
    account_id: Number(r.account_id),
    external_id: r.external_id == null ? null : String(r.external_id),
    dedupe_hash: String(r.dedupe_hash),
    booking_date: String(r.booking_date),
    value_date: r.value_date == null ? null : String(r.value_date),
    amount_cents: Number(r.amount_cents),
    currency: String(r.currency),
    counterparty_name: r.counterparty_name == null ? null : String(r.counterparty_name),
    counterparty_iban: r.counterparty_iban == null ? null : String(r.counterparty_iban),
    description: String(r.description),
    category_id: r.category_id == null ? null : Number(r.category_id),
    categorized_by: String(r.categorized_by) as Transaction['categorized_by'],
    is_internal_transfer: Boolean(r.is_internal_transfer),
    notes: r.notes == null ? null : String(r.notes),
    account_name: r.account_name == null ? undefined : String(r.account_name),
    category_name: r.category_name == null ? null : String(r.category_name),
    category_color: r.category_color == null ? null : String(r.category_color),
    category_kind: r.category_kind == null ? null : (String(r.category_kind) as Category['kind']),
  }));
}

export function buildBucketSummaries(
  accounts: Account[],
  plannedItems: PlannedItem[]
): BucketSummary[] {
  const accById = new Map<number, Account>();
  const accByLowerName = new Map<string, Account>();
  for (const a of accounts) {
    accById.set(a.id, a);
    accByLowerName.set(a.name.toLowerCase(), a);
  }

  const buckets = new Map<string, { account: Account | null; monthly: number; count: number }>();

  for (const item of plannedItems) {
    if (!item.active || item.kind === 'income') continue;
    const monthly = getMonthlyReserveCents(item);
    if (monthly <= 0) continue;

    let linkedAcc = item.account_id ? accById.get(item.account_id) ?? null : null;
    if (!linkedAcc && item.account_hint) {
      const hintLower = item.account_hint.toLowerCase();
      linkedAcc =
        accByLowerName.get(hintLower) ??
        accounts.find((a) => a.name.toLowerCase().includes(hintLower)) ??
        null;
    }

    const bucketKey = linkedAcc ? linkedAcc.name : item.account_hint || 'Niet gekoppeld';
    const entry = buckets.get(bucketKey) ?? { account: linkedAcc, monthly: 0, count: 0 };
    entry.monthly += monthly;
    entry.count += 1;
    if (!entry.account && linkedAcc) entry.account = linkedAcc;
    buckets.set(bucketKey, entry);
  }

  return Array.from(buckets.entries())
    .map(([bucketName, v]) => {
      const bal = v.account ? v.account.balance_cents : null;
      return {
        bucket_name: bucketName,
        account_id: v.account?.id ?? null,
        current_balance_cents: bal,
        monthly_required_cents: v.monthly,
        item_count: v.count,
        shortfall_cents: bal !== null ? Math.max(0, v.monthly - bal) : null,
      };
    })
    .sort((a, b) => b.monthly_required_cents - a.monthly_required_cents);
}

export function recordNetWorthSnapshot(db: Database.Database, snapshotDateIso: string): void {
  const accounts = listAccounts(db);
  if (accounts.length === 0) return;

  let assets = 0;
  let debts = 0;
  for (const a of accounts) {
    if (!a.include_in_net_worth) continue;
    if (a.balance_cents >= 0) assets += a.balance_cents;
    else debts += Math.abs(a.balance_cents);
  }

  db.prepare(
    `INSERT INTO net_worth_snapshots (snapshot_date, assets_cents, debts_cents, net_worth_cents)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(snapshot_date) DO UPDATE SET
       assets_cents = excluded.assets_cents,
       debts_cents = excluded.debts_cents,
       net_worth_cents = excluded.net_worth_cents`
  ).run(snapshotDateIso, assets, debts, assets - debts);
}

export function buildDashboard(
  db: Database.Database,
  referenceIso = toIsoDate(new Date())
): DashboardPayload {
  const mortgageParts = listMortgageParts(db);
  const mortgageAccIds = new Set(mortgageParts.map((p) => p.account_id));
  for (const accId of mortgageAccIds) {
    syncMortgageAccountBalance(db, accId, referenceIso);
  }

  const settings = getSettings(db);
  const accounts = listAccounts(db);
  const categories = listCategories(db);
  const plannedItems = listPlannedItems(db);
  const goals = listGoals(db);
  const bonuses = listBonuses(db, settings);
  const openTasks = listTasks(db, true);
  const connections = listBankConnections(db);

  const windowStart = toIsoDate(new Date(new Date(referenceIso).getTime() - 65 * 86_400_000));
  const recentTxs = listTransactions(db, { startDate: windowStart, limit: 2000 });

  let totalAssets = 0;
  let totalDebts = 0;
  let liquidBalance = 0;
  let investmentsTotal = 0;
  let mortgageTotal = 0;

  for (const a of accounts) {
    if (a.include_in_net_worth) {
      if (a.balance_cents >= 0) totalAssets += a.balance_cents;
      else totalDebts += Math.abs(a.balance_cents);
    }
    if (a.include_in_safe_to_spend) {
      liquidBalance += a.balance_cents;
    }
    if (a.account_type === 'investment') {
      investmentsTotal += a.balance_cents;
    }
    if (a.account_type === 'mortgage') {
      mortgageTotal += Math.abs(a.balance_cents);
    }
  }

  // If no bank accounts are synced yet, include virtual goal balances in total assets preview so net worth isn't misleadingly €0
  if (accounts.length === 0 && goals.length > 0) {
    for (const g of goals) {
      if (g.tracking_mode === 'virtual_allocation' && g.goal_type === 'target_savings') {
        totalAssets += g.virtual_balance_cents;
      }
    }
  }

  if (accounts.length > 0) {
    recordNetWorthSnapshot(db, referenceIso);
  }

  const pace = calculateMonthlyPace({
    referenceIso,
    settings,
    categories,
    plannedItems,
    goals,
    transactions: recentTxs,
    bonuses,
  });

  const projection = calculateTwelveMonthProjection({
    referenceIso,
    settings,
    accounts,
    plannedItems,
    goals,
    pace,
    bonuses,
  });

  const goalProjections = calculateGoalProjections({
    referenceIso,
    goals,
    accounts,
    transactions: recentTxs,
    cycle: pace.cycle,
    bonuses,
    settings,
    monthlySurplusForRestGoalsCents: pace.monthly_surplus_for_rest_goals_cents,
  });

  const alerts = buildSteeringAlerts({ pace, projection, connections, settings });
  const bucketSummaries = buildBucketSummaries(accounts, plannedItems);
  const upcomingBonuses = bonuses.filter((b) => b.active && b.payout_date >= referenceIso).slice(0, 12);
  const openTasksMonthlySaving = openTasks.reduce((s, t) => s + (t.monthly_saving_cents ?? 0), 0);

  const historyRows = db
    .prepare(`SELECT * FROM net_worth_snapshots ORDER BY snapshot_date ASC LIMIT 36`)
    .all() as Array<Record<string, unknown>>;

  const netWorthHistory: NetWorthSnapshot[] = historyRows.map((r) => ({
    id: Number(r.id),
    snapshot_date: String(r.snapshot_date),
    assets_cents: Number(r.assets_cents),
    debts_cents: Number(r.debts_cents),
    net_worth_cents: Number(r.net_worth_cents),
  }));

  return {
    as_of_date: referenceIso,
    net_worth_cents: totalAssets - totalDebts,
    total_assets_cents: totalAssets,
    total_debts_cents: totalDebts,
    liquid_balance_cents: liquidBalance,
    investments_total_cents: investmentsTotal,
    mortgage_total_cents: mortgageTotal,
    pace,
    projection,
    goals: goalProjections,
    upcoming_bonuses: upcomingBonuses,
    open_tasks: openTasks,
    open_tasks_monthly_saving_cents: openTasksMonthlySaving,
    bucket_summaries: bucketSummaries,
    net_worth_history: netWorthHistory,
    alerts,
    connections,
    has_any_data: accounts.length > 0 || plannedItems.length > 0 || goals.length > 0 || bonuses.length > 0,
    is_demo_loaded: isDemoDataLoaded(db),
    ha_connected: Boolean(process.env.SUPERVISOR_TOKEN),
  };
}
