import React from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Flame,
  PiggyBank,
  Sparkles,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatDateNl, formatEur, formatEurCompact } from '../../../shared/format';
import type { DashboardPayload, PaceStatus } from '../../../shared/types';
import type { NavTab } from '../components/Layout';

interface DashboardPageProps {
  data: DashboardPayload;
  privacyMode: boolean;
  onNavigate: (tab: NavTab) => void;
  onLoadDemo: () => Promise<void>;
  loadingDemo: boolean;
}

const PACE_BADGE: Record<PaceStatus, { label: string; cls: string }> = {
  op_koers: {
    label: 'Op koers',
    cls: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
  },
  let_op: {
    label: 'Let op — iets voor op schema',
    cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
  },
  boven_budget: {
    label: 'Boven maandbudget',
    cls: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30',
  },
};

export function DashboardPage({
  data,
  privacyMode,
  onNavigate,
  onLoadDemo,
  loadingDemo,
}: DashboardPageProps) {
  const { pace, projection, goals, alerts } = data;
  const badge = PACE_BADGE[pace.pace_status];

  const elapsedPct = Math.min(100, Math.round((pace.cycle.elapsed_days / pace.cycle.total_days) * 100));
  const spentPct =
    pace.variable_budget_cents > 0
      ? Math.min(125, Math.round((pace.actual_variable_spent_cents / pace.variable_budget_cents) * 100))
      : 0;

  if (!data.has_any_data) {
    return (
      <div className="mx-auto max-w-2xl py-10">
        <div className="card text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-500">
            <Sparkles className="h-7 w-7" />
          </div>
          <h2 className="text-2xl font-bold">Welkom bij GeldKoers</h2>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            Koppel veilig je bunq- of andere bankrekeningen (strikt alleen-lezen via Enable Banking),
            importeer een CSV-bestand of DEGIRO-portefeuille, of verken de app direct met realistische
            Nederlandse voorbeelddata.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('instellingen')}
              className="btn-primary"
            >
              Bank koppelen of CSV importeren
            </button>
            <button
              type="button"
              onClick={() => void onLoadDemo()}
              disabled={loadingDemo}
              className="btn-secondary"
            >
              {loadingDemo ? 'Demo laden...' : 'Laad Nederlandse demo-data'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const chartData = projection.map((m) => ({
    label: m.label,
    inkomen: Math.round((m.planned_income_cents + m.bonuses_net_cents) / 100),
    uitgaven: Math.round(
      (m.fixed_and_periodic_cents + m.variable_budget_cents + m.goal_contributions_cents) / 100
    ),
    buffer: Math.round(m.ending_liquid_balance_cents / 100),
  }));

  return (
    <div className="space-y-6">
      {/* Steering alerts */}
      {alerts.length > 0 && (
        <div className="space-y-2">
          {alerts.slice(0, 3).map((a) => (
            <div
              key={a.id}
              className={`flex items-start gap-3 rounded-2xl border px-4 py-3 text-sm ${
                a.severity === 'danger'
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  : a.severity === 'warning'
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                    : 'border-sky-500/30 bg-sky-500/10 text-sky-800 dark:text-sky-300'
              }`}
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <span className="font-semibold">{a.title}: </span>
                <span>{a.message}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Top KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="card">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Netto Vermogen</span>
            <TrendingUp className="h-4 w-4 text-sky-500" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight">
            {formatEur(data.net_worth_cents, privacyMode)}
          </div>
          <div className="mt-1.5 flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
            <span>Bezit {formatEurCompact(data.total_assets_cents, privacyMode)}</span>
            <span>•</span>
            <span>Schuld {formatEurCompact(data.total_debts_cents, privacyMode)}</span>
          </div>
        </div>

        <div className="card">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Vrij te Besteden</span>
            <Wallet className="h-4 w-4 text-emerald-500" />
          </div>
          <div
            className={`mt-2 text-2xl font-bold tracking-tight ${
              pace.safe_to_spend_remaining_cents < 0 ? 'text-rose-500' : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {formatEur(pace.safe_to_spend_remaining_cents, privacyMode)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {formatEur(pace.safe_per_day_cents, privacyMode)} / dag •{' '}
            {formatEur(pace.safe_per_week_cents, privacyMode)} / week
          </div>
        </div>

        <div className="card">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Maandtempo</span>
            <Flame className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2">
            <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${badge.cls}`}>
              {badge.label}
            </span>
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Dag {pace.cycle.elapsed_days} van {pace.cycle.total_days} ({pace.cycle.remaining_days} d resterend)
          </div>
        </div>

        <div className="card">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Spaar- & Belegquote</span>
            <PiggyBank className="h-4 w-4 text-indigo-500" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight">{pace.savings_rate_pct}%</div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Geplande doelen: {formatEur(pace.goal_contributions_planned_cents, privacyMode)} / mnd
          </div>
        </div>
      </div>

      {/* Mid-Month Pace Bar + Category Breakdown */}
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="card lg:col-span-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold">Maandtempo & Veilig te Besteden</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Cyclus: {formatDateNl(pace.cycle.start)} t/m {formatDateNl(pace.cycle.end)}
              </p>
            </div>
            <div className="text-right text-xs">
              <div className="text-slate-500 dark:text-slate-400">Variabel uitgegeven</div>
              <div className="font-semibold">
                {formatEur(pace.actual_variable_spent_cents, privacyMode)} /{' '}
                {formatEur(pace.variable_budget_cents, privacyMode)}
              </div>
            </div>
          </div>

          {/* Visual Pace Gauge */}
          <div className="mt-5">
            <div className="relative h-4 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className={`h-full rounded-full transition-all ${
                  pace.pace_status === 'boven_budget'
                    ? 'bg-rose-500'
                    : pace.pace_status === 'let_op'
                      ? 'bg-amber-500'
                      : 'bg-emerald-500'
                }`}
                style={{ width: `${Math.min(100, spentPct)}%` }}
              />
              {/* Today's linear pace marker */}
              <div
                className="absolute bottom-0 top-0 w-0.5 bg-slate-900 dark:bg-white"
                style={{ left: `${elapsedPct}%` }}
                title={`Vandaag (${elapsedPct}% van de maand)`}
              />
            </div>
            <div className="mt-2 flex justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Start ({formatDateNl(pace.cycle.start)})</span>
              <span>
                Verwacht vandaag: {formatEur(pace.expected_spent_by_today_cents, privacyMode)} ({elapsedPct}%)
              </span>
              <span>Einde ({formatDateNl(pace.cycle.end)})</span>
            </div>
          </div>

          {/* Cashflow Summary Strip */}
          <div className="mt-6 grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3.5 text-xs dark:bg-slate-950/70 sm:grid-cols-4">
            <div>
              <div className="text-slate-500 dark:text-slate-400">Gepland inkomen</div>
              <div className="mt-0.5 font-semibold text-emerald-600 dark:text-emerald-400">
                {formatEur(pace.planned_income_cents, privacyMode)}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Vaste lasten</div>
              <div className="mt-0.5 font-semibold">
                {formatEur(pace.fixed_expenses_planned_cents, privacyMode)}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Reserveringen</div>
              <div className="mt-0.5 font-semibold">
                {formatEur(pace.sinking_fund_monthly_cents, privacyMode)}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Verwacht overschot</div>
              <div
                className={`mt-0.5 font-semibold ${
                  pace.projected_end_of_cycle_surplus_cents < 0 ? 'text-rose-500' : 'text-sky-500'
                }`}
              >
                {formatEur(pace.projected_end_of_cycle_surplus_cents, privacyMode)}
              </div>
            </div>
          </div>
        </div>

        {/* Top variable categories */}
        <div className="card lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-bold">Variabele Budgetten</h2>
            <button
              type="button"
              onClick={() => onNavigate('transacties')}
              className="inline-flex items-center gap-1 text-xs font-medium text-sky-500 hover:underline"
            >
              Details <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
          {pace.category_progress.length === 0 ? (
            <p className="text-sm text-slate-500">Nog geen variabele uitgaven of budgetten in deze cyclus.</p>
          ) : (
            <div className="space-y-3">
              {pace.category_progress.slice(0, 5).map((cp) => (
                <div key={cp.category_id}>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium">{cp.category_name}</span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {formatEur(cp.spent_cents, privacyMode)} / {formatEur(cp.budget_cents, privacyMode)}
                    </span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.min(100, cp.usage_pct)}%`,
                        backgroundColor:
                          cp.status === 'boven_budget'
                            ? '#f43f5e'
                            : cp.status === 'let_op'
                              ? '#f59e0b'
                              : cp.color,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 12-Month Cashflow & Buffer Projection Chart */}
      <div className="card">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold">12-Maanden Cashflow & Bufferprojectie</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Inclusief gepland inkomen (o.a. vakantiegeld), jaarlasten, variabele budgetten en doelbijdragen
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('planning')}
            className="btn-secondary !py-1.5 text-xs"
          >
            Planning aanpassen
          </button>
        </div>

        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.25} />
              <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#94a3b8' }} />
              <YAxis
                tick={{ fontSize: 12, fill: '#94a3b8' }}
                tickFormatter={(v) => (privacyMode ? '•••' : `€${v}`)}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0f172a',
                  borderColor: '#334155',
                  borderRadius: '12px',
                  fontSize: '12px',
                  color: '#f8fafc',
                }}
                formatter={(value: number, name: string) => [
                  privacyMode ? '€ ••••' : `€ ${value.toLocaleString('nl-NL')}`,
                  name === 'inkomen'
                    ? 'Gepland inkomen'
                    : name === 'uitgaven'
                      ? 'Lasten + budget + doelen'
                      : 'Liquide eindsaldo',
                ]}
              />
              <ReferenceLine y={0} stroke="#64748b" />
              <Bar dataKey="inkomen" fill="#10b981" radius={[4, 4, 0, 0]} maxBarSize={24} />
              <Bar dataKey="uitgaven" fill="#6366f1" radius={[4, 4, 0, 0]} maxBarSize={24} />
              <Line
                type="monotone"
                dataKey="buffer"
                stroke="#38bdf8"
                strokeWidth={2.5}
                dot={{ r: 3 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Upcoming Bonuses/RSU + Open Cost-Saving Tasks */}
      {(data.upcoming_bonuses.length > 0 || data.open_tasks.length > 0) && (
        <div className="grid gap-6 lg:grid-cols-2">
          {data.upcoming_bonuses.length > 0 && (
            <div className="card">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold">Aankomende Bonussen & RSU/GSU (Netto)</h2>
                  <p className="text-xs text-slate-500">Omgerekend naar EUR na bijzonder tarief</p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('planning')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-sky-500 hover:underline"
                >
                  Alles bekijken <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {data.upcoming_bonuses.slice(0, 5).map((b) => (
                  <div key={b.id} className="flex items-center justify-between py-2.5 text-xs">
                    <div>
                      <div className="font-semibold text-sm">{b.name}</div>
                      <div className="text-slate-500">
                        {formatDateNl(b.payout_date)}
                        {b.goal_name ? ` • → ${b.goal_name}` : ''}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                        {formatEur(b.net_eur_cents ?? 0, privacyMode)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        bruto {b.currency} {Math.round(b.gross_amount_cents / 100).toLocaleString('nl-NL')}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {data.open_tasks.length > 0 && (
            <div className="card">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold">Open Bespaartaken</h2>
                  <p className="text-xs text-slate-500">
                    Potentiële besparing:{' '}
                    <strong className="text-emerald-500">
                      {formatEur(data.open_tasks_monthly_saving_cents, privacyMode)}/mnd
                    </strong>{' '}
                    ({formatEur(data.open_tasks_monthly_saving_cents * 12, privacyMode)}/jaar)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('planning')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-sky-500 hover:underline"
                >
                  Beheren <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="space-y-2">
                {data.open_tasks.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center justify-between rounded-xl border border-amber-500/30 bg-amber-500/5 px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-sm">{t.planned_item_name}</div>
                      <div className="text-amber-600 dark:text-amber-400">Actie: {t.label}</div>
                    </div>
                    <div className="font-semibold">
                      {formatEur(t.monthly_saving_cents ?? 0, privacyMode)}/mnd
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Goals snapshot */}
      <div className="card">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold">Voortgang Doelen</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Spaardoelen, maandelijkse beleggingen en schuldaflossing
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('doelen')}
            className="inline-flex items-center gap-1 text-xs font-medium text-sky-500 hover:underline"
          >
            Alle doelen <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {goals.length === 0 ? (
          <p className="text-sm text-slate-500">Nog geen doelen ingesteld.</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {goals.slice(0, 6).map((gp) => (
              <div
                key={gp.goal.id}
                className="rounded-xl border border-slate-200 p-4 dark:border-slate-800"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="font-semibold text-sm">{gp.goal.name}</div>
                  {gp.on_track ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="h-3 w-3" /> Op schema
                    </span>
                  ) : (
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                      Bijsturen
                    </span>
                  )}
                </div>

                <div className="mt-3 flex items-baseline justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {formatEur(gp.current_amount_cents, privacyMode)}
                  </span>
                  <span>
                    {gp.goal.goal_type === 'debt_payoff' ? 'Doelstand ' : 'Doel '}
                    {formatEur(gp.goal.target_amount_cents, privacyMode)}
                  </span>
                </div>

                <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div
                    className="h-full rounded-full bg-sky-500"
                    style={{ width: `${Math.min(100, gp.progress_pct)}%` }}
                  />
                </div>

                <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>{gp.progress_pct}%</span>
                  <span>
                    {gp.goal.target_date
                      ? `Streefdatum: ${formatDateNl(gp.goal.target_date)}`
                      : `Inleg: ${formatEur(gp.goal.monthly_contribution_cents, privacyMode)}/mnd`}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
