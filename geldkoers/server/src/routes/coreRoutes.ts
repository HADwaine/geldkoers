import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import { normalizeIban, toIsoDate } from '../../../shared/format.js';
import { getSettings, updateSettings } from '../db/client.js';
import { clearAllFinancialData, loadDemoData } from '../db/demoData.js';
import { recategorizeTransactions } from '../services/categorizer.js';
import {
  buildDashboard,
  listAccounts,
  listBonuses,
  listCategories,
  listGoals,
  listPlannedItems,
  listTasks,
  listTransactions,
  recordNetWorthSnapshot,
} from '../services/dashboardService.js';
import {
  calculateMortgagePart,
  listMortgageParts,
  syncMortgageAccountBalance,
} from '../services/mortgageEngine.js';
import type { HomeAssistantClient } from '../services/homeAssistant.js';

const accountCreateSchema = z.object({
  institution_name: z.string().min(1).default('Handmatig'),
  iban: z.string().nullable().optional(),
  name: z.string().min(1),
  account_type: z.enum(['checking', 'savings', 'investment', 'cash', 'mortgage', 'debt', 'asset']),
  balance_cents: z.number().int().default(0),
  currency: z.string().default('EUR'),
  default_category_id: z.number().int().nullable().optional(),
  include_in_safe_to_spend: z.boolean().optional(),
  include_in_net_worth: z.boolean().optional(),
});

const accountUpdateSchema = accountCreateSchema.partial().extend({
  archived: z.boolean().optional(),
});

const categorySchema = z.object({
  name: z.string().min(1),
  kind: z.enum(['income', 'fixed_expense', 'sinking_fund', 'variable_expense', 'goal_contribution', 'internal_transfer']),
  monthly_budget_cents: z.number().int().min(0).default(0),
  color: z.string().min(4).default('#0ea5e9'),
  icon: z.string().default('tag'),
});

const ruleSchema = z.object({
  name: z.string().min(1),
  match_field: z.enum(['counterparty_name', 'counterparty_iban', 'description', 'any']).default('any'),
  match_type: z.enum(['contains', 'exact', 'regex']).default('contains'),
  pattern: z.string().min(1).max(200),
  direction: z.enum(['in', 'out', 'any']).default('any'),
  category_id: z.number().int(),
  priority: z.number().int().default(50),
  active: z.boolean().default(true),
});

const plannedItemSchema = z.object({
  kind: z.enum(['income', 'fixed_expense', 'sinking_fund']),
  name: z.string().min(1),
  amount_cents: z.number().int().min(0),
  frequency: z.enum(['monthly', 'four_weekly', 'quarterly', 'yearly', 'one_time']),
  due_day: z.number().int().min(1).max(31).default(1),
  due_month: z.number().int().min(1).max(12).nullable().optional(),
  start_date: z.string().min(10),
  end_date: z.string().nullable().optional(),
  certainty: z.enum(['certain', 'expected', 'optional']).default('certain'),
  category_id: z.number().int().nullable().optional(),
  account_id: z.number().int().nullable().optional(),
  account_hint: z.string().nullable().optional(),
  active: z.boolean().default(true),
  notes: z.string().nullable().optional(),
});

const bonusSchema = z.object({
  name: z.string().min(1),
  bonus_type: z.enum(['kwartaalbonus', 'sign_on', 'stay_bonus', 'rsu_vesting', 'dividend', 'anders']).default('kwartaalbonus'),
  payout_date: z.string().min(10),
  gross_amount_cents: z.number().int().min(0),
  currency: z.enum(['EUR', 'USD', 'GBP']).default('EUR'),
  fx_rate_override: z.number().positive().nullable().optional(),
  tax_pct_override: z.number().min(0).max(80).nullable().optional(),
  net_manual_cents: z.number().int().min(0).nullable().optional(),
  goal_id: z.number().int().nullable().optional(),
  certainty: z.enum(['certain', 'expected', 'optional']).default('expected'),
  active: z.boolean().default(true),
  notes: z.string().nullable().optional(),
});

const taskSchema = z.object({
  planned_item_id: z.number().int(),
  label: z.string().min(1),
  status: z.enum(['open', 'done']).default('open'),
  notes: z.string().nullable().optional(),
});

const goalSchema = z.object({
  name: z.string().min(1),
  goal_type: z.enum(['target_savings', 'monthly_recurring', 'debt_payoff']),
  target_amount_cents: z.number().int().min(0),
  target_date: z.string().nullable().optional(),
  monthly_contribution_cents: z.number().int().min(0).default(0),
  priority: z.number().int().min(1).default(1),
  tracking_mode: z.enum(['linked_account', 'virtual_allocation']).default('linked_account'),
  allocation_mode: z.enum(['fixed', 'surplus_rest']).default('fixed'),
  linked_account_id: z.number().int().nullable().optional(),
  virtual_balance_cents: z.number().int().min(0).default(0),
  notes: z.string().nullable().optional(),
});

const mortgagePartSchema = z.object({
  account_id: z.number().int(),
  name: z.string().min(1),
  loan_type: z.enum(['annuity', 'linear', 'interest_only']),
  original_principal_cents: z.number().int().min(0),
  interest_rate_bps: z.number().int().min(0).max(2500),
  start_date: z.string().min(10),
  end_date: z.string().min(10),
  monthly_payment_cents: z.number().int().min(0).nullable().optional(),
  extra_repayments_cents: z.number().int().min(0).default(0),
  last_reconciled_date: z.string().min(10).optional(),
  last_reconciled_balance_cents: z.number().int().min(0),
  notes: z.string().nullable().optional(),
});

const settingsPatchSchema = z.object({
  month_start_day: z.number().int().min(1).max(28).optional(),
  min_buffer_cents: z.number().int().min(0).optional(),
  pace_warn_threshold_pct: z.number().int().min(0).max(100).optional(),
  budget_warn_threshold_pct: z.number().int().min(50).max(100).optional(),
  notify_target: z.string().min(1).optional(),
  monthly_summary_hour: z.number().int().min(0).max(23).optional(),
  sync_interval_hours: z.number().int().min(1).max(24).optional(),
  enable_banking_app_id: z.string().optional(),
  enable_banking_redirect_url: z.string().optional(),
  privacy_mode_default: z.boolean().optional(),
  usd_eur_rate: z.number().positive().optional(),
  gbp_eur_rate: z.number().positive().optional(),
  default_bonus_tax_pct: z.number().min(0).max(80).optional(),
});

export function registerCoreRoutes(
  app: FastifyInstance,
  db: Database.Database,
  haClient: HomeAssistantClient
): void {
  const pushSensorsQuietly = () => {
    if (!haClient.isAvailable) return;
    try {
      const dash = buildDashboard(db);
      void haClient.publishDashboardSensors(dash).catch(() => {});
    } catch {
      // non-blocking
    }
  };

  // Dashboard
  app.get('/api/dashboard', async (req) => {
    const query = req.query as { as_of?: string };
    return buildDashboard(db, query.as_of || toIsoDate(new Date()));
  });

  // Accounts
  app.get('/api/accounts', async () => {
    const accounts = listAccounts(db);
    const holdings = db
      .prepare(`SELECT * FROM portfolio_holdings ORDER BY is_cash ASC, value_cents DESC`)
      .all() as Array<Record<string, unknown>>;
    const todayIso = toIsoDate(new Date());
    const mortgageParts = listMortgageParts(db).map((p) => calculateMortgagePart(p, todayIso));

    return {
      accounts,
      holdings: holdings.map((h) => ({
        id: Number(h.id),
        account_id: Number(h.account_id),
        product_name: String(h.product_name),
        isin: h.isin == null ? null : String(h.isin),
        quantity: Number(h.quantity),
        price_cents: Number(h.price_cents),
        value_cents: Number(h.value_cents),
        currency: String(h.currency),
        is_cash: Boolean(h.is_cash),
        imported_at: String(h.imported_at),
      })),
      mortgage_parts: mortgageParts,
    };
  });

  app.post('/api/accounts', async (req, reply) => {
    const parsed = accountCreateSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const d = parsed.data;
    const isDebt = d.account_type === 'mortgage' || d.account_type === 'debt';
    const balance = isDebt && d.balance_cents > 0 ? -d.balance_cents : d.balance_cents;
    const includeSafe = d.include_in_safe_to_spend ?? d.account_type === 'checking';

    const res = db
      .prepare(
        `INSERT INTO accounts (
           institution_name, iban, name, account_type, source, balance_cents, currency,
           default_category_id, include_in_safe_to_spend, include_in_net_worth
         ) VALUES (
           @institution_name, @iban, @name, @account_type, 'manual', @balance_cents, @currency,
           @default_category_id, @include_in_safe_to_spend, @include_in_net_worth
         )`
      )
      .run({
        institution_name: d.institution_name,
        iban: normalizeIban(d.iban),
        name: d.name,
        account_type: d.account_type,
        balance_cents: balance,
        currency: d.currency,
        default_category_id: d.default_category_id ?? null,
        include_in_safe_to_spend: includeSafe ? 1 : 0,
        include_in_net_worth: (d.include_in_net_worth ?? true) ? 1 : 0,
      });

    recordNetWorthSnapshot(db, toIsoDate(new Date()));
    pushSensorsQuietly();
    return reply.code(201).send({ id: Number(res.lastInsertRowid) });
  });

  app.patch('/api/accounts/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const parsed = accountUpdateSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    const existing = db.prepare(`SELECT * FROM accounts WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    if (!existing) return reply.code(404).send({ error: 'Rekening niet gevonden' });

    const d = parsed.data;
    const nextType = d.account_type ?? String(existing.account_type);
    const isDebt = nextType === 'mortgage' || nextType === 'debt';
    let nextBalance = d.balance_cents ?? Number(existing.balance_cents);
    if (d.balance_cents !== undefined && isDebt && nextBalance > 0) {
      nextBalance = -nextBalance;
    }

    db.prepare(
      `UPDATE accounts SET
         institution_name = @institution_name,
         iban = @iban,
         name = @name,
         account_type = @account_type,
         balance_cents = @balance_cents,
         default_category_id = @default_category_id,
         include_in_safe_to_spend = @include_in_safe_to_spend,
         include_in_net_worth = @include_in_net_worth,
         archived = @archived,
         updated_at = datetime('now')
       WHERE id = @id`
    ).run({
      id,
      institution_name: d.institution_name ?? existing.institution_name,
      iban: d.iban !== undefined ? normalizeIban(d.iban) : existing.iban,
      name: d.name ?? existing.name,
      account_type: nextType,
      balance_cents: nextBalance,
      default_category_id:
        d.default_category_id !== undefined ? d.default_category_id : existing.default_category_id,
      include_in_safe_to_spend:
        d.include_in_safe_to_spend !== undefined
          ? d.include_in_safe_to_spend
            ? 1
            : 0
          : existing.include_in_safe_to_spend,
      include_in_net_worth:
        d.include_in_net_worth !== undefined
          ? d.include_in_net_worth
            ? 1
            : 0
          : existing.include_in_net_worth,
      archived: d.archived !== undefined ? (d.archived ? 1 : 0) : existing.archived,
    });

    if (d.default_category_id !== undefined || d.iban !== undefined) {
      recategorizeTransactions(db);
    }
    recordNetWorthSnapshot(db, toIsoDate(new Date()));
    pushSensorsQuietly();
    return { ok: true };
  });

  app.delete('/api/accounts/:id', async (req) => {
    const id = Number((req.params as { id: string }).id);
    db.prepare(`DELETE FROM accounts WHERE id = ?`).run(id);
    recordNetWorthSnapshot(db, toIsoDate(new Date()));
    pushSensorsQuietly();
    return { ok: true };
  });

  // Mortgage parts (mijnFlorius & other mortgages)
  app.get('/api/mortgage-parts', async () => {
    const todayIso = toIsoDate(new Date());
    return listMortgageParts(db).map((p) => calculateMortgagePart(p, todayIso));
  });

  app.post('/api/mortgage-parts', async (req, reply) => {
    const parsed = mortgagePartSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const d = parsed.data;
    const todayIso = toIsoDate(new Date());

    const res = db
      .prepare(
        `INSERT INTO mortgage_parts (
           account_id, name, loan_type, original_principal_cents, interest_rate_bps,
           start_date, end_date, monthly_payment_cents, extra_repayments_cents,
           last_reconciled_date, last_reconciled_balance_cents, notes
         ) VALUES (
           @account_id, @name, @loan_type, @original_principal_cents, @interest_rate_bps,
           @start_date, @end_date, @monthly_payment_cents, @extra_repayments_cents,
           @last_reconciled_date, @last_reconciled_balance_cents, @notes
         )`
      )
      .run({
        ...d,
        monthly_payment_cents: d.monthly_payment_cents ?? null,
        last_reconciled_date: d.last_reconciled_date ?? todayIso,
        notes: d.notes ?? null,
      });

    syncMortgageAccountBalance(db, d.account_id, todayIso);
    recordNetWorthSnapshot(db, todayIso);
    pushSensorsQuietly();
    return reply.code(201).send({ id: Number(res.lastInsertRowid) });
  });

  app.post('/api/mortgage-parts/:id/reconcile', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const bodySchema = z.object({
      actual_balance_cents: z.number().int().min(0).optional(),
      extra_repayment_cents: z.number().int().min(0).optional(),
      reconciled_date: z.string().min(10).optional(),
    });
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    const existing = db.prepare(`SELECT * FROM mortgage_parts WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) return reply.code(404).send({ error: 'Leningdeel niet gevonden' });

    const todayIso = parsed.data.reconciled_date || toIsoDate(new Date());
    if (parsed.data.actual_balance_cents !== undefined) {
      db.prepare(
        `UPDATE mortgage_parts
         SET last_reconciled_balance_cents = ?, last_reconciled_date = ?, extra_repayments_cents = 0
         WHERE id = ?`
      ).run(parsed.data.actual_balance_cents, todayIso, id);
    } else if (parsed.data.extra_repayment_cents !== undefined) {
      db.prepare(
        `UPDATE mortgage_parts SET extra_repayments_cents = extra_repayments_cents + ? WHERE id = ?`
      ).run(parsed.data.extra_repayment_cents, id);
    }

    const accountId = Number(existing.account_id);
    syncMortgageAccountBalance(db, accountId, toIsoDate(new Date()));
    recordNetWorthSnapshot(db, toIsoDate(new Date()));
    pushSensorsQuietly();
    return { ok: true };
  });

  app.delete('/api/mortgage-parts/:id', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const existing = db.prepare(`SELECT account_id FROM mortgage_parts WHERE id = ?`).get(id) as
      | { account_id: number }
      | undefined;
    db.prepare(`DELETE FROM mortgage_parts WHERE id = ?`).run(id);
    if (existing) {
      syncMortgageAccountBalance(db, existing.account_id, toIsoDate(new Date()));
    }
    return { ok: true };
  });

  // Categories
  app.get('/api/categories', async () => listCategories(db));

  app.post('/api/categories', async (req, reply) => {
    const parsed = categorySchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const d = parsed.data;
    const res = db
      .prepare(
        `INSERT INTO categories (name, kind, monthly_budget_cents, color, icon, is_system)
         VALUES (@name, @kind, @monthly_budget_cents, @color, @icon, 0)`
      )
      .run(d);
    pushSensorsQuietly();
    return reply.code(201).send({ id: Number(res.lastInsertRowid) });
  });

  app.patch('/api/categories/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const parsed = categorySchema.partial().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const existing = db.prepare(`SELECT * FROM categories WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    if (!existing) return reply.code(404).send({ error: 'Categorie niet gevonden' });
    const d = parsed.data;

    db.prepare(
      `UPDATE categories SET
         name = @name,
         kind = @kind,
         monthly_budget_cents = @monthly_budget_cents,
         color = @color,
         icon = @icon
       WHERE id = @id`
    ).run({
      id,
      name: d.name ?? existing.name,
      kind: d.kind ?? existing.kind,
      monthly_budget_cents: d.monthly_budget_cents ?? existing.monthly_budget_cents,
      color: d.color ?? existing.color,
      icon: d.icon ?? existing.icon,
    });
    pushSensorsQuietly();
    return { ok: true };
  });

  app.delete('/api/categories/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const existing = db.prepare(`SELECT is_system FROM categories WHERE id = ?`).get(id) as
      | { is_system: number }
      | undefined;
    if (existing?.is_system) {
      return reply.code(400).send({ error: 'Systeemcategorie kan niet worden verwijderd.' });
    }
    db.prepare(`DELETE FROM categories WHERE id = ?`).run(id);
    return { ok: true };
  });

  // Categorization Rules
  app.get('/api/rules', async () => {
    const rows = db
      .prepare(
        `SELECT r.*, c.name as category_name
         FROM categorization_rules r
         LEFT JOIN categories c ON c.id = r.category_id
         ORDER BY r.priority ASC, r.id ASC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      match_field: String(r.match_field),
      match_type: String(r.match_type),
      pattern: String(r.pattern),
      direction: String(r.direction),
      category_id: Number(r.category_id),
      category_name: r.category_name == null ? null : String(r.category_name),
      priority: Number(r.priority),
      active: Boolean(r.active),
    }));
  });

  app.post('/api/rules', async (req, reply) => {
    const parsed = ruleSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const d = parsed.data;
    const res = db
      .prepare(
        `INSERT INTO categorization_rules (name, match_field, match_type, pattern, direction, category_id, priority, active)
         VALUES (@name, @match_field, @match_type, @pattern, @direction, @category_id, @priority, @active)`
      )
      .run({ ...d, active: d.active ? 1 : 0 });
    const recat = recategorizeTransactions(db);
    pushSensorsQuietly();
    return reply.code(201).send({ id: Number(res.lastInsertRowid), recategorized: recat.updated });
  });

  app.delete('/api/rules/:id', async (req) => {
    const id = Number((req.params as { id: string }).id);
    db.prepare(`DELETE FROM categorization_rules WHERE id = ?`).run(id);
    return { ok: true };
  });

  // Transactions
  app.get('/api/transactions', async (req) => {
    const q = req.query as Record<string, string | undefined>;
    return listTransactions(db, {
      startDate: q.start_date,
      endDate: q.end_date,
      accountId: q.account_id ? Number(q.account_id) : undefined,
      categoryId: q.category_id ? Number(q.category_id) : undefined,
      hideTransfers: q.hide_transfers === 'true',
      search: q.search,
      limit: q.limit ? Number(q.limit) : 500,
    });
  });

  app.patch('/api/transactions/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const schema = z.object({
      category_id: z.number().int().nullable().optional(),
      is_internal_transfer: z.boolean().optional(),
      notes: z.string().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    const existing = db.prepare(`SELECT * FROM transactions WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) return reply.code(404).send({ error: 'Transactie niet gevonden' });

    const d = parsed.data;
    let isTransfer =
      d.is_internal_transfer !== undefined
        ? d.is_internal_transfer
          ? 1
          : 0
        : Number(existing.is_internal_transfer);

    if (d.category_id !== undefined && d.category_id !== null) {
      const cat = db.prepare(`SELECT kind FROM categories WHERE id = ?`).get(d.category_id) as
        | { kind: string }
        | undefined;
      if (cat) {
        isTransfer = cat.kind === 'internal_transfer' ? 1 : 0;
      }
    }

    db.prepare(
      `UPDATE transactions
       SET category_id = @category_id,
           categorized_by = 'manual',
           is_internal_transfer = @is_internal_transfer,
           notes = @notes
       WHERE id = @id`
    ).run({
      id,
      category_id: d.category_id !== undefined ? d.category_id : existing.category_id,
      is_internal_transfer: isTransfer,
      notes: d.notes !== undefined ? d.notes : existing.notes,
    });

    pushSensorsQuietly();
    return { ok: true };
  });

  app.post('/api/transactions/recategorize', async (req) => {
    const body = (req.body as { include_manual?: boolean } | undefined) ?? {};
    const res = recategorizeTransactions(db, { includeManual: Boolean(body.include_manual) });
    pushSensorsQuietly();
    return res;
  });

  // Planned items
  app.get('/api/planned-items', async () => listPlannedItems(db));

  app.post('/api/planned-items', async (req, reply) => {
    const parsed = plannedItemSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const d = parsed.data;
    const res = db
      .prepare(
        `INSERT INTO planned_items (
           kind, name, amount_cents, frequency, due_day, due_month, start_date, end_date,
           certainty, category_id, account_id, account_hint, active, notes
         ) VALUES (
           @kind, @name, @amount_cents, @frequency, @due_day, @due_month, @start_date, @end_date,
           @certainty, @category_id, @account_id, @account_hint, @active, @notes
         )`
      )
      .run({
        ...d,
        due_month: d.due_month ?? null,
        end_date: d.end_date ?? null,
        category_id: d.category_id ?? null,
        account_id: d.account_id ?? null,
        account_hint: d.account_hint ?? null,
        active: d.active ? 1 : 0,
        notes: d.notes ?? null,
      });
    pushSensorsQuietly();
    return reply.code(201).send({ id: Number(res.lastInsertRowid) });
  });

  app.patch('/api/planned-items/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const parsed = plannedItemSchema.partial().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const existing = db.prepare(`SELECT * FROM planned_items WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) return reply.code(404).send({ error: 'Geplande post niet gevonden' });
    const d = parsed.data;

    db.prepare(
      `UPDATE planned_items SET
         kind = @kind,
         name = @name,
         amount_cents = @amount_cents,
         frequency = @frequency,
         due_day = @due_day,
         due_month = @due_month,
         start_date = @start_date,
         end_date = @end_date,
         certainty = @certainty,
         category_id = @category_id,
         account_id = @account_id,
         account_hint = @account_hint,
         active = @active,
         notes = @notes
       WHERE id = @id`
    ).run({
      id,
      kind: d.kind ?? existing.kind,
      name: d.name ?? existing.name,
      amount_cents: d.amount_cents ?? existing.amount_cents,
      frequency: d.frequency ?? existing.frequency,
      due_day: d.due_day ?? existing.due_day,
      due_month: d.due_month !== undefined ? d.due_month : existing.due_month,
      start_date: d.start_date ?? existing.start_date,
      end_date: d.end_date !== undefined ? d.end_date : existing.end_date,
      certainty: d.certainty ?? existing.certainty,
      category_id: d.category_id !== undefined ? d.category_id : existing.category_id,
      account_id: d.account_id !== undefined ? d.account_id : existing.account_id,
      account_hint: d.account_hint !== undefined ? d.account_hint : existing.account_hint,
      active: d.active !== undefined ? (d.active ? 1 : 0) : existing.active,
      notes: d.notes !== undefined ? d.notes : existing.notes,
    });
    pushSensorsQuietly();
    return { ok: true };
  });

  app.delete('/api/planned-items/:id', async (req) => {
    const id = Number((req.params as { id: string }).id);
    db.prepare(`DELETE FROM planned_items WHERE id = ?`).run(id);
    pushSensorsQuietly();
    return { ok: true };
  });

  // Bonuses & RSU / GSU Vestings
  app.get('/api/bonuses', async () => listBonuses(db));

  app.post('/api/bonuses', async (req, reply) => {
    const parsed = bonusSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const d = parsed.data;
    const res = db
      .prepare(
        `INSERT INTO bonuses (
           name, bonus_type, payout_date, gross_amount_cents, currency,
           fx_rate_override, tax_pct_override, net_manual_cents, goal_id, certainty, active, notes
         ) VALUES (
           @name, @bonus_type, @payout_date, @gross_amount_cents, @currency,
           @fx_rate_override, @tax_pct_override, @net_manual_cents, @goal_id, @certainty, @active, @notes
         )`
      )
      .run({
        ...d,
        fx_rate_override: d.fx_rate_override ?? null,
        tax_pct_override: d.tax_pct_override ?? null,
        net_manual_cents: d.net_manual_cents ?? null,
        goal_id: d.goal_id ?? null,
        active: d.active ? 1 : 0,
        notes: d.notes ?? null,
      });
    pushSensorsQuietly();
    return reply.code(201).send({ id: Number(res.lastInsertRowid) });
  });

  app.patch('/api/bonuses/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const parsed = bonusSchema.partial().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const existing = db.prepare(`SELECT * FROM bonuses WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) return reply.code(404).send({ error: 'Bonus/RSU niet gevonden' });
    const d = parsed.data;

    db.prepare(
      `UPDATE bonuses SET
         name = @name,
         bonus_type = @bonus_type,
         payout_date = @payout_date,
         gross_amount_cents = @gross_amount_cents,
         currency = @currency,
         fx_rate_override = @fx_rate_override,
         tax_pct_override = @tax_pct_override,
         net_manual_cents = @net_manual_cents,
         goal_id = @goal_id,
         certainty = @certainty,
         active = @active,
         notes = @notes
       WHERE id = @id`
    ).run({
      id,
      name: d.name ?? existing.name,
      bonus_type: d.bonus_type ?? existing.bonus_type,
      payout_date: d.payout_date ?? existing.payout_date,
      gross_amount_cents: d.gross_amount_cents ?? existing.gross_amount_cents,
      currency: d.currency ?? existing.currency,
      fx_rate_override: d.fx_rate_override !== undefined ? d.fx_rate_override : existing.fx_rate_override,
      tax_pct_override: d.tax_pct_override !== undefined ? d.tax_pct_override : existing.tax_pct_override,
      net_manual_cents: d.net_manual_cents !== undefined ? d.net_manual_cents : existing.net_manual_cents,
      goal_id: d.goal_id !== undefined ? d.goal_id : existing.goal_id,
      certainty: d.certainty ?? existing.certainty,
      active: d.active !== undefined ? (d.active ? 1 : 0) : existing.active,
      notes: d.notes !== undefined ? d.notes : existing.notes,
    });
    pushSensorsQuietly();
    return { ok: true };
  });

  app.delete('/api/bonuses/:id', async (req) => {
    const id = Number((req.params as { id: string }).id);
    db.prepare(`DELETE FROM bonuses WHERE id = ?`).run(id);
    pushSensorsQuietly();
    return { ok: true };
  });

  // Cost-saving Tasks on planned items
  app.get('/api/tasks', async () => listTasks(db, false));

  app.post('/api/tasks', async (req, reply) => {
    const parsed = taskSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const d = parsed.data;
    const res = db
      .prepare(`INSERT INTO planned_item_tasks (planned_item_id, label, status, notes) VALUES (?, ?, ?, ?)`)
      .run(d.planned_item_id, d.label, d.status, d.notes ?? null);
    return reply.code(201).send({ id: Number(res.lastInsertRowid) });
  });

  app.patch('/api/tasks/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const parsed = taskSchema.partial().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const existing = db.prepare(`SELECT * FROM planned_item_tasks WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) return reply.code(404).send({ error: 'Taak niet gevonden' });
    const d = parsed.data;
    db.prepare(`UPDATE planned_item_tasks SET label = ?, status = ?, notes = ? WHERE id = ?`).run(
      d.label ?? existing.label,
      d.status ?? existing.status,
      d.notes !== undefined ? d.notes : existing.notes,
      id
    );
    return { ok: true };
  });

  app.delete('/api/tasks/:id', async (req) => {
    const id = Number((req.params as { id: string }).id);
    db.prepare(`DELETE FROM planned_item_tasks WHERE id = ?`).run(id);
    return { ok: true };
  });

  // Goals
  app.get('/api/goals', async () => listGoals(db));

  app.post('/api/goals', async (req, reply) => {
    const parsed = goalSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const d = parsed.data;
    const res = db
      .prepare(
        `INSERT INTO goals (
           name, goal_type, target_amount_cents, target_date, monthly_contribution_cents,
           priority, tracking_mode, allocation_mode, linked_account_id, virtual_balance_cents, notes
         ) VALUES (
           @name, @goal_type, @target_amount_cents, @target_date, @monthly_contribution_cents,
           @priority, @tracking_mode, @allocation_mode, @linked_account_id, @virtual_balance_cents, @notes
         )`
      )
      .run({
        ...d,
        target_date: d.target_date ?? null,
        linked_account_id: d.linked_account_id ?? null,
        notes: d.notes ?? null,
      });
    pushSensorsQuietly();
    return reply.code(201).send({ id: Number(res.lastInsertRowid) });
  });

  app.patch('/api/goals/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const parsed = goalSchema.partial().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const existing = db.prepare(`SELECT * FROM goals WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) return reply.code(404).send({ error: 'Doel niet gevonden' });
    const d = parsed.data;

    db.prepare(
      `UPDATE goals SET
         name = @name,
         goal_type = @goal_type,
         target_amount_cents = @target_amount_cents,
         target_date = @target_date,
         monthly_contribution_cents = @monthly_contribution_cents,
         priority = @priority,
         tracking_mode = @tracking_mode,
         allocation_mode = @allocation_mode,
         linked_account_id = @linked_account_id,
         virtual_balance_cents = @virtual_balance_cents,
         notes = @notes
       WHERE id = @id`
    ).run({
      id,
      name: d.name ?? existing.name,
      goal_type: d.goal_type ?? existing.goal_type,
      target_amount_cents: d.target_amount_cents ?? existing.target_amount_cents,
      target_date: d.target_date !== undefined ? d.target_date : existing.target_date,
      monthly_contribution_cents: d.monthly_contribution_cents ?? existing.monthly_contribution_cents,
      priority: d.priority ?? existing.priority,
      tracking_mode: d.tracking_mode ?? existing.tracking_mode,
      allocation_mode: d.allocation_mode ?? existing.allocation_mode ?? 'fixed',
      linked_account_id:
        d.linked_account_id !== undefined ? d.linked_account_id : existing.linked_account_id,
      virtual_balance_cents: d.virtual_balance_cents ?? existing.virtual_balance_cents,
      notes: d.notes !== undefined ? d.notes : existing.notes,
    });
    pushSensorsQuietly();
    return { ok: true };
  });

  app.delete('/api/goals/:id', async (req) => {
    const id = Number((req.params as { id: string }).id);
    db.prepare(`DELETE FROM goals WHERE id = ?`).run(id);
    pushSensorsQuietly();
    return { ok: true };
  });

  // Settings
  app.get('/api/settings', async () => getSettings(db));

  app.put('/api/settings', async (req, reply) => {
    const parsed = settingsPatchSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const updated = updateSettings(db, parsed.data);
    pushSensorsQuietly();
    return updated;
  });

  // Demo helpers
  app.post('/api/demo/load', async () => {
    loadDemoData(db);
    pushSensorsQuietly();
    return { ok: true };
  });

  app.post('/api/demo/clear', async () => {
    clearAllFinancialData(db);
    return { ok: true };
  });
}
