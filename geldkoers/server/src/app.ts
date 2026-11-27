import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { registerCoreRoutes } from './routes/coreRoutes.js';
import { registerIntegrationRoutes } from './routes/integrationRoutes.js';
import { HomeAssistantClient } from './services/homeAssistant.js';
import type { FetchLike } from './services/enableBanking.js';

export interface CreateAppOptions {
  db: Database.Database;
  dataDir: string;
  haClient?: HomeAssistantClient;
  ebFetch?: FetchLike;
  webDistDir?: string;
  enforceIngressIp?: boolean;
  logger?: boolean;
}

const ALLOWED_INGRESS_IPS = new Set(['172.30.32.2', '::ffff:172.30.32.2', '127.0.0.1', '::1', '::ffff:127.0.0.1']);

export async function createApp(options: CreateAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 10 * 1024 * 1024, // 10MB for large CSV exports
  });

  const haClient = options.haClient ?? new HomeAssistantClient();

  if (options.enforceIngressIp) {
    app.addHook('onRequest', async (req, reply) => {
      if (req.url === '/api/health') return;
      const ip = req.ip;
      if (!ALLOWED_INGRESS_IPS.has(ip)) {
        return reply.code(403).send({ error: 'Alleen toegankelijk via Home Assistant Ingress.' });
      }
    });
  } else {
    await app.register(cors, { origin: true });
  }

  app.get('/api/health', async () => ({
    status: 'ok',
    app: 'geldkoers',
    ha_connected: haClient.isAvailable,
  }));

  registerCoreRoutes(app, options.db, haClient);
  registerIntegrationRoutes(app, options.db, options.dataDir, haClient, options.ebFetch);

  // Serve built Vite SPA with dynamic X-Ingress-Path injection for Home Assistant Ingress
  if (options.webDistDir && fs.existsSync(options.webDistDir)) {
    const indexPath = path.join(options.webDistDir, 'index.html');
    const rawHtml = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, 'utf8') : null;

    await app.register(fastifyStatic, {
      root: options.webDistDir,
      index: false,
      wildcard: false,
    });

    const serveIndex = (ingressHeader: string | string[] | undefined) => {
      if (!rawHtml) return '<html><body>GeldKoers frontend nog niet gebouwd.</body></html>';
      const ingressPath = Array.isArray(ingressHeader) ? ingressHeader[0] : (ingressHeader ?? '');
      const cleanIngress = ingressPath.replace(/\/+$/, '');
      const injectScript = `<script>window.__INGRESS_PATH__=${JSON.stringify(cleanIngress)};</script>`;
      return rawHtml.replace('</head>', `  ${injectScript}\n  </head>`);
    };

    app.get('/', async (req, reply) => {
      return reply.type('text/html; charset=utf-8').send(serveIndex(req.headers['x-ingress-path']));
    });

    app.setNotFoundHandler(async (req, reply) => {
      if (req.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'API route niet gevonden' });
      }
      return reply.type('text/html; charset=utf-8').send(serveIndex(req.headers['x-ingress-path']));
    });
  }

  return app;
}
