import React, { useEffect, useState } from 'react';
import { Plus, RefreshCw, Search, Sparkles, Trash2 } from 'lucide-react';
import { formatDateNl, formatEur, formatEurSigned, parseAmountToCents } from '../../../shared/format';
import type { Account, CategorizationRule, Category, CategoryKind, Transaction } from '../../../shared/types';
import { apiFetch } from '../api/client';

interface TransactionsPageProps {
  privacyMode: boolean;
  onDataChanged: () => void;
}

const KIND_LABELS: Record<CategoryKind, string> = {
  income: 'Inkomen',
  fixed_expense: 'Vaste last',
  sinking_fund: 'Reservering',
  variable_expense: 'Variabel budget',
  goal_contribution: 'Sparen & doelen',
  internal_transfer: 'Interne overboeking',
};

export function TransactionsPage({ privacyMode, onDataChanged }: TransactionsPageProps) {
  const [subTab, setSubTab] = useState<'transacties' | 'regels' | 'categorieen'>('transacties');
  const [txs, setTxs] = useState<Transaction[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [rules, setRules] = useState<Array<CategorizationRule & { category_name?: string | null }>>([]);

  // Filters
  const [search, setSearch] = useState('');
  const [accountId, setAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [hideTransfers, setHideTransfers] = useState(true);

  // Rule form
  const [ruleForm, setRuleForm] = useState({
    name: '',
    pattern: '',
    match_type: 'contains' as 'contains' | 'exact' | 'regex',
    direction: 'out' as 'in' | 'out' | 'any',
    category_id: '',
    priority: 50,
  });

  // Category form
  const [catForm, setCatForm] = useState({
    name: '',
    kind: 'variable_expense' as CategoryKind,
    monthly_budget: '',
    color: '#0ea5e9',
  });

  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadAll = async () => {
    const qs = new URLSearchParams();
    if (search.trim()) qs.set('search', search.trim());
    if (accountId) qs.set('account_id', accountId);
    if (categoryId) qs.set('category_id', categoryId);
    if (hideTransfers) qs.set('hide_transfers', 'true');

    const [txRes, accRes, catRes, ruleRes] = await Promise.all([
      apiFetch<Transaction[]>(`/transactions?${qs.toString()}`),
      apiFetch<{ accounts: Account[] }>('/accounts'),
      apiFetch<Category[]>('/categories'),
      apiFetch<Array<CategorizationRule & { category_name?: string | null }>>('/rules'),
    ]);
    setTxs(txRes);
    setAccounts(accRes.accounts);
    setCategories(catRes);
    setRules(ruleRes);
  };

  useEffect(() => {
    void loadAll();
  }, [search, accountId, categoryId, hideTransfers]);

  const handleUpdateTxCategory = async (txId: number, nextCatId: string) => {
    await apiFetch(`/transactions/${txId}`, {
      method: 'PATCH',
      body: JSON.stringify({ category_id: nextCatId ? Number(nextCatId) : null }),
    });
    await loadAll();
    onDataChanged();
  };

  const handleQuickRuleFromTx = async (tx: Transaction) => {
    if (!tx.category_id || !tx.counterparty_name) return;
    const res = await apiFetch<{ recategorized: number }>('/rules', {
      method: 'POST',
      body: JSON.stringify({
        name: `Regel: ${tx.counterparty_name}`,
        match_field: 'any',
        match_type: 'contains',
        pattern: tx.counterparty_name,
        direction: tx.amount_cents < 0 ? 'out' : 'in',
        category_id: tx.category_id,
        priority: 40,
      }),
    });
    setStatusMsg(`Regel aangemaakt voor "${tx.counterparty_name}" (${res.recategorized} transacties bijgewerkt).`);
    await loadAll();
    onDataChanged();
  };

  const handleRecategorize = async () => {
    const res = await apiFetch<{ updated: number }>('/transactions/recategorize', {
      method: 'POST',
      body: JSON.stringify({ include_manual: false }),
    });
    setStatusMsg(`Her-categorisatie voltooid: ${res.updated} transacties bijgewerkt.`);
    await loadAll();
    onDataChanged();
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleForm.category_id) return;
    await apiFetch('/rules', {
      method: 'POST',
      body: JSON.stringify({
        ...ruleForm,
        match_field: 'any',
        category_id: Number(ruleForm.category_id),
      }),
    });
    setRuleForm({ name: '', pattern: '', match_type: 'contains', direction: 'out', category_id: '', priority: 50 });
    await loadAll();
    onDataChanged();
  };

  const handleDeleteRule = async (id: number) => {
    await apiFetch(`/rules/${id}`, { method: 'DELETE' });
    await loadAll();
  };

  const handleUpdateCategoryBudget = async (cat: Category, rawEur: string) => {
    await apiFetch(`/categories/${cat.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ monthly_budget_cents: parseAmountToCents(rawEur) }),
    });
    await loadAll();
    onDataChanged();
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/categories', {
      method: 'POST',
      body: JSON.stringify({
        name: catForm.name,
        kind: catForm.kind,
        monthly_budget_cents: parseAmountToCents(catForm.monthly_budget),
        color: catForm.color,
      }),
    });
    setCatForm({ name: '', kind: 'variable_expense', monthly_budget: '', color: '#0ea5e9' });
    await loadAll();
    onDataChanged();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1.5 rounded-xl bg-slate-200/70 p-1 dark:bg-slate-900">
          {(
            [
              ['transacties', 'Transacties'],
              ['regels', `Regels (${rules.length})`],
              ['categorieen', 'Categorieën & Budgetten'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                subTab === id
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button type="button" onClick={() => void handleRecategorize()} className="btn-secondary !py-1.5 text-xs">
          <RefreshCw className="h-3.5 w-3.5" /> Regels opnieuw toepassen
        </button>
      </div>

      {statusMsg && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}

      {subTab === 'transacties' && (
        <>
          <div className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                className="input pl-9"
                placeholder="Zoek op winkel of omschrijving..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <select className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">Alle rekeningen</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>

            <select className="input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">Alle categorieën</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={hideTransfers}
                onChange={(e) => setHideTransfers(e.target.checked)}
              />
              Verberg interne overboekingen
            </label>
          </div>

          <div className="card overflow-x-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900/60">
                <tr>
                  <th className="px-4 py-3">Datum</th>
                  <th className="px-4 py-3">Tegenpartij & Omschrijving</th>
                  <th className="px-4 py-3">Rekening</th>
                  <th className="px-4 py-3">Categorie</th>
                  <th className="px-4 py-3 text-right">Bedrag</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {txs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-500">
                      Geen transacties gevonden met deze filters.
                    </td>
                  </tr>
                ) : (
                  txs.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">
                        {formatDateNl(tx.booking_date)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium">{tx.counterparty_name || 'Onbekend'}</div>
                        <div className="max-w-xs truncate text-xs text-slate-500">{tx.description}</div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">
                        {tx.account_name}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <select
                            className="input !w-44 !py-1 text-xs"
                            value={tx.category_id ?? ''}
                            onChange={(e) => void handleUpdateTxCategory(tx.id, e.target.value)}
                          >
                            <option value="">Niet gecategoriseerd</option>
                            {categories.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                          {tx.category_id && tx.counterparty_name && !tx.is_internal_transfer && (
                            <button
                              type="button"
                              onClick={() => void handleQuickRuleFromTx(tx)}
                              className="rounded-lg p-1 text-slate-400 hover:bg-sky-500/10 hover:text-sky-500"
                              title={`Automatische regel maken voor ${tx.counterparty_name}`}
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                      <td
                        className={`whitespace-nowrap px-4 py-3 text-right font-semibold ${
                          tx.is_internal_transfer
                            ? 'text-slate-400'
                            : tx.amount_cents > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : ''
                        }`}
                      >
                        {formatEurSigned(tx.amount_cents, privacyMode)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {subTab === 'regels' && (
        <div className="space-y-4">
          <form onSubmit={handleCreateRule} className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <input
              className="input"
              placeholder="Naam regel"
              value={ruleForm.name}
              onChange={(e) => setRuleForm({ ...ruleForm, name: e.target.value })}
              required
            />
            <input
              className="input"
              placeholder="Zoekwoord of regex"
              value={ruleForm.pattern}
              onChange={(e) => setRuleForm({ ...ruleForm, pattern: e.target.value })}
              required
            />
            <select
              className="input"
              value={ruleForm.match_type}
              onChange={(e) => setRuleForm({ ...ruleForm, match_type: e.target.value as 'contains' | 'exact' | 'regex' })}
            >
              <option value="contains">Bevat tekst</option>
              <option value="exact">Exact gelijk</option>
              <option value="regex">Regex</option>
            </select>
            <select
              className="input"
              value={ruleForm.direction}
              onChange={(e) => setRuleForm({ ...ruleForm, direction: e.target.value as 'in' | 'out' | 'any' })}
            >
              <option value="out">Uitgave (af)</option>
              <option value="in">Inkomst (bij)</option>
              <option value="any">Beide</option>
            </select>
            <select
              className="input"
              value={ruleForm.category_id}
              onChange={(e) => setRuleForm({ ...ruleForm, category_id: e.target.value })}
              required
            >
              <option value="">Kies categorie...</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <button type="submit" className="btn-primary">
              <Plus className="h-4 w-4" /> Toevoegen
            </button>
          </form>

          <div className="card divide-y divide-slate-200 p-0 dark:divide-slate-800">
            {rules.map((r) => (
              <div key={r.id} className="flex items-center justify-between px-4 py-3 text-sm">
                <div>
                  <div className="font-semibold">{r.name}</div>
                  <div className="text-xs text-slate-500">
                    Patroon: <code>{r.pattern}</code> ({r.match_type}, {r.direction}) →{' '}
                    <span className="font-medium text-sky-500">{r.category_name}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDeleteRule(r.id)}
                  className="text-slate-400 hover:text-rose-500"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'categorieen' && (
        <div className="space-y-4">
          <form onSubmit={handleCreateCategory} className="card grid gap-3 sm:grid-cols-4">
            <input
              className="input"
              placeholder="Nieuwe categorie"
              value={catForm.name}
              onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
              required
            />
            <select
              className="input"
              value={catForm.kind}
              onChange={(e) => setCatForm({ ...catForm, kind: e.target.value as CategoryKind })}
            >
              {Object.entries(KIND_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            <input
              className="input"
              placeholder="Maandbudget € (bijv. 250)"
              value={catForm.monthly_budget}
              onChange={(e) => setCatForm({ ...catForm, monthly_budget: e.target.value })}
            />
            <button type="submit" className="btn-primary">
              <Plus className="h-4 w-4" /> Categorie opslaan
            </button>
          </form>

          <div className="card divide-y divide-slate-200 p-0 dark:divide-slate-800">
            {categories.map((cat) => (
              <div key={cat.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <div className="flex items-center gap-3">
                  <span className="h-3 w-3 rounded-full" style={{ backgroundColor: cat.color }} />
                  <div>
                    <div className="font-semibold">{cat.name}</div>
                    <div className="text-xs text-slate-500">{KIND_LABELS[cat.kind]}</div>
                  </div>
                </div>
                {cat.kind === 'variable_expense' && (
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-slate-500">Maandbudget:</span>
                    <input
                      className="input !w-28 !py-1 text-right text-xs"
                      defaultValue={(cat.monthly_budget_cents / 100).toFixed(0)}
                      onBlur={(e) => void handleUpdateCategoryBudget(cat, e.target.value)}
                    />
                    <span className="text-slate-400">€</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
