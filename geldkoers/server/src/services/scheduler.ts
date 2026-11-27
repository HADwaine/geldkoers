import type Database from 'better-sqlite3';
import { getSettings } from '../db/client.js';
import { buildDashboard } from './dashboardService.js';
import { EnableBankingClient } from './enableBanking.js';
import { dispatchSteeringNotifications, HomeAssistantClient } from './homeAssistant.js';

export function startScheduler(params: {
  db: Database.Database;
  dataDir: string;
  haClient: HomeAssistantClient;
  logger: { info: (msg: string) => void; warn: (msg: string) => void };
}): { stop: () => void } {
  const { db, dataDir, haClient, logger } = params;
  let lastSyncMs = 0;

  const tick = async () => {
    try {
      const settings = getSettings(db);
      const intervalMs = Math.max(1, settings.sync_interval_hours) * 3_600_000;

      if (Date.now() - lastSyncMs >= intervalMs) {
        lastSyncMs = Date.now();
        const eb = new EnableBankingClient(db, dataDir);
        const syncRes = await eb.syncAllConnections();
        if (syncRes.synced > 0) {
          logger.info(
            `Enable Banking sync voltooid: ${syncRes.synced} rekeningen, ${syncRes.added} nieuwe transacties.`
          );
        }
        for (const err of syncRes.errors) {
          logger.warn(`Enable Banking sync waarschuwing: ${err}`);
        }
      }

      const dashboard = buildDashboard(db);
      if (dashboard.has_any_data) {
        await haClient.publishDashboardSensors(dashboard);
        await dispatchSteeringNotifications(db, haClient, dashboard);
      }
    } catch (err) {
      logger.warn(`Scheduler fout: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  // Run first HA sensor refresh 15 seconds after startup, then check hourly
  const initialTimer = setTimeout(() => {
    void tick();
  }, 15_000);
  const intervalTimer = setInterval(() => {
    void tick();
  }, 3_600_000);

  return {
    stop: () => {
      clearTimeout(initialTimer);
      clearInterval(intervalTimer);
    },
  };
}
