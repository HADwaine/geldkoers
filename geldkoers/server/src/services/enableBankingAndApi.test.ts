import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { openDatabase } from '../db/client.js';
import {
  EnableBankingClient,
  saveEnableBankingConfig,
  signEnableBankingJwt,
} from './enableBanking.js';
import { HomeAssistantClient } from './homeAssistant.js';

describe('Enable Banking Security & Fastify API Integration', () => {
  it('signs valid RS256 JWTs, enforces strictly read-only AISP auth payload, and never leaks private key', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'geldkoers-test-'));
    const db = openDatabase(':memory:');
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    // 1. Verify RS256 JWT cryptographic validity
    const jwt = signEnableBankingJwt('test-app-id', privateKey, 1700000000);
    const [hB64, pB64, sigB64] = jwt.split('.');
    const header = JSON.parse(Buffer.from(hB64, 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(pB64, 'base64url').toString('utf8'));
    expect(header).toEqual({ alg: 'RS256', typ: 'JWT', kid: 'test-app-id' });
    expect(payload.iss).toBe('enablebanking.com');
    expect(payload.aud).toBe('api.enablebanking.com');
    expect(payload.exp - payload.iat).toBe(300);

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${hB64}.${pB64}`);
    verifier.end();
    expect(verifier.verify(publicKey, Buffer.from(sigB64, 'base64url'))).toBe(true);

    // 2. Verify startAuth strictly requests read-only balances + transactions (no payments)
    const capturedCalls: Array<{ url: string; body: unknown }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      capturedCalls.push({ url, body });
      return new Response(JSON.stringify({ url: 'https://tilisy.enablebanking.com/ais?test=1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const status = saveEnableBankingConfig(db, tmpDir, {
      appId: 'test-app-id',
      redirectUrl: 'https://ha.example.com/local/geldkoers-callback.html',
      privateKeyPem: privateKey,
    });
    expect(status.configured).toBe(true);
    expect(JSON.stringify(status)).not.toContain('BEGIN PRIVATE KEY');

    const client = new EnableBankingClient(db, tmpDir, mockFetch);
    const authRes = await client.startAuth({ aspspName: 'bunq', aspspCountry: 'NL' });
    expect(authRes.url).toContain('enablebanking.com');

    expect(capturedCalls).toHaveLength(1);
    const authBody = capturedCalls[0].body as {
      access: { balances: boolean; transactions: boolean; payments?: unknown };
      aspsp: { name: string; country: string };
      redirect_url: string;
    };
    expect(authBody.aspsp).toEqual({ name: 'bunq', country: 'NL' });
    expect(authBody.access.balances).toBe(true);
    expect(authBody.access.transactions).toBe(true);
    expect(authBody.access.payments).toBeUndefined();
    expect(authBody.redirect_url).toBe('https://ha.example.com/local/geldkoers-callback.html');

    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('serves API routes, loads demo data, injects X-Ingress-Path, and publishes HA sensors', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'geldkoers-api-'));
    const webDir = path.join(tmpDir, 'web');
    fs.mkdirSync(webDir, { recursive: true });
    fs.writeFileSync(
      path.join(webDir, 'index.html'),
      '<!doctype html><html><head><title>GeldKoers</title></head><body><div id="root"></div></body></html>'
    );

    const db = openDatabase(':memory:');
    const haCalls: Array<{ url: string; body: unknown }> = [];
    const haClient = new HomeAssistantClient({
      supervisorToken: 'mock-supervisor-token',
      baseUrl: 'http://supervisor/core/api',
      fetchFn: async (input, init) => {
        haCalls.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    const app = await createApp({ db, dataDir: tmpDir, haClient, webDistDir: webDir });
    const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });

    // Load demo data
    const demoRes = await fetch(`${baseUrl}/api/demo/load`, { method: 'POST' });
    expect(demoRes.status).toBe(200);

    // Fetch dashboard
    const dashRes = await fetch(`${baseUrl}/api/dashboard`);
    expect(dashRes.status).toBe(200);
    const dash = (await dashRes.json()) as {
      has_any_data: boolean;
      is_demo_loaded: boolean;
      projection: unknown[];
      goals: unknown[];
      investments_total_cents: number;
      mortgage_total_cents: number;
    };
    expect(dash.has_any_data).toBe(true);
    expect(dash.is_demo_loaded).toBe(true);
    expect(dash.projection).toHaveLength(12);
    expect(dash.goals.length).toBeGreaterThanOrEqual(4);
    expect(dash.investments_total_cents).toBe(2485000);
    expect(dash.mortgage_total_cents).toBeGreaterThan(20000000);

    // Verify X-Ingress-Path injection in HTML
    const htmlRes = await fetch(`${baseUrl}/`, {
      headers: { 'x-ingress-path': '/api/hassio_ingress/abc123token' },
    });
    expect(htmlRes.status).toBe(200);
    const htmlBody = await htmlRes.text();
    expect(htmlBody).toContain('window.__INGRESS_PATH__="/api/hassio_ingress/abc123token"');

    // Verify HA sensor publish hits all 6 sensors
    haCalls.length = 0;
    const pubRes = await fetch(`${baseUrl}/api/ha/publish-sensors`, { method: 'POST' });
    expect(pubRes.status).toBe(200);
    expect(haCalls.length).toBe(6);
    expect(haCalls.some((c) => c.url.endsWith('/states/sensor.geldkoers_vrij_te_besteden'))).toBe(true);

    // Verify HA test notification
    haCalls.length = 0;
    const notifRes = await fetch(`${baseUrl}/api/ha/test-notification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notify_target: 'notify.mobile_app_telefoon' }),
    });
    expect(notifRes.status).toBe(200);
    expect(haCalls[0].url).toContain('/services/notify/mobile_app_telefoon');

    await app.close();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
