import React from 'react';
import {
  ArrowLeftRight,
  CalendarClock,
  Eye,
  EyeOff,
  Landmark,
  LayoutDashboard,
  Moon,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sun,
  Target,
} from 'lucide-react';

export type NavTab = 'overzicht' | 'rekeningen' | 'transacties' | 'planning' | 'doelen' | 'instellingen';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overzicht', label: 'Overzicht', icon: LayoutDashboard },
  { id: 'rekeningen', label: 'Rekeningen', icon: Landmark },
  { id: 'transacties', label: 'Transacties', icon: ArrowLeftRight },
  { id: 'planning', label: 'Planning', icon: CalendarClock },
  { id: 'doelen', label: 'Doelen', icon: Target },
  { id: 'instellingen', label: 'Instellingen', icon: Settings },
];

interface LayoutProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  privacyMode: boolean;
  onTogglePrivacy: () => void;
  darkMode: boolean;
  onToggleDark: () => void;
  syncing: boolean;
  hasConnections: boolean;
  onSyncNow: () => void;
  children: React.ReactNode;
}

export function Layout({
  activeTab,
  onTabChange,
  privacyMode,
  onTogglePrivacy,
  darkMode,
  onToggleDark,
  syncing,
  hasConnections,
  onSyncNow,
  children,
}: LayoutProps) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="mx-auto flex min-h-screen max-w-[1440px] flex-col md:flex-row">
        {/* Desktop Sidebar */}
        <aside className="hidden w-64 shrink-0 border-r border-slate-200 bg-white/80 p-5 backdrop-blur dark:border-slate-800 dark:bg-slate-900/70 md:flex md:flex-col">
          <div className="mb-8 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-sky-500">
              <LayoutDashboard className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight">GeldKoers</h1>
              <div className="flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>Alleen-lezen PSD2</span>
              </div>
            </div>
          </div>

          <nav className="flex-1 space-y-1.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onTabChange(item.id)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
                    active
                      ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
            <div className="font-semibold text-slate-700 dark:text-slate-300">100% Lokaal & Veilig</div>
            <p className="mt-1 leading-relaxed">
              Geen betaalrechten. Alle gegevens blijven op je eigen Home Assistant.
            </p>
          </div>
        </aside>

        {/* Main column */}
        <div className="flex flex-1 flex-col pb-20 md:pb-0">
          <header className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-200 bg-white/85 px-4 py-3 backdrop-blur dark:border-slate-800 dark:bg-slate-950/85 md:px-8">
            <div className="flex items-center gap-2.5">
              <span className="text-base font-bold md:hidden">GeldKoers</span>
              <span className="hidden text-sm font-semibold text-slate-500 dark:text-slate-400 md:inline">
                {NAV_ITEMS.find((n) => n.id === activeTab)?.label}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {hasConnections && (
                <button
                  type="button"
                  onClick={onSyncNow}
                  disabled={syncing}
                  className="btn-secondary !py-1.5 text-xs"
                  title="Synchroniseer gekoppelde banken"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">{syncing ? 'Bezig...' : 'Sync banken'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={onTogglePrivacy}
                className={`btn-secondary !py-1.5 text-xs ${
                  privacyMode ? '!border-sky-500/60 !text-sky-500' : ''
                }`}
                title="Bedragen verbergen of tonen"
              >
                {privacyMode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">
                  {privacyMode ? 'Privacymodus aan' : 'Verberg bedragen'}
                </span>
              </button>

              <button
                type="button"
                onClick={onToggleDark}
                className="btn-secondary !p-2"
                title={darkMode ? 'Lichte modus' : 'Donkere modus'}
              >
                {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            </div>
          </header>

          <main className="flex-1 p-4 md:p-8">{children}</main>
        </div>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="fixed bottom-0 left-0 right-0 z-30 flex justify-around border-t border-slate-200 bg-white/95 py-2 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95 md:hidden">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              className={`flex flex-col items-center gap-0.5 px-2 py-1 text-[11px] font-medium ${
                active ? 'text-sky-500' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
