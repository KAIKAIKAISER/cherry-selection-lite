import { invoke } from '@tauri-apps/api/core'
import type { FC } from 'react'
import { useEffect, useState } from 'react'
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

  useEffect(() => {
    void invoke<string | null>('get_detected_system_proxy').then(setSystemProxy)
  }, [])

  const patchGeneral = (patch: Partial<AppConfig['general']>) => {
    onUpdate((prev) => ({
      ...prev,
      general: { ...prev.general, ...patch },
    }))
  }

  return (
    <div className="mx-auto flex max-w-[780px] flex-col gap-5 pb-10">
      <div>
        <h1 className="text-lg font-semibold text-foreground">{t('general.title')}</h1>
        <p className="mt-1 text-xs text-muted-foreground">{t('general.desc')}</p>
      </div>

      <div className="divide-y divide-border rounded-xl border border-border bg-card">
        <div className="flex items-center justify-between px-4 py-3.5">
          <span className="text-sm font-medium text-foreground">{t('general.theme')}</span>
          <div className="flex gap-1 rounded-lg bg-muted p-1">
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
                className={`cursor-pointer rounded-md px-2.5 py-1 text-xs transition-colors ${
                  general.theme === val
                    ? 'bg-card font-medium text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between px-4 py-3.5">
          <span className="text-sm font-medium text-foreground">{t('general.language')}</span>
          <select
            value={general.language}
            onChange={(e) => patchGeneral({ language: e.target.value as 'zh-CN' | 'en-US' })}
            className="cursor-pointer rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-primary"
          >
            <option value="zh-CN">简体中文</option>
            <option value="en-US">English</option>
          </select>
        </div>

        <div className="flex items-center justify-between px-4 py-3.5">
          <div>
            <div className="text-sm font-medium text-foreground">{t('general.autostart')}</div>
            <div className="text-xs text-muted-foreground">{t('general.autostartDesc')}</div>
          </div>
          <Switch checked={general.autostart} onChange={(autostart) => patchGeneral({ autostart })} />
        </div>

        <div className="flex items-center justify-between px-4 py-3.5">
          <div>
            <div className="text-sm font-medium text-foreground">{t('general.startMinimized')}</div>
            <div className="text-xs text-muted-foreground">{t('general.startMinimizedDesc')}</div>
          </div>
          <Switch
            checked={general.startMinimized}
            onChange={(startMinimized) => patchGeneral({ startMinimized })}
          />
        </div>

        <div className="flex flex-col gap-2 px-4 py-3.5">
          <span className="text-sm font-medium text-foreground">{t('general.proxy')}</span>
          <input
            type="text"
            value={general.proxyUrl}
            onChange={(e) => patchGeneral({ proxyUrl: e.target.value })}
            placeholder={t('general.proxyPlaceholder')}
            className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs text-foreground outline-none focus:border-primary"
          />
          {!general.proxyUrl.trim() && (
            <div className="text-[11px] text-muted-foreground">
              {systemProxy ? `${t('general.proxyDetected')}${systemProxy}` : t('general.proxyNone')}
            </div>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-border bg-muted/30 p-4">
        <div className="text-sm font-medium text-foreground">{t('general.about')}</div>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t('general.aboutDesc')}</p>
        <div className="mt-2 text-[11px] text-muted-foreground">v0.2.0 · Rust + Tauri v2</div>
      </div>
    </div>
  )
}
