import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, updateSettings } from './db/client.js';
import { createApp } from './app.js';
import { HomeAssistantClient } from './services/homeAssistant.js';
import { startScheduler } from './services/scheduler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isHaAddon = process.env.HA_ADDON === 'true';
const port = Number(process.env.PORT || 8099);
const dataDir = process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
const dbPath = path.join(dataDir, 'geldkoers.sqlite');

// Resolve Vite built frontend directory in both dev (tsx) and compiled dist/server/server/src
const candidateWebDirs = [
  path.resolve(__dirname, '../../../web'),
  path.resolve(__dirname, '../../dist/web'),
  path.resolve(process.cwd(), 'dist/web'),
];
const webDistDir = candidateWebDirs.find((dir) => fs.existsSync(path.join(dir, 'index.html')));

const db = openDatabase(dbPath);

// Apply Home Assistant add-on options.json overrides if provided on startup
if (isHaAddon) {
  const patch: Record<string, unknown> = {};
  if (process.env.SYNC_INTERVAL_HOURS) patch.sync_interval_hours = Number(process.env.SYNC_INTERVAL_HOURS);
  if (process.env.HA_NOTIFY_TARGET) patch.notify_target = process.env.HA_NOTIFY_TARGET;
  if (process.env.MONTHLY_SUMMARY_HOUR) patch.monthly_summary_hour = Number(process.env.MONTHLY_SUMMARY_HOUR);
  if (Object.keys(patch).length > 0) {
    updateSettings(db, patch);
  }
}

const haClient = new HomeAssistantClient();
const app = await createApp({
  db,
  dataDir,
  haClient,
  webDistDir,
  enforceIngressIp: isHaAddon,
  logger: true,
});

const scheduler = startScheduler({
  db,
  dataDir,
  haClient,
  logger: {
    info: (msg) => app.log.info(msg),
    warn: (msg) => app.log.warn(msg),
  },
});

const shutdown = async () => {
  scheduler.stop();
  await app.close();
  db.close();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ host: '0.0.0.0', port });
app.log.info(`GeldKoers gestart op poort ${port} (HA Add-on: ${isHaAddon}, Data: ${dataDir})`);
