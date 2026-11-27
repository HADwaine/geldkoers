import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { initializeSchema } from './schema.js';
import type { Settings } from '../../../shared/types.js';

export function openDatabase(dbPath: string): Database.Database {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new Database(dbPath);
  if (dbPath !== ':memory:') {
    db.pragma('journal_mode = WAL');
  }
  db.pragma('foreign_keys = ON');
  initializeSchema(db);
  return db;
}

export function getSettings(db: Database.Database): Settings {
  const row = db.prepare(`SELECT * FROM settings WHERE id = 1`).get() as Record<string, unknown>;
  return {
    month_start_day: Number(row.month_start_day ?? 1),
    min_buffer_cents: Number(row.min_buffer_cents ?? 250000),
    pace_warn_threshold_pct: Number(row.pace_warn_threshold_pct ?? 10),
    budget_warn_threshold_pct: Number(row.budget_warn_threshold_pct ?? 90),
    notify_target: String(row.notify_target ?? 'persistent_notification'),
    monthly_summary_hour: Number(row.monthly_summary_hour ?? 9),
    sync_interval_hours: Number(row.sync_interval_hours ?? 6),
    enable_banking_app_id: String(row.enable_banking_app_id ?? ''),
    enable_banking_redirect_url: String(
      row.enable_banking_redirect_url ?? 'https://jouw-ha-domein.nl/local/geldkoers-callback.html'
    ),
    privacy_mode_default: Boolean(row.privacy_mode_default),
    usd_eur_rate: Number(row.usd_eur_rate ?? 0.92),
    gbp_eur_rate: Number(row.gbp_eur_rate ?? 1.17),
    default_bonus_tax_pct: Number(row.default_bonus_tax_pct ?? 49.5),
  };
}

export function updateSettings(db: Database.Database, patch: Partial<Settings>): Settings {
  const current = getSettings(db);
  const next: Settings = {
    ...current,
    ...patch,
    month_start_day: Math.min(28, Math.max(1, Math.round(patch.month_start_day ?? current.month_start_day))),
    monthly_summary_hour: Math.min(23, Math.max(0, Math.round(patch.monthly_summary_hour ?? current.monthly_summary_hour))),
    sync_interval_hours: Math.min(24, Math.max(1, Math.round(patch.sync_interval_hours ?? current.sync_interval_hours))),
    usd_eur_rate: Number(patch.usd_eur_rate ?? current.usd_eur_rate),
    gbp_eur_rate: Number(patch.gbp_eur_rate ?? current.gbp_eur_rate),
    default_bonus_tax_pct: Math.min(80, Math.max(0, Number(patch.default_bonus_tax_pct ?? current.default_bonus_tax_pct))),
  };

  db.prepare(
    `UPDATE settings SET
      month_start_day = @month_start_day,
      min_buffer_cents = @min_buffer_cents,
      pace_warn_threshold_pct = @pace_warn_threshold_pct,
      budget_warn_threshold_pct = @budget_warn_threshold_pct,
      notify_target = @notify_target,
      monthly_summary_hour = @monthly_summary_hour,
      sync_interval_hours = @sync_interval_hours,
      enable_banking_app_id = @enable_banking_app_id,
      enable_banking_redirect_url = @enable_banking_redirect_url,
      privacy_mode_default = @privacy_mode_default,
      usd_eur_rate = @usd_eur_rate,
      gbp_eur_rate = @gbp_eur_rate,
      default_bonus_tax_pct = @default_bonus_tax_pct
    WHERE id = 1`
  ).run({
    ...next,
    privacy_mode_default: next.privacy_mode_default ? 1 : 0,
  });

  return next;
}

export function getInternalTransferCategoryId(db: Database.Database): number {
  const row = db
    .prepare(`SELECT id FROM categories WHERE kind = 'internal_transfer' ORDER BY is_system DESC, id ASC LIMIT 1`)
    .get() as { id: number } | undefined;
  if (!row) {
    const res = db
      .prepare(
        `INSERT INTO categories (name, kind, monthly_budget_cents, color, icon, is_system)
         VALUES ('Interne overboeking', 'internal_transfer', 0, '#64748b', 'arrow-left-right', 1)`
      )
      .run();
    return Number(res.lastInsertRowid);
  }
  return row.id;
}
