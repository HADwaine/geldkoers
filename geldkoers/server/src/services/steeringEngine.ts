import {
  formatDateNl,
  formatMonthShortNl,
  parseIsoDateUtc,
  toIsoDate,
} from '../../../shared/format.js';
import type {
  Account,
  BankConnection,
  BonusItem,
  Category,
  CategoryBudgetProgress,
  CycleBounds,
  Goal,
  GoalProjection,
  MonthlyPaceResult,
  PaceStatus,
  PlannedItem,
  ProjectionMonth,
  Settings,
  SteeringAlert,
  Transaction,
} from '../../../shared/types.js';

function daysInMonthUtc(year: number, monthIndex0: number): number {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

function clampDay(year: number, monthIndex0: number, day: number): number {
  return Math.min(Math.max(1, day), daysInMonthUtc(year, monthIndex0));
}

function addDaysUtc(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

function addMonthsClamped(year: number, monthIndex0: number, deltaMonths: number, anchorDay: number): Date {
  const target = new Date(Date.UTC(year, monthIndex0 + deltaMonths, 1));
  const y = target.getUTCFullYear();
  const m = target.getUTCMonth();
  return new Date(Date.UTC(y, m, clampDay(y, m, anchorDay)));
}

/**
 * Computes net EUR value of a gross bonus / RSU / GSU vesting using currency rate & Dutch special tax rate.
 */
export function calculateBonusNetEurCents(
  bonus: Pick<
    BonusItem,
    'gross_amount_cents' | 'currency' | 'fx_rate_override' | 'tax_pct_override' | 'net_manual_cents'
  >,
  settings: Pick<Settings, 'usd_eur_rate' | 'gbp_eur_rate' | 'default_bonus_tax_pct'>
): { effective_fx_rate: number; effective_tax_pct: number; net_eur_cents: number } {
  const fxRate =
    bonus.fx_rate_override ??
    (bonus.currency === 'USD'
      ? settings.usd_eur_rate
      : bonus.currency === 'GBP'
        ? settings.gbp_eur_rate
        : 1);

  const taxPct = bonus.tax_pct_override ?? settings.default_bonus_tax_pct;
  const grossEurCents = Math.round(bonus.gross_amount_cents * fxRate);
  const netEurCents =
    bonus.net_manual_cents !== null && bonus.net_manual_cents !== undefined
      ? bonus.net_manual_cents
      : Math.round(grossEurCents * (1 - taxPct / 100));

  return {
    effective_fx_rate: fxRate,
    effective_tax_pct: taxPct,
    net_eur_cents: Math.max(0, netEurCents),
  };
}

/**
 * Computes financial month cycle boundaries for any configurable month_start_day (1..28).
 */
export function getCycleBounds(referenceIso: string, monthStartDay: number): CycleBounds {
  const safeStartDay = Math.min(28, Math.max(1, Math.round(monthStartDay)));
  const ref = parseIsoDateUtc(referenceIso);
  const y = ref.getUTCFullYear();
  const m = ref.getUTCMonth();
  const d = ref.getUTCDate();

  let start: Date;
  let nextStart: Date;

  if (d >= safeStartDay) {
    start = new Date(Date.UTC(y, m, clampDay(y, m, safeStartDay)));
    nextStart = addMonthsClamped(y, m, 1, safeStartDay);
  } else {
    start = addMonthsClamped(y, m, -1, safeStartDay);
    nextStart = new Date(Date.UTC(y, m, clampDay(y, m, safeStartDay)));
  }

  const end = addDaysUtc(nextStart, -1);
  const totalDays = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
  const elapsedRaw = Math.round((ref.getTime() - start.getTime()) / 86_400_000) + 1;
  const elapsedDays = Math.min(totalDays, Math.max(1, elapsedRaw));
  const remainingDays = Math.max(1, totalDays - elapsedDays + 1);

  const label =
    safeStartDay === 1
      ? formatMonthShortNl(start.getUTCFullYear(), start.getUTCMonth())
      : `${formatDateNl(toIsoDate(start))} – ${formatDateNl(toIsoDate(end))}`;

  return {
    start: toIsoDate(start),
    end: toIsoDate(end),
    label,
    total_days: totalDays,
    elapsed_days: elapsedDays,
    remaining_days: remainingDays,
  };
}

export function getCycleAtOffset(
  baseCycle: CycleBounds,
  monthOffset: number,
  monthStartDay: number
): CycleBounds {
  const safeStartDay = Math.min(28, Math.max(1, Math.round(monthStartDay)));
  const baseStart = parseIsoDateUtc(baseCycle.start);
  const start = addMonthsClamped(
    baseStart.getUTCFullYear(),
    baseStart.getUTCMonth(),
    monthOffset,
    safeStartDay
  );
  const nextStart = addMonthsClamped(
    start.getUTCFullYear(),
    start.getUTCMonth(),
    1,
    safeStartDay
  );
  const end = addDaysUtc(nextStart, -1);
  const totalDays = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;

  const labelAnchor = safeStartDay <= 15 ? start : end;
  const label = formatMonthShortNl(labelAnchor.getUTCFullYear(), labelAnchor.getUTCMonth());

  return {
    start: toIsoDate(start),
    end: toIsoDate(end),
    label,
    total_days: totalDays,
    elapsed_days: 0,
    remaining_days: totalDays,
  };
}

/**
 * Counts how many times a planned item falls within [cycleStart, cycleEnd] inclusive.
 */
export function countOccurrencesInCycle(
  item: PlannedItem,
  cycleStartIso: string,
  cycleEndIso: string
): number {
  if (!item.active) return 0;

  const cStart = parseIsoDateUtc(cycleStartIso);
  const cEnd = parseIsoDateUtc(cycleEndIso);
  const itemStart = parseIsoDateUtc(item.start_date);
  const itemEnd = item.end_date ? parseIsoDateUtc(item.end_date) : null;

  if (itemStart > cEnd) return 0;
  if (itemEnd && itemEnd < cStart) return 0;

  if (item.frequency === 'one_time') {
    return itemStart >= cStart && itemStart <= cEnd ? 1 : 0;
  }

  if (item.frequency === 'four_weekly') {
    let cursor = new Date(itemStart.getTime());
    if (cursor < cStart) {
      const diffDays = Math.floor((cStart.getTime() - cursor.getTime()) / 86_400_000);
      const steps = Math.floor(diffDays / 28);
      cursor = addDaysUtc(cursor, steps * 28);
      while (cursor < cStart) cursor = addDaysUtc(cursor, 28);
    }
    let count = 0;
    while (cursor <= cEnd) {
      if (!itemEnd || cursor <= itemEnd) count += 1;
      cursor = addDaysUtc(cursor, 28);
    }
    return count;
  }

  const startMonth = new Date(Date.UTC(cStart.getUTCFullYear(), cStart.getUTCMonth(), 1));
  const endMonth = new Date(Date.UTC(cEnd.getUTCFullYear(), cEnd.getUTCMonth(), 1));
  let count = 0;
  let cur = startMonth;

  const anchorMonth1 = item.due_month ?? itemStart.getUTCMonth() + 1;

  while (cur <= endMonth) {
    const y = cur.getUTCFullYear();
    const m0 = cur.getUTCMonth();
    const m1 = m0 + 1;

    let monthMatches = false;
    if (item.frequency === 'monthly') {
      monthMatches = true;
    } else if (item.frequency === 'yearly') {
      monthMatches = m1 === anchorMonth1;
    } else if (item.frequency === 'quarterly') {
      monthMatches = ((m1 - anchorMonth1) % 3 + 3) % 3 === 0;
    }

    if (monthMatches) {
      const dueDate = new Date(Date.UTC(y, m0, clampDay(y, m0, item.due_day)));
      if (dueDate >= cStart && dueDate <= cEnd && dueDate >= itemStart && (!itemEnd || dueDate <= itemEnd)) {
        count += 1;
      }
    }

    cur = new Date(Date.UTC(y, m0 + 1, 1));
  }

  return count;
}

export function getMonthlyReserveCents(item: PlannedItem): number {
  if (!item.active) return 0;
  switch (item.frequency) {
    case 'monthly':
      return item.amount_cents;
    case 'four_weekly':
      return Math.round((item.amount_cents * 13) / 12);
    case 'quarterly':
      return Math.round(item.amount_cents / 3);
    case 'yearly':
      return Math.round(item.amount_cents / 12);
    case 'one_time':
      return 0;
  }
}

export function calculateMonthlyPace(params: {
  referenceIso: string;
  settings: Settings;
  categories: Category[];
  plannedItems: PlannedItem[];
  goals: Goal[];
  transactions: Transaction[];
  bonuses?: BonusItem[];
}): MonthlyPaceResult {
  const { referenceIso, settings, categories, plannedItems, goals, transactions, bonuses = [] } = params;
  const cycle = getCycleBounds(referenceIso, settings.month_start_day);

  const catMap = new Map<number, Category>();
  for (const c of categories) catMap.set(c.id, c);

  let plannedIncome = 0;
  let optionalIncome = 0;
  let fixedExpensesPlanned = 0;
  let sinkingFundMonthly = 0;

  for (const item of plannedItems) {
    if (!item.active) continue;
    const occ = countOccurrencesInCycle(item, cycle.start, cycle.end);

    if (item.kind === 'income') {
      if (item.certainty === 'optional') {
        optionalIncome += item.amount_cents * occ;
      } else {
        plannedIncome += item.amount_cents * occ;
      }
    } else if (item.kind === 'fixed_expense') {
      fixedExpensesPlanned += item.amount_cents * occ;
    } else if (item.kind === 'sinking_fund') {
      if (item.frequency === 'one_time') {
        sinkingFundMonthly += item.amount_cents * occ;
      } else {
        sinkingFundMonthly += getMonthlyReserveCents(item);
      }
    }
  }

  let plannedBonusesNet = 0;
  for (const b of bonuses) {
    if (!b.active) continue;
    if (b.payout_date < cycle.start || b.payout_date > cycle.end) continue;
    const { net_eur_cents } = calculateBonusNetEurCents(b, settings);
    if (b.certainty === 'optional') {
      optionalIncome += net_eur_cents;
    } else {
      plannedBonusesNet += net_eur_cents;
    }
  }

  const goalContributionsPlanned = goals
    .filter((g) => !g.archived)
    .reduce((sum, g) => sum + Math.max(0, g.monthly_contribution_cents), 0);

  let actualIncome = 0;
  let actualFixedSpent = 0;
  let actualVariableSpent = 0;
  const spentByCategory = new Map<number, number>();

  for (const tx of transactions) {
    if (tx.booking_date < cycle.start || tx.booking_date > cycle.end) continue;
    if (tx.is_internal_transfer) continue;

    const cat = tx.category_id ? catMap.get(tx.category_id) : undefined;
    if (cat?.kind === 'internal_transfer') continue;

    if (tx.amount_cents > 0) {
      if (!cat || cat.kind === 'income') {
        actualIncome += tx.amount_cents;
      } else if (cat.kind === 'variable_expense') {
        actualVariableSpent = Math.max(0, actualVariableSpent - tx.amount_cents);
        spentByCategory.set(cat.id, Math.max(0, (spentByCategory.get(cat.id) ?? 0) - tx.amount_cents));
      }
    } else if (tx.amount_cents < 0) {
      const absAmt = Math.abs(tx.amount_cents);
      if (cat?.kind === 'fixed_expense' || cat?.kind === 'sinking_fund') {
        actualFixedSpent += absAmt;
      } else if (cat?.kind === 'goal_contribution') {
        // Counted towards goals
      } else {
        actualVariableSpent += absAmt;
        if (cat) {
          spentByCategory.set(cat.id, (spentByCategory.get(cat.id) ?? 0) + absAmt);
        }
      }
    }
  }

  const variableCategories = categories.filter((c) => c.kind === 'variable_expense');
  const sumCategoryBudgets = variableCategories.reduce(
    (sum, c) => sum + Math.max(0, c.monthly_budget_cents),
    0
  );
  const effectiveIncomeBase = Math.max(plannedIncome, actualIncome);
  const cashflowRoomForVariable = Math.max(
    0,
    effectiveIncomeBase - fixedExpensesPlanned - sinkingFundMonthly - goalContributionsPlanned
  );

  const variableBudget =
    sumCategoryBudgets > 0
      ? effectiveIncomeBase > 0
        ? Math.min(sumCategoryBudgets, cashflowRoomForVariable)
        : sumCategoryBudgets
      : cashflowRoomForVariable;

  // Regular monthly surplus after fixed costs, sinking funds, fixed goals, and variable budget -> feeds "surplus_rest" goals
  const monthlySurplusForRestGoals = Math.max(
    0,
    effectiveIncomeBase -
      fixedExpensesPlanned -
      sinkingFundMonthly -
      goalContributionsPlanned -
      variableBudget
  );

  const safeRemaining = variableBudget - actualVariableSpent;
  const safePerDay = Math.round(safeRemaining / cycle.remaining_days);
  const safePerWeek = Math.round((safeRemaining / cycle.remaining_days) * Math.min(7, cycle.remaining_days));

  const expectedSpentByToday = Math.round(variableBudget * (cycle.elapsed_days / cycle.total_days));
  const paceDelta = actualVariableSpent - expectedSpentByToday;
  const paceDeviationPct =
    expectedSpentByToday > 0
      ? Math.round((paceDelta / expectedSpentByToday) * 1000) / 10
      : actualVariableSpent > 0
        ? 100
        : 0;

  let paceStatus: PaceStatus = 'op_koers';
  if (actualVariableSpent > variableBudget && variableBudget > 0) {
    paceStatus = 'boven_budget';
  } else if (paceDeviationPct > settings.pace_warn_threshold_pct) {
    paceStatus = 'let_op';
  }

  const dailyBurnRate = actualVariableSpent / cycle.elapsed_days;
  const projectedVariableTotal = Math.round(dailyBurnRate * cycle.total_days);
  const projectedSurplus =
    effectiveIncomeBase +
    plannedBonusesNet -
    Math.max(fixedExpensesPlanned, actualFixedSpent) -
    sinkingFundMonthly -
    goalContributionsPlanned -
    projectedVariableTotal;

  const totalIncomeWithBonus = effectiveIncomeBase + plannedBonusesNet;
  const totalPlannedSavings = goalContributionsPlanned + Math.max(0, projectedSurplus);
  const savingsRatePct =
    totalIncomeWithBonus > 0
      ? Math.round((totalPlannedSavings / totalIncomeWithBonus) * 1000) / 10
      : 0;

  const categoryProgress: CategoryBudgetProgress[] = variableCategories
    .map((c) => {
      const spent = spentByCategory.get(c.id) ?? 0;
      const budget = c.monthly_budget_cents;
      const remaining = budget - spent;
      const usagePct = budget > 0 ? Math.round((spent / budget) * 1000) / 10 : spent > 0 ? 100 : 0;
      let status: PaceStatus = 'op_koers';
      if (budget > 0 && spent > budget) status = 'boven_budget';
      else if (budget > 0 && usagePct >= settings.budget_warn_threshold_pct) status = 'let_op';

      return {
        category_id: c.id,
        category_name: c.name,
        color: c.color,
        budget_cents: budget,
        spent_cents: spent,
        remaining_cents: remaining,
        usage_pct: usagePct,
        status,
      };
    })
    .filter((cp) => cp.budget_cents > 0 || cp.spent_cents > 0)
    .sort((a, b) => b.usage_pct - a.usage_pct);

  return {
    cycle,
    planned_income_cents: plannedIncome,
    planned_bonuses_net_cents: plannedBonusesNet,
    optional_income_cents: optionalIncome,
    actual_income_cents: actualIncome,
    fixed_expenses_planned_cents: fixedExpensesPlanned,
    sinking_fund_monthly_cents: sinkingFundMonthly,
    goal_contributions_planned_cents: goalContributionsPlanned,
    monthly_surplus_for_rest_goals_cents: monthlySurplusForRestGoals,
    variable_budget_cents: variableBudget,
    actual_variable_spent_cents: actualVariableSpent,
    actual_fixed_spent_cents: actualFixedSpent,
    safe_to_spend_remaining_cents: safeRemaining,
    safe_per_day_cents: safePerDay,
    safe_per_week_cents: safePerWeek,
    expected_spent_by_today_cents: expectedSpentByToday,
    pace_delta_cents: paceDelta,
    pace_deviation_pct: paceDeviationPct,
    pace_status: paceStatus,
    projected_end_of_cycle_surplus_cents: projectedSurplus,
    savings_rate_pct: savingsRatePct,
    category_progress: categoryProgress,
  };
}

export function calculateTwelveMonthProjection(params: {
  referenceIso: string;
  settings: Settings;
  accounts: Account[];
  plannedItems: PlannedItem[];
  goals: Goal[];
  pace: MonthlyPaceResult;
  bonuses?: BonusItem[];
}): ProjectionMonth[] {
  const { settings, accounts, plannedItems, goals, pace, bonuses = [] } = params;
  const activeGoalsMonthly = goals
    .filter((g) => !g.archived)
    .reduce((sum, g) => sum + Math.max(0, g.monthly_contribution_cents), 0);

  let runningLiquid = accounts
    .filter((a) => !a.archived && a.include_in_safe_to_spend)
    .reduce((sum, a) => sum + a.balance_cents, 0);

  const months: ProjectionMonth[] = [];

  for (let offset = 0; offset < 12; offset++) {
    const cycle = getCycleAtOffset(pace.cycle, offset, settings.month_start_day);

    let income = 0;
    let bonusesNet = 0;
    let fixedAndPeriodic = 0;
    let sinkingMonthly = 0;

    for (const item of plannedItems) {
      if (!item.active) continue;
      const occ = countOccurrencesInCycle(item, cycle.start, cycle.end);

      if (item.kind === 'income') {
        if (item.certainty !== 'optional') {
          income += item.amount_cents * occ;
        }
      } else if (item.kind === 'fixed_expense') {
        fixedAndPeriodic += item.amount_cents * occ;
      } else if (item.kind === 'sinking_fund') {
        fixedAndPeriodic += item.amount_cents * occ;
        sinkingMonthly += getMonthlyReserveCents(item);
      }
    }

    for (const b of bonuses) {
      if (!b.active || b.certainty === 'optional') continue;
      if (b.payout_date >= cycle.start && b.payout_date <= cycle.end) {
        bonusesNet += calculateBonusNetEurCents(b, settings).net_eur_cents;
      }
    }

    const variableBudget = pace.variable_budget_cents;

    let netCashflow: number;
    if (offset === 0) {
      const remainingIncome = Math.max(0, income - pace.actual_income_cents);
      const remainingFixed = Math.max(0, fixedAndPeriodic - pace.actual_fixed_spent_cents);
      const remainingVariable = Math.max(0, variableBudget - pace.actual_variable_spent_cents);
      netCashflow = remainingIncome + bonusesNet - remainingFixed - remainingVariable - activeGoalsMonthly;
    } else {
      netCashflow = income + bonusesNet - fixedAndPeriodic - variableBudget - activeGoalsMonthly;
    }

    runningLiquid += netCashflow;

    months.push({
      cycle_start: cycle.start,
      cycle_end: cycle.end,
      label: cycle.label,
      planned_income_cents: income,
      bonuses_net_cents: bonusesNet,
      fixed_and_periodic_cents: fixedAndPeriodic,
      sinking_fund_cents: sinkingMonthly,
      variable_budget_cents: variableBudget,
      goal_contributions_cents: activeGoalsMonthly,
      net_cashflow_cents: netCashflow,
      ending_liquid_balance_cents: runningLiquid,
      below_min_buffer: runningLiquid < settings.min_buffer_cents,
    });
  }

  return months;
}

export function calculateGoalProjections(params: {
  referenceIso: string;
  goals: Goal[];
  accounts: Account[];
  transactions: Transaction[];
  cycle: CycleBounds;
  bonuses?: BonusItem[];
  settings?: Settings;
  monthlySurplusForRestGoalsCents?: number;
}): GoalProjection[] {
  const {
    referenceIso,
    goals,
    accounts,
    transactions,
    cycle,
    bonuses = [],
    settings,
    monthlySurplusForRestGoalsCents = 0,
  } = params;
  const accMap = new Map<number, Account>();
  for (const a of accounts) accMap.set(a.id, a);

  const refDate = parseIsoDateUtc(referenceIso);
  const oneYearAheadIso = toIsoDate(
    new Date(Date.UTC(refDate.getUTCFullYear() + 1, refDate.getUTCMonth(), refDate.getUTCDate()))
  );

  const activeGoals = goals
    .filter((g) => !g.archived)
    .sort((a, b) => a.priority - b.priority || a.id - b.id);

  // Split surplus_rest across surplus_rest goals that still have remaining amount (top-priority first)
  let remainingSurplusPool = Math.max(0, monthlySurplusForRestGoalsCents);

  return activeGoals.map((goal) => {
    const linked = goal.linked_account_id ? accMap.get(goal.linked_account_id) : undefined;

    const assignedFutureBonuses = bonuses
      .filter((b) => b.active && b.certainty !== 'optional' && b.goal_id === goal.id && b.payout_date >= referenceIso)
      .sort((a, b) => a.payout_date.localeCompare(b.payout_date));

    const bonusNet = (b: BonusItem) =>
      settings
        ? calculateBonusNetEurCents(b, settings).net_eur_cents
        : b.net_manual_cents ?? b.gross_amount_cents;

    const assignedBonuses12mNet = assignedFutureBonuses
      .filter((b) => b.payout_date <= oneYearAheadIso)
      .reduce((sum, b) => sum + bonusNet(b), 0);

    const monthlyContributed = transactions
      .filter((tx) => {
        if (tx.booking_date < cycle.start || tx.booking_date > cycle.end) return false;
        if (goal.linked_account_id && tx.account_id === goal.linked_account_id && tx.amount_cents > 0) {
          return true;
        }
        if (goal.goal_type === 'monthly_recurring' && tx.category_kind === 'goal_contribution' && tx.amount_cents < 0) {
          return true;
        }
        return false;
      })
      .reduce((sum, tx) => sum + Math.abs(tx.amount_cents), 0);

    if (goal.goal_type === 'monthly_recurring') {
      const current = monthlyContributed;
      const target = Math.max(1, goal.target_amount_cents || goal.monthly_contribution_cents);
      const progressPct = Math.min(100, Math.round((current / target) * 1000) / 10);
      return {
        goal,
        current_amount_cents: current,
        remaining_amount_cents: Math.max(0, target - current),
        progress_pct: progressPct,
        effective_monthly_contribution_cents: target,
        assigned_bonuses_12m_net_cents: assignedBonuses12mNet,
        required_monthly_cents: target,
        projected_completion_date: null,
        on_track: current >= target || cycle.elapsed_days < cycle.total_days - 3,
        months_delay: 0,
        monthly_contributed_this_cycle_cents: monthlyContributed,
      };
    }

    let currentAmount: number;
    let remaining: number;
    let progressPct: number;

    if (goal.goal_type === 'debt_payoff') {
      currentAmount =
        goal.tracking_mode === 'linked_account' && linked
          ? Math.abs(linked.balance_cents)
          : goal.virtual_balance_cents;
      remaining = Math.max(0, currentAmount - goal.target_amount_cents);
      progressPct =
        currentAmount <= goal.target_amount_cents
          ? 100
          : Math.min(
              100,
              Math.max(
                0,
                Math.round(
                  ((Math.max(currentAmount, goal.target_amount_cents + 1) - remaining) /
                    Math.max(currentAmount, 1)) *
                    1000
                ) / 10
              )
            );
    } else {
      currentAmount =
        goal.tracking_mode === 'linked_account' && linked
          ? Math.max(0, linked.balance_cents)
          : Math.max(0, goal.virtual_balance_cents);
      remaining = Math.max(0, goal.target_amount_cents - currentAmount);
      progressPct =
        goal.target_amount_cents > 0
          ? Math.min(100, Math.round((currentAmount / goal.target_amount_cents) * 1000) / 10)
          : 100;
    }

    let extraMonthlyFromRest = 0;
    if (goal.allocation_mode === 'surplus_rest' && remaining > 0 && remainingSurplusPool > 0) {
      extraMonthlyFromRest = remainingSurplusPool;
      remainingSurplusPool = 0; // waterfall to highest-priority unfinished rest goal
    }
    const effectiveMonthly = goal.monthly_contribution_cents + extraMonthlyFromRest;

    return finalizeDateGoal({
      goal,
      currentAmountCents: currentAmount,
      remainingCents: remaining,
      progressPct,
      effectiveMonthlyCents: effectiveMonthly,
      assignedFutureBonuses,
      assignedBonuses12mNet,
      bonusNet,
      monthlyContributed,
      refDate,
    });
  });
}

function finalizeDateGoal(params: {
  goal: Goal;
  currentAmountCents: number;
  remainingCents: number;
  progressPct: number;
  effectiveMonthlyCents: number;
  assignedFutureBonuses: BonusItem[];
  assignedBonuses12mNet: number;
  bonusNet: (b: BonusItem) => number;
  monthlyContributed: number;
  refDate: Date;
}): GoalProjection {
  const {
    goal,
    currentAmountCents,
    remainingCents,
    progressPct,
    effectiveMonthlyCents,
    assignedFutureBonuses,
    assignedBonuses12mNet,
    bonusNet,
    monthlyContributed,
    refDate,
  } = params;

  let requiredMonthly: number | null = null;
  let monthsToTarget: number | null = null;

  if (goal.target_date) {
    const targetDate = parseIsoDateUtc(goal.target_date);
    const monthsDiff =
      (targetDate.getUTCFullYear() - refDate.getUTCFullYear()) * 12 +
      (targetDate.getUTCMonth() - refDate.getUTCMonth());
    monthsToTarget = Math.max(1, monthsDiff);
    const bonusesBeforeTarget = assignedFutureBonuses
      .filter((b) => b.payout_date <= goal.target_date!)
      .reduce((s, b) => s + bonusNet(b), 0);
    const remainingAfterBonuses = Math.max(0, remainingCents - bonusesBeforeTarget);
    requiredMonthly = remainingAfterBonuses > 0 ? Math.ceil(remainingAfterBonuses / monthsToTarget) : 0;
  }

  let projectedDate: string | null = null;
  let monthsNeeded = 0;

  if (remainingCents === 0) {
    projectedDate = toIsoDate(refDate);
    monthsNeeded = 0;
  } else if (effectiveMonthlyCents > 0 || assignedFutureBonuses.length > 0) {
    // Simulate month-by-month up to 360 months incorporating both regular monthly inflow and exact bonus payout months
    let rem = remainingCents;
    let m = 0;
    while (rem > 0 && m < 360) {
      const mStart = new Date(Date.UTC(refDate.getUTCFullYear(), refDate.getUTCMonth() + m, 1));
      const mEnd = new Date(Date.UTC(refDate.getUTCFullYear(), refDate.getUTCMonth() + m + 1, 0));
      const mStartIso = toIsoDate(mStart);
      const mEndIso = toIsoDate(mEnd);

      const monthBonuses = assignedFutureBonuses
        .filter((b) => b.payout_date >= mStartIso && b.payout_date <= mEndIso)
        .reduce((s, b) => s + bonusNet(b), 0);

      rem -= effectiveMonthlyCents + monthBonuses;
      m += 1;
      if (rem <= 0) {
        projectedDate = mEndIso;
        monthsNeeded = m;
        break;
      }
      if (effectiveMonthlyCents === 0 && assignedFutureBonuses.every((b) => b.payout_date <= mEndIso)) {
        break;
      }
    }
  }

  const monthsDelay =
    monthsToTarget !== null && remainingCents > 0
      ? projectedDate !== null
        ? Math.max(0, monthsNeeded - monthsToTarget)
        : 99
      : 0;

  const onTrack =
    remainingCents === 0 ||
    (monthsDelay === 0 && (requiredMonthly === null || effectiveMonthlyCents >= requiredMonthly));

  return {
    goal,
    current_amount_cents: currentAmountCents,
    remaining_amount_cents: remainingCents,
    progress_pct: progressPct,
    effective_monthly_contribution_cents: effectiveMonthlyCents,
    assigned_bonuses_12m_net_cents: assignedBonuses12mNet,
    required_monthly_cents: requiredMonthly,
    projected_completion_date: projectedDate,
    on_track: onTrack,
    months_delay: monthsDelay,
    monthly_contributed_this_cycle_cents: monthlyContributed,
  };
}

export function buildSteeringAlerts(params: {
  pace: MonthlyPaceResult;
  projection: ProjectionMonth[];
  connections: BankConnection[];
  settings: Settings;
}): SteeringAlert[] {
  const { pace, projection, connections, settings } = params;
  const alerts: SteeringAlert[] = [];

  if (pace.pace_status === 'boven_budget') {
    alerts.push({
      id: `pace-over-${pace.cycle.start}`,
      severity: 'danger',
      title: 'Maandbudget overschreden',
      message: `Je variabele uitgaven zijn boven je beschikbare maandbudget uitgekomen. Stuur bij om je doelen op schema te houden.`,
    });
  } else if (pace.pace_status === 'let_op') {
    alerts.push({
      id: `pace-warn-${pace.cycle.start}`,
      severity: 'warning',
      title: 'Uitgaventempo ligt boven schema',
      message: `Je besteedt momenteel ${pace.pace_deviation_pct}% sneller dan het lineaire maandtempo (${pace.cycle.elapsed_days} van ${pace.cycle.total_days} dagen).`,
    });
  }

  for (const cp of pace.category_progress) {
    if (cp.status === 'boven_budget') {
      alerts.push({
        id: `cat-over-${cp.category_id}-${pace.cycle.start}`,
        severity: 'warning',
        title: `${cp.category_name} over budget`,
        message: `Budget voor ${cp.category_name} staat op ${cp.usage_pct}%.`,
      });
    } else if (cp.status === 'let_op') {
      alerts.push({
        id: `cat-warn-${cp.category_id}-${pace.cycle.start}`,
        severity: 'info',
        title: `${cp.category_name} bijna vol`,
        message: `Je hebt ${cp.usage_pct}% van het maandbudget voor ${cp.category_name} gebruikt.`,
      });
    }
  }

  const firstBufferDip = projection.find((m) => m.below_min_buffer);
  if (firstBufferDip && settings.min_buffer_cents > 0 && connections.length > 0) {
    alerts.push({
      id: `buffer-dip-${firstBufferDip.cycle_start}`,
      severity: 'warning',
      title: 'Bufferdrempel in prognose geraakt',
      message: `In ${firstBufferDip.label} zakt je geprojecteerde liquide buffer onder je minimumgrens.`,
    });
  }

  for (const conn of connections) {
    if (conn.days_remaining <= 14) {
      alerts.push({
        id: `consent-${conn.id}`,
        severity: conn.days_remaining <= 3 ? 'danger' : 'warning',
        title: `Bankkoppeling ${conn.aspsp_name} verloopt bijna`,
        message:
          conn.days_remaining <= 0
            ? `De alleen-lezen PSD2-toestemming voor ${conn.aspsp_name} is verlopen. Vernieuw deze onder Instellingen.`
            : `De alleen-lezen toestemming voor ${conn.aspsp_name} verloopt over ${conn.days_remaining} dagen.`,
      });
    }
  }

  return alerts;
}
