import type Database from 'better-sqlite3';

export const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  month_start_day INTEGER NOT NULL DEFAULT 1,
  min_buffer_cents INTEGER NOT NULL DEFAULT 250000,
  pace_warn_threshold_pct INTEGER NOT NULL DEFAULT 10,
  budget_warn_threshold_pct INTEGER NOT NULL DEFAULT 90,
  notify_target TEXT NOT NULL DEFAULT 'persistent_notification',
  monthly_summary_hour INTEGER NOT NULL DEFAULT 9,
  sync_interval_hours INTEGER NOT NULL DEFAULT 6,
  enable_banking_app_id TEXT NOT NULL DEFAULT '',
  enable_banking_redirect_url TEXT NOT NULL DEFAULT 'https://jouw-ha-domein.nl/local/geldkoers-callback.html',
  privacy_mode_default INTEGER NOT NULL DEFAULT 0,
  usd_eur_rate REAL NOT NULL DEFAULT 0.92,
  gbp_eur_rate REAL NOT NULL DEFAULT 1.17,
  default_bonus_tax_pct REAL NOT NULL DEFAULT 49.5
);

CREATE TABLE IF NOT EXISTS bank_connections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL UNIQUE,
  aspsp_name TEXT NOT NULL,
  aspsp_country TEXT NOT NULL DEFAULT 'NL',
  valid_until TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  last_synced_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS oauth_pending_states (
  state TEXT PRIMARY KEY,
  aspsp_name TEXT NOT NULL,
  aspsp_country TEXT NOT NULL,
  redirect_url TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  monthly_budget_cents INTEGER NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#0ea5e9',
  icon TEXT NOT NULL DEFAULT 'tag',
  is_system INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  connection_id INTEGER REFERENCES bank_connections(id) ON DELETE SET NULL,
  external_uid TEXT UNIQUE,
  institution_name TEXT NOT NULL DEFAULT 'Handmatig',
  iban TEXT,
  name TEXT NOT NULL,
  account_type TEXT NOT NULL DEFAULT 'checking',
  source TEXT NOT NULL DEFAULT 'manual',
  balance_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'EUR',
  default_category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  include_in_safe_to_spend INTEGER NOT NULL DEFAULT 1,
  include_in_net_worth INTEGER NOT NULL DEFAULT 1,
  archived INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS categorization_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  match_field TEXT NOT NULL DEFAULT 'any',
  match_type TEXT NOT NULL DEFAULT 'contains',
  pattern TEXT NOT NULL,
  direction TEXT NOT NULL DEFAULT 'any',
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  priority INTEGER NOT NULL DEFAULT 100,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  external_id TEXT,
  dedupe_hash TEXT NOT NULL UNIQUE,
  booking_date TEXT NOT NULL,
  value_date TEXT,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'EUR',
  counterparty_name TEXT,
  counterparty_iban TEXT,
  description TEXT NOT NULL DEFAULT '',
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  categorized_by TEXT NOT NULL DEFAULT 'uncategorized',
  is_internal_transfer INTEGER NOT NULL DEFAULT 0,
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_tx_booking_date ON transactions(booking_date DESC);
CREATE INDEX IF NOT EXISTS idx_tx_account ON transactions(account_id);
CREATE INDEX IF NOT EXISTS idx_tx_category ON transactions(category_id);

CREATE TABLE IF NOT EXISTS planned_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  frequency TEXT NOT NULL DEFAULT 'monthly',
  due_day INTEGER NOT NULL DEFAULT 1,
  due_month INTEGER,
  start_date TEXT NOT NULL,
  end_date TEXT,
  certainty TEXT NOT NULL DEFAULT 'certain',
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  account_hint TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS planned_item_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  planned_item_id INTEGER NOT NULL REFERENCES planned_items(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_tasks_item ON planned_item_tasks(planned_item_id);

CREATE TABLE IF NOT EXISTS goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  goal_type TEXT NOT NULL DEFAULT 'target_savings',
  target_amount_cents INTEGER NOT NULL,
  target_date TEXT,
  monthly_contribution_cents INTEGER NOT NULL DEFAULT 0,
  priority INTEGER NOT NULL DEFAULT 1,
  tracking_mode TEXT NOT NULL DEFAULT 'linked_account',
  allocation_mode TEXT NOT NULL DEFAULT 'fixed',
  linked_account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  virtual_balance_cents INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  archived INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS bonuses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  bonus_type TEXT NOT NULL DEFAULT 'kwartaalbonus',
  payout_date TEXT NOT NULL,
  gross_amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'EUR',
  fx_rate_override REAL,
  tax_pct_override REAL,
  net_manual_cents INTEGER,
  goal_id INTEGER REFERENCES goals(id) ON DELETE SET NULL,
  certainty TEXT NOT NULL DEFAULT 'expected',
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_bonuses_date ON bonuses(payout_date ASC);

CREATE TABLE IF NOT EXISTS portfolio_holdings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  product_name TEXT NOT NULL,
  isin TEXT,
  quantity REAL NOT NULL DEFAULT 0,
  price_cents INTEGER NOT NULL DEFAULT 0,
  value_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'EUR',
  is_cash INTEGER NOT NULL DEFAULT 0,
  imported_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_holdings_account ON portfolio_holdings(account_id);

CREATE TABLE IF NOT EXISTS mortgage_parts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  loan_type TEXT NOT NULL DEFAULT 'annuity',
  original_principal_cents INTEGER NOT NULL,
  interest_rate_bps INTEGER NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  monthly_payment_cents INTEGER,
  extra_repayments_cents INTEGER NOT NULL DEFAULT 0,
  last_reconciled_date TEXT NOT NULL,
  last_reconciled_balance_cents INTEGER NOT NULL,
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_mortgage_account ON mortgage_parts(account_id);

CREATE TABLE IF NOT EXISTS net_worth_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_date TEXT NOT NULL UNIQUE,
  assets_cents INTEGER NOT NULL,
  debts_cents INTEGER NOT NULL,
  net_worth_cents INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS notification_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dedupe_key TEXT NOT NULL UNIQUE,
  channel TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  sent_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

export const DEFAULT_CATEGORIES: Array<{
  name: string;
  kind: string;
  monthly_budget_cents: number;
  color: string;
  icon: string;
  is_system: number;
}> = [
  { name: 'Interne overboeking', kind: 'internal_transfer', monthly_budget_cents: 0, color: '#64748b', icon: 'arrow-left-right', is_system: 1 },
  { name: 'Salaris & Inkomen', kind: 'income', monthly_budget_cents: 0, color: '#10b981', icon: 'wallet', is_system: 1 },
  { name: 'Vakantiegeld & Bonus', kind: 'income', monthly_budget_cents: 0, color: '#059669', icon: 'sparkles', is_system: 0 },
  { name: 'Wonen & Hypotheek', kind: 'fixed_expense', monthly_budget_cents: 0, color: '#6366f1', icon: 'home', is_system: 0 },
  { name: 'Energie & Water', kind: 'fixed_expense', monthly_budget_cents: 0, color: '#f59e0b', icon: 'zap', is_system: 0 },
  { name: 'Verzekeringen & Zorg', kind: 'fixed_expense', monthly_budget_cents: 0, color: '#ec4899', icon: 'shield', is_system: 0 },
  { name: 'Abonnementen & Telecom', kind: 'fixed_expense', monthly_budget_cents: 0, color: '#8b5cf6', icon: 'smartphone', is_system: 0 },
  { name: 'Jaarlasten & Reserveringen', kind: 'sinking_fund', monthly_budget_cents: 0, color: '#14b8a6', icon: 'piggy-bank', is_system: 0 },
  { name: 'Boodschappen', kind: 'variable_expense', monthly_budget_cents: 60000, color: '#22c55e', icon: 'shopping-cart', is_system: 0 },
  { name: 'Uit eten & Horeca', kind: 'variable_expense', monthly_budget_cents: 0, color: '#f97316', icon: 'utensils', is_system: 0 },
  { name: 'Vervoer & Brandstof', kind: 'variable_expense', monthly_budget_cents: 30000, color: '#3b82f6', icon: 'car', is_system: 0 },
  { name: 'Vrije tijd & Winkelen', kind: 'variable_expense', monthly_budget_cents: 0, color: '#a855f7', icon: 'shopping-bag', is_system: 0 },
  { name: 'Overig variabel', kind: 'variable_expense', monthly_budget_cents: 5000, color: '#94a3b8', icon: 'tag', is_system: 0 },
  { name: 'Sparen & Beleggen', kind: 'goal_contribution', monthly_budget_cents: 0, color: '#0ea5e9', icon: 'trending-up', is_system: 0 },
];

function ensureColumn(db: Database.Database, table: string, col: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === col)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${definition}`);
  }
}

export function initializeSchema(db: Database.Database): void {
  db.exec(SCHEMA_SQL);

  // Backwards-compatible migrations for existing SQLite databases
  ensureColumn(db, 'settings', 'usd_eur_rate', 'REAL NOT NULL DEFAULT 0.92');
  ensureColumn(db, 'settings', 'gbp_eur_rate', 'REAL NOT NULL DEFAULT 1.17');
  ensureColumn(db, 'settings', 'default_bonus_tax_pct', 'REAL NOT NULL DEFAULT 49.5');
  ensureColumn(db, 'planned_items', 'account_hint', 'TEXT');
  ensureColumn(db, 'goals', 'allocation_mode', "TEXT NOT NULL DEFAULT 'fixed'");

  // Ensure singleton settings row exists
  db.prepare(`INSERT OR IGNORE INTO settings (id) VALUES (1)`).run();

  // Seed default categories if table is empty
  const countRow = db.prepare(`SELECT COUNT(*) as cnt FROM categories`).get() as { cnt: number };
  if (countRow.cnt === 0) {
    const insert = db.prepare(
      `INSERT OR IGNORE INTO categories (name, kind, monthly_budget_cents, color, icon, is_system)
       VALUES (@name, @kind, @monthly_budget_cents, @color, @icon, @is_system)`
    );
    const tx = db.transaction((items: typeof DEFAULT_CATEGORIES) => {
      for (const item of items) insert.run(item);
    });
    tx(DEFAULT_CATEGORIES);
  }

  deduplicateAccountsByIban(db);
}

/**
 * Merges duplicate active accounts that share the exact same normalized IBAN
 * (for example after re-authorizing Enable Banking with new account UIDs).
 */
export function deduplicateAccountsByIban(db: Database.Database): { merged: number } {
  const rows = db
    .prepare(
      `SELECT id, connection_id, iban, name, balance_cents, default_category_id
       FROM accounts
       WHERE archived = 0 AND iban IS NOT NULL AND TRIM(iban) != ''`
    )
    .all() as Array<{
    id: number;
    connection_id: number | null;
    iban: string;
    name: string;
    balance_cents: number;
    default_category_id: number | null;
  }>;

  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const norm = r.iban.replace(/\s+/g, '').toUpperCase();
    const list = groups.get(norm) ?? [];
    list.push(r);
    groups.set(norm, list);
  }

  let merged = 0;
  const runMerge = db.transaction(() => {
    for (const [, list] of groups) {
      if (list.length <= 1) continue;
      // Keep the row attached to the newest active connection_id (so sync continues working)
      list.sort((a, b) => (b.connection_id ?? 0) - (a.connection_id ?? 0) || b.id - a.id);
      const keeper = list[0];
      const duplicates = list.slice(1);

      let bestCategoryId = keeper.default_category_id;
      let bestBalance = keeper.balance_cents;
      for (const dup of duplicates) {
        if (bestCategoryId == null && dup.default_category_id != null) {
          bestCategoryId = dup.default_category_id;
        }
        if (bestBalance === 0 && dup.balance_cents !== 0) {
          bestBalance = dup.balance_cents;
        }

        db.prepare(`UPDATE goals SET linked_account_id = ? WHERE linked_account_id = ?`).run(
          keeper.id,
          dup.id
        );
        db.prepare(`UPDATE planned_items SET account_id = ? WHERE account_id = ?`).run(
          keeper.id,
          dup.id
        );
        db.prepare(`UPDATE mortgage_parts SET account_id = ? WHERE account_id = ?`).run(
          keeper.id,
          dup.id
        );
        db.prepare(`UPDATE portfolio_holdings SET account_id = ? WHERE account_id = ?`).run(
          keeper.id,
          dup.id
        );
        db.prepare(`UPDATE OR IGNORE transactions SET account_id = ? WHERE account_id = ?`).run(
          keeper.id,
          dup.id
        );
        db.prepare(`DELETE FROM transactions WHERE account_id = ?`).run(dup.id);
        db.prepare(`DELETE FROM accounts WHERE id = ?`).run(dup.id);
        merged += 1;
      }

      if (bestCategoryId !== keeper.default_category_id || bestBalance !== keeper.balance_cents) {
        db.prepare(`UPDATE accounts SET default_category_id = ?, balance_cents = ? WHERE id = ?`).run(
          bestCategoryId,
          bestBalance,
          keeper.id
        );
      }
    }

    if (merged > 0) {
      // Remove orphaned bank connections that no longer own any accounts
      db.prepare(
        `DELETE FROM bank_connections
         WHERE id NOT IN (SELECT DISTINCT connection_id FROM accounts WHERE connection_id IS NOT NULL)`
      ).run();
    }
  });

  runMerge();
  return { merged };
}
