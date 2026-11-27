import { describe, expect, it } from 'vitest';
import { openDatabase } from '../db/client.js';
import { commitBankCsv, previewBankCsv } from './bunqCsvImporter.js';
import { commitDegiroPortfolioCsv, parseDegiroPortfolioCsv } from './degiroCsvImporter.js';

describe('CSV Importers (bunq, generic bank, DEGIRO)', () => {
  it('parses bunq semicolon CSV with European decimals and deduplicates re-imports', () => {
    const db = openDatabase(':memory:');
    const bunqCsv = [
      'Date;Interest Date;Amount;Account;Counterparty;Name;Description',
      '2026-04-01;2026-04-01;"-1.234,56";NL91BUNQ0123456789;NL01ABNA0111222333;"Florius Hypotheken";"Incasso hypotheek"',
      '2026-04-02;2026-04-02;"-45,90";NL91BUNQ0123456789;;"Albert Heijn";"Boodschappen"',
      '2026-04-03;2026-04-03;"-250,00";NL91BUNQ0123456789;NL42BUNQ0123456790;"bunq Spaar";"Naar eigen potje"',
      '2026-04-03;2026-04-03;"250,00";NL42BUNQ0123456790;NL91BUNQ0123456789;"bunq Betaal";"Van eigen rekening"',
    ].join('\n');

    const preview1 = previewBankCsv(db, bunqCsv);
    expect(preview1.format_detected).toBe('bunq');
    expect(preview1.total_rows).toBe(4);
    expect(preview1.new_rows).toBe(4);
    expect(preview1.sample[0].amount_cents).toBe(-123456);

    const commit1 = commitBankCsv(db, bunqCsv);
    expect(commit1.imported).toBe(4);
    expect(commit1.accounts_created).toBe(2);

    // Internal transfer between the two bunq IBANs in the same CSV should be auto-detected!
    const transfers = db
      .prepare(`SELECT COUNT(*) as cnt FROM transactions WHERE is_internal_transfer = 1`)
      .get() as { cnt: number };
    expect(transfers.cnt).toBe(2);

    // Re-importing exact same CSV should import 0 new rows
    const commit2 = commitBankCsv(db, bunqCsv);
    expect(commit2.imported).toBe(0);
    expect(commit2.skipped_duplicates).toBe(4);
    db.close();
  });

  it('parses DEGIRO Dutch & English Portfolio.csv and updates holdings + account balance', () => {
    const db = openDatabase(':memory:');
    const degiroNlCsv = [
      'Product,ISIN,Aantal,Slotkoers,Lokale waarde,Waarde in EUR',
      'Vanguard FTSE All-World UCITS ETF,IE00BK5BQT80,100,"125,50",EUR,"12.550,00"',
      'CASH & CASH FUND & FTX CASH (EUR),,,,EUR,"450,25"',
    ].join('\n');

    const prev = parseDegiroPortfolioCsv(degiroNlCsv);
    expect(prev.positions_count).toBe(1);
    expect(prev.invested_value_cents).toBe(1255000);
    expect(prev.cash_value_cents).toBe(45025);
    expect(prev.total_value_cents).toBe(1300025);

    const committed = commitDegiroPortfolioCsv(db, degiroNlCsv);
    expect(committed.total_value_cents).toBe(1300025);
    expect(committed.holdings_count).toBe(2);

    const acc = db.prepare(`SELECT balance_cents, source FROM accounts WHERE id = ?`).get(committed.account_id) as {
      balance_cents: number;
      source: string;
    };
    expect(acc.balance_cents).toBe(1300025);
    expect(acc.source).toBe('degiro_csv');
    db.close();
  });
});
