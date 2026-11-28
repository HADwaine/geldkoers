import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Plus, Sparkles, Target, Trash2 } from 'lucide-react';
import { formatDateNl, formatEur, parseAmountToCents } from '../../../shared/format';
import type {
  Account,
  DashboardPayload,
  GoalAllocationMode,
  GoalTrackingMode,
  GoalType,
} from '../../../shared/types';
import { apiFetch } from '../api/client';

interface GoalsPageProps {
  dashboard: DashboardPayload;
  privacyMode: boolean;
  onDataChanged: () => void;
}

const GOAL_TYPE_LABELS: Record<GoalType, string> = {
  target_savings: 'Spaardoel met einddatum',
  monthly_recurring: 'Doorlopend maanddoel (sparen/pensioen/beleggen)',
  debt_payoff: 'Schuldaflossing / Hypotheekdoel',
};

export function GoalsPage({ dashboard, privacyMode, onDataChanged }: GoalsPageProps) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editingVirtualId, setEditingVirtualId] = useState<number | null>(null);
  const [virtualInput, setVirtualInput] = useState('');

  const [form, setForm] = useState({
    name: '',
    goal_type: 'target_savings' as GoalType,
    target_amount: '',
    target_date: '',
    monthly_contribution: '0',
    priority: '1',
    tracking_mode: 'virtual_allocation' as GoalTrackingMode,
    allocation_mode: 'fixed' as GoalAllocationMode,
    linked_account_id: '',
    virtual_balance: '0',
    notes: '',
  });

  useEffect(() => {
    void apiFetch<{ accounts: Account[] }>('/accounts').then((r) => setAccounts(r.accounts));
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/goals', {
      method: 'POST',
      body: JSON.stringify({
        name: form.name,
        goal_type: form.goal_type,
        target_amount_cents: parseAmountToCents(form.target_amount),
        target_date: form.target_date || null,
        monthly_contribution_cents: parseAmountToCents(form.monthly_contribution),
        priority: Number(form.priority) || 1,
        tracking_mode: form.tracking_mode,
        allocation_mode: form.allocation_mode,
        linked_account_id: form.linked_account_id ? Number(form.linked_account_id) : null,
        virtual_balance_cents: parseAmountToCents(form.virtual_balance),
        notes: form.notes || null,
      }),
    });
    setShowForm(false);
    setForm({
      name: '',
      goal_type: 'target_savings',
      target_amount: '',
      target_date: '',
      monthly_contribution: '0',
      priority: '1',
      tracking_mode: 'virtual_allocation',
      allocation_mode: 'fixed',
      linked_account_id: '',
      virtual_balance: '0',
      notes: '',
    });
    onDataChanged();
  };

  const handleSaveVirtual = async (goalId: number) => {
    await apiFetch(`/goals/${goalId}`, {
      method: 'PATCH',
      body: JSON.stringify({ virtual_balance_cents: parseAmountToCents(virtualInput) }),
    });
    setEditingVirtualId(null);
    onDataChanged();
  };

  const handleToggleAllocationMode = async (goalId: number, current: GoalAllocationMode) => {
    await apiFetch(`/goals/${goalId}`, {
      method: 'PATCH',
      body: JSON.stringify({ allocation_mode: current === 'surplus_rest' ? 'fixed' : 'surplus_rest' }),
    });
    onDataChanged();
  };

  const handleLinkAccount = async (goalId: number, accountIdStr: string) => {
    await apiFetch(`/goals/${goalId}`, {
      method: 'PATCH',
      body: JSON.stringify(
        accountIdStr
          ? { linked_account_id: Number(accountIdStr), tracking_mode: 'linked_account' }
          : { linked_account_id: null, tracking_mode: 'virtual_allocation' }
      ),
    });
    onDataChanged();
  };

  const handleDelete = async (goalId: number) => {
    await apiFetch(`/goals/${goalId}`, { method: 'DELETE' });
    onDataChanged();
  };

  const accNameById = new Map(accounts.map((a) => [a.id, a.name]));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Financiële Doelen</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Koppel aan een bunq-potje of virtuele stand — met ondersteuning voor <strong>Rest-overschot + bonussen/RSU</strong>
          </p>
        </div>
        <button type="button" onClick={() => setShowForm((v) => !v)} className="btn-primary">
          <Plus className="h-4 w-4" /> Nieuw doel
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleCreate} className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Naam doel</label>
            <input
              className="input"
              placeholder="bijv. Noodpot, Hypotheek €100k, Pensioen"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Type doel</label>
            <select
              className="input"
              value={form.goal_type}
              onChange={(e) => setForm({ ...form, goal_type: e.target.value as GoalType })}
            >
              {Object.entries(GOAL_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">
              {form.goal_type === 'debt_payoff'
                ? 'Doel-restschuld (€)'
                : form.goal_type === 'monthly_recurring'
                  ? 'Maandelijks streefbedrag (€)'
                  : 'Doelbedrag (€)'}
            </label>
            <input
              className="input"
              placeholder="100000"
              value={form.target_amount}
              onChange={(e) => setForm({ ...form, target_amount: e.target.value })}
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Voedingswijze</label>
            <select
              className="input"
              value={form.allocation_mode}
              onChange={(e) => setForm({ ...form, allocation_mode: e.target.value as GoalAllocationMode })}
            >
              <option value="fixed">Vaste maandelijkse inleg</option>
              <option value="surplus_rest">Rest-overschot (vangt al het maandoverschot op)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Vaste maandbijdrage (€)</label>
            <input
              className="input"
              placeholder="0"
              value={form.monthly_contribution}
              onChange={(e) => setForm({ ...form, monthly_contribution: e.target.value })}
            />
          </div>
          {form.goal_type !== 'monthly_recurring' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">Streefdatum (optioneel)</label>
              <input
                className="input"
                type="date"
                value={form.target_date}
                onChange={(e) => setForm({ ...form, target_date: e.target.value })}
              />
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Volgwijze</label>
            <select
              className="input"
              value={form.tracking_mode}
              onChange={(e) => setForm({ ...form, tracking_mode: e.target.value as GoalTrackingMode })}
            >
              <option value="linked_account">1-op-1 gekoppeld aan rekening (live saldo)</option>
              <option value="virtual_allocation">Virtuele toewijzing / startstand</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Gekoppelde rekening</label>
            <select
              className="input"
              value={form.linked_account_id}
              onChange={(e) => setForm({ ...form, linked_account_id: e.target.value })}
            >
              <option value="">Geen rekening gekoppeld</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.institution_name})
                </option>
              ))}
            </select>
          </div>
          {form.tracking_mode === 'virtual_allocation' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">Huidige stand (€)</label>
              <input
                className="input"
                placeholder="32000"
                value={form.virtual_balance}
                onChange={(e) => setForm({ ...form, virtual_balance: e.target.value })}
              />
            </div>
          )}
          <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
            <button type="submit" className="btn-primary">
              Doel opslaan
            </button>
            <button type="button" onClick={() => setShowForm(false)} className="btn-secondary">
              Annuleren
            </button>
          </div>
        </form>
      )}

      {dashboard.goals.length === 0 ? (
        <div className="card text-center text-sm text-slate-500">
          Nog geen doelen aangemaakt. Klik op <strong>Nieuw doel</strong> om te beginnen.
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {dashboard.goals.map((gp) => {
            const linkedName = gp.goal.linked_account_id
              ? accNameById.get(gp.goal.linked_account_id)
              : null;

            return (
              <div key={gp.goal.id} className="card flex flex-col justify-between">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Target className="h-4 w-4 text-sky-500" />
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-bold">{gp.goal.name}</h3>
                          {gp.goal.allocation_mode === 'surplus_rest' && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2 py-0.5 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                              <Sparkles className="h-3 w-3" /> Rest-overschot
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500">
                          {GOAL_TYPE_LABELS[gp.goal.goal_type]}
                          {linkedName ? ` • ${linkedName}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {gp.on_track ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Op schema
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-600 dark:text-amber-400">
                          <Clock className="h-3.5 w-3.5" />{' '}
                          {gp.months_delay < 99 ? `${gp.months_delay} mnd later` : 'Bijsturen'}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDelete(gp.goal.id)}
                        className="text-slate-400 hover:text-rose-500"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-4 flex items-baseline justify-between">
                    <div className="text-2xl font-bold">
                      {formatEur(gp.current_amount_cents, privacyMode)}
                    </div>
                    <div className="text-xs text-slate-500">
                      {gp.goal.goal_type === 'debt_payoff' ? 'Doelstand ' : 'van '}
                      {formatEur(gp.goal.target_amount_cents, privacyMode)} ({gp.progress_pct}%)
                    </div>
                  </div>

                  <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                    <div
                      className={`h-full rounded-full ${gp.on_track ? 'bg-sky-500' : 'bg-amber-500'}`}
                      style={{ width: `${Math.min(100, gp.progress_pct)}%` }}
                    />
                  </div>

                  {gp.assigned_bonuses_12m_net_cents > 0 && (
                    <div className="mt-2 text-xs text-emerald-600 dark:text-emerald-400">
                      + {formatEur(gp.assigned_bonuses_12m_net_cents, privacyMode)} netto aan gekoppelde bonussen/RSU (komende 12 mnd)
                    </div>
                  )}

                  <div className="mt-3 flex items-center gap-2">
                    <span className="shrink-0 text-[11px] text-slate-500">Bron saldo:</span>
                    <select
                      className="input !py-1 text-xs"
                      value={gp.goal.tracking_mode === 'linked_account' && gp.goal.linked_account_id ? String(gp.goal.linked_account_id) : ''}
                      onChange={(e) => void handleLinkAccount(gp.goal.id, e.target.value)}
                    >
                      <option value="">Virtuele stand (handmatig)</option>
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                          {a.iban ? ` (…${a.iban.slice(-4)})` : ''} — {formatEur(a.balance_cents, privacyMode)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 text-xs text-slate-500 dark:border-slate-800">
                  <div>
                    Effectieve inleg:{' '}
                    <strong>{formatEur(gp.effective_monthly_contribution_cents, privacyMode)}/mnd</strong>
                    {gp.projected_completion_date && (
                      <span className="ml-2 text-sky-500">
                        • Verwacht klaar: {formatDateNl(gp.projected_completion_date)}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {gp.goal.goal_type !== 'monthly_recurring' && (
                      <button
                        type="button"
                        onClick={() =>
                          void handleToggleAllocationMode(gp.goal.id, gp.goal.allocation_mode)
                        }
                        className="btn-secondary !px-2 !py-1 text-[11px]"
                        title="Wissel tussen vaste inleg en rest-overschot"
                      >
                        {gp.goal.allocation_mode === 'surplus_rest' ? 'Vast zetten' : 'Rest → dit doel'}
                      </button>
                    )}

                    {gp.goal.tracking_mode === 'virtual_allocation' &&
                      (editingVirtualId === gp.goal.id ? (
                        <div className="flex items-center gap-1">
                          <input
                            className="input !w-24 !py-1 text-xs"
                            value={virtualInput}
                            onChange={(e) => setVirtualInput(e.target.value)}
                          />
                          <button
                            type="button"
                            onClick={() => void handleSaveVirtual(gp.goal.id)}
                            className="btn-primary !px-2 !py-1 text-xs"
                          >
                            OK
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingVirtualId(gp.goal.id);
                            setVirtualInput((gp.goal.virtual_balance_cents / 100).toFixed(2).replace('.', ','));
                          }}
                          className="btn-secondary !px-2.5 !py-1 text-xs"
                        >
                          Stand bijwerken
                        </button>
                      ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
