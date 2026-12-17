import { invoke } from '@tauri-apps/api/core'
import { openUrl } from '@tauri-apps/plugin-opener'
import { ExternalLink, Globe2, Network, Palette, Power } from 'lucide-react'
import type { FC } from 'react'
import { useEffect, useState } from 'react'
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
    <div className="mx-auto flex max-w-[800px] flex-col gap-5 pb-10">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">{t('general.title')}</h1>
        <p className="mt-1 text-xs text-muted-foreground">{t('general.desc')}</p>
      </div>

      <div className="divide-y divide-border rounded-2xl border border-border bg-card shadow-xs">
        <div className="flex items-center justify-between px-4 py-3.5">
          <span className="flex items-center gap-2.5 text-[13.5px] font-medium text-foreground">
            <Palette size={15} className="text-muted-foreground" />
            <span>{t('general.theme')}</span>
          </span>
          <div className="flex gap-1 rounded-xl bg-muted p-1">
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
                className={`cursor-pointer rounded-lg px-3 py-1 text-xs transition-all ${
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
          <span className="flex items-center gap-2.5 text-[13.5px] font-medium text-foreground">
            <Globe2 size={15} className="text-muted-foreground" />
            <span>{t('general.language')}</span>
          </span>
          <select
            value={general.language}
            onChange={(e) => patchGeneral({ language: e.target.value as 'zh-CN' | 'en-US' })}
            className="cursor-pointer rounded-lg border border-input bg-background px-3 py-1.5 text-xs text-foreground outline-none focus:border-primary"
          >
            <option value="zh-CN">简体中文</option>
            <option value="en-US">English</option>
          </select>
        </div>

        <div className="flex items-center justify-between px-4 py-3.5">
          <div className="flex items-start gap-2.5">
            <Power size={15} className="mt-0.5 text-muted-foreground" />
            <div>
              <div className="text-[13.5px] font-medium text-foreground">{t('general.autostart')}</div>
              <div className="mt-0.5 text-xs text-muted-foreground">{t('general.autostartDesc')}</div>
            </div>
          </div>
          <Switch checked={general.autostart} onChange={(autostart) => patchGeneral({ autostart })} />
        </div>

        <div className="flex items-center justify-between px-4 py-3.5">
          <div className="pl-6">
            <div className="text-[13.5px] font-medium text-foreground">{t('general.startMinimized')}</div>
            <div className="mt-0.5 text-xs text-muted-foreground">{t('general.startMinimizedDesc')}</div>
          </div>
          <Switch
            checked={general.startMinimized}
            onChange={(startMinimized) => patchGeneral({ startMinimized })}
          />
        </div>

        <div className="flex flex-col gap-2.5 px-4 py-4">
          <span className="flex items-center gap-2.5 text-[13.5px] font-medium text-foreground">
            <Network size={15} className="text-muted-foreground" />
            <span>{t('general.proxy')}</span>
          </span>
          <input
            type="text"
            value={general.proxyUrl}
            onChange={(e) => patchGeneral({ proxyUrl: e.target.value })}
            placeholder={t('general.proxyPlaceholder')}
            className="w-full rounded-lg border border-input bg-background px-3 py-2 font-mono text-xs text-foreground outline-none focus:border-primary"
          />
          {!general.proxyUrl.trim() && (
            <div className="inline-flex items-center gap-2 text-[11px] text-muted-foreground">
              <span
                className={`size-2 rounded-full ${
                  systemProxy ? 'bg-primary' : 'bg-muted-foreground/40'
                }`}
              />
              <span>
                {systemProxy ? `${t('general.proxyDetected')}${systemProxy}` : t('general.proxyNone')}
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-4 rounded-2xl border border-border bg-card p-5 shadow-xs">
        <div className="flex items-center gap-3.5">
          <img src={AppLogo} alt="" className="size-11 rounded-2xl object-cover ring-1 ring-border" />
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-foreground">{t('general.about')}</span>
              <span className="rounded-full bg-primary/12 px-2 py-0.5 text-[10px] font-semibold text-primary">
                v0.3.0
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t('general.aboutDesc')}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void openUrl('https://github.com/KAIKAIKAISER/cherry-selection-lite')}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground transition-colors hover:bg-secondary-hover"
        >
          <span>GitHub</span>
          <ExternalLink size={12} />
        </button>
      </div>
    </div>
  )
}
