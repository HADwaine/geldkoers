import React, { useEffect, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Circle,
  Layers,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { formatDateNl, formatEur, parseAmountToCents } from '../../../shared/format';
import type {
  BonusCurrency,
  BonusItem,
  BonusType,
  DashboardPayload,
  Goal,
  PlannedCertainty,
  PlannedFrequency,
  PlannedItem,
  PlannedItemKind,
  PlannedItemTask,
} from '../../../shared/types';
import { apiFetch } from '../api/client';

interface PlanningPageProps {
  dashboard: DashboardPayload;
  privacyMode: boolean;
  onDataChanged: () => void;
}

const FREQ_LABELS: Record<PlannedFrequency, string> = {
  monthly: 'Maandelijks',
  four_weekly: 'Per 4 weken',
  quarterly: 'Per kwartaal',
  yearly: 'Jaarlijks',
  one_time: 'Eenmalig',
};

const BONUS_TYPE_LABELS: Record<BonusType, string> = {
  kwartaalbonus: 'Kwartaalbonus',
  sign_on: 'Sign-on bonus',
  stay_bonus: 'Stay bonus',
  rsu_vesting: 'Stock vesting (RSU/GSU)',
  dividend: 'Dividend',
  anders: 'Anders',
};

const CERTAINTY_LABELS: Record<PlannedCertainty, string> = {
  certain: 'Zeker',
  expected: 'Verwacht',
  optional: 'Optioneel (telt niet mee in veilig besteden)',
};

const MONTH_OPTIONS = [
  'Januari', 'Februari', 'Maart', 'April', 'Mei', 'Juni',
  'Juli', 'Augustus', 'September', 'Oktober', 'November', 'December',
];

function monthlyEquivalent(item: PlannedItem): number {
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

function formatGrossCurrency(cents: number, currency: BonusCurrency, masked: boolean): string {
  if (masked) return `${currency} ••••`;
  const val = cents / 100;
  const sym = currency === 'USD' ? '$' : currency === 'GBP' ? '£' : '€';
  return `${sym} ${val.toLocaleString('nl-NL', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
}

export function PlanningPage({ dashboard, privacyMode, onDataChanged }: PlanningPageProps) {
  const [items, setItems] = useState<PlannedItem[]>([]);
  const [bonuses, setBonuses] = useState<BonusItem[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [showBonusForm, setShowBonusForm] = useState(false);
  const [addingTaskForId, setAddingTaskForId] = useState<number | null>(null);
  const [taskInput, setTaskInput] = useState('');

  const [form, setForm] = useState({
    kind: 'fixed_expense' as PlannedItemKind,
    name: '',
    amount: '',
    frequency: 'monthly' as PlannedFrequency,
    due_day: '1',
    due_month: '5',
    start_date: new Date().toISOString().slice(0, 10),
    end_date: '',
    certainty: 'certain' as PlannedCertainty,
    account_hint: '',
    notes: '',
  });

  const [bonusForm, setBonusForm] = useState({
    name: '',
    bonus_type: 'rsu_vesting' as BonusType,
    payout_date: new Date().toISOString().slice(0, 10),
    gross_amount: '',
    currency: 'EUR' as BonusCurrency,
    tax_pct_override: '',
    net_manual: '',
    goal_id: '',
    certainty: 'expected' as PlannedCertainty,
  });

  const load = async () => {
    const [pRes, bRes, gRes] = await Promise.all([
      apiFetch<PlannedItem[]>('/planned-items'),
      apiFetch<BonusItem[]>('/bonuses'),
      apiFetch<Goal[]>('/goals'),
    ]);
    setItems(pRes);
    setBonuses(bRes);
    setGoals(gRes);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/planned-items', {
      method: 'POST',
      body: JSON.stringify({
        kind: form.kind,
        name: form.name,
        amount_cents: parseAmountToCents(form.amount),
        frequency: form.frequency,
        due_day: Number(form.due_day) || 1,
        due_month:
          form.frequency === 'yearly' || form.frequency === 'quarterly'
            ? Number(form.due_month) || 1
            : null,
        start_date: form.start_date,
        end_date: form.end_date || null,
        certainty: form.kind === 'income' ? form.certainty : 'certain',
        account_hint: form.account_hint || null,
        notes: form.notes || null,
      }),
    });
    setShowForm(false);
    setForm({
      kind: 'fixed_expense',
      name: '',
      amount: '',
      frequency: 'monthly',
      due_day: '1',
      due_month: '5',
      start_date: new Date().toISOString().slice(0, 10),
      end_date: '',
      certainty: 'certain',
      account_hint: '',
      notes: '',
    });
    await load();
    onDataChanged();
  };

  const handleCreateBonus = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/bonuses', {
      method: 'POST',
      body: JSON.stringify({
        name: bonusForm.name,
        bonus_type: bonusForm.bonus_type,
        payout_date: bonusForm.payout_date,
        gross_amount_cents: parseAmountToCents(bonusForm.gross_amount),
        currency: bonusForm.currency,
        tax_pct_override: bonusForm.tax_pct_override
          ? Number(bonusForm.tax_pct_override.replace(',', '.'))
          : null,
        net_manual_cents: bonusForm.net_manual ? parseAmountToCents(bonusForm.net_manual) : null,
        goal_id: bonusForm.goal_id ? Number(bonusForm.goal_id) : null,
        certainty: bonusForm.certainty,
      }),
    });
    setShowBonusForm(false);
    setBonusForm({
      name: '',
      bonus_type: 'rsu_vesting',
      payout_date: new Date().toISOString().slice(0, 10),
      gross_amount: '',
      currency: 'EUR',
      tax_pct_override: '',
      net_manual: '',
      goal_id: '',
      certainty: 'expected',
    });
    await load();
    onDataChanged();
  };

  const handleDeleteBonus = async (id: number) => {
    await apiFetch(`/bonuses/${id}`, { method: 'DELETE' });
    await load();
    onDataChanged();
  };

  const handleToggleActive = async (item: PlannedItem) => {
    await apiFetch(`/planned-items/${item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ active: !item.active }),
    });
    await load();
    onDataChanged();
  };

  const handleDelete = async (id: number) => {
    await apiFetch(`/planned-items/${id}`, { method: 'DELETE' });
    await load();
    onDataChanged();
  };

  const handleAddTask = async (plannedItemId: number) => {
    if (!taskInput.trim()) return;
    await apiFetch('/tasks', {
      method: 'POST',
      body: JSON.stringify({ planned_item_id: plannedItemId, label: taskInput.trim() }),
    });
    setTaskInput('');
    setAddingTaskForId(null);
    await load();
    onDataChanged();
  };

  const handleToggleTask = async (task: PlannedItemTask) => {
    await apiFetch(`/tasks/${task.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: task.status === 'open' ? 'done' : 'open' }),
    });
    await load();
    onDataChanged();
  };

  const incomes = items.filter((i) => i.kind === 'income');
  const fixed = items.filter((i) => i.kind === 'fixed_expense');
  const sinking = items.filter((i) => i.kind === 'sinking_fund');

  const { pace, bucket_summaries: buckets } = dashboard;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Gepland Inkomen, Vaste Lasten & Bonussen/RSU</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Basis voor je maandelijkse vrij te besteden budget, bunq-potjesdekking en 12-maanden projectie
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setShowBonusForm((v) => !v)}
            className="btn-secondary"
          >
            <Sparkles className="h-4 w-4 text-amber-500" /> Bonus / RSU toevoegen
          </button>
          <button type="button" onClick={() => setShowForm((v) => !v)} className="btn-primary">
            <Plus className="h-4 w-4" /> Post toevoegen
          </button>
        </div>
      </div>

      {/* Live Monthly Formula Strip */}
      <div className="card grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
        <div>
          <div className="text-xs text-slate-500">Inkomen (cyclus)</div>
          <div className="mt-1 text-lg font-bold text-emerald-600 dark:text-emerald-400">
            {formatEur(pace.planned_income_cents, privacyMode)}
          </div>
          {pace.planned_bonuses_net_cents > 0 && (
            <div className="text-[11px] text-amber-500">
              + {formatEur(pace.planned_bonuses_net_cents, privacyMode)} bonus/RSU
            </div>
          )}
        </div>
        <div>
          <div className="text-xs text-slate-500">− Vaste lasten</div>
          <div className="mt-1 text-lg font-bold">
            {formatEur(pace.fixed_expenses_planned_cents, privacyMode)}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500">− Reserveringen</div>
          <div className="mt-1 text-lg font-bold">
            {formatEur(pace.sinking_fund_monthly_cents, privacyMode)}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500">− Vaste doelen</div>
          <div className="mt-1 text-lg font-bold">
            {formatEur(pace.goal_contributions_planned_cents, privacyMode)}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500">− Variabel budget</div>
          <div className="mt-1 text-lg font-bold text-sky-500">
            {formatEur(pace.variable_budget_cents, privacyMode)}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500">= Rest → Doelen</div>
          <div className="mt-1 text-lg font-bold text-indigo-500">
            {formatEur(pace.monthly_surplus_for_rest_goals_cents, privacyMode)}
          </div>
        </div>
      </div>

      {/* Add Bonus / RSU Form */}
      {showBonusForm && (
        <form onSubmit={handleCreateBonus} className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-2 lg:col-span-4 text-sm font-bold">
            Nieuwe Bonus of Stock Vesting (RSU / GSU)
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Omschrijving</label>
            <input
              className="input"
              placeholder="bijv. Stock vesting GSU / Kwartaalbonus"
              value={bonusForm.name}
              onChange={(e) => setBonusForm({ ...bonusForm, name: e.target.value })}
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Type</label>
            <select
              className="input"
              value={bonusForm.bonus_type}
              onChange={(e) => setBonusForm({ ...bonusForm, bonus_type: e.target.value as BonusType })}
            >
              {Object.entries(BONUS_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Uitkeringsdatum</label>
            <input
              className="input"
              type="date"
              value={bonusForm.payout_date}
              onChange={(e) => setBonusForm({ ...bonusForm, payout_date: e.target.value })}
              required
            />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-500">Bruto bedrag</label>
              <input
                className="input"
                placeholder="8000"
                value={bonusForm.gross_amount}
                onChange={(e) => setBonusForm({ ...bonusForm, gross_amount: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">Valuta</label>
              <select
                className="input"
                value={bonusForm.currency}
                onChange={(e) => setBonusForm({ ...bonusForm, currency: e.target.value as BonusCurrency })}
              >
                <option value="EUR">EUR</option>
                <option value="USD">USD</option>
                <option value="GBP">GBP</option>
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Belasting % (leeg = standaard 49,5%)</label>
            <input
              className="input"
              placeholder="49,5"
              value={bonusForm.tax_pct_override}
              onChange={(e) => setBonusForm({ ...bonusForm, tax_pct_override: e.target.value })}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Handmatig netto € (optioneel)</label>
            <input
              className="input"
              placeholder="overschrijft berekening"
              value={bonusForm.net_manual}
              onChange={(e) => setBonusForm({ ...bonusForm, net_manual: e.target.value })}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Koppel aan doel</label>
            <select
              className="input"
              value={bonusForm.goal_id}
              onChange={(e) => setBonusForm({ ...bonusForm, goal_id: e.target.value })}
            >
              <option value="">Algemene cashflow</option>
              {goals.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Zekerheid</label>
            <select
              className="input"
              value={bonusForm.certainty}
              onChange={(e) => setBonusForm({ ...bonusForm, certainty: e.target.value as PlannedCertainty })}
            >
              <option value="certain">Zeker</option>
              <option value="expected">Verwacht</option>
              <option value="optional">Optioneel</option>
            </select>
          </div>
          <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
            <button type="submit" className="btn-primary">
              Bonus / RSU opslaan
            </button>
            <button type="button" onClick={() => setShowBonusForm(false)} className="btn-secondary">
              Annuleren
            </button>
          </div>
        </form>
      )}

      {/* Add Planned Item Form */}
      {showForm && (
        <form onSubmit={handleCreate} className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Type post</label>
            <select
              className="input"
              value={form.kind}
              onChange={(e) => setForm({ ...form, kind: e.target.value as PlannedItemKind })}
            >
              <option value="income">Gepland inkomen</option>
              <option value="fixed_expense">Vaste last</option>
              <option value="sinking_fund">Jaarlast / Reservering</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Omschrijving</label>
            <input
              className="input"
              placeholder="bijv. Salaris, Zorgverzekering"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Bedrag (€)</label>
            <input
              className="input"
              placeholder="150,00"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Frequentie</label>
            <select
              className="input"
              value={form.frequency}
              onChange={(e) => setForm({ ...form, frequency: e.target.value as PlannedFrequency })}
            >
              {Object.entries(FREQ_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Bunq-potje / Rekening</label>
            <input
              className="input"
              placeholder="bijv. Woonlasten, Huishouden"
              value={form.account_hint}
              onChange={(e) => setForm({ ...form, account_hint: e.target.value })}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Ingangsdatum</label>
            <input
              className="input"
              type="date"
              value={form.start_date}
              onChange={(e) => setForm({ ...form, start_date: e.target.value })}
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Einddatum (optioneel)</label>
            <input
              className="input"
              type="date"
              value={form.end_date}
              onChange={(e) => setForm({ ...form, end_date: e.target.value })}
            />
          </div>
          {(form.frequency === 'yearly' || form.frequency === 'quarterly') && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">Maand</label>
              <select
                className="input"
                value={form.due_month}
                onChange={(e) => setForm({ ...form, due_month: e.target.value })}
              >
                {MONTH_OPTIONS.map((m, i) => (
                  <option key={m} value={i + 1}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          )}
          {form.kind === 'income' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">Zekerheid</label>
              <select
                className="input"
                value={form.certainty}
                onChange={(e) => setForm({ ...form, certainty: e.target.value as PlannedCertainty })}
              >
                {Object.entries(CERTAINTY_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
            <button type="submit" className="btn-primary">
              Opslaan
            </button>
            <button type="button" onClick={() => setShowForm(false)} className="btn-secondary">
              Annuleren
            </button>
          </div>
        </form>
      )}

      {/* Bunq Potjes Monthly Allocation Summary */}
      {buckets.length > 0 && (
        <section className="card">
          <div className="mb-3 flex items-center gap-2">
            <Layers className="h-4 w-4 text-sky-500" />
            <div>
              <h3 className="text-base font-bold">Maandelijkse Dekking per Bunq-potje</h3>
              <p className="text-xs text-slate-500">
                Totale vaste lasten & reserveringen per potje — zodra bunq gekoppeld is vergelijkt GeldKoers dit automatisch met het actuele saldo
              </p>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {buckets.map((b) => (
              <div
                key={b.bucket_name}
                className="rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{b.bucket_name}</span>
                  <span className="text-slate-400">{b.item_count} posten</span>
                </div>
                <div className="mt-1.5 text-base font-bold text-sky-500">
                  {formatEur(b.monthly_required_cents, privacyMode)}
                  <span className="text-[11px] font-normal text-slate-400"> /mnd</span>
                </div>
                {b.current_balance_cents !== null ? (
                  <div className="mt-1 text-[11px] text-slate-500">
                    Saldo: {formatEur(b.current_balance_cents, privacyMode)}
                    {b.shortfall_cents && b.shortfall_cents > 0 ? (
                      <span className="ml-1 font-semibold text-amber-500">
                        (tekort {formatEur(b.shortfall_cents, privacyMode)})
                      </span>
                    ) : (
                      <span className="ml-1 text-emerald-500">(gedekt)</span>
                    )}
                  </div>
                ) : (
                  <div className="mt-1 text-[11px] text-slate-400">Wacht op bunq-koppeling</div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Bonuses & RSU / GSU Vestings */}
      <section className="card">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-amber-500" />
            <h3 className="text-base font-bold">Bonussen & Stock Vesting (RSU / GSU) — Bruto → Netto</h3>
          </div>
          <span className="text-xs text-slate-500">{bonuses.length} gepland</span>
        </div>

        {bonuses.length === 0 ? (
          <p className="text-sm text-slate-500">Nog geen bonussen of RSU/GSU vestings toegevoegd.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                <tr>
                  <th className="py-2 pr-3">Datum</th>
                  <th className="py-2 pr-3">Omschrijving & Type</th>
                  <th className="py-2 pr-3">Doel</th>
                  <th className="py-2 pr-3 text-right">Bruto</th>
                  <th className="py-2 pr-3 text-right">Belasting</th>
                  <th className="py-2 pr-3 text-right">Netto (EUR)</th>
                  <th className="py-2 text-right" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {bonuses.map((b) => (
                  <tr key={b.id}>
                    <td className="whitespace-nowrap py-2.5 pr-3 text-slate-500">
                      {formatDateNl(b.payout_date)}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold text-sm">{b.name}</div>
                      <div className="text-slate-500">{BONUS_TYPE_LABELS[b.bonus_type]}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      {b.goal_name ? (
                        <span className="rounded-md bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
                          → {b.goal_name}
                        </span>
                      ) : (
                        <span className="text-slate-400">Cashflow</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3 text-right font-medium">
                      {formatGrossCurrency(b.gross_amount_cents, b.currency, privacyMode)}
                      {b.currency !== 'EUR' && (
                        <span className="ml-1 text-[10px] text-slate-400">({b.currency})</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3 text-right text-slate-500">
                      {b.net_manual_cents !== null ? 'Handmatig' : `${b.effective_tax_pct ?? 49.5}%`}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3 text-right text-sm font-bold text-emerald-600 dark:text-emerald-400">
                      {formatEur(b.net_eur_cents ?? 0, privacyMode)}
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => void handleDeleteBonus(b.id)}
                        className="text-slate-400 hover:text-rose-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Planned Income, Fixed Expenses & Sinking Funds */}
      {(
        [
          ['Gepland Inkomen (Salaris, Vakantiegeld, Toeslagen & Eenmalig)', incomes, true],
          ['Vaste Maandlasten (incl. Bespaartaken)', fixed, false],
          ['Jaar- & Kwartaallasten / Reserveringen (Sinking Funds)', sinking, false],
        ] as const
      ).map(([title, list, isIncome]) => (
        <section key={title} className="card">
          <div className="mb-3 flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-sky-500" />
            <h3 className="text-base font-bold">{title}</h3>
          </div>
          {list.length === 0 ? (
            <p className="text-sm text-slate-500">Nog geen posten toegevoegd.</p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {list.map((item) => {
                const eq = monthlyEquivalent(item);
                const itemTasks = item.tasks ?? [];
                return (
                  <div
                    key={item.id}
                    className={`py-3 text-sm ${item.active ? '' : 'opacity-50'}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{item.name}</span>
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {FREQ_LABELS[item.frequency]}
                            {item.due_month ? ` (${MONTH_OPTIONS[item.due_month - 1]})` : ''}
                          </span>
                          {item.account_hint && (
                            <span className="rounded-md bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-600 dark:text-sky-400">
                              {item.account_hint}
                            </span>
                          )}
                          {isIncome && item.certainty !== 'certain' && (
                            <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-600 dark:text-amber-400">
                              {item.certainty === 'optional' ? 'Optioneel' : 'Verwacht'}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500">
                          Vanaf {formatDateNl(item.start_date)}
                          {item.end_date ? ` t/m ${formatDateNl(item.end_date)}` : ''}
                          {item.frequency !== 'monthly' && eq > 0 && (
                            <span> • Maandreservering: {formatEur(eq, privacyMode)}/mnd</span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <span
                          className={`font-semibold ${
                            isIncome ? 'text-emerald-600 dark:text-emerald-400' : ''
                          }`}
                        >
                          {formatEur(item.amount_cents, privacyMode)}
                        </span>
                        {!isIncome && (
                          <button
                            type="button"
                            onClick={() =>
                              setAddingTaskForId(addingTaskForId === item.id ? null : item.id)
                            }
                            className="text-xs text-slate-400 hover:text-sky-500"
                            title="Bespaartaak toevoegen"
                          >
                            + taak
                          </button>
                        )}
                        <label className="flex items-center gap-1 text-xs text-slate-500">
                          <input
                            type="checkbox"
                            checked={item.active}
                            onChange={() => void handleToggleActive(item)}
                          />
                          Actief
                        </label>
                        <button
                          type="button"
                          onClick={() => void handleDelete(item.id)}
                          className="text-slate-400 hover:text-rose-500"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {/* Inline cost-saving tasks */}
                    {itemTasks.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2 pl-2">
                        {itemTasks.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => void handleToggleTask(t)}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition ${
                              t.status === 'done'
                                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 line-through dark:text-emerald-400'
                                : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {t.status === 'done' ? (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            ) : (
                              <Circle className="h-3.5 w-3.5" />
                            )}
                            <span>Taak: {t.label}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    {addingTaskForId === item.id && (
                      <div className="mt-2 flex gap-2 pl-2">
                        <input
                          className="input !max-w-xs !py-1 text-xs"
                          placeholder="bijv. Opzeggen of overstappen"
                          value={taskInput}
                          onChange={(e) => setTaskInput(e.target.value)}
                        />
                        <button
                          type="button"
                          onClick={() => void handleAddTask(item.id)}
                          className="btn-primary !py-1 text-xs"
                        >
                          Toevoegen
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
