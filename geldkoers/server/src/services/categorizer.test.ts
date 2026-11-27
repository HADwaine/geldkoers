import { describe, expect, it } from 'vitest';
import { openDatabase } from '../db/client.js';
import { categorizeTransaction, loadCategorizationContext, recategorizeTransactions } from './categorizer.js';

describe('categorizer', () => {
  it('detects internal transfers across own bunq + ING IBANs, applies rules, falls back to sub-account default, and preserves manual overrides', () => {
    const db = openDatabase(':memory:');
    const groceriesCat = (
      db.prepare(`SELECT id FROM categories WHERE name = 'Boodschappen'`).get() as { id: number }
    ).id;
    const diningCat = (
      db.prepare(`SELECT id FROM categories WHERE name = 'Uit eten & Horeca'`).get() as { id: number }
    ).id;
    const transferCat = (
      db.prepare(`SELECT id FROM categories WHERE kind = 'internal_transfer'`).get() as { id: number }
    ).id;

    const bunqMain = Number(
      db
        .prepare(
          `INSERT INTO accounts (institution_name, iban, name, account_type) VALUES ('bunq', 'NL91 BUNQ 0123 4567 89', 'bunq Betaal', 'checking')`
        )
        .run().lastInsertRowid
    );
    const bunqGroc = Number(
      db
        .prepare(
          `INSERT INTO accounts (institution_name, iban, name, account_type, default_category_id) VALUES ('bunq', 'NL42BUNQ0123456790', 'bunq Boodschappen', 'checking', ?)`
        )
        .run(groceriesCat).lastInsertRowid
    );
    const ingSave = Number(
      db
        .prepare(
          `INSERT INTO accounts (institution_name, iban, name, account_type) VALUES ('ING', 'NL22INGB0001234567', 'ING Spaar', 'savings')`
        )
        .run().lastInsertRowid
    );
    void ingSave;

    db.prepare(
      `INSERT INTO categorization_rules (name, match_field, match_type, pattern, direction, category_id, priority)
       VALUES ('Horeca', 'any', 'contains', 'bistro', 'out', ?, 10)`
    ).run(diningCat);

    const ctx = loadCategorizationContext(db);

    // 1. Transfer from bunq to own ING IBAN -> auto internal transfer
    const t1 = categorizeTransaction(
      { account_id: bunqMain, amount_cents: -50000, counterparty_name: 'ING Spaar', counterparty_iban: 'nl22 ingb 0001 2345 67', description: 'Sparen' },
      ctx
    );
    expect(t1.is_internal_transfer).toBe(true);
    expect(t1.categorized_by).toBe('transfer_auto');
    expect(t1.category_id).toBe(transferCat);

    // 2. Rule match beats sub-account default
    const t2 = categorizeTransaction(
      { account_id: bunqGroc, amount_cents: -4500, counterparty_name: 'Bistro Centraal', counterparty_iban: null, description: 'Diner' },
      ctx
    );
    expect(t2.category_id).toBe(diningCat);
    expect(t2.categorized_by).toBe('rule');

    // 3. Unknown merchant on bunq sub-account falls back to sub-account default
    const t3 = categorizeTransaction(
      { account_id: bunqGroc, amount_cents: -1850, counterparty_name: 'Lokale Bakker', counterparty_iban: null, description: 'Brood' },
      ctx
    );
    expect(t3.category_id).toBe(groceriesCat);
    expect(t3.categorized_by).toBe('account_default');

    // 4. Manual override preserved on recategorize
    db.prepare(
      `INSERT INTO transactions (account_id, dedupe_hash, booking_date, amount_cents, counterparty_name, description, category_id, categorized_by, is_internal_transfer)
       VALUES (?, 'manual-tx', '2026-04-01', -2000, 'Bistro Centraal', 'Handmatig', ?, 'manual', 0)`
    ).run(bunqMain, groceriesCat);

    recategorizeTransactions(db, { includeManual: false });
    const row = db.prepare(`SELECT category_id, categorized_by FROM transactions WHERE dedupe_hash = 'manual-tx'`).get() as {
      category_id: number;
      categorized_by: string;
    };
    expect(row.category_id).toBe(groceriesCat);
    expect(row.categorized_by).toBe('manual');
    db.close();
  });
});
