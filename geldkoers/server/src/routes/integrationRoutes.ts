import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import { toIsoDate } from '../../../shared/format.js';
import { getSettings } from '../db/client.js';
import { commitBankCsv, previewBankCsv } from '../services/bunqCsvImporter.js';
import { buildDashboard, recordNetWorthSnapshot } from '../services/dashboardService.js';
import { commitDegiroPortfolioCsv, parseDegiroPortfolioCsv } from '../services/degiroCsvImporter.js';
import {
  EnableBankingClient,
  getEnableBankingConfigStatus,
  listBankConnections,
  saveEnableBankingConfig,
  type FetchLike,
} from '../services/enableBanking.js';
import { dispatchSteeringNotifications, type HomeAssistantClient } from '../services/homeAssistant.js';

export function registerIntegrationRoutes(
  app: FastifyInstance,
  db: Database.Database,
  dataDir: string,
  haClient: HomeAssistantClient,
  ebFetch?: FetchLike
): void {
  const getEbClient = () => new EnableBankingClient(db, dataDir, ebFetch);

  // --- Enable Banking (strictly read-only PSD2 AISP) ---
  app.get('/api/integrations/enable-banking/status', async () => ({
    config: getEnableBankingConfigStatus(db, dataDir),
    connections: listBankConnections(db),
  }));

  app.post('/api/integrations/enable-banking/config', async (req, reply) => {
    const schema = z.object({
      app_id: z.string().optional(),
      redirect_url: z.string().optional(),
      private_key_pem: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    try {
      const status = saveEnableBankingConfig(db, dataDir, {
        appId: parsed.data.app_id,
        redirectUrl: parsed.data.redirect_url,
        privateKeyPem: parsed.data.private_key_pem,
      });
      return status;
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/integrations/enable-banking/aspsps', async (req, reply) => {
    const country = ((req.query as { country?: string }).country || 'NL').toUpperCase();
    try {
      const aspsps = await getEbClient().listAspsps(country);
      return { country, aspsps };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/integrations/enable-banking/auth/start', async (req, reply) => {
    const schema = z.object({
      aspsp_name: z.string().min(1),
      aspsp_country: z.string().default('NL'),
      redirect_url: z.string().optional(),
      valid_days: z.number().int().min(1).max(180).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    try {
      return await getEbClient().startAuth({
        aspspName: parsed.data.aspsp_name,
        aspspCountry: parsed.data.aspsp_country,
        redirectUrl: parsed.data.redirect_url,
        validDays: parsed.data.valid_days,
      });
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/integrations/enable-banking/auth/complete', async (req, reply) => {
    const schema = z.object({
      code_or_url: z.string().min(1),
      state: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    try {
      const res = await getEbClient().completeSession({
        codeOrUrl: parsed.data.code_or_url,
        state: parsed.data.state,
      });
      recordNetWorthSnapshot(db, toIsoDate(new Date()));
      return res;
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/integrations/enable-banking/sync', async (req, reply) => {
    const body = (req.body as { connection_id?: number } | undefined) ?? {};
    try {
      if (body.connection_id) {
        const res = await getEbClient().syncConnection(Number(body.connection_id));
        recordNetWorthSnapshot(db, toIsoDate(new Date()));
        return res;
      }
      const res = await getEbClient().syncAllConnections();
      recordNetWorthSnapshot(db, toIsoDate(new Date()));
      return res;
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/api/integrations/enable-banking/connections/:id', async (req) => {
    const id = Number((req.params as { id: string }).id);
    db.prepare(`DELETE FROM bank_connections WHERE id = ?`).run(id);
    return { ok: true };
  });

  // --- bunq & Generic Bank CSV Importer ---
  app.post('/api/import/bank-csv/preview', async (req, reply) => {
    const schema = z.object({
      csv_text: z.string().min(1),
      mapping: z
        .object({
          date: z.string().optional(),
          amount: z.string().optional(),
          account_iban: z.string().optional(),
          counterparty_iban: z.string().optional(),
          counterparty_name: z.string().optional(),
          description: z.string().optional(),
        })
        .optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    try {
      return previewBankCsv(db, parsed.data.csv_text, parsed.data.mapping);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/import/bank-csv/commit', async (req, reply) => {
    const schema = z.object({
      csv_text: z.string().min(1),
      target_account_id: z.number().int().optional(),
      institution_name: z.string().optional(),
      mapping: z
        .object({
          date: z.string().optional(),
          amount: z.string().optional(),
          account_iban: z.string().optional(),
          counterparty_iban: z.string().optional(),
          counterparty_name: z.string().optional(),
          description: z.string().optional(),
        })
        .optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    try {
      const res = commitBankCsv(db, parsed.data.csv_text, {
        targetAccountId: parsed.data.target_account_id,
        institutionName: parsed.data.institution_name,
        mapping: parsed.data.mapping,
      });
      recordNetWorthSnapshot(db, toIsoDate(new Date()));
      return res;
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // --- DEGIRO Portfolio.csv Importer ---
  app.post('/api/import/degiro-csv/preview', async (req, reply) => {
    const schema = z.object({ csv_text: z.string().min(1) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    try {
      return parseDegiroPortfolioCsv(parsed.data.csv_text);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/import/degiro-csv/commit', async (req, reply) => {
    const schema = z.object({
      csv_text: z.string().min(1),
      target_account_id: z.number().int().optional(),
      account_name: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    try {
      const res = commitDegiroPortfolioCsv(db, parsed.data.csv_text, {
        targetAccountId: parsed.data.target_account_id,
        accountName: parsed.data.account_name,
      });
      recordNetWorthSnapshot(db, toIsoDate(new Date()));
      return res;
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // --- Home Assistant Sensors & Notifications ---
  app.post('/api/ha/publish-sensors', async (req, reply) => {
    try {
      const dashboard = buildDashboard(db);
      const res = await haClient.publishDashboardSensors(dashboard);
      return res;
    } catch (err) {
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/ha/test-notification', async (req, reply) => {
    try {
      const settings = getSettings(db);
      const body = (req.body as { notify_target?: string } | undefined) ?? {};
      const target = body.notify_target || settings.notify_target;
      const res = await haClient.sendNotification(
        target,
        'GeldKoers — Testmelding',
        'De verbinding met Home Assistant werkt! Je ontvangt hier voortaan je maandelijkse sturingssamenvatting en waarschuwingen.'
      );
      return res;
    } catch (err) {
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/ha/dispatch-summary', async (req, reply) => {
    try {
      const dashboard = buildDashboard(db);
      const res = await dispatchSteeringNotifications(db, haClient, dashboard, {
        forceMonthlySummary: true,
      });
      return res;
    } catch (err) {
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/ha/notification-log', async () => {
    return db
      .prepare(`SELECT * FROM notification_log ORDER BY sent_at DESC LIMIT 30`)
      .all();
  });
}
