import type Database from 'better-sqlite3';
import { parseAmountToCents } from '../../../shared/format.js';
import { parseCsvTable } from './bunqCsvImporter.js';

export interface ParsedDegiroHolding {
  product_name: string;
  isin: string | null;
  quantity: number;
  price_cents: number;
  value_cents: number;
  currency: string;
  is_cash: boolean;
}

export interface DegiroPreviewResult {
  holdings: ParsedDegiroHolding[];
  total_value_cents: number;
  cash_value_cents: number;
  invested_value_cents: number;
  positions_count: number;
}

function parseLocalizedNumber(raw: string): number {
  if (!raw) return 0;
  let s = raw.replace(/[€$£\s\u00A0]/g, '').trim();
  if (s.includes(',') && s.includes('.')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  }
  const n = Number(s);
  return Number.isNaN(n) ? 0 : n;
}

function findCol(headers: string[], candidates: string[]): number {
  const lower = headers.map((h) => h.toLowerCase().trim());
  for (const c of candidates) {
    const idx = lower.indexOf(c.toLowerCase());
    if (idx !== -1) return idx;
  }
  for (const c of candidates) {
    const idx = lower.findIndex((h) => h.includes(c.toLowerCase()));
    if (idx !== -1) return idx;
  }
  return -1;
}

/**
 * Parses DEGIRO Portfolio.csv (both Dutch and English exports).
 */
export function parseDegiroPortfolioCsv(csvText: string): DegiroPreviewResult {
  const { headers, rows } = parseCsvTable(csvText);

  const idxProduct = findCol(headers, ['Product']);
  const idxIsin = findCol(headers, ['Symbol/ISIN', 'ISIN']);
  const idxQuantity = findCol(headers, ['Aantal', 'Amount', 'Quantity']);
  const idxPrice = findCol(headers, ['Slotkoers', 'Closing', 'Koers']);
  const idxValueEur = findCol(headers, ['Waarde in EUR', 'Value in EUR', 'Waarde in €']);
  const idxLocalValue = findCol(headers, ['Lokale waarde', 'Local value', 'Waarde', 'Value']);

  if (idxProduct === -1 || (idxValueEur === -1 && idxLocalValue === -1)) {
    throw new Error(
      'Kon DEGIRO Portfolio.csv kolommen niet herkennen. Exporteer vanuit DEGIRO → Portefeuille → Exporteer → CSV.'
    );
  }

  const holdings: ParsedDegiroHolding[] = [];

  for (const r of rows) {
    const product = (r[idxProduct] ?? '').trim();
    if (!product) continue;

    const isinRaw = idxIsin !== -1 ? (r[idxIsin] ?? '').trim() : '';
    const isCash =
      product.toUpperCase().includes('CASH') ||
      product.toUpperCase().includes('FLATEX') ||
      product.toUpperCase().includes('GELDMARKTFONDS');

    // DEGIRO sometimes puts "EUR" in the Local value column and the actual amount in the next unnamed column
    let valueCents = 0;
    if (idxValueEur !== -1 && r[idxValueEur]) {
      valueCents = parseAmountToCents(r[idxValueEur]);
    } else if (idxLocalValue !== -1) {
      const localVal = r[idxLocalValue] ?? '';
      if (/^[A-Z]{3}$/.test(localVal) && r[idxLocalValue + 1]) {
        valueCents = parseAmountToCents(r[idxLocalValue + 1]);
      } else {
        valueCents = parseAmountToCents(localVal);
      }
    }

    const quantity = isCash ? 1 : idxQuantity !== -1 ? parseLocalizedNumber(r[idxQuantity] ?? '0') : 0;
    const priceCents = isCash
      ? valueCents
      : idxPrice !== -1
        ? parseAmountToCents(r[idxPrice] ?? '0')
        : 0;

    if (valueCents === 0 && quantity === 0) continue;

    holdings.push({
      product_name: product,
      isin: isinRaw || null,
      quantity,
      price_cents: priceCents,
      value_cents: valueCents,
      currency: 'EUR',
      is_cash: isCash,
    });
  }

  const totalValue = holdings.reduce((s, h) => s + h.value_cents, 0);
  const cashValue = holdings.filter((h) => h.is_cash).reduce((s, h) => s + h.value_cents, 0);

  return {
    holdings,
    total_value_cents: totalValue,
    cash_value_cents: cashValue,
    invested_value_cents: totalValue - cashValue,
    positions_count: holdings.filter((h) => !h.is_cash).length,
  };
}

export function commitDegiroPortfolioCsv(
  db: Database.Database,
  csvText: string,
  options: { targetAccountId?: number; accountName?: string } = {}
): { account_id: number; total_value_cents: number; holdings_count: number } {
  const preview = parseDegiroPortfolioCsv(csvText);

  let accountId = options.targetAccountId;
  if (!accountId) {
    const existing = db
      .prepare(
        `SELECT id FROM accounts WHERE source = 'degiro_csv' AND archived = 0 ORDER BY id ASC LIMIT 1`
      )
      .get() as { id: number } | undefined;
    if (existing) {
      accountId = existing.id;
    } else {
      const created = db
        .prepare(
          `INSERT INTO accounts (
             institution_name, name, account_type, source, balance_cents,
             currency, include_in_safe_to_spend, include_in_net_worth
           ) VALUES ('DEGIRO', ?, 'investment', 'degiro_csv', ?, 'EUR', 0, 1)`
        )
        .run(options.accountName || 'DEGIRO Beleggingsportefeuille', preview.total_value_cents);
      accountId = Number(created.lastInsertRowid);
    }
  }

  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM portfolio_holdings WHERE account_id = ?`).run(accountId);
    const ins = db.prepare(
      `INSERT INTO portfolio_holdings (account_id, product_name, isin, quantity, price_cents, value_cents, currency, is_cash)
       VALUES (@account_id, @product_name, @isin, @quantity, @price_cents, @value_cents, @currency, @is_cash)`
    );
    for (const h of preview.holdings) {
      ins.run({
        account_id: accountId,
        product_name: h.product_name,
        isin: h.isin,
        quantity: h.quantity,
        price_cents: h.price_cents,
        value_cents: h.value_cents,
        currency: h.currency,
        is_cash: h.is_cash ? 1 : 0,
      });
    }
    db.prepare(
      `UPDATE accounts SET balance_cents = ?, source = 'degiro_csv', updated_at = datetime('now') WHERE id = ?`
    ).run(preview.total_value_cents, accountId);
  });
  tx();

  return {
    account_id: accountId,
    total_value_cents: preview.total_value_cents,
    holdings_count: preview.holdings.length,
  };
}
