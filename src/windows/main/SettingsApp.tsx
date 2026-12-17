import { Cpu, Monitor, Moon, MousePointerClick, Settings2, Sun } from 'lucide-react'
import type { FC } from 'react'
import { useState } from 'react'
import AppLogo from '@/assets/logo.png'
import { useConfig } from '@/hooks/useConfig'
import { createTranslator } from '@/i18n'
import { GeneralSettings } from './GeneralSettings'
import { ProviderSettings } from './ProviderSettings'
import { SelectionAssistantSettings } from './SelectionAssistantSettings'

type NavTab = 'selection' | 'providers' | 'general'

export const SettingsApp: FC = () => {
  const { config, loading, updateConfig } = useConfig()
  const [activeTab, setActiveTab] = useState<NavTab>('selection')

  if (loading || !config) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-canvas text-xs text-muted-foreground">
        Loading...
      </div>
    )
  }

  const t = createTranslator(config.general.language)

  const navItems: Array<{ id: NavTab; label: string; icon: typeof MousePointerClick }> = [
    { id: 'selection', label: t('nav.selection'), icon: MousePointerClick },
    { id: 'providers', label: t('nav.providers'), icon: Cpu },
    { id: 'general', label: t('nav.general'), icon: Settings2 },
  ]

  const cycleTheme = () => {
    const order: Array<'system' | 'light' | 'dark'> = ['system', 'light', 'dark']
    const next = order[(order.indexOf(config.general.theme) + 1) % order.length]
    void updateConfig((prev) => ({
      ...prev,
      general: { ...prev.general, theme: next },
    }))
  }

  const ThemeIcon =
    config.general.theme === 'dark' ? Moon : config.general.theme === 'light' ? Sun : Monitor

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-canvas text-foreground">
      {/* Sidebar */}
      <aside className="flex w-56 shrink-0 flex-col border-r border-border bg-sidebar select-none">
        <div className="flex items-center gap-3 border-b border-border/80 px-4 py-4">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-card p-0.5 shadow-xs ring-1 ring-border">
            <img src={AppLogo} alt="" className="size-full rounded-lg object-cover" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold text-sidebar-foreground">
              Cherry Selection
            </div>
            <button
              type="button"
              onClick={() =>
                void updateConfig((prev) => ({
                  ...prev,
                  selection: { ...prev.selection, enabled: !prev.selection.enabled },
                }))
              }
              className="mt-0.5 inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
            >
              <span
                className={`size-1.5 rounded-full ${
                  config.selection.enabled
                    ? 'bg-primary shadow-[0_0_6px_var(--cs-primary)]'
                    : 'bg-muted-foreground/40'
                }`}
              />
              <span>
                {config.selection.enabled ? t('app.statusActive') : t('app.statusPaused')}
              </span>
            </button>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const Icon = item.icon
            const active = activeTab === item.id
            return (
              <button
                type="button"
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[13px] font-medium transition-all ${
                  active
                    ? 'border border-border/80 bg-card text-foreground shadow-xs'
                    : 'border border-transparent text-sidebar-foreground/75 hover:bg-accent hover:text-foreground'
                }`}
              >
                <Icon size={16} className={active ? 'text-primary' : 'text-muted-foreground'} />
                <span>{item.label}</span>
              </button>
            )
          })}
        </nav>

        <div className="flex items-center justify-between border-t border-border/80 px-4 py-3 text-[11px] text-muted-foreground">
          <span className="font-medium">v0.3.0</span>
          <button
            type="button"
            onClick={cycleTheme}
            title={t(`general.theme.${config.general.theme}`)}
            className="flex size-7 cursor-pointer items-center justify-center rounded-lg border border-transparent text-muted-foreground transition-colors hover:border-border hover:bg-card hover:text-foreground"
          >
            <ThemeIcon size={14} />
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-7 py-6">
        {activeTab === 'selection' && (
          <SelectionAssistantSettings config={config} onUpdate={updateConfig} t={t} />
        )}
        {activeTab === 'providers' && (
          <ProviderSettings config={config} onUpdate={updateConfig} t={t} />
        )}
        {activeTab === 'general' && (
          <GeneralSettings config={config} onUpdate={updateConfig} t={t} />
        )}
      </main>
    </div>
  )
}
