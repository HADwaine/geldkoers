import React, { useEffect, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Database as DbIcon,
  ExternalLink,
  FileSpreadsheet,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { formatDateNl, formatEur, parseAmountToCents } from '../../../shared/format';
import type {
  BankConnection,
  EnableBankingConfigStatus,
  Settings,
} from '../../../shared/types';
import { apiFetch } from '../api/client';

interface SettingsPageProps {
  onDataChanged: () => void;
  haConnected: boolean;
  isDemoLoaded: boolean;
}

interface CsvPreview {
  format_detected: 'bunq' | 'generic';
  total_rows: number;
  new_rows: number;
  duplicate_rows: number;
}

interface DegiroPreview {
  total_value_cents: number;
  cash_value_cents: number;
  invested_value_cents: number;
  positions_count: number;
}

const POPULAR_NL_BANKS = ['bunq', 'ING', 'Rabobank', 'ABN AMRO', 'ASN Bank', 'SNS', 'Triodos Bank', 'Knab'];

export function SettingsPage({ onDataChanged, haConnected, isDemoLoaded }: SettingsPageProps) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [ebConfig, setEbConfig] = useState<EnableBankingConfigStatus | null>(null);
  const [connections, setConnections] = useState<BankConnection[]>([]);

  // Enable Banking forms
  const [ebAppId, setEbAppId] = useState('');
  const [ebRedirectUrl, setEbRedirectUrl] = useState('https://jouw-ha-domein.nl/local/geldkoers-callback.html');
  const [ebPem, setEbPem] = useState('');
  const [selectedBank, setSelectedBank] = useState('bunq');
  const [selectedCountry, setSelectedCountry] = useState('NL');
  const [availableBanks, setAvailableBanks] = useState<string[]>(POPULAR_NL_BANKS);
  const [pendingAuthUrl, setPendingAuthUrl] = useState<string | null>(null);
  const [pendingState, setPendingState] = useState<string>('');
  const [manualCallbackUrl, setManualCallbackUrl] = useState('');

  // Bank CSV import state
  const [bankCsvText, setBankCsvText] = useState('');
  const [bankCsvPreview, setBankCsvPreview] = useState<CsvPreview | null>(null);

  // DEGIRO CSV import state
  const [degiroCsvText, setDegiroCsvText] = useState('');
  const [degiroPreview, setDegiroPreview] = useState<DegiroPreview | null>(null);

  // General feedback
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadAll = async () => {
    const [setRes, ebRes] = await Promise.all([
      apiFetch<Settings>('/settings'),
      apiFetch<{ config: EnableBankingConfigStatus; connections: BankConnection[] }>(
        '/integrations/enable-banking/status'
      ),
    ]);
    setSettings(setRes);
    setEbConfig(ebRes.config);
    setConnections(ebRes.connections);
    setEbAppId(ebRes.config.app_id || '');
    setEbRedirectUrl(
      ebRes.config.redirect_url || 'https://jouw-ha-domein.nl/local/geldkoers-callback.html'
    );
  };

  useEffect(() => {
    void loadAll();
  }, []);

  // Listen for automatic Same-Origin callback from /local/geldkoers-callback.html
  useEffect(() => {
    const handleCallbackPayload = async (code: string, state: string) => {
      try {
        setBusy(true);
        const res = await apiFetch<{ accounts_imported: number }>(
          '/integrations/enable-banking/auth/complete',
          {
            method: 'POST',
            body: JSON.stringify({ code_or_url: code, state }),
          }
        );
        setPendingAuthUrl(null);
        setPendingState('');
        setFeedback({
          type: 'ok',
          text: `Bankkoppeling automatisch afgerond! ${res.accounts_imported} rekeningen gekoppeld (strikt alleen-lezen).`,
        });
        await loadAll();
        onDataChanged();
      } catch (err) {
        setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
      } finally {
        setBusy(false);
      }
    };

    let ch: BroadcastChannel | null = null;
    try {
      ch = new BroadcastChannel('geldkoers_oauth');
      ch.onmessage = (ev) => {
        if (ev.data?.type === 'geldkoers_eb_callback' && ev.data.code && ev.data.state) {
          ch?.postMessage({ type: 'geldkoers_eb_ack', state: ev.data.state });
          void handleCallbackPayload(ev.data.code, ev.data.state);
        }
      };
    } catch {
      // BroadcastChannel unsupported
    }
    return () => ch?.close();
  }, []);

  const showOk = (text: string) => setFeedback({ type: 'ok', text });
  const showErr = (err: unknown) =>
    setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });

  const handleSaveEbConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setBusy(true);
      await apiFetch('/integrations/enable-banking/config', {
        method: 'POST',
        body: JSON.stringify({
          app_id: ebAppId,
          redirect_url: ebRedirectUrl,
          private_key_pem: ebPem || undefined,
        }),
      });
      setEbPem('');
      await loadAll();
      showOk('Enable Banking configuratie opgeslagen (private key veilig geïsoleerd met 0600-rechten).');
    } catch (err) {
      showErr(err);
    } finally {
      setBusy(false);
    }
  };

  const handleFetchBanks = async () => {
    try {
      setBusy(true);
      const res = await apiFetch<{ aspsps: Array<{ name: string }> }>(
        `/integrations/enable-banking/aspsps?country=${selectedCountry}`
      );
      if (res.aspsps.length > 0) {
        setAvailableBanks(res.aspsps.map((a) => a.name));
        setSelectedBank(res.aspsps[0].name);
      }
      showOk(`${res.aspsps.length} banken geladen voor ${selectedCountry}.`);
    } catch (err) {
      showErr(err);
    } finally {
      setBusy(false);
    }
  };

  const handleStartBankAuth = async () => {
    try {
      setBusy(true);
      const res = await apiFetch<{ url: string; state: string }>(
        '/integrations/enable-banking/auth/start',
        {
          method: 'POST',
          body: JSON.stringify({
            aspsp_name: selectedBank,
            aspsp_country: selectedCountry,
            redirect_url: ebRedirectUrl,
            valid_days: 90,
          }),
        }
      );
      setPendingAuthUrl(res.url);
      setPendingState(res.state);
      window.open(res.url, '_blank', 'noopener');
      showOk(
        `Alleen-lezen goedkeuring voor ${selectedBank} geopend. Rond goedkeuring af in je bank-app.`
      );
    } catch (err) {
      showErr(err);
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteManualAuth = async () => {
    if (!manualCallbackUrl.trim()) return;
    try {
      setBusy(true);
      const res = await apiFetch<{ accounts_imported: number }>(
        '/integrations/enable-banking/auth/complete',
        {
          method: 'POST',
          body: JSON.stringify({ code_or_url: manualCallbackUrl, state: pendingState || undefined }),
        }
      );
      setManualCallbackUrl('');
      setPendingAuthUrl(null);
      await loadAll();
      onDataChanged();
      showOk(`Bank gekoppeld! ${res.accounts_imported} rekeningen toegevoegd.`);
    } catch (err) {
      showErr(err);
    } finally {
      setBusy(false);
    }
  };

  const handleSyncConnection = async (connectionId?: number) => {
    try {
      setBusy(true);
      const res = await apiFetch<Record<string, unknown>>('/integrations/enable-banking/sync', {
        method: 'POST',
        body: JSON.stringify(connectionId ? { connection_id: connectionId } : {}),
      });
      await loadAll();
      onDataChanged();
      showOk(`Synchronisatie voltooid: ${JSON.stringify(res)}`);
    } catch (err) {
      showErr(err);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteConnection = async (id: number) => {
    await apiFetch(`/integrations/enable-banking/connections/${id}`, { method: 'DELETE' });
    await loadAll();
    onDataChanged();
  };

  const handleBankCsvFile = async (file: File) => {
    const text = await file.text();
    setBankCsvText(text);
    try {
      const prev = await apiFetch<CsvPreview>('/import/bank-csv/preview', {
        method: 'POST',
        body: JSON.stringify({ csv_text: text }),
      });
      setBankCsvPreview(prev);
      setFeedback(null);
    } catch (err) {
      setBankCsvPreview(null);
      showErr(err);
    }
  };

  const handleCommitBankCsv = async () => {
    try {
      setBusy(true);
      const res = await apiFetch<{ imported: number; skipped_duplicates: number }>(
        '/import/bank-csv/commit',
        { method: 'POST', body: JSON.stringify({ csv_text: bankCsvText }) }
      );
      setBankCsvText('');
      setBankCsvPreview(null);
      onDataChanged();
      showOk(
        `CSV geïmporteerd: ${res.imported} nieuwe transacties toegevoegd (${res.skipped_duplicates} duplicaten overgeslagen).`
      );
    } catch (err) {
      showErr(err);
    } finally {
      setBusy(false);
    }
  };

  const handleDegiroFile = async (file: File) => {
    const text = await file.text();
    setDegiroCsvText(text);
    try {
      const prev = await apiFetch<DegiroPreview>('/import/degiro-csv/preview', {
        method: 'POST',
        body: JSON.stringify({ csv_text: text }),
      });
      setDegiroPreview(prev);
      setFeedback(null);
    } catch (err) {
      setDegiroPreview(null);
      showErr(err);
    }
  };

  const handleCommitDegiro = async () => {
    try {
      setBusy(true);
      const res = await apiFetch<{ total_value_cents: number; holdings_count: number }>(
        '/import/degiro-csv/commit',
        { method: 'POST', body: JSON.stringify({ csv_text: degiroCsvText }) }
      );
      setDegiroCsvText('');
      setDegiroPreview(null);
      onDataChanged();
      showOk(
        `DEGIRO portefeuille bijgewerkt: ${res.holdings_count} posities, totale waarde ${formatEur(res.total_value_cents)}.`
      );
    } catch (err) {
      showErr(err);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    try {
      setBusy(true);
      await apiFetch('/settings', { method: 'PUT', body: JSON.stringify(settings) });
      onDataChanged();
      showOk('Maandcyclus en Home Assistant stuurinstellingen opgeslagen.');
    } catch (err) {
      showErr(err);
    } finally {
      setBusy(false);
    }
  };

  const handleTestHaNotification = async () => {
    try {
      setBusy(true);
      const res = await apiFetch<{ channel: string; simulated: boolean }>('/ha/test-notification', {
        method: 'POST',
        body: JSON.stringify({ notify_target: settings?.notify_target }),
      });
      showOk(
        res.simulated
          ? `Testmelding gesimuleerd (draait buiten Home Assistant Supervisor). Kanaal: ${res.channel}`
          : `Testmelding verzonden naar Home Assistant (${res.channel})!`
      );
    } catch (err) {
      showErr(err);
    } finally {
      setBusy(false);
    }
  };

  const handlePublishSensors = async () => {
    try {
      setBusy(true);
      const res = await apiFetch<{ published: number; simulated: boolean }>('/ha/publish-sensors', {
        method: 'POST',
      });
      showOk(
        res.simulated
          ? `${res.published} HA-sensoren voorbereid (simulatiemodus buiten Home Assistant).`
          : `${res.published} sensoren succesvol bijgewerkt in Home Assistant!`
      );
    } catch (err) {
      showErr(err);
    } finally {
      setBusy(false);
    }
  };

  const handleLoadDemo = async () => {
    setBusy(true);
    await apiFetch('/demo/load', { method: 'POST' });
    setBusy(false);
    onDataChanged();
    showOk('Realistische Nederlandse demo-data geladen (bunq, ING, DEGIRO, mijnFlorius, doelen).');
  };

  const handleClearDemo = async () => {
    setBusy(true);
    await apiFetch('/demo/clear', { method: 'POST' });
    setBusy(false);
    onDataChanged();
    showOk('Alle financiële gegevens gewist (koppelingen en instellingen blijven behouden).');
  };

  if (!settings) return <div className="text-sm text-slate-500">Instellingen laden...</div>;

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`rounded-2xl border px-4 py-3 text-sm ${
            feedback.type === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* 1. Enable Banking (Multi-Bank Strictly Read-Only) */}
      <section className="card space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-emerald-500" />
            <div>
              <h3 className="text-base font-bold">Enable Banking — Strikt Alleen-Lezen Bankkoppeling (PSD2)</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Koppel bunq én andere Nederlandse/EU-banken (ING, Rabobank, ABN AMRO, ASN, SNS, Triodos) zonder enige betaalbevoegdheid.
              </p>
            </div>
          </div>
          {ebConfig?.configured && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" /> Geconfigureerd ({ebConfig.key_fingerprint})
            </span>
          )}
        </div>

        <form onSubmit={handleSaveEbConfig} className="grid gap-3 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Enable Banking Application ID</label>
            <input
              className="input"
              placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
              value={ebAppId}
              onChange={(e) => setEbAppId(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Redirect URL (HTTPS)</label>
            <input
              className="input"
              value={ebRedirectUrl}
              onChange={(e) => setEbRedirectUrl(e.target.value)}
            />
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-500">
              RSA Private Key (.pem) {ebConfig?.has_private_key ? '(al opgeslagen — alleen uploaden om te vervangen)' : ''}
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="file"
                accept=".pem,.key"
                className="text-xs text-slate-500"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) setEbPem(await f.text());
                }}
              />
              <button type="submit" disabled={busy} className="btn-primary !py-1.5 text-xs">
                <KeyRound className="h-3.5 w-3.5" /> Configuratie opslaan
              </button>
            </div>
          </div>
        </form>

        {/* Connect a bank */}
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="mb-2 text-xs font-semibold">Nieuwe bank koppelen (multi-bank)</div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="input !w-24 text-xs"
              value={selectedCountry}
              onChange={(e) => setSelectedCountry(e.target.value)}
            >
              <option value="NL">NL</option>
              <option value="BE">BE</option>
              <option value="DE">DE</option>
            </select>
            <select
              className="input !w-56 text-xs"
              value={selectedBank}
              onChange={(e) => setSelectedBank(e.target.value)}
            >
              {availableBanks.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
            {ebConfig?.configured && (
              <button type="button" onClick={() => void handleFetchBanks()} className="btn-secondary !py-2 text-xs">
                Bankenlijst verversen
              </button>
            )}
            <button
              type="button"
              disabled={!ebConfig?.configured || busy}
              onClick={() => void handleStartBankAuth()}
              className="btn-primary !py-2 text-xs"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Koppel {selectedBank} (alleen-lezen)
            </button>
          </div>

          {pendingAuthUrl && (
            <div className="mt-3 space-y-2 border-t border-slate-200 pt-3 text-xs dark:border-slate-800">
              <p className="text-slate-600 dark:text-slate-400">
                Met <code>/config/www/geldkoers-callback.html</code> wordt de koppeling automatisch afgerond zodra je in de bank-app goedkeurt. Werkt dat niet? Plak dan hieronder de volledige geredirecte URL (met <code>?code=...</code>):
              </p>
              <div className="flex gap-2">
                <input
                  className="input text-xs"
                  placeholder="https://jouw-ha-domein.nl/local/geldkoers-callback.html?code=...&state=..."
                  value={manualCallbackUrl}
                  onChange={(e) => setManualCallbackUrl(e.target.value)}
                />
                <button type="button" onClick={() => void handleCompleteManualAuth()} className="btn-primary !py-1.5 text-xs">
                  Afronden
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Active connections */}
        {connections.length > 0 && (
          <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {connections.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                <div>
                  <div className="font-semibold text-sm">
                    {c.aspsp_name} ({c.aspsp_country})
                  </div>
                  <div className="text-slate-500">
                    {c.account_count ?? 0} rekeningen • Geldig t/m {formatDateNl(c.valid_until)} (
                    <span className={c.days_remaining <= 14 ? 'font-semibold text-amber-500' : ''}>
                      nog {c.days_remaining} dagen
                    </span>
                    )
                  </div>
                  {c.last_error && <div className="mt-1 text-rose-500">Laatste fout: {c.last_error}</div>}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSyncConnection(c.id)}
                    className="btn-secondary !py-1 text-xs"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Sync
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteConnection(c.id)}
                    className="text-slate-400 hover:text-rose-500"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 2. CSV Importers: bunq/Bank & DEGIRO */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card space-y-3">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-sky-500" />
            <div>
              <h3 className="text-base font-bold">bunq & Bank CSV Importer</h3>
              <p className="text-xs text-slate-500">
                Automatische formaatherkenning (bunq, ING, e.a.) en deduplicatie.
              </p>
            </div>
          </div>

          <input
            type="file"
            accept=".csv,text/csv"
            className="block w-full text-xs text-slate-500 file:mr-3 file:rounded-xl file:border-0 file:bg-sky-500/15 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-sky-600 dark:file:text-sky-400"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleBankCsvFile(f);
            }}
          />

          {bankCsvPreview && (
            <div className="rounded-xl bg-slate-50 p-3 text-xs dark:bg-slate-950">
              <div>
                Formaat: <strong>{bankCsvPreview.format_detected === 'bunq' ? 'bunq CSV' : 'Generieke bank-CSV'}</strong>
              </div>
              <div className="mt-1">
                Totaal: {bankCsvPreview.total_rows} rijen •{' '}
                <strong className="text-emerald-500">{bankCsvPreview.new_rows} nieuw</strong> •{' '}
                {bankCsvPreview.duplicate_rows} al aanwezig
              </div>
              <button
                type="button"
                disabled={busy || bankCsvPreview.new_rows === 0}
                onClick={() => void handleCommitBankCsv()}
                className="btn-primary mt-3 !py-1.5 text-xs"
              >
                Importeer {bankCsvPreview.new_rows} transacties
              </button>
            </div>
          )}
        </section>

        <section className="card space-y-3">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-emerald-500" />
            <div>
              <h3 className="text-base font-bold">DEGIRO Portfolio.csv Importer</h3>
              <p className="text-xs text-slate-500">
                Exporteer in DEGIRO → Portefeuille → CSV (NL/EN). Zonder wachtwoord of 2FA.
              </p>
            </div>
          </div>

          <input
            type="file"
            accept=".csv,text/csv"
            className="block w-full text-xs text-slate-500 file:mr-3 file:rounded-xl file:border-0 file:bg-emerald-500/15 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-emerald-600 dark:file:text-emerald-400"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleDegiroFile(f);
            }}
          />

          {degiroPreview && (
            <div className="rounded-xl bg-slate-50 p-3 text-xs dark:bg-slate-950">
              <div>
                Posities: <strong>{degiroPreview.positions_count}</strong> • Belegd:{' '}
                <strong>{formatEur(degiroPreview.invested_value_cents)}</strong> • Cash:{' '}
                <strong>{formatEur(degiroPreview.cash_value_cents)}</strong>
              </div>
              <div className="mt-1 text-sm font-bold text-emerald-500">
                Totale waarde: {formatEur(degiroPreview.total_value_cents)}
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCommitDegiro()}
                className="btn-primary mt-3 !py-1.5 text-xs"
              >
                DEGIRO portefeuille bijwerken
              </button>
            </div>
          )}
        </section>
      </div>

      {/* 3. Monthly Cycle & Home Assistant Integration */}
      <form onSubmit={handleSaveSettings} className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bell className="h-5 w-5 text-amber-500" />
            <div>
              <h3 className="text-base font-bold">Maandcyclus & Home Assistant Sturing</h3>
              <p className="text-xs text-slate-500">
                Status Home Assistant API:{' '}
                <strong className={haConnected ? 'text-emerald-500' : 'text-amber-500'}>
                  {haConnected ? 'Verbonden (SUPERVISOR_TOKEN actief)' : 'Lokaal / buiten HA Supervisor'}
                </strong>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void handlePublishSensors()} className="btn-secondary !py-1.5 text-xs">
              Sensoren nu bijwerken
            </button>
            <button type="button" onClick={() => void handleTestHaNotification()} className="btn-secondary !py-1.5 text-xs">
              Testmelding sturen
            </button>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Startdag financiële maand (1–28)</label>
            <input
              type="number"
              min={1}
              max={28}
              className="input"
              value={settings.month_start_day}
              onChange={(e) => setSettings({ ...settings, month_start_day: Number(e.target.value) })}
            />
            <p className="mt-1 text-[11px] text-slate-400">Bijv. 1 (kalendermaand) of 25 (salarisdag).</p>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Minimale bufferdrempel (€)</label>
            <input
              className="input"
              defaultValue={(settings.min_buffer_cents / 100).toFixed(0)}
              onBlur={(e) =>
                setSettings({ ...settings, min_buffer_cents: parseAmountToCents(e.target.value) })
              }
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Waarschuwing maandtempo (% boven schema)</label>
            <input
              type="number"
              min={0}
              max={100}
              className="input"
              value={settings.pace_warn_threshold_pct}
              onChange={(e) => setSettings({ ...settings, pace_warn_threshold_pct: Number(e.target.value) })}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Home Assistant notificatiedoel</label>
            <input
              className="input"
              placeholder="notify.mobile_app_telefoon of persistent_notification"
              value={settings.notify_target}
              onChange={(e) => setSettings({ ...settings, notify_target: e.target.value })}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Uur maandoverzicht-melding (0–23)</label>
            <input
              type="number"
              min={0}
              max={23}
              className="input"
              value={settings.monthly_summary_hour}
              onChange={(e) => setSettings({ ...settings, monthly_summary_hour: Number(e.target.value) })}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Sync-interval banken (uren)</label>
            <input
              type="number"
              min={1}
              max={24}
              className="input"
              value={settings.sync_interval_hours}
              onChange={(e) => setSettings({ ...settings, sync_interval_hours: Number(e.target.value) })}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Belastingtarief bonussen/RSU (%)</label>
            <input
              type="number"
              step="0.1"
              min={0}
              max={80}
              className="input"
              value={settings.default_bonus_tax_pct}
              onChange={(e) =>
                setSettings({ ...settings, default_bonus_tax_pct: Number(e.target.value) })
              }
            />
            <p className="mt-1 text-[11px] text-slate-400">Standaard NL bijzonder tarief: 49,5%</p>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Wisselkoers USD → EUR</label>
            <input
              type="number"
              step="0.01"
              min={0.1}
              max={5}
              className="input"
              value={settings.usd_eur_rate}
              onChange={(e) => setSettings({ ...settings, usd_eur_rate: Number(e.target.value) })}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Wisselkoers GBP → EUR</label>
            <input
              type="number"
              step="0.01"
              min={0.1}
              max={5}
              className="input"
              value={settings.gbp_eur_rate}
              onChange={(e) => setSettings({ ...settings, gbp_eur_rate: Number(e.target.value) })}
            />
          </div>
        </div>

        <button type="submit" disabled={busy} className="btn-primary">
          Instellingen opslaan
        </button>
      </form>

      {/* 4. Demo Data */}
      <section className="card flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <DbIcon className="h-5 w-5 text-indigo-500" />
          <div>
            <h3 className="text-base font-bold">Demo-data & Database</h3>
            <p className="text-xs text-slate-500">
              {isDemoLoaded
                ? 'Nederlandse demo-data is momenteel geladen (bunq, ING, DEGIRO, mijnFlorius).'
                : 'Laad realistische Nederlandse voorbeelddata om alle grafieken en sturing direct te verkennen.'}
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={() => void handleLoadDemo()} className="btn-secondary">
            Laad demo-data
          </button>
          <button type="button" disabled={busy} onClick={() => void handleClearDemo()} className="btn-danger">
            Wis alle data
          </button>
        </div>
      </section>
    </div>
  );
}
