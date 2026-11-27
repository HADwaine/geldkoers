import type Database from 'better-sqlite3';
import crypto from 'node:crypto';
import { toIsoDate } from '../../../shared/format.js';

function daysAgo(days: number, refDate: Date): string {
  const d = new Date(refDate.getTime() - days * 86_400_000);
  return toIsoDate(d);
}

function monthsAgo(months: number, refDate: Date): string {
  const d = new Date(Date.UTC(refDate.getUTCFullYear(), refDate.getUTCMonth() - months, 1));
  return toIsoDate(d);
}

function hashDemo(key: string): string {
  return crypto.createHash('sha256').update(`demo:${key}`).digest('hex');
}

export function clearAllFinancialData(db: Database.Database): void {
  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM transactions`).run();
    db.prepare(`DELETE FROM portfolio_holdings`).run();
    db.prepare(`DELETE FROM mortgage_parts`).run();
    db.prepare(`DELETE FROM bonuses`).run();
    db.prepare(`DELETE FROM planned_item_tasks`).run();
    db.prepare(`DELETE FROM goals`).run();
    db.prepare(`DELETE FROM planned_items`).run();
    db.prepare(`DELETE FROM categorization_rules`).run();
    db.prepare(`DELETE FROM accounts`).run();
    db.prepare(`DELETE FROM net_worth_snapshots`).run();
  });
  tx();
}

export function isDemoDataLoaded(db: Database.Database): boolean {
  const row = db
    .prepare(`SELECT COUNT(*) as cnt FROM accounts WHERE external_uid LIKE 'demo-%'`)
    .get() as { cnt: number };
  return row.cnt > 0;
}

export function loadDemoData(db: Database.Database, referenceDate = new Date()): void {
  clearAllFinancialData(db);

  const catByName = new Map<string, number>();
  const cats = db.prepare(`SELECT id, name FROM categories`).all() as Array<{ id: number; name: string }>;
  for (const c of cats) catByName.set(c.name, c.id);
  const cat = (name: string) => catByName.get(name) ?? null;

  const insertAccount = db.prepare(
    `INSERT INTO accounts (
      external_uid, institution_name, iban, name, account_type, source,
      balance_cents, currency, default_category_id, include_in_safe_to_spend, include_in_net_worth
    ) VALUES (
      @external_uid, @institution_name, @iban, @name, @account_type, @source,
      @balance_cents, 'EUR', @default_category_id, @include_in_safe_to_spend, @include_in_net_worth
    )`
  );

  const tx = db.transaction(() => {
    const bunqMain = Number(
      insertAccount.run({
        external_uid: 'demo-bunq-main',
        institution_name: 'bunq',
        iban: 'NL91BUNQ0123456789',
        name: 'bunq Betaalrekening',
        account_type: 'checking',
        source: 'csv',
        balance_cents: 245000,
        default_category_id: null,
        include_in_safe_to_spend: 1,
        include_in_net_worth: 1,
      }).lastInsertRowid
    );

    const bunqGroceries = Number(
      insertAccount.run({
        external_uid: 'demo-bunq-groceries',
        institution_name: 'bunq',
        iban: 'NL42BUNQ0123456790',
        name: 'bunq Boodschappen',
        account_type: 'checking',
        source: 'csv',
        balance_cents: 26500,
        default_category_id: cat('Boodschappen'),
        include_in_safe_to_spend: 1,
        include_in_net_worth: 1,
      }).lastInsertRowid
    );

    const bunqBuffer = Number(
      insertAccount.run({
        external_uid: 'demo-bunq-buffer',
        institution_name: 'bunq',
        iban: 'NL18BUNQ0123456791',
        name: 'bunq Noodbuffer',
        account_type: 'savings',
        source: 'csv',
        balance_cents: 1120000,
        default_category_id: cat('Sparen & Beleggen'),
        include_in_safe_to_spend: 0,
        include_in_net_worth: 1,
      }).lastInsertRowid
    );

    const bunqHoliday = Number(
      insertAccount.run({
        external_uid: 'demo-bunq-holiday',
        institution_name: 'bunq',
        iban: 'NL77BUNQ0123456792',
        name: 'bunq Vakantiepotje',
        account_type: 'savings',
        source: 'csv',
        balance_cents: 165000,
        default_category_id: cat('Sparen & Beleggen'),
        include_in_safe_to_spend: 0,
        include_in_net_worth: 1,
      }).lastInsertRowid
    );

    const ingSavings = Number(
      insertAccount.run({
        external_uid: 'demo-ing-savings',
        institution_name: 'ING',
        iban: 'NL22INGB0001234567',
        name: 'ING Oranje Spaarrekening',
        account_type: 'savings',
        source: 'manual',
        balance_cents: 650000,
        default_category_id: null,
        include_in_safe_to_spend: 0,
        include_in_net_worth: 1,
      }).lastInsertRowid
    );

    const degiroAcc = Number(
      insertAccount.run({
        external_uid: 'demo-degiro',
        institution_name: 'DEGIRO',
        iban: null,
        name: 'DEGIRO Beleggingsportefeuille',
        account_type: 'investment',
        source: 'degiro_csv',
        balance_cents: 2485000,
        default_category_id: cat('Sparen & Beleggen'),
        include_in_safe_to_spend: 0,
        include_in_net_worth: 1,
      }).lastInsertRowid
    );

    const houseAsset = Number(
      insertAccount.run({
        external_uid: 'demo-home-asset',
        institution_name: 'Eigen Woning',
        iban: null,
        name: 'Woningwaarde (WOZ)',
        account_type: 'asset',
        source: 'manual',
        balance_cents: 42500000,
        default_category_id: null,
        include_in_safe_to_spend: 0,
        include_in_net_worth: 1,
      }).lastInsertRowid
    );
    void houseAsset;

    const floriusMortgage = Number(
      insertAccount.run({
        external_uid: 'demo-florius-mortgage',
        institution_name: 'mijnFlorius',
        iban: null,
        name: 'Florius Hypotheek',
        account_type: 'mortgage',
        source: 'manual',
        balance_cents: -28650000,
        default_category_id: cat('Wonen & Hypotheek'),
        include_in_safe_to_spend: 0,
        include_in_net_worth: 1,
      }).lastInsertRowid
    );

    // DEGIRO demo holdings
    const insertHolding = db.prepare(
      `INSERT INTO portfolio_holdings (account_id, product_name, isin, quantity, price_cents, value_cents, currency, is_cash)
       VALUES (@account_id, @product_name, @isin, @quantity, @price_cents, @value_cents, 'EUR', @is_cash)`
    );
    insertHolding.run({
      account_id: degiroAcc,
      product_name: 'Vanguard FTSE All-World UCITS ETF (VWCE)',
      isin: 'IE00BK5BQT80',
      quantity: 145,
      price_cents: 12800,
      value_cents: 1856000,
      is_cash: 0,
    });
    insertHolding.run({
      account_id: degiroAcc,
      product_name: 'iShares Core MSCI World UCITS ETF (IWDA)',
      isin: 'IE00B4L5Y983',
      quantity: 62,
      price_cents: 9650,
      value_cents: 598300,
      is_cash: 0,
    });
    insertHolding.run({
      account_id: degiroAcc,
      product_name: 'CASH & CASH FUND (EUR)',
      isin: null,
      quantity: 1,
      price_cents: 30700,
      value_cents: 30700,
      is_cash: 1,
    });

    // Florius demo mortgage parts
    const insertMortgage = db.prepare(
      `INSERT INTO mortgage_parts (
        account_id, name, loan_type, original_principal_cents, interest_rate_bps,
        start_date, end_date, monthly_payment_cents, extra_repayments_cents,
        last_reconciled_date, last_reconciled_balance_cents, notes
      ) VALUES (
        @account_id, @name, @loan_type, @original_principal_cents, @interest_rate_bps,
        @start_date, @end_date, @monthly_payment_cents, @extra_repayments_cents,
        @last_reconciled_date, @last_reconciled_balance_cents, @notes
      )`
    );
    const todayIso = toIsoDate(referenceDate);
    insertMortgage.run({
      account_id: floriusMortgage,
      name: 'Leningdeel 1 — Annuïtair (10 jr vast)',
      loan_type: 'annuity',
      original_principal_cents: 24000000,
      interest_rate_bps: 385,
      start_date: '2021-06-01',
      end_date: '2051-06-01',
      monthly_payment_cents: 112500,
      extra_repayments_cents: 0,
      last_reconciled_date: todayIso,
      last_reconciled_balance_cents: 21650000,
      notes: 'Profijt Drie hypotheek',
    });
    insertMortgage.run({
      account_id: floriusMortgage,
      name: 'Leningdeel 2 — Aflossingsvrij',
      loan_type: 'interest_only',
      original_principal_cents: 7000000,
      interest_rate_bps: 360,
      start_date: '2021-06-01',
      end_date: '2051-06-01',
      monthly_payment_cents: 21000,
      extra_repayments_cents: 0,
      last_reconciled_date: todayIso,
      last_reconciled_balance_cents: 7000000,
      notes: 'Overgangsrecht / aflossingsvrij deel',
    });

    // Categorization rules
    const insertRule = db.prepare(
      `INSERT INTO categorization_rules (name, match_field, match_type, pattern, direction, category_id, priority, active)
       VALUES (@name, @match_field, @match_type, @pattern, @direction, @category_id, @priority, 1)`
    );
    const rules = [
      { name: 'Supermarkten', match_field: 'any', match_type: 'regex', pattern: '(albert heijn|jumbo|lidl|aldi|picnic|plus)', direction: 'out', category_id: cat('Boodschappen'), priority: 10 },
      { name: 'Florius Hypotheek', match_field: 'any', match_type: 'contains', pattern: 'florius', direction: 'out', category_id: cat('Wonen & Hypotheek'), priority: 15 },
      { name: 'Energie & Water', match_field: 'any', match_type: 'regex', pattern: '(vattenfall|eneco|essent|vitens|pwn)', direction: 'out', category_id: cat('Energie & Water'), priority: 20 },
      { name: 'Zorg & Verzekering', match_field: 'any', match_type: 'regex', pattern: '(zilveren kruis|cz|vgz|centraal beheer|asr)', direction: 'out', category_id: cat('Verzekeringen & Zorg'), priority: 25 },
      { name: 'Salaris', match_field: 'any', match_type: 'contains', pattern: 'salaris', direction: 'in', category_id: cat('Salaris & Inkomen'), priority: 5 },
      { name: 'Tanken & OV', match_field: 'any', match_type: 'regex', pattern: '(shell|tinq|ns reizigers|fastned)', direction: 'out', category_id: cat('Vervoer & Brandstof'), priority: 30 },
    ];
    for (const r of rules) {
      if (r.category_id) insertRule.run(r);
    }

    // Planned items (mixed salary + vakantiegeld + bonus + fixed + sinking funds)
    const insertPlanned = db.prepare(
      `INSERT INTO planned_items (kind, name, amount_cents, frequency, due_day, due_month, start_date, certainty, category_id, account_id, active)
       VALUES (@kind, @name, @amount_cents, @frequency, @due_day, @due_month, @start_date, @certainty, @category_id, @account_id, 1)`
    );
    const startYearIso = `${referenceDate.getUTCFullYear()}-01-01`;
    const planned = [
      { kind: 'income', name: 'Netto Maandsalaris', amount_cents: 420000, frequency: 'monthly', due_day: 25, due_month: null, start_date: startYearIso, certainty: 'certain', category_id: cat('Salaris & Inkomen'), account_id: bunqMain },
      { kind: 'income', name: 'Vakantiegeld (mei)', amount_cents: 320000, frequency: 'yearly', due_day: 25, due_month: 5, start_date: startYearIso, certainty: 'certain', category_id: cat('Vakantiegeld & Bonus'), account_id: bunqMain },
      { kind: 'income', name: 'Eindejaarsbonus (verwacht)', amount_cents: 150000, frequency: 'yearly', due_day: 20, due_month: 12, start_date: startYearIso, certainty: 'optional', category_id: cat('Vakantiegeld & Bonus'), account_id: bunqMain },
      { kind: 'fixed_expense', name: 'Florius Hypotheek (bruto)', amount_cents: 133500, frequency: 'monthly', due_day: 1, due_month: null, start_date: startYearIso, certainty: 'certain', category_id: cat('Wonen & Hypotheek'), account_id: bunqMain },
      { kind: 'fixed_expense', name: 'Eneco Energie & Vitens Water', amount_cents: 19500, frequency: 'monthly', due_day: 4, due_month: null, start_date: startYearIso, certainty: 'certain', category_id: cat('Energie & Water'), account_id: bunqMain },
      { kind: 'fixed_expense', name: 'Zorg- & Schadeverzekeringen', amount_cents: 22500, frequency: 'monthly', due_day: 2, due_month: null, start_date: startYearIso, certainty: 'certain', category_id: cat('Verzekeringen & Zorg'), account_id: bunqMain },
      { kind: 'fixed_expense', name: 'Internet, Mobiel & Streaming', amount_cents: 9500, frequency: 'monthly', due_day: 10, due_month: null, start_date: startYearIso, certainty: 'certain', category_id: cat('Abonnementen & Telecom'), account_id: bunqMain },
      { kind: 'sinking_fund', name: 'Gemeentelijke & Waterschapsbelasting', amount_cents: 108000, frequency: 'yearly', due_day: 28, due_month: 3, start_date: startYearIso, certainty: 'certain', category_id: cat('Jaarlasten & Reserveringen'), account_id: bunqMain },
      { kind: 'sinking_fund', name: 'Auto onderhoud & APK', amount_cents: 96000, frequency: 'yearly', due_day: 15, due_month: 9, start_date: startYearIso, certainty: 'certain', category_id: cat('Jaarlasten & Reserveringen'), account_id: bunqMain },
    ];
    for (const p of planned) insertPlanned.run(p);

    // Goals (all 3 types, both linked_account and virtual_allocation)
    const insertGoal = db.prepare(
      `INSERT INTO goals (name, goal_type, target_amount_cents, target_date, monthly_contribution_cents, priority, tracking_mode, linked_account_id, virtual_balance_cents, notes)
       VALUES (@name, @goal_type, @target_amount_cents, @target_date, @monthly_contribution_cents, @priority, @tracking_mode, @linked_account_id, @virtual_balance_cents, @notes)`
    );
    const nextYear = referenceDate.getUTCFullYear() + 1;
    insertGoal.run({
      name: 'Noodbuffer (6 maanden vaste lasten)',
      goal_type: 'target_savings',
      target_amount_cents: 1500000,
      target_date: `${nextYear + 1}-06-01`,
      monthly_contribution_cents: 30000,
      priority: 1,
      tracking_mode: 'linked_account',
      linked_account_id: bunqBuffer,
      virtual_balance_cents: 0,
      notes: 'Gekoppeld aan bunq Noodbuffer',
    });
    insertGoal.run({
      name: 'Zomervakantie Italië',
      goal_type: 'target_savings',
      target_amount_cents: 320000,
      target_date: `${nextYear}-07-01`,
      monthly_contribution_cents: 22500,
      priority: 2,
      tracking_mode: 'linked_account',
      linked_account_id: bunqHoliday,
      virtual_balance_cents: 0,
      notes: 'Gekoppeld aan bunq Vakantiepotje',
    });
    insertGoal.run({
      name: 'Maandelijks ETF Beleggen (DEGIRO)',
      goal_type: 'monthly_recurring',
      target_amount_cents: 50000,
      target_date: null,
      monthly_contribution_cents: 50000,
      priority: 3,
      tracking_mode: 'linked_account',
      linked_account_id: degiroAcc,
      virtual_balance_cents: 0,
      notes: 'Structurele opbouw VWCE/IWDA',
    });
    insertGoal.run({
      name: 'Nieuwe warmtepomp (virtueel potje)',
      goal_type: 'target_savings',
      target_amount_cents: 650000,
      target_date: `${nextYear + 2}-01-01`,
      monthly_contribution_cents: 15000,
      priority: 4,
      tracking_mode: 'virtual_allocation',
      linked_account_id: ingSavings,
      virtual_balance_cents: 240000,
      notes: 'Virtuele toewijzing binnen ING Oranje Spaarrekening',
    });
    insertGoal.run({
      name: 'Extra aflossen hypotheek',
      goal_type: 'debt_payoff',
      target_amount_cents: 20000000,
      target_date: `${nextYear + 8}-01-01`,
      monthly_contribution_cents: 25000,
      priority: 5,
      tracking_mode: 'linked_account',
      linked_account_id: floriusMortgage,
      virtual_balance_cents: 0,
      notes: 'Doel: hypotheek onder € 200.000 brengen',
    });

    // Realistic recent transactions within current cycle
    const insertTx = db.prepare(
      `INSERT INTO transactions (
        account_id, dedupe_hash, booking_date, value_date, amount_cents,
        counterparty_name, counterparty_iban, description, category_id, categorized_by, is_internal_transfer
      ) VALUES (
        @account_id, @dedupe_hash, @booking_date, @booking_date, @amount_cents,
        @counterparty_name, @counterparty_iban, @description, @category_id, @categorized_by, @is_internal_transfer
      )`
    );

    const demoTxs = [
      { key: 'sal-cur', account_id: bunqMain, days: 18, amount_cents: 420000, counterparty_name: 'Werkgever B.V.', counterparty_iban: 'NL55ABNA0987654321', description: 'Salaris maandbetaling', category_id: cat('Salaris & Inkomen'), categorized_by: 'rule', is_internal_transfer: 0 },
      { key: 'hyp-cur', account_id: bunqMain, days: 16, amount_cents: -133500, counterparty_name: 'Florius Hypotheken', counterparty_iban: 'NL01ABNA0111222333', description: 'Incasso hypotheek leningdeel 1+2', category_id: cat('Wonen & Hypotheek'), categorized_by: 'rule', is_internal_transfer: 0 },
      { key: 'ene-cur', account_id: bunqMain, days: 14, amount_cents: -19500, counterparty_name: 'Eneco Consumenten B.V.', counterparty_iban: 'NL02INGB0004445556', description: 'Termijnbedrag stroom en gas', category_id: cat('Energie & Water'), categorized_by: 'rule', is_internal_transfer: 0 },
      { key: 'zrg-cur', account_id: bunqMain, days: 15, amount_cents: -22500, counterparty_name: 'Zilveren Kruis', counterparty_iban: 'NL03RABO0333444555', description: 'Zorgverzekering & aanvullend', category_id: cat('Verzekeringen & Zorg'), categorized_by: 'rule', is_internal_transfer: 0 },
      { key: 'tel-cur', account_id: bunqMain, days: 11, amount_cents: -8900, counterparty_name: 'KPN B.V.', counterparty_iban: 'NL04INGB0007778889', description: 'Glasvezel internet & mobiel', category_id: cat('Abonnementen & Telecom'), categorized_by: 'manual', is_internal_transfer: 0 },
      // Internal transfer between bunq accounts (auto-detected, excluded from spending!)
      { key: 'trf-out', account_id: bunqMain, days: 12, amount_cents: -50000, counterparty_name: 'bunq Boodschappen', counterparty_iban: 'NL42BUNQ0123456790', description: 'Maandbudget boodschappen', category_id: cat('Interne overboeking'), categorized_by: 'transfer_auto', is_internal_transfer: 1 },
      { key: 'trf-in', account_id: bunqGroceries, days: 12, amount_cents: 50000, counterparty_name: 'bunq Betaalrekening', counterparty_iban: 'NL91BUNQ0123456789', description: 'Maandbudget boodschappen', category_id: cat('Interne overboeking'), categorized_by: 'transfer_auto', is_internal_transfer: 1 },
      { key: 'trf-buf', account_id: bunqMain, days: 12, amount_cents: -30000, counterparty_name: 'bunq Noodbuffer', counterparty_iban: 'NL18BUNQ0123456791', description: 'Maandelijkse inleg noodbuffer', category_id: cat('Interne overboeking'), categorized_by: 'transfer_auto', is_internal_transfer: 1 },
      // Variable spending
      { key: 'ah-1', account_id: bunqGroceries, days: 10, amount_cents: -9450, counterparty_name: 'Albert Heijn 1422', counterparty_iban: null, description: 'Weekboodschappen', category_id: cat('Boodschappen'), categorized_by: 'rule', is_internal_transfer: 0 },
      { key: 'pic-1', account_id: bunqGroceries, days: 6, amount_cents: -11230, counterparty_name: 'Picnic B.V.', counterparty_iban: null, description: 'Boodschappen bezorging', category_id: cat('Boodschappen'), categorized_by: 'rule', is_internal_transfer: 0 },
      { key: 'lidl-1', account_id: bunqGroceries, days: 2, amount_cents: -6840, counterparty_name: 'Lidl Nederland', counterparty_iban: null, description: 'Groente, fruit en brood', category_id: cat('Boodschappen'), categorized_by: 'rule', is_internal_transfer: 0 },
      { key: 'din-1', account_id: bunqMain, days: 8, amount_cents: -7850, counterparty_name: 'Bistro De Kade', counterparty_iban: null, description: 'Diner vrijdagavond', category_id: cat('Uit eten & Horeca'), categorized_by: 'manual', is_internal_transfer: 0 },
      { key: 'cof-1', account_id: bunqMain, days: 3, amount_cents: -2450, counterparty_name: 'Koffiebar Noord', counterparty_iban: null, description: 'Lunch & koffie', category_id: cat('Uit eten & Horeca'), categorized_by: 'manual', is_internal_transfer: 0 },
      { key: 'shl-1', account_id: bunqMain, days: 9, amount_cents: -7200, counterparty_name: 'Shell Station A2', counterparty_iban: null, description: 'Brandstof', category_id: cat('Vervoer & Brandstof'), categorized_by: 'rule', is_internal_transfer: 0 },
      { key: 'bol-1', account_id: bunqMain, days: 5, amount_cents: -11900, counterparty_name: 'Bol.com', counterparty_iban: null, description: 'Hardloopschoenen & boek', category_id: cat('Vrije tijd & Winkelen'), categorized_by: 'manual', is_internal_transfer: 0 },
      { key: 'deg-1', account_id: bunqMain, days: 13, amount_cents: -50000, counterparty_name: 'flatexDEGIRO Bank', counterparty_iban: 'DE89370400440532013000', description: 'Maandelijkse ETF inleg', category_id: cat('Sparen & Beleggen'), categorized_by: 'manual', is_internal_transfer: 0 },
    ];

    for (const t of demoTxs) {
      insertTx.run({
        ...t,
        dedupe_hash: hashDemo(t.key),
        booking_date: daysAgo(t.days, referenceDate),
      });
    }

    // 6-month historical net worth snapshots
    const insertSnap = db.prepare(
      `INSERT OR REPLACE INTO net_worth_snapshots (snapshot_date, assets_cents, debts_cents, net_worth_cents)
       VALUES (@snapshot_date, @assets_cents, @debts_cents, @net_worth_cents)`
    );
    for (let i = 5; i >= 1; i--) {
      const assets = 47191500 - i * 145000;
      const debts = 28650000 + i * 52000;
      insertSnap.run({
        snapshot_date: monthsAgo(i, referenceDate),
        assets_cents: assets,
        debts_cents: debts,
        net_worth_cents: assets - debts,
      });
    }
    insertSnap.run({
      snapshot_date: todayIso,
      assets_cents: 47191500,
      debts_cents: 28650000,
      net_worth_cents: 18541500,
    });
  });

  tx();
}
