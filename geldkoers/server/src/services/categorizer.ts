import type Database from 'better-sqlite3';
import { normalizeIban } from '../../../shared/format.js';
import type { CategorizationRule, CategorizedBy } from '../../../shared/types.js';
import { getInternalTransferCategoryId } from '../db/client.js';

export interface TransactionCandidate {
  account_id: number;
  amount_cents: number;
  counterparty_name: string | null;
  counterparty_iban: string | null;
  description: string;
}

export interface CategorizationContext {
  ownIbans: Set<string>;
  accountDefaultCategories: Map<number, number | null>;
  rules: CategorizationRule[];
  internalTransferCategoryId: number;
}

export interface CategorizationOutcome {
  category_id: number | null;
  categorized_by: CategorizedBy;
  is_internal_transfer: boolean;
}

export function loadCategorizationContext(db: Database.Database): CategorizationContext {
  const accounts = db
    .prepare(`SELECT id, iban, default_category_id FROM accounts WHERE archived = 0`)
    .all() as Array<{ id: number; iban: string | null; default_category_id: number | null }>;

  const ownIbans = new Set<string>();
  const accountDefaultCategories = new Map<number, number | null>();

  for (const acc of accounts) {
    const norm = normalizeIban(acc.iban);
    if (norm) ownIbans.add(norm);
    accountDefaultCategories.set(acc.id, acc.default_category_id);
  }

  const ruleRows = db
    .prepare(
      `SELECT id, name, match_field, match_type, pattern, direction, category_id, priority, active
       FROM categorization_rules
       WHERE active = 1
       ORDER BY priority ASC, id ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const rules: CategorizationRule[] = ruleRows.map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    match_field: String(r.match_field) as CategorizationRule['match_field'],
    match_type: String(r.match_type) as CategorizationRule['match_type'],
    pattern: String(r.pattern),
    direction: String(r.direction) as CategorizationRule['direction'],
    category_id: Number(r.category_id),
    priority: Number(r.priority),
    active: Boolean(r.active),
  }));

  return {
    ownIbans,
    accountDefaultCategories,
    rules,
    internalTransferCategoryId: getInternalTransferCategoryId(db),
  };
}

function matchesRule(tx: TransactionCandidate, rule: CategorizationRule): boolean {
  if (rule.direction === 'in' && tx.amount_cents <= 0) return false;
  if (rule.direction === 'out' && tx.amount_cents >= 0) return false;
  if (!rule.pattern || rule.pattern.length > 200) return false;

  const cpName = (tx.counterparty_name ?? '').toLowerCase();
  const cpIban = (normalizeIban(tx.counterparty_iban) ?? '').toLowerCase();
  const desc = (tx.description ?? '').toLowerCase();

  const targets: string[] =
    rule.match_field === 'counterparty_name'
      ? [cpName]
      : rule.match_field === 'counterparty_iban'
        ? [cpIban]
        : rule.match_field === 'description'
          ? [desc]
          : [cpName, cpIban, desc];

  const patLower = rule.pattern.toLowerCase();

  for (const text of targets) {
    if (!text) continue;
    if (rule.match_type === 'contains') {
      if (text.includes(patLower)) return true;
    } else if (rule.match_type === 'exact') {
      if (text.trim() === patLower.trim()) return true;
    } else if (rule.match_type === 'regex') {
      try {
        const re = new RegExp(rule.pattern, 'i');
        if (re.test(text)) return true;
      } catch {
        return false;
      }
    }
  }
  return false;
}

export function categorizeTransaction(
  tx: TransactionCandidate,
  ctx: CategorizationContext
): CategorizationOutcome {
  // Layer 1: Automatic internal transfer detection between user's own IBANs
  const normCounterparty = normalizeIban(tx.counterparty_iban);
  if (normCounterparty && ctx.ownIbans.has(normCounterparty)) {
    return {
      category_id: ctx.internalTransferCategoryId,
      categorized_by: 'transfer_auto',
      is_internal_transfer: true,
    };
  }

  // Layer 2: User-defined keyword / regex rules in priority order
  for (const rule of ctx.rules) {
    if (matchesRule(tx, rule)) {
      return {
        category_id: rule.category_id,
        categorized_by: 'rule',
        is_internal_transfer: rule.category_id === ctx.internalTransferCategoryId,
      };
    }
  }

  // Layer 3: Account default category (ideal for bunq sub-accounts / envelopes)
  const defaultCat = ctx.accountDefaultCategories.get(tx.account_id) ?? null;
  if (defaultCat !== null) {
    return {
      category_id: defaultCat,
      categorized_by: 'account_default',
      is_internal_transfer: defaultCat === ctx.internalTransferCategoryId,
    };
  }

  return {
    category_id: null,
    categorized_by: 'uncategorized',
    is_internal_transfer: false,
  };
}

export function recategorizeTransactions(
  db: Database.Database,
  options: { includeManual?: boolean } = {}
): { updated: number } {
  const ctx = loadCategorizationContext(db);
  const whereClause = options.includeManual ? '' : `WHERE categorized_by != 'manual'`;
  const rows = db
    .prepare(
      `SELECT id, account_id, amount_cents, counterparty_name, counterparty_iban, description, category_id, categorized_by, is_internal_transfer
       FROM transactions ${whereClause}`
    )
    .all() as Array<{
    id: number;
    account_id: number;
    amount_cents: number;
    counterparty_name: string | null;
    counterparty_iban: string | null;
    description: string;
    category_id: number | null;
    categorized_by: string;
    is_internal_transfer: number;
  }>;

  const updateStmt = db.prepare(
    `UPDATE transactions
     SET category_id = @category_id, categorized_by = @categorized_by, is_internal_transfer = @is_internal_transfer
     WHERE id = @id`
  );

  let updated = 0;
  const runBatch = db.transaction(() => {
    for (const row of rows) {
      const outcome = categorizeTransaction(row, ctx);
      const nextTransfer = outcome.is_internal_transfer ? 1 : 0;
      if (
        outcome.category_id !== row.category_id ||
        outcome.categorized_by !== row.categorized_by ||
        nextTransfer !== row.is_internal_transfer
      ) {
        updateStmt.run({
          id: row.id,
          category_id: outcome.category_id,
          categorized_by: outcome.categorized_by,
          is_internal_transfer: nextTransfer,
        });
        updated += 1;
      }
    }
  });
  runBatch();
  return { updated };
}
