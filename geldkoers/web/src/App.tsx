import React, { useCallback, useEffect, useState } from 'react';
import type { DashboardPayload } from '../../shared/types';
import { apiFetch } from './api/client';
import { Layout, type NavTab } from './components/Layout';
import { AccountsPage } from './pages/AccountsPage';
import { DashboardPage } from './pages/DashboardPage';
import { GoalsPage } from './pages/GoalsPage';
import { PlanningPage } from './pages/PlanningPage';
import { SettingsPage } from './pages/SettingsPage';
import { TransactionsPage } from './pages/TransactionsPage';

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overzicht');
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [privacyMode, setPrivacyMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('geldkoers_privacy') === '1';
    } catch {
      return false;
    }
  });
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('geldkoers_theme') !== 'light';
    } catch {
      return true;
    }
  });
  const [syncing, setSyncing] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem('geldkoers_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [darkMode]);

  const togglePrivacy = () => {
    setPrivacyMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('geldkoers_privacy', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const loadDashboard = useCallback(async () => {
    try {
      const res = await apiFetch<DashboardPayload>('/dashboard');
      setDashboard(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const handleSyncNow = async () => {
    try {
      setSyncing(true);
      await apiFetch('/integrations/enable-banking/sync', { method: 'POST', body: '{}' });
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncing(false);
    }
  };

  const handleLoadDemo = async () => {
    try {
      setLoadingDemo(true);
      await apiFetch('/demo/load', { method: 'POST' });
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingDemo(false);
    }
  };

  return (
    <Layout
      activeTab={activeTab}
      onTabChange={setActiveTab}
      privacyMode={privacyMode}
      onTogglePrivacy={togglePrivacy}
      darkMode={darkMode}
      onToggleDark={() => setDarkMode((d) => !d)}
      syncing={syncing}
      hasConnections={(dashboard?.connections.length ?? 0) > 0}
      onSyncNow={() => void handleSyncNow()}
    >
      {error && (
        <div className="mb-4 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-600 dark:text-rose-300">
          Fout bij laden: {error}
        </div>
      )}

      {!dashboard ? (
        <div className="py-12 text-center text-sm text-slate-500">GeldKoers wordt geladen...</div>
      ) : (
        <>
          {activeTab === 'overzicht' && (
            <DashboardPage
              data={dashboard}
              privacyMode={privacyMode}
              onNavigate={setActiveTab}
              onLoadDemo={handleLoadDemo}
              loadingDemo={loadingDemo}
            />
          )}
          {activeTab === 'rekeningen' && (
            <AccountsPage
              privacyMode={privacyMode}
              onDataChanged={() => void loadDashboard()}
              onNavigate={setActiveTab}
            />
          )}
          {activeTab === 'transacties' && (
            <TransactionsPage
              privacyMode={privacyMode}
              onDataChanged={() => void loadDashboard()}
            />
          )}
          {activeTab === 'planning' && (
            <PlanningPage
              dashboard={dashboard}
              privacyMode={privacyMode}
              onDataChanged={() => void loadDashboard()}
            />
          )}
          {activeTab === 'doelen' && (
            <GoalsPage
              dashboard={dashboard}
              privacyMode={privacyMode}
              onDataChanged={() => void loadDashboard()}
            />
          )}
          {activeTab === 'instellingen' && (
            <SettingsPage
              onDataChanged={() => void loadDashboard()}
              haConnected={dashboard.ha_connected}
              isDemoLoaded={dashboard.is_demo_loaded}
            />
          )}
        </>
      )}
    </Layout>
  );
}
