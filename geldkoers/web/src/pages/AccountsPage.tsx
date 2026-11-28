import React, { useEffect, useState } from 'react';
import { Building2, Home, Pencil, Plus, Trash2, TrendingUp, Upload, Wallet } from 'lucide-react';
import { formatEur, parseAmountToCents } from '../../../shared/format';
import type {
  Account,
  AccountType,
  Category,
  MortgageLoanType,
  MortgagePartCalculation,
  PortfolioHolding,
} from '../../../shared/types';
import { apiFetch } from '../api/client';
import type { NavTab } from '../components/Layout';

interface AccountsResponse {
  accounts: Account[];
  holdings: PortfolioHolding[];
  mortgage_parts: MortgagePartCalculation[];
}

interface AccountsPageProps {
  privacyMode: boolean;
  onDataChanged: () => void;
  onNavigate: (tab: NavTab) => void;
}

const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  checking: 'Betaalrekening',
  savings: 'Spaarrekening',
  investment: 'Beleggingen',
  cash: 'Contant',
  asset: 'Bezitting (bijv. woning)',
  mortgage: 'Hypotheek',
  debt: 'Lening / Schuld',
};

const LOAN_TYPE_LABELS: Record<MortgageLoanType, string> = {
  annuity: 'Annuïtair',
  linear: 'Lineair',
  interest_only: 'Aflossingsvrij',
};

export function AccountsPage({ privacyMode, onDataChanged, onNavigate }: AccountsPageProps) {
  const [data, setData] = useState<AccountsResponse | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [showAddAccount, setShowAddAccount] = useState(false);
  const [showAddMortgagePart, setShowAddMortgagePart] = useState<number | null>(null);
  const [editingBalanceId, setEditingBalanceId] = useState<number | null>(null);
  const [balanceInput, setBalanceInput] = useState('');
  const [editingNameId, setEditingNameId] = useState<number | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [reconcilePartId, setReconcilePartId] = useState<number | null>(null);
  const [reconcileInput, setReconcileInput] = useState('');
  const [reconcileMode, setReconcileMode] = useState<'actual' | 'extra'>('actual');

  // New account form
  const [accForm, setAccForm] = useState({
    institution_name: '',
    name: '',
    account_type: 'savings' as AccountType,
    iban: '',
    balance: '',
    include_in_safe_to_spend: false,
  });

  // New mortgage part form (mijnFlorius)
  const [mpForm, setMpForm] = useState({
    name: 'Leningdeel 1 — Annuïtair',
    loan_type: 'annuity' as MortgageLoanType,
    original_principal: '200000',
    current_balance: '185000',
    interest_rate_pct: '3.85',
    start_date: '2022-01-01',
    end_date: '2052-01-01',
    monthly_payment: '',
  });

  const load = async () => {
    const [accRes, catRes] = await Promise.all([
      apiFetch<AccountsResponse>('/accounts'),
      apiFetch<Category[]>('/categories'),
    ]);
    setData(accRes);
    setCategories(catRes);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/accounts', {
      method: 'POST',
      body: JSON.stringify({
        institution_name: accForm.institution_name || 'Handmatig',
        name: accForm.name,
        account_type: accForm.account_type,
        iban: accForm.iban || null,
        balance_cents: parseAmountToCents(accForm.balance),
        include_in_safe_to_spend: accForm.include_in_safe_to_spend,
      }),
    });
    setShowAddAccount(false);
    setAccForm({ institution_name: '', name: '', account_type: 'savings', iban: '', balance: '', include_in_safe_to_spend: false });
    await load();
    onDataChanged();
  };

  const handleSaveBalance = async (id: number) => {
    await apiFetch(`/accounts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ balance_cents: parseAmountToCents(balanceInput) }),
    });
    setEditingBalanceId(null);
    await load();
    onDataChanged();
  };

  const handleSaveName = async (id: number) => {
    const trimmed = nameInput.trim();
    if (!trimmed) return;
    await apiFetch(`/accounts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: trimmed }),
    });
    setEditingNameId(null);
    await load();
    onDataChanged();
  };

  const handleToggleSafe = async (acc: Account) => {
    await apiFetch(`/accounts/${acc.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ include_in_safe_to_spend: !acc.include_in_safe_to_spend }),
    });
    await load();
    onDataChanged();
  };

  const handleChangeDefaultCategory = async (acc: Account, categoryId: string) => {
    await apiFetch(`/accounts/${acc.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ default_category_id: categoryId ? Number(categoryId) : null }),
    });
    await load();
    onDataChanged();
  };

  const handleDeleteAccount = async (id: number) => {
    await apiFetch(`/accounts/${id}`, { method: 'DELETE' });
    await load();
    onDataChanged();
  };

  const handleCreateMortgagePart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showAddMortgagePart) return;
    const rateBps = Math.round(Number(mpForm.interest_rate_pct.replace(',', '.')) * 100);
    await apiFetch('/mortgage-parts', {
      method: 'POST',
      body: JSON.stringify({
        account_id: showAddMortgagePart,
        name: mpForm.name,
        loan_type: mpForm.loan_type,
        original_principal_cents: parseAmountToCents(mpForm.original_principal),
        last_reconciled_balance_cents: parseAmountToCents(mpForm.current_balance),
        interest_rate_bps: rateBps,
        start_date: mpForm.start_date,
        end_date: mpForm.end_date,
        monthly_payment_cents: mpForm.monthly_payment ? parseAmountToCents(mpForm.monthly_payment) : null,
      }),
    });
    setShowAddMortgagePart(null);
    await load();
    onDataChanged();
  };

  const handleReconcileMortgage = async (partId: number) => {
    const cents = parseAmountToCents(reconcileInput);
    await apiFetch(`/mortgage-parts/${partId}/reconcile`, {
      method: 'POST',
      body: JSON.stringify(
        reconcileMode === 'actual' ? { actual_balance_cents: cents } : { extra_repayment_cents: cents }
      ),
    });
    setReconcilePartId(null);
    setReconcileInput('');
    await load();
    onDataChanged();
  };

  if (!data) return <div className="text-sm text-slate-500">Rekeningen laden...</div>;

  const bankAccounts = data.accounts.filter((a) => a.account_type === 'checking' || a.account_type === 'savings' || a.account_type === 'cash');
  const investmentAccounts = data.accounts.filter((a) => a.account_type === 'investment');
  const mortgageAccounts = data.accounts.filter((a) => a.account_type === 'mortgage' || a.account_type === 'debt');
  const assetAccounts = data.accounts.filter((a) => a.account_type === 'asset');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Rekeningen & Vermogen</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            bunq & andere banken, DEGIRO portefeuille, mijnFlorius hypotheek en overige bezittingen
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => onNavigate('instellingen')}
            className="btn-secondary"
          >
            <Upload className="h-4 w-4" /> Bank / DEGIRO importeren
          </button>
          <button
            type="button"
            onClick={() => setShowAddAccount((v) => !v)}
            className="btn-primary"
          >
            <Plus className="h-4 w-4" /> Rekening toevoegen
          </button>
        </div>
      </div>

      {showAddAccount && (
        <form onSubmit={handleCreateAccount} className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Instelling</label>
            <input
              className="input"
              placeholder="bijv. bunq, ING, DEGIRO, mijnFlorius"
              value={accForm.institution_name}
              onChange={(e) => setAccForm({ ...accForm, institution_name: e.target.value })}
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Naam rekening</label>
            <input
              className="input"
              placeholder="bijv. Spaarrekening of Hypotheek"
              value={accForm.name}
              onChange={(e) => setAccForm({ ...accForm, name: e.target.value })}
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Type</label>
            <select
              className="input"
              value={accForm.account_type}
              onChange={(e) => setAccForm({ ...accForm, account_type: e.target.value as AccountType })}
            >
              {Object.entries(ACCOUNT_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">IBAN (optioneel)</label>
            <input
              className="input"
              placeholder="NL91BUNQ..."
              value={accForm.iban}
              onChange={(e) => setAccForm({ ...accForm, iban: e.target.value })}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Actueel saldo (€)</label>
            <input
              className="input"
              placeholder="1250,00"
              value={accForm.balance}
              onChange={(e) => setAccForm({ ...accForm, balance: e.target.value })}
              required
            />
          </div>
          <div className="flex items-end gap-2">
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={accForm.include_in_safe_to_spend}
                onChange={(e) => setAccForm({ ...accForm, include_in_safe_to_spend: e.target.checked })}
              />
              Meenemen in vrij besteedbaar
            </label>
          </div>
          <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
            <button type="submit" className="btn-primary">
              Opslaan
            </button>
            <button type="button" onClick={() => setShowAddAccount(false)} className="btn-secondary">
              Annuleren
            </button>
          </div>
        </form>
      )}

      {/* Bank Accounts */}
      <section className="card">
        <div className="mb-4 flex items-center gap-2">
          <Wallet className="h-5 w-5 text-sky-500" />
          <h3 className="text-base font-bold">Bankrekeningen & Potjes (bunq & overige banken)</h3>
        </div>
        {bankAccounts.length === 0 ? (
          <p className="text-sm text-slate-500">Nog geen bankrekeningen toegevoegd.</p>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {bankAccounts.map((acc) => (
              <div key={acc.id} className="flex flex-wrap items-center justify-between gap-4 py-3.5">
                <div className="min-w-[200px]">
                  <div className="flex items-center gap-2">
                    {editingNameId === acc.id ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          className="input !w-48 !py-1 text-xs"
                          value={nameInput}
                          onChange={(e) => setNameInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleSaveName(acc.id);
                            if (e.key === 'Escape') setEditingNameId(null);
                          }}
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() => void handleSaveName(acc.id)}
                          className="btn-primary !px-2.5 !py-1 text-xs"
                        >
                          OK
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingNameId(null)}
                          className="btn-secondary !px-2 !py-1 text-xs"
                        >
                          ✕
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNameId(acc.id);
                          setNameInput(acc.name);
                        }}
                        className="group inline-flex items-center gap-1.5 font-semibold hover:text-sky-500"
                        title="Klik om rekening te hernoemen naar je potjesnaam"
                      >
                        <span>{acc.name}</span>
                        <Pencil className="h-3 w-3 text-slate-400 group-hover:text-sky-500" />
                      </button>
                    )}
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {acc.institution_name}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {acc.source === 'enable_banking' ? 'PSD2 auto' : acc.source === 'csv' ? 'CSV' : 'Handmatig'}
                    </span>
                  </div>
                  {acc.iban && <div className="mt-0.5 font-mono text-xs text-slate-500">{acc.iban}</div>}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <select
                    className="input !w-44 !py-1.5 text-xs"
                    value={acc.default_category_id ?? ''}
                    onChange={(e) => void handleChangeDefaultCategory(acc, e.target.value)}
                    title="Standaardcategorie voor transacties op dit potje"
                  >
                    <option value="">Geen standaardcategorie</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>

                  <label className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <input
                      type="checkbox"
                      checked={acc.include_in_safe_to_spend}
                      onChange={() => void handleToggleSafe(acc)}
                    />
                    Liquide buffer
                  </label>

                  {editingBalanceId === acc.id ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        className="input !w-28 !py-1 text-right text-xs"
                        value={balanceInput}
                        onChange={(e) => setBalanceInput(e.target.value)}
                      />
                      <button type="button" onClick={() => void handleSaveBalance(acc.id)} className="btn-primary !px-2.5 !py-1 text-xs">
                        OK
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingBalanceId(acc.id);
                        setBalanceInput((acc.balance_cents / 100).toFixed(2).replace('.', ','));
                      }}
                      className="min-w-[110px] text-right font-semibold hover:text-sky-500"
                      title="Klik om saldo handmatig bij te werken"
                    >
                      {formatEur(acc.balance_cents, privacyMode)}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleDeleteAccount(acc.id)}
                    className="text-slate-400 hover:text-rose-500"
                    title="Rekening verwijderen"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* DEGIRO / Investments */}
      <section className="card">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-emerald-500" />
            <h3 className="text-base font-bold">Beleggingen (DEGIRO Portefeuille)</h3>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('instellingen')}
            className="btn-secondary !py-1.5 text-xs"
          >
            Nieuwe DEGIRO Portfolio.csv importeren
          </button>
        </div>

        {investmentAccounts.length === 0 ? (
          <p className="text-sm text-slate-500">
            Nog geen beleggingsrekening. Importeer je DEGIRO <code>Portfolio.csv</code> onder Instellingen om posities en waarde automatisch bij te werken.
          </p>
        ) : (
          <div className="space-y-4">
            {investmentAccounts.map((acc) => {
              const accHoldings = data.holdings.filter((h) => h.account_id === acc.id);
              return (
                <div key={acc.id} className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-semibold">{acc.name}</div>
                      <div className="text-xs text-slate-500">
                        {acc.institution_name} • Laatst bijgewerkt: {acc.updated_at.slice(0, 10)}
                      </div>
                    </div>
                    <div className="text-lg font-bold text-emerald-600 dark:text-emerald-400">
                      {formatEur(acc.balance_cents, privacyMode)}
                    </div>
                  </div>

                  {accHoldings.length > 0 && (
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                          <tr>
                            <th className="py-2">Product</th>
                            <th className="py-2">ISIN</th>
                            <th className="py-2 text-right">Aantal</th>
                            <th className="py-2 text-right">Koers</th>
                            <th className="py-2 text-right">Waarde</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                          {accHoldings.map((h) => (
                            <tr key={h.id}>
                              <td className="py-2 font-medium">{h.product_name}</td>
                              <td className="py-2 font-mono text-slate-500">{h.isin ?? '—'}</td>
                              <td className="py-2 text-right">{h.is_cash ? '—' : h.quantity}</td>
                              <td className="py-2 text-right">
                                {h.is_cash ? '—' : formatEur(h.price_cents, privacyMode)}
                              </td>
                              <td className="py-2 text-right font-semibold">
                                {formatEur(h.value_cents, privacyMode)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Mortgage (mijnFlorius) & Debts */}
      <section className="card">
        <div className="mb-4 flex items-center gap-2">
          <Home className="h-5 w-5 text-indigo-500" />
          <h3 className="text-base font-bold">Hypotheek (mijnFlorius leningdelen) & Schulden</h3>
        </div>

        {mortgageAccounts.length === 0 ? (
          <p className="text-sm text-slate-500">
            Nog geen hypotheek of schuld toegevoegd. Voeg een hypotheekrekening toe om leningdelen automatisch per maand mee te laten lopen.
          </p>
        ) : (
          <div className="space-y-4">
            {mortgageAccounts.map((acc) => {
              const parts = data.mortgage_parts.filter((mp) => mp.part.account_id === acc.id);
              return (
                <div key={acc.id} className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold">{acc.name}</div>
                      <div className="text-xs text-slate-500">{acc.institution_name}</div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-lg font-bold text-rose-500">
                        {formatEur(acc.balance_cents, privacyMode)}
                      </span>
                      {acc.account_type === 'mortgage' && (
                        <button
                          type="button"
                          onClick={() => setShowAddMortgagePart(acc.id)}
                          className="btn-secondary !py-1 text-xs"
                        >
                          <Plus className="h-3.5 w-3.5" /> Leningdeel
                        </button>
                      )}
                    </div>
                  </div>

                  {showAddMortgagePart === acc.id && (
                    <form onSubmit={handleCreateMortgagePart} className="mt-4 grid gap-3 rounded-xl bg-slate-50 p-3 dark:bg-slate-950 sm:grid-cols-3">
                      <input
                        className="input text-xs"
                        placeholder="Naam leningdeel"
                        value={mpForm.name}
                        onChange={(e) => setMpForm({ ...mpForm, name: e.target.value })}
                        required
                      />
                      <select
                        className="input text-xs"
                        value={mpForm.loan_type}
                        onChange={(e) => setMpForm({ ...mpForm, loan_type: e.target.value as MortgageLoanType })}
                      >
                        <option value="annuity">Annuïtair</option>
                        <option value="linear">Lineair</option>
                        <option value="interest_only">Aflossingsvrij</option>
                      </select>
                      <input
                        className="input text-xs"
                        placeholder="Rente % (bijv. 3.85)"
                        value={mpForm.interest_rate_pct}
                        onChange={(e) => setMpForm({ ...mpForm, interest_rate_pct: e.target.value })}
                        required
                      />
                      <input
                        className="input text-xs"
                        placeholder="Oorspronkelijke hoofdsom (€)"
                        value={mpForm.original_principal}
                        onChange={(e) => setMpForm({ ...mpForm, original_principal: e.target.value })}
                        required
                      />
                      <input
                        className="input text-xs"
                        placeholder="Actuele restschuld mijnFlorius (€)"
                        value={mpForm.current_balance}
                        onChange={(e) => setMpForm({ ...mpForm, current_balance: e.target.value })}
                        required
                      />
                      <input
                        className="input text-xs"
                        type="date"
                        value={mpForm.end_date}
                        onChange={(e) => setMpForm({ ...mpForm, end_date: e.target.value })}
                        required
                      />
                      <div className="flex gap-2 sm:col-span-3">
                        <button type="submit" className="btn-primary !py-1.5 text-xs">
                          Leningdeel opslaan
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowAddMortgagePart(null)}
                          className="btn-secondary !py-1.5 text-xs"
                        >
                          Annuleren
                        </button>
                      </div>
                    </form>
                  )}

                  {parts.length > 0 && (
                    <div className="mt-3 space-y-2">
                      {parts.map((calc) => (
                        <div
                          key={calc.part.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2.5 text-xs dark:bg-slate-950/70"
                        >
                          <div>
                            <div className="font-semibold">
                              {calc.part.name}{' '}
                              <span className="font-normal text-slate-500">
                                ({LOAN_TYPE_LABELS[calc.part.loan_type]} • {(calc.part.interest_rate_bps / 100).toFixed(2)}%)
                              </span>
                            </div>
                            <div className="mt-0.5 text-slate-500">
                              Maandlast: {formatEur(calc.monthly_payment_cents, privacyMode)} (rente{' '}
                              {formatEur(calc.monthly_interest_cents, privacyMode)} + aflossing{' '}
                              {formatEur(calc.monthly_principal_cents, privacyMode)}) • {calc.paid_off_pct}% afgelost
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <span className="font-semibold">
                              {formatEur(calc.current_balance_cents, privacyMode)}
                            </span>
                            {reconcilePartId === calc.part.id ? (
                              <div className="flex items-center gap-1.5">
                                <select
                                  className="input !w-28 !py-1 text-xs"
                                  value={reconcileMode}
                                  onChange={(e) => setReconcileMode(e.target.value as 'actual' | 'extra')}
                                >
                                  <option value="actual">Stand ijken</option>
                                  <option value="extra">Extra aflossing</option>
                                </select>
                                <input
                                  className="input !w-28 !py-1 text-xs"
                                  placeholder="Bedrag €"
                                  value={reconcileInput}
                                  onChange={(e) => setReconcileInput(e.target.value)}
                                />
                                <button
                                  type="button"
                                  onClick={() => void handleReconcileMortgage(calc.part.id)}
                                  className="btn-primary !px-2.5 !py-1 text-xs"
                                >
                                  Opslaan
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setReconcilePartId(calc.part.id);
                                  setReconcileMode('actual');
                                  setReconcileInput((calc.current_balance_cents / 100).toFixed(2).replace('.', ','));
                                }}
                                className="btn-secondary !px-2.5 !py-1 text-xs"
                              >
                                IJken / Aflossen
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Other Assets (e.g. Home value) */}
      {assetAccounts.length > 0 && (
        <section className="card">
          <div className="mb-3 flex items-center gap-2">
            <Building2 className="h-5 w-5 text-amber-500" />
            <h3 className="text-base font-bold">Overige Bezittingen</h3>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {assetAccounts.map((acc) => (
              <div key={acc.id} className="flex items-center justify-between py-3">
                <div>
                  <div className="font-semibold">{acc.name}</div>
                  <div className="text-xs text-slate-500">{acc.institution_name}</div>
                </div>
                <div className="font-semibold">{formatEur(acc.balance_cents, privacyMode)}</div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
