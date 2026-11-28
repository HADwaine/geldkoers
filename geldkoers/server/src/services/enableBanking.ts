import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { normalizeIban, parseAmountToCents, toIsoDate } from '../../../shared/format.js';
import type { BankConnection, EnableBankingConfigStatus } from '../../../shared/types.js';
import { getSettings, updateSettings } from '../db/client.js';
import { categorizeTransaction, loadCategorizationContext } from './categorizer.js';

const ENABLE_BANKING_BASE_URL = 'https://api.enablebanking.com';

export interface AspspOption {
  name: string;
  country: string;
  bic?: string;
  logo?: string;
  maximum_consent_validity?: number;
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export function getPrivateKeyPath(dataDir: string): string {
  return path.join(dataDir, 'secrets', 'enablebanking.pem');
}

export function saveEnableBankingConfig(
  db: Database.Database,
  dataDir: string,
  params: { appId?: string; redirectUrl?: string; privateKeyPem?: string }
): EnableBankingConfigStatus {
  if (params.appId !== undefined || params.redirectUrl !== undefined) {
    updateSettings(db, {
      ...(params.appId !== undefined ? { enable_banking_app_id: params.appId.trim() } : {}),
      ...(params.redirectUrl !== undefined
        ? { enable_banking_redirect_url: params.redirectUrl.trim() }
        : {}),
    });
  }

  if (params.privateKeyPem && params.privateKeyPem.trim().length > 0) {
    const pem = params.privateKeyPem.trim();
    // Validate that the provided PEM is a valid RSA private key before storing
    try {
      crypto.createPrivateKey(pem);
    } catch {
      throw new Error('Ongeldige RSA private key (.pem). Controleer of je de volledige PEM-sleutel uit Enable Banking hebt geüpload.');
    }

    const secretsDir = path.join(dataDir, 'secrets');
    fs.mkdirSync(secretsDir, { recursive: true });
    const keyPath = getPrivateKeyPath(dataDir);
    fs.writeFileSync(keyPath, pem + '\n', { mode: 0o600 });
    try {
      fs.chmodSync(keyPath, 0o600);
    } catch {
      // chmod may be a no-op on Windows NTFS
    }
  }

  return getEnableBankingConfigStatus(db, dataDir);
}

export function getEnableBankingConfigStatus(
  db: Database.Database,
  dataDir: string
): EnableBankingConfigStatus {
  const settings = getSettings(db);
  const keyPath = getPrivateKeyPath(dataDir);
  let hasPrivateKey = false;
  let fingerprint: string | null = null;

  if (fs.existsSync(keyPath)) {
    try {
      const pem = fs.readFileSync(keyPath, 'utf8');
      const pub = crypto.createPublicKey(pem).export({ type: 'spki', format: 'der' });
      fingerprint = crypto.createHash('sha256').update(pub).digest('hex').slice(0, 16).toUpperCase();
      hasPrivateKey = true;
    } catch {
      hasPrivateKey = false;
    }
  }

  return {
    configured: Boolean(settings.enable_banking_app_id && hasPrivateKey),
    app_id: settings.enable_banking_app_id,
    redirect_url: settings.enable_banking_redirect_url,
    has_private_key: hasPrivateKey,
    key_fingerprint: fingerprint,
  };
}

/**
 * Signs a short-lived (5-minute) RS256 JWT for Enable Banking API requests.
 */
export function signEnableBankingJwt(
  appId: string,
  privateKeyPem: string,
  nowEpochSec = Math.floor(Date.now() / 1000)
): string {
  const header = {
    alg: 'RS256',
    typ: 'JWT',
    kid: appId,
  };
  const payload = {
    iss: 'enablebanking.com',
    aud: 'api.enablebanking.com',
    iat: nowEpochSec,
    exp: nowEpochSec + 300,
  };

  const signingInput = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(
    JSON.stringify(payload)
  )}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(privateKeyPem);
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

export type FetchLike = typeof fetch;

export class EnableBankingClient {
  private readonly db: Database.Database;
  private readonly dataDir: string;
  private readonly fetchFn: FetchLike;

  constructor(db: Database.Database, dataDir: string, fetchFn: FetchLike = fetch) {
    this.db = db;
    this.dataDir = dataDir;
    this.fetchFn = fetchFn;
  }

  private getAuthHeader(): string {
    const settings = getSettings(this.db);
    if (!settings.enable_banking_app_id) {
      throw new Error('Enable Banking Application ID is nog niet ingevuld.');
    }
    const keyPath = getPrivateKeyPath(this.dataDir);
    if (!fs.existsSync(keyPath)) {
      throw new Error('Enable Banking RSA private key (.pem) is nog niet geüpload.');
    }
    const pem = fs.readFileSync(keyPath, 'utf8');
    const jwt = signEnableBankingJwt(settings.enable_banking_app_id, pem);
    return `Bearer ${jwt}`;
  }

  /**
   * Strictly read-only & session endpoints ONLY. Payment endpoints are intentionally never supported.
   */
  private async request<T>(method: 'GET' | 'POST', endpointPath: string, body?: unknown): Promise<T> {
    // Hard protocol-level safeguard against any payment initiation endpoint ever being called
    if (endpointPath.toLowerCase().includes('payment')) {
      throw new Error('Veiligheidsblokkade: GeldKoers ondersteunt uitsluitend alleen-lezen (AISP) endpoints.');
    }

    const res = await this.fetchFn(`${ENABLE_BANKING_BASE_URL}${endpointPath}`, {
      method,
      headers: {
        Authorization: this.getAuthHeader(),
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }

    if (!res.ok) {
      const detail =
        typeof parsed === 'object' && parsed && 'message' in parsed
          ? String((parsed as { message: unknown }).message)
          : text.slice(0, 300);
      throw new Error(`Enable Banking API fout (${res.status}): ${detail}`);
    }

    return parsed as T;
  }

  async listAspsps(country = 'NL'): Promise<AspspOption[]> {
    const data = await this.request<{ aspsps?: AspspOption[] }>(
      'GET',
      `/aspsps?country=${encodeURIComponent(country.toUpperCase())}`
    );
    const list = data.aspsps ?? [];
    // Put bunq and major Dutch banks at the top for convenience
    const priority = ['bunq', 'ING', 'Rabobank', 'ABN AMRO', 'ASN Bank', 'SNS', 'Triodos Bank', 'Knab'];
    return list.sort((a, b) => {
      const ia = priority.findIndex((p) => a.name.toLowerCase().includes(p.toLowerCase()));
      const ib = priority.findIndex((p) => b.name.toLowerCase().includes(p.toLowerCase()));
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.name.localeCompare(b.name);
    });
  }

  /**
   * Starts a strictly READ-ONLY PSD2 AISP authorization flow (balances + transactions ONLY).
   */
  async startAuth(params: {
    aspspName: string;
    aspspCountry?: string;
    redirectUrl?: string;
    validDays?: number;
  }): Promise<{ url: string; state: string; redirect_url: string; valid_until: string }> {
    const settings = getSettings(this.db);
    const redirectUrl = (params.redirectUrl || settings.enable_banking_redirect_url).trim();
    if (!redirectUrl.startsWith('https://')) {
      throw new Error('Enable Banking vereist een https:// Redirect URL.');
    }

    const country = (params.aspspCountry || 'NL').toUpperCase();
    const validDays = Math.min(180, Math.max(1, params.validDays ?? 90));
    const validUntil = new Date(Date.now() + validDays * 86_400_000).toISOString();
    const state = crypto.randomUUID();

    // Clean up stale pending states older than 1 hour
    this.db.prepare(`DELETE FROM oauth_pending_states WHERE created_at < datetime('now', '-1 hour')`).run();
    this.db
      .prepare(
        `INSERT INTO oauth_pending_states (state, aspsp_name, aspsp_country, redirect_url)
         VALUES (?, ?, ?, ?)`
      )
      .run(state, params.aspspName, country, redirectUrl);

    const response = await this.request<{ url: string }>('POST', '/auth', {
      access: {
        balances: true,
        transactions: true,
        valid_until: validUntil,
      },
      aspsp: {
        name: params.aspspName,
        country,
      },
      state,
      redirect_url: redirectUrl,
      psu_type: 'personal',
    });

    return {
      url: response.url,
      state,
      redirect_url: redirectUrl,
      valid_until: validUntil,
    };
  }

  /**
   * Exchanges the OAuth code (received via BroadcastChannel or pasted URL) for a read-only session.
   */
  async completeSession(params: {
    codeOrUrl: string;
    state?: string;
  }): Promise<{ connection: BankConnection; accounts_imported: number }> {
    let code = params.codeOrUrl.trim();
    let state = params.state?.trim() ?? '';

    if (code.includes('://') || code.includes('code=')) {
      try {
        const parsed = new URL(code.startsWith('http') ? code : `https://dummy.local/?${code}`);
        code = parsed.searchParams.get('code') ?? code;
        state = parsed.searchParams.get('state') ?? state;
      } catch {
        // fallback: keep raw code
      }
    }

    if (!code) {
      throw new Error('Geen geldige autorisatiecode gevonden.');
    }

    let pending: { aspsp_name: string; aspsp_country: string } | undefined;
    if (state) {
      pending = this.db
        .prepare(`SELECT aspsp_name, aspsp_country FROM oauth_pending_states WHERE state = ?`)
        .get(state) as { aspsp_name: string; aspsp_country: string } | undefined;
      if (!pending) {
        throw new Error('Ongeldige of verlopen OAuth state-parameter. Start de bankkoppeling opnieuw.');
      }
      this.db.prepare(`DELETE FROM oauth_pending_states WHERE state = ?`).run(state);
    }

    const sessionRes = await this.request<{
      session_id: string;
      aspsp?: { name?: string; country?: string };
      access?: { valid_until?: string };
      accounts?: Array<{
        uid?: string;
        account_id?: { iban?: string };
        name?: string;
        details?: string;
        currency?: string;
        cash_account_type?: string;
      }>;
    }>('POST', '/sessions', { code });

    const aspspName = sessionRes.aspsp?.name || pending?.aspsp_name || 'Bank';
    const aspspCountry = sessionRes.aspsp?.country || pending?.aspsp_country || 'NL';
    const validUntil =
      sessionRes.access?.valid_until || new Date(Date.now() + 90 * 86_400_000).toISOString();

    const insertConn = this.db
      .prepare(
        `INSERT INTO bank_connections (session_id, aspsp_name, aspsp_country, valid_until, status)
         VALUES (?, ?, ?, ?, 'active')`
      )
      .run(sessionRes.session_id, aspspName, aspspCountry, validUntil);

    const connectionId = Number(insertConn.lastInsertRowid);
    const accountsList = sessionRes.accounts ?? [];

    const upsertAcc = this.db.prepare(
      `INSERT INTO accounts (
         connection_id, external_uid, institution_name, iban, name, account_type,
         source, balance_cents, currency, include_in_safe_to_spend, include_in_net_worth
       ) VALUES (
         @connection_id, @external_uid, @institution_name, @iban, @name, @account_type,
         'enable_banking', 0, @currency, @include_in_safe_to_spend, 1
       )
       ON CONFLICT(external_uid) DO UPDATE SET
         connection_id = excluded.connection_id,
         institution_name = excluded.institution_name,
         iban = COALESCE(excluded.iban, accounts.iban),
         name = CASE WHEN accounts.name = '' THEN excluded.name ELSE accounts.name END,
         updated_at = datetime('now')`
    );

    const findByIban = this.db.prepare(
      `SELECT id FROM accounts
       WHERE archived = 0 AND UPPER(REPLACE(COALESCE(iban, ''), ' ', '')) = ?
       ORDER BY id ASC LIMIT 1`
    );
    const updateExistingByIban = this.db.prepare(
      `UPDATE accounts
       SET connection_id = @connection_id,
           external_uid = @external_uid,
           institution_name = @institution_name,
           source = 'enable_banking',
           updated_at = datetime('now')
       WHERE id = @id`
    );

    let imported = 0;
    for (const acc of accountsList) {
      if (!acc.uid) continue;
      const iban = normalizeIban(acc.account_id?.iban);
      const isSavings = acc.cash_account_type === 'SVGS';
      const displayName =
        acc.name || acc.details || (iban ? `${aspspName} ${iban.slice(-4)}` : `${aspspName} Rekening`);

      const existing = iban ? (findByIban.get(iban) as { id: number } | undefined) : undefined;
      if (existing) {
        // Re-link existing IBAN to the fresh Enable Banking session while preserving custom name & settings
        updateExistingByIban.run({
          id: existing.id,
          connection_id: connectionId,
          external_uid: acc.uid,
          institution_name: aspspName,
        });
      } else {
        upsertAcc.run({
          connection_id: connectionId,
          external_uid: acc.uid,
          institution_name: aspspName,
          iban,
          name: displayName,
          account_type: isSavings ? 'savings' : 'checking',
          currency: acc.currency || 'EUR',
          include_in_safe_to_spend: isSavings ? 0 : 1,
        });
      }
      imported += 1;
    }

    // Immediately pull balances & recent transactions
    try {
      await this.syncConnection(connectionId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.db
        .prepare(`UPDATE bank_connections SET last_error = ? WHERE id = ?`)
        .run(msg, connectionId);
    }

    const conn = listBankConnections(this.db).find((c) => c.id === connectionId)!;
    return { connection: conn, accounts_imported: imported };
  }

  async syncConnection(
    connectionId: number,
    options: { daysBack?: number } = {}
  ): Promise<{ accounts_synced: number; transactions_added: number }> {
    const conn = this.db
      .prepare(`SELECT * FROM bank_connections WHERE id = ?`)
      .get(connectionId) as Record<string, unknown> | undefined;
    if (!conn) throw new Error('Bankkoppeling niet gevonden.');

    const accounts = this.db
      .prepare(
        `SELECT id, external_uid, iban FROM accounts WHERE connection_id = ? AND external_uid IS NOT NULL AND archived = 0`
      )
      .all(connectionId) as Array<{ id: number; external_uid: string; iban: string | null }>;

    const dateFrom = toIsoDate(
      new Date(Date.now() - (options.daysBack ?? 90) * 86_400_000)
    );
    const catCtx = loadCategorizationContext(this.db);

    const updateBalance = this.db.prepare(
      `UPDATE accounts SET balance_cents = ?, updated_at = datetime('now') WHERE id = ?`
    );
    const insertTx = this.db.prepare(
      `INSERT OR IGNORE INTO transactions (
         account_id, external_id, dedupe_hash, booking_date, value_date,
         amount_cents, currency, counterparty_name, counterparty_iban, description,
         category_id, categorized_by, is_internal_transfer
       ) VALUES (
         @account_id, @external_id, @dedupe_hash, @booking_date, @value_date,
         @amount_cents, @currency, @counterparty_name, @counterparty_iban, @description,
         @category_id, @categorized_by, @is_internal_transfer
       )`
    );

    let transactionsAdded = 0;

    try {
      for (const acc of accounts) {
        // 1. Balances
        const balRes = await this.request<{
          balances?: Array<{
            balance_type?: string;
            balance_amount?: { amount?: string; currency?: string };
          }>;
        }>('GET', `/accounts/${encodeURIComponent(acc.external_uid)}/balances`);

        const balances = balRes.balances ?? [];
        const preferred =
          balances.find((b) => b.balance_type === 'ITAV' || b.balance_type === 'expected') ??
          balances.find((b) => b.balance_type === 'CLBD' || b.balance_type === 'closingBooked') ??
          balances[0];

        if (preferred?.balance_amount?.amount !== undefined) {
          const balCents = parseAmountToCents(preferred.balance_amount.amount);
          updateBalance.run(balCents, acc.id);
        }

        // 2. Transactions (paginated via continuation_key)
        let continuationKey: string | undefined;
        let pages = 0;
        do {
          const qs = new URLSearchParams({ date_from: dateFrom });
          if (continuationKey) qs.set('continuation_key', continuationKey);

          const txRes = await this.request<{
            transactions?: Array<{
              entry_reference?: string;
              booking_date?: string;
              value_date?: string;
              credit_debit_indicator?: 'CRDT' | 'DBIT';
              transaction_amount?: { amount?: string; currency?: string };
              creditor?: { name?: string };
              creditor_account?: { iban?: string };
              debtor?: { name?: string };
              debtor_account?: { iban?: string };
              remittance_information?: string[];
            }>;
            continuation_key?: string;
          }>('GET', `/accounts/${encodeURIComponent(acc.external_uid)}/transactions?${qs.toString()}`);

          const list = txRes.transactions ?? [];
          for (const item of list) {
            const rawAmount = Math.abs(parseAmountToCents(item.transaction_amount?.amount ?? '0'));
            const isDebit = item.credit_debit_indicator === 'DBIT';
            const signedAmount = isDebit ? -rawAmount : rawAmount;
            const bookingDate = (item.booking_date || item.value_date || toIsoDate(new Date())).slice(0, 10);
            const valueDate = item.value_date ? item.value_date.slice(0, 10) : bookingDate;
            const counterpartyName = isDebit
              ? item.creditor?.name ?? null
              : item.debtor?.name ?? null;
            const counterpartyIban = normalizeIban(
              isDebit ? item.creditor_account?.iban : item.debtor_account?.iban
            );
            const description = (item.remittance_information ?? []).join(' ').trim();

            const dedupeKey = [
              acc.iban || acc.external_uid,
              bookingDate,
              signedAmount,
              counterpartyIban || '',
              (counterpartyName || '').toLowerCase().trim(),
              description.toLowerCase().trim().slice(0, 120),
              item.entry_reference || '',
            ].join('|');
            const dedupeHash = crypto.createHash('sha256').update(dedupeKey).digest('hex');

            const catOutcome = categorizeTransaction(
              {
                account_id: acc.id,
                amount_cents: signedAmount,
                counterparty_name: counterpartyName,
                counterparty_iban: counterpartyIban,
                description,
              },
              catCtx
            );

            const info = insertTx.run({
              account_id: acc.id,
              external_id: item.entry_reference ?? null,
              dedupe_hash: dedupeHash,
              booking_date: bookingDate,
              value_date: valueDate,
              amount_cents: signedAmount,
              currency: item.transaction_amount?.currency || 'EUR',
              counterparty_name: counterpartyName,
              counterparty_iban: counterpartyIban,
              description,
              category_id: catOutcome.category_id,
              categorized_by: catOutcome.categorized_by,
              is_internal_transfer: catOutcome.is_internal_transfer ? 1 : 0,
            });
            if (info.changes > 0) transactionsAdded += 1;
          }

          continuationKey = txRes.continuation_key;
          pages += 1;
        } while (continuationKey && pages < 15);
      }

      this.db
        .prepare(
          `UPDATE bank_connections SET last_synced_at = datetime('now'), last_error = NULL, status = 'active' WHERE id = ?`
        )
        .run(connectionId);

      return { accounts_synced: accounts.length, transactions_added: transactionsAdded };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.db
        .prepare(`UPDATE bank_connections SET last_error = ?, status = 'error' WHERE id = ?`)
        .run(msg, connectionId);
      throw err;
    }
  }

  async syncAllConnections(): Promise<{ synced: number; added: number; errors: string[] }> {
    const conns = listBankConnections(this.db).filter((c) => c.days_remaining > 0);
    let synced = 0;
    let added = 0;
    const errors: string[] = [];

    for (const c of conns) {
      try {
        const res = await this.syncConnection(c.id);
        synced += res.accounts_synced;
        added += res.transactions_added;
      } catch (err) {
        errors.push(`${c.aspsp_name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { synced, added, errors };
  }
}

export function listBankConnections(db: Database.Database): BankConnection[] {
  const rows = db
    .prepare(
      `SELECT bc.*, (SELECT COUNT(*) FROM accounts a WHERE a.connection_id = bc.id AND a.archived = 0) as account_count
       FROM bank_connections bc
       ORDER BY bc.id DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const nowMs = Date.now();
  return rows.map((r) => {
    const validUntil = String(r.valid_until);
    const diffMs = new Date(validUntil).getTime() - nowMs;
    const daysRemaining = Number.isNaN(diffMs) ? 0 : Math.ceil(diffMs / 86_400_000);

    let status = String(r.status) as BankConnection['status'];
    if (daysRemaining <= 0) status = 'expired';
    else if (daysRemaining <= 14 && status !== 'error') status = 'expiring';

    return {
      id: Number(r.id),
      session_id: String(r.session_id),
      aspsp_name: String(r.aspsp_name),
      aspsp_country: String(r.aspsp_country),
      valid_until: validUntil,
      status,
      last_synced_at: r.last_synced_at == null ? null : String(r.last_synced_at),
      last_error: r.last_error == null ? null : String(r.last_error),
      created_at: String(r.created_at),
      days_remaining: daysRemaining,
      account_count: Number(r.account_count ?? 0),
    };
  });
}
