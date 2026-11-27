import type Database from 'better-sqlite3';
import { formatEur } from '../../../shared/format.js';
import type { DashboardPayload } from '../../../shared/types.js';
import { getSettings } from '../db/client.js';

export interface HomeAssistantClientOptions {
  supervisorToken?: string;
  baseUrl?: string;
  fetchFn?: typeof fetch;
}

export class HomeAssistantClient {
  private readonly token: string;
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: HomeAssistantClientOptions = {}) {
    this.token = options.supervisorToken ?? process.env.SUPERVISOR_TOKEN ?? '';
    this.baseUrl = options.baseUrl ?? process.env.HA_CORE_API_URL ?? 'http://supervisor/core/api';
    this.fetchFn = options.fetchFn ?? fetch;
  }

  get isAvailable(): boolean {
    return this.token.length > 0;
  }

  private async post(apiPath: string, body: unknown): Promise<boolean> {
    if (!this.isAvailable) return false;

    const res = await this.fetchFn(`${this.baseUrl}${apiPath}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Home Assistant API fout (${res.status}): ${txt.slice(0, 200)}`);
    }
    return true;
  }

  async publishDashboardSensors(dashboard: DashboardPayload): Promise<{ published: number; simulated: boolean }> {
    const avgGoalPct =
      dashboard.goals.length > 0
        ? Math.round(
            (dashboard.goals.reduce((s, g) => s + g.progress_pct, 0) / dashboard.goals.length) * 10
          ) / 10
        : 0;

    const minConsentDays =
      dashboard.connections.length > 0
        ? Math.min(...dashboard.connections.map((c) => c.days_remaining))
        : null;

    const sensors: Array<{ entityId: string; state: string | number; attributes: Record<string, unknown> }> = [
      {
        entityId: 'sensor.geldkoers_netto_vermogen',
        state: Math.round(dashboard.net_worth_cents) / 100,
        attributes: {
          friendly_name: 'GeldKoers Netto Vermogen',
          unit_of_measurement: 'EUR',
          device_class: 'monetary',
          icon: 'mdi:finance',
          bezittingen_eur: Math.round(dashboard.total_assets_cents) / 100,
          schulden_eur: Math.round(dashboard.total_debts_cents) / 100,
          beleggingen_eur: Math.round(dashboard.investments_total_cents) / 100,
          hypotheek_eur: Math.round(dashboard.mortgage_total_cents) / 100,
        },
      },
      {
        entityId: 'sensor.geldkoers_vrij_te_besteden',
        state: Math.round(dashboard.pace.safe_to_spend_remaining_cents) / 100,
        attributes: {
          friendly_name: 'GeldKoers Vrij te Besteden',
          unit_of_measurement: 'EUR',
          device_class: 'monetary',
          icon: 'mdi:wallet-outline',
          per_dag_eur: Math.round(dashboard.pace.safe_per_day_cents) / 100,
          per_week_eur: Math.round(dashboard.pace.safe_per_week_cents) / 100,
          dagen_resterend: dashboard.pace.cycle.remaining_days,
          cyclus_einde: dashboard.pace.cycle.end,
        },
      },
      {
        entityId: 'sensor.geldkoers_maandtempo_status',
        state: dashboard.pace.pace_status,
        attributes: {
          friendly_name: 'GeldKoers Maandtempo',
          icon: 'mdi:speedometer',
          uitgegeven_eur: Math.round(dashboard.pace.actual_variable_spent_cents) / 100,
          verwacht_vandaag_eur: Math.round(dashboard.pace.expected_spent_by_today_cents) / 100,
          budget_eur: Math.round(dashboard.pace.variable_budget_cents) / 100,
          afwijking_pct: dashboard.pace.pace_deviation_pct,
        },
      },
      {
        entityId: 'sensor.geldkoers_spaarquote',
        state: dashboard.pace.savings_rate_pct,
        attributes: {
          friendly_name: 'GeldKoers Spaarquote',
          unit_of_measurement: '%',
          icon: 'mdi:piggy-bank-outline',
        },
      },
      {
        entityId: 'sensor.geldkoers_doelen_voortgang',
        state: avgGoalPct,
        attributes: {
          friendly_name: 'GeldKoers Doelen Voortgang',
          unit_of_measurement: '%',
          icon: 'mdi:flag-checkered',
          doelen: dashboard.goals.map((g) => ({
            naam: g.goal.name,
            voortgang_pct: g.progress_pct,
            op_schema: g.on_track,
          })),
        },
      },
      {
        entityId: 'sensor.geldkoers_consent_dagen_resterend',
        state: minConsentDays ?? 'unknown',
        attributes: {
          friendly_name: 'GeldKoers Bankkoppeling Geldigheid',
          unit_of_measurement: 'd',
          icon: 'mdi:shield-lock-outline',
          koppelingen: dashboard.connections.map((c) => ({
            bank: c.aspsp_name,
            dagen_resterend: c.days_remaining,
            geldig_tot: c.valid_until,
          })),
        },
      },
    ];

    if (!this.isAvailable) {
      return { published: sensors.length, simulated: true };
    }

    for (const s of sensors) {
      await this.post(`/states/${s.entityId}`, {
        state: String(s.state),
        attributes: s.attributes,
      });
    }
    return { published: sensors.length, simulated: false };
  }

  async sendNotification(
    notifyTarget: string,
    title: string,
    message: string
  ): Promise<{ sent: boolean; simulated: boolean; channel: string }> {
    const cleanTarget = (notifyTarget || 'persistent_notification').trim();
    if (!this.isAvailable) {
      return { sent: true, simulated: true, channel: cleanTarget };
    }

    if (cleanTarget === 'persistent_notification' || cleanTarget === 'notify.persistent_notification') {
      await this.post('/services/persistent_notification/create', {
        title,
        message,
        notification_id: `geldkoers_${Date.now()}`,
      });
      return { sent: true, simulated: false, channel: 'persistent_notification' };
    }

    const serviceName = cleanTarget.startsWith('notify.')
      ? cleanTarget.slice('notify.'.length)
      : cleanTarget;

    await this.post(`/services/notify/${encodeURIComponent(serviceName)}`, {
      title,
      message,
      data: {
        tag: 'geldkoers',
        url: '/geldkoers',
      },
    });
    return { sent: true, simulated: false, channel: `notify.${serviceName}` };
  }
}

export async function dispatchSteeringNotifications(
  db: Database.Database,
  ha: HomeAssistantClient,
  dashboard: DashboardPayload,
  options: { forceMonthlySummary?: boolean } = {}
): Promise<{ sent: number }> {
  const settings = getSettings(db);
  const existsStmt = db.prepare(`SELECT 1 FROM notification_log WHERE dedupe_key = ?`);
  const logStmt = db.prepare(
    `INSERT OR IGNORE INTO notification_log (dedupe_key, channel, title, message) VALUES (?, ?, ?, ?)`
  );

  let sent = 0;

  // 1. Monthly steering summary on day 1 of the cycle (at or after configured hour)
  const nowHour = new Date().getHours();
  const isCycleStartDay = dashboard.pace.cycle.elapsed_days === 1 && nowHour >= settings.monthly_summary_hour;
  const monthlyKey = `monthly-summary:${dashboard.pace.cycle.start}`;

  if ((isCycleStartDay || options.forceMonthlySummary) && !existsStmt.get(monthlyKey)) {
    const title = `GeldKoers — Maandoverzicht (${dashboard.pace.cycle.label})`;
    const message = [
      `Vrij te besteden deze maand: ${formatEur(dashboard.pace.safe_to_spend_remaining_cents)} (${formatEur(dashboard.pace.safe_per_day_cents)}/dag).`,
      `Netto vermogen: ${formatEur(dashboard.net_worth_cents)} | Spaarquote: ${dashboard.pace.savings_rate_pct}%.`,
      dashboard.alerts.length > 0 ? `Aandachtspunt: ${dashboard.alerts[0].title}.` : 'Alle doelen en budgetten liggen op koers.',
    ].join('\n');

    const res = await ha.sendNotification(settings.notify_target, title, message);
    logStmt.run(monthlyKey, res.channel, title, message);
    sent += 1;
  }

  // 2. Proactive alerts (pace overspending, buffer dip, consent renewal at 14/7/2 days)
  for (const alert of dashboard.alerts) {
    if (alert.severity === 'info') continue;
    const weekBucket = Math.floor(Date.now() / (7 * 86_400_000));
    const dedupeKey = alert.id.startsWith('consent-')
      ? `${alert.id}:${dashboard.connections.find((c) => `consent-${c.id}` === alert.id)?.days_remaining ?? 0}`
      : `${alert.id}:w${weekBucket}`;

    if (existsStmt.get(dedupeKey)) continue;

    const title = `GeldKoers — ${alert.title}`;
    const res = await ha.sendNotification(settings.notify_target, title, alert.message);
    logStmt.run(dedupeKey, res.channel, title, alert.message);
    sent += 1;
  }

  return { sent };
}
