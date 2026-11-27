import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { normalizeIban, parseAmountToCents } from '../../../shared/format.js';
import { categorizeTransaction, loadCategorizationContext } from './categorizer.js';

export interface ParsedBankRow {
  booking_date: string;
  value_date: string;
  amount_cents: number;
  account_iban: string | null;
  counterparty_iban: string | null;
  counterparty_name: string | null;
  description: string;
  dedupe_hash: string;
}

export interface CsvColumnMapping {
  date?: string;
  amount?: string;
  account_iban?: string;
  counterparty_iban?: string;
  counterparty_name?: string;
  description?: string;
}

export interface CsvPreviewResult {
  format_detected: 'bunq' | 'generic';
  delimiter: ';' | ',';
  headers: string[];
  total_rows: number;
  new_rows: number;
  duplicate_rows: number;
  sample: Array<ParsedBankRow & { is_duplicate: boolean }>;
}

/**
 * RFC-4180 compliant CSV parser handling quoted fields, escaped quotes, and ; or , delimiters.
 */
export function parseCsvTable(csvText: string): { delimiter: ';' | ','; headers: string[]; rows: string[][] } {
  const clean = csvText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const firstLine = clean.split('\n').find((l) => l.trim().length > 0) ?? '';
  const semiCount = (firstLine.match(/;/g) ?? []).length;
  const commaCount = (firstLine.match(/,/g) ?? []).length;
  const delimiter: ';' | ',' = semiCount >= commaCount && semiCount > 0 ? ';' : ',';

  const parsedRows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) {
        parsedRows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) {
      parsedRows.push(row);
    }
  }

  const headers = parsedRows[0] ?? [];
  const rows = parsedRows.slice(1);
  return { delimiter, headers, rows };
}

function normalizeDateToIso(raw: string): string | null {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  // DD-MM-YYYY or DD/MM/YYYY
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  // YYYYMMDD (common in ING / Rabobank exports)
  const compact = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compact) {
    return `${compact[1]}-${compact[2]}-${compact[3]}`;
  }
  return null;
}

function findHeaderIndex(headers: string[], candidates: string[]): number {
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

export function parseBankCsvRows(
  csvText: string,
  mapping?: CsvColumnMapping
): { format_detected: 'bunq' | 'generic'; delimiter: ';' | ','; headers: string[]; parsed: ParsedBankRow[] } {
  const { delimiter, headers, rows } = parseCsvTable(csvText);

  const isBunq =
    headers.some((h) => h.toLowerCase() === 'interest date') ||
    (headers.some((h) => h.toLowerCase() === 'counterparty') &&
      headers.some((h) => h.toLowerCase() === 'account'));

  const idxDate = mapping?.date
    ? headers.indexOf(mapping.date)
    : findHeaderIndex(headers, ['Date', 'Datum', 'Boekdatum', 'Transactiedatum']);
  const idxValueDate = findHeaderIndex(headers, ['Interest Date', 'Valutadatum', 'Rentedatum']);
  const idxAmount = mapping?.amount
    ? headers.indexOf(mapping.amount)
    : findHeaderIndex(headers, ['Amount', 'Bedrag (EUR)', 'Bedrag', 'Mutatie']);
  const idxSign = findHeaderIndex(headers, ['Af Bij', 'Debet/Credit']);
  const idxAccount = mapping?.account_iban
    ? headers.indexOf(mapping.account_iban)
    : findHeaderIndex(headers, ['Account', 'Rekening', 'IBAN/BBAN', 'Eigen rekening']);
  const idxCounterpartyIban = mapping?.counterparty_iban
    ? headers.indexOf(mapping.counterparty_iban)
    : findHeaderIndex(headers, ['Counterparty', 'Tegenrekening', 'Tegenrekening IBAN/BBAN']);
  const idxCounterpartyName = mapping?.counterparty_name
    ? headers.indexOf(mapping.counterparty_name)
    : findHeaderIndex(headers, ['Name', 'Naam / Omschrijving', 'Naam tegenpartij', 'Naam']);
  const idxDescription = mapping?.description
    ? headers.indexOf(mapping.description)
    : findHeaderIndex(headers, ['Description', 'Mededelingen', 'Omschrijving', 'Omschrijving-1']);

  if (idxDate === -1 || idxAmount === -1) {
    throw new Error(
      'Kon de kolommen voor Datum en Bedrag niet automatisch herkennen. Controleer of dit een geldig bunq- of bank-CSV bestand is.'
    );
  }

  const parsed: ParsedBankRow[] = [];
  for (const r of rows) {
    const bookingDate = normalizeDateToIso(r[idxDate] ?? '');
    if (!bookingDate) continue;

    let amountCents = parseAmountToCents(r[idxAmount] ?? '0');
    if (idxSign !== -1) {
      const signVal = (r[idxSign] ?? '').toLowerCase();
      if ((signVal === 'af' || signVal === 'd' || signVal === 'debet') && amountCents > 0) {
        amountCents = -amountCents;
      } else if ((signVal === 'bij' || signVal === 'c' || signVal === 'credit') && amountCents < 0) {
        amountCents = Math.abs(amountCents);
      }
    }

    const valueDate = (idxValueDate !== -1 && normalizeDateToIso(r[idxValueDate] ?? '')) || bookingDate;
    const accountIban = idxAccount !== -1 ? normalizeIban(r[idxAccount]) : null;
    const counterpartyIban = idxCounterpartyIban !== -1 ? normalizeIban(r[idxCounterpartyIban]) : null;
    const counterpartyName = idxCounterpartyName !== -1 ? (r[idxCounterpartyName] || null) : null;
    const description = idxDescription !== -1 ? (r[idxDescription] ?? '') : '';

    const dedupeKey = [
      accountIban || 'csv',
      bookingDate,
      amountCents,
      counterpartyIban || '',
      (counterpartyName || '').toLowerCase().trim(),
      description.toLowerCase().trim().slice(0, 120),
    ].join('|');
    const dedupeHash = crypto.createHash('sha256').update(dedupeKey).digest('hex');

    parsed.push({
      booking_date: bookingDate,
      value_date: valueDate,
      amount_cents: amountCents,
      account_iban: accountIban,
      counterparty_iban: counterpartyIban,
      counterparty_name: counterpartyName,
      description,
      dedupe_hash: dedupeHash,
    });
  }

  return {
    format_detected: isBunq ? 'bunq' : 'generic',
    delimiter,
    headers,
    parsed,
  };
}

export function previewBankCsv(
  db: Database.Database,
  csvText: string,
  mapping?: CsvColumnMapping
): CsvPreviewResult {
  const { format_detected, delimiter, headers, parsed } = parseBankCsvRows(csvText, mapping);
  const existingCheck = db.prepare(`SELECT 1 FROM transactions WHERE dedupe_hash = ?`);

  let duplicateRows = 0;
  const seenInFile = new Set<string>();
  const sample: Array<ParsedBankRow & { is_duplicate: boolean }> = [];

  for (const row of parsed) {
    const isDup = seenInFile.has(row.dedupe_hash) || Boolean(existingCheck.get(row.dedupe_hash));
    seenInFile.add(row.dedupe_hash);
    if (isDup) duplicateRows += 1;
    if (sample.length < 15) {
      sample.push({ ...row, is_duplicate: isDup });
    }
  }

  return {
    format_detected,
    delimiter,
    headers,
    total_rows: parsed.length,
    new_rows: parsed.length - duplicateRows,
    duplicate_rows: duplicateRows,
    sample,
  };
}

export function commitBankCsv(
  db: Database.Database,
  csvText: string,
  options: { targetAccountId?: number; institutionName?: string; mapping?: CsvColumnMapping } = {}
): { imported: number; skipped_duplicates: number; accounts_created: number } {
  const { format_detected, parsed } = parseBankCsvRows(csvText, options.mapping);
  const institution = options.institutionName || (format_detected === 'bunq' ? 'bunq' : 'Bank (CSV)');

  // Map existing accounts by normalized IBAN
  const ibanToAccountId = new Map<string, number>();
  const existingAccounts = db
    .prepare(`SELECT id, iban FROM accounts WHERE archived = 0`)
    .all() as Array<{ id: number; iban: string | null }>;
  for (const a of existingAccounts) {
    const norm = normalizeIban(a.iban);
    if (norm) ibanToAccountId.set(norm, a.id);
  }

  const createAcc = db.prepare(
    `INSERT INTO accounts (institution_name, iban, name, account_type, source, balance_cents, include_in_safe_to_spend, include_in_net_worth)
     VALUES (?, ?, ?, 'checking', 'csv', 0, 1, 1)`
  );

  let accountsCreated = 0;

  // First ensure accounts exist for all IBANs in file so internal transfer detection works immediately!
  const ensureAccountsTx = db.transaction(() => {
    for (const row of parsed) {
      if (row.account_iban && !ibanToAccountId.has(row.account_iban) && !options.targetAccountId) {
        const res = createAcc.run(
          institution,
          row.account_iban,
          `${institution} ${row.account_iban.slice(-4)}`,
        );
        ibanToAccountId.set(row.account_iban, Number(res.lastInsertRowid));
        accountsCreated += 1;
      }
    }
  });
  ensureAccountsTx();

  // Fallback default account if CSV has no IBAN column and no targetAccountId passed
  let fallbackAccountId = options.targetAccountId ?? null;
  if (!fallbackAccountId && parsed.some((r) => !r.account_iban)) {
    const res = createAcc.run(institution, null, `${institution} CSV Rekening`);
    fallbackAccountId = Number(res.lastInsertRowid);
    accountsCreated += 1;
  }

  const catCtx = loadCategorizationContext(db);
  const insertTx = db.prepare(
    `INSERT OR IGNORE INTO transactions (
       account_id, dedupe_hash, booking_date, value_date, amount_cents, currency,
       counterparty_name, counterparty_iban, description,
       category_id, categorized_by, is_internal_transfer
     ) VALUES (
       @account_id, @dedupe_hash, @booking_date, @value_date, @amount_cents, 'EUR',
       @counterparty_name, @counterparty_iban, @description,
       @category_id, @categorized_by, @is_internal_transfer
     )`
  );

  let imported = 0;
  let skipped = 0;

  const insertAll = db.transaction(() => {
    for (const row of parsed) {
      const accountId =
        options.targetAccountId ??
        (row.account_iban ? ibanToAccountId.get(row.account_iban) : undefined) ??
        fallbackAccountId!;

      const catOutcome = categorizeTransaction(
        {
          account_id: accountId,
          amount_cents: row.amount_cents,
          counterparty_name: row.counterparty_name,
          counterparty_iban: row.counterparty_iban,
          description: row.description,
        },
        catCtx
      );

      const info = insertTx.run({
        account_id: accountId,
        dedupe_hash: row.dedupe_hash,
        booking_date: row.booking_date,
        value_date: row.value_date,
        amount_cents: row.amount_cents,
        counterparty_name: row.counterparty_name,
        counterparty_iban: row.counterparty_iban,
        description: row.description,
        category_id: catOutcome.category_id,
        categorized_by: catOutcome.categorized_by,
        is_internal_transfer: catOutcome.is_internal_transfer ? 1 : 0,
      });

      if (info.changes > 0) imported += 1;
      else skipped += 1;
    }
  });
  insertAll();

  return { imported, skipped_duplicates: skipped, accounts_created: accountsCreated };
}
