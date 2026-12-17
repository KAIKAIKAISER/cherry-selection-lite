import { Cpu, MousePointerClick, Settings2 } from 'lucide-react'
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
      <div className="flex h-screen w-screen items-center justify-center bg-background text-xs text-muted-foreground">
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

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background text-foreground">
      {/* Sidebar */}
      <aside className="flex w-52 shrink-0 flex-col border-r border-border bg-sidebar select-none">
        <div className="flex items-center gap-2.5 border-b border-border px-4 py-3.5">
          <img src={AppLogo} alt="" className="size-7 rounded-full object-cover" />
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-sidebar-foreground">Cherry Selection</div>
            <div className="truncate text-[10px] text-muted-foreground">{t('app.subtitle')}</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-2.5">
          {navItems.map((item) => {
            const Icon = item.icon
            const active = activeTab === item.id
            return (
              <button
                type="button"
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors ${
                  active
                    ? 'bg-primary/12 text-primary'
                    : 'text-sidebar-foreground/80 hover:bg-accent hover:text-foreground'
                }`}
              >
                <Icon size={15} />
                <span>{item.label}</span>
              </button>
            )
          })}
        </nav>

        <div className="border-t border-border px-4 py-2.5 text-[11px] text-muted-foreground">
          Cherry Selection Lite v0.2.1
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-6 py-5">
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
