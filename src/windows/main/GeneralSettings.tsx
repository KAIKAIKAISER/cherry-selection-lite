import { invoke } from '@tauri-apps/api/core'
import { openUrl } from '@tauri-apps/plugin-opener'
import { AppWindow, ExternalLink, Globe2, Network, Palette, Power, RefreshCw } from 'lucide-react'
import type { FC } from 'react'
import { useCallback, useEffect, useState } from 'react'
import AppLogo from '@/assets/logo.png'
import { Switch } from '@/components/Switch'
import type { TranslationKey } from '@/i18n'
import type { AppConfig } from '@/types/config'

interface Props {
  config: AppConfig
  onUpdate: (updater: (prev: AppConfig) => AppConfig) => void
  t: (k: TranslationKey) => string
}

export const GeneralSettings: FC<Props> = ({ config, onUpdate, t }) => {
  const { general } = config
  const [systemProxy, setSystemProxy] = useState<string | null>(null)
  const [refreshingProxy, setRefreshingProxy] = useState(false)

  const refreshSystemProxy = useCallback(async () => {
    setRefreshingProxy(true)
    try {
      const detected = await invoke<string | null>('get_detected_system_proxy')
      setSystemProxy(detected)
    } finally {
      setRefreshingProxy(false)
    }
  }, [])

  useEffect(() => {
    void refreshSystemProxy()
  }, [refreshSystemProxy])

  const patchGeneral = (patch: Partial<AppConfig['general']>) => {
    onUpdate((prev) => ({
      ...prev,
      general: { ...prev.general, ...patch },
    }))
  }

  return (
    <div className="mx-auto flex max-w-[800px] flex-col gap-5 pb-10">
      <div>
        <h1 className="text-[22px] leading-tight font-semibold tracking-tight text-foreground">
          {t('general.title')}
        </h1>
        <p className="mt-1 text-xs text-muted-foreground">{t('general.desc')}</p>
      </div>

      <div className="divide-y divide-border rounded-[10px] border border-border bg-card">
        <div className="flex h-[48px] items-center justify-between px-4">
          <span className="flex items-center gap-2.5 text-sm font-medium text-foreground">
            <Palette size={16} strokeWidth={1.75} className="text-muted-foreground" />
            <span>{t('general.theme')}</span>
          </span>
          <div className="flex h-[34px] items-center gap-0.5 rounded-[8px] bg-muted p-0.5">
            {(
              [
                ['system', t('general.theme.system')],
                ['light', t('general.theme.light')],
                ['dark', t('general.theme.dark')],
              ] as const
            ).map(([val, label]) => (
              <button
                type="button"
                key={val}
                onClick={() => patchGeneral({ theme: val })}
                className={`h-full cursor-pointer rounded-[6px] px-3 text-sm transition-colors ${
                  general.theme === val
                    ? 'bg-card font-medium text-foreground shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex h-[48px] items-center justify-between px-4">
          <span className="flex items-center gap-2.5 text-sm font-medium text-foreground">
            <Globe2 size={16} strokeWidth={1.75} className="text-muted-foreground" />
            <span>{t('general.language')}</span>
          </span>
          <select
            value={general.language}
            onChange={(e) => patchGeneral({ language: e.target.value as 'zh-CN' | 'en-US' })}
            className="h-[34px] cursor-pointer rounded-[8px] border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary"
          >
            <option value="zh-CN">简体中文</option>
            <option value="en-US">English</option>
          </select>
        </div>

        <div className="flex h-[48px] items-center justify-between px-4">
          <span className="flex items-center gap-2.5 text-sm font-medium text-foreground">
            <Power size={16} strokeWidth={1.75} className="text-muted-foreground" />
            <span>{t('general.autostart')}</span>
          </span>
          <Switch checked={general.autostart} onChange={(autostart) => patchGeneral({ autostart })} />
        </div>

        <div className="flex h-[48px] items-center justify-between px-4">
          <span className="flex items-center gap-2.5 text-sm font-medium text-foreground">
            <AppWindow size={16} strokeWidth={1.75} className="text-muted-foreground" />
            <span>{t('general.startMinimized')}</span>
          </span>
          <Switch
            checked={general.startMinimized}
            onChange={(startMinimized) => patchGeneral({ startMinimized })}
          />
        </div>

        <div className="flex flex-col gap-2.5 px-4 py-3.5">
          <span className="flex items-center gap-2.5 text-sm font-medium text-foreground">
            <Network size={16} strokeWidth={1.75} className="text-muted-foreground" />
            <span>{t('general.proxy')}</span>
          </span>
          <input
            type="text"
            value={general.proxyUrl}
            onChange={(e) => patchGeneral({ proxyUrl: e.target.value })}
            placeholder={t('general.proxyPlaceholder')}
            className="h-[34px] w-full rounded-[8px] border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary"
          />
          {!general.proxyUrl.trim() && (
            <div className="inline-flex items-center gap-2 text-xs text-muted-foreground">
              <span
                className={`size-2 rounded-full ${
                  systemProxy ? 'bg-primary' : 'bg-muted-foreground/40'
                }`}
              />
              <span>
                {systemProxy ? `${t('general.proxyDetected')}${systemProxy}` : t('general.proxyNone')}
              </span>
              <button
                type="button"
                disabled={refreshingProxy}
                onClick={() => void refreshSystemProxy()}
                title={t('general.proxyRefresh')}
                aria-label={t('general.proxyRefresh')}
                className="inline-flex size-5 cursor-pointer items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
              >
                <RefreshCw size={12} strokeWidth={1.75} className={refreshingProxy ? 'animate-spin' : ''} />
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-4 rounded-[10px] border border-border bg-card p-4">
        <div className="flex items-center gap-3.5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-[10px] bg-muted/40 p-1.5 ring-1 ring-border">
            <img src={AppLogo} alt="" className="size-full object-contain" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-foreground">{t('general.about')}</span>
              <span className="rounded-full bg-primary/12 px-2 py-0.5 text-xs font-medium text-primary dark:bg-primary/20 dark:text-emerald-400">
                v0.11.0
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{t('general.aboutDesc')}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void openUrl('https://github.com/KAIKAIKAISER/cherry-selection-lite')}
          className="inline-flex h-[34px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px] border border-border bg-secondary px-3 text-sm font-medium text-secondary-foreground transition-colors hover:bg-secondary-hover"
        >
          <span>GitHub</span>
          <ExternalLink size={14} strokeWidth={1.75} />
        </button>
      </div>
    </div>
  )
}
