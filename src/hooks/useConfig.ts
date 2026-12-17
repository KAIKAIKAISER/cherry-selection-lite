import { useCallback, useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { AppConfig, ModelSelection, ProviderConfig } from '@/types/config'

export function applyThemeClass(theme: 'system' | 'light' | 'dark') {
  const root = document.documentElement
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  const isDark = theme === 'dark' || (theme === 'system' && prefersDark)
  root.classList.toggle('dark', isDark)
}

export function useConfig() {
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let mounted = true
    invoke<AppConfig>('get_config')
      .then((cfg) => {
        if (!mounted) return
        setConfig(cfg)
        applyThemeClass(cfg.general.theme)
        setLoading(false)
      })
      .catch(() => {
        if (mounted) setLoading(false)
      })

    const unlistenPromise = listen<AppConfig>('config:updated', (event) => {
      setConfig(event.payload)
      applyThemeClass(event.payload.general.theme)
    })

    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onSystemThemeChange = () => {
      setConfig((prev) => {
        if (prev) applyThemeClass(prev.general.theme)
        return prev
      })
    }
    mq.addEventListener('change', onSystemThemeChange)

    return () => {
      mounted = false
      mq.removeEventListener('change', onSystemThemeChange)
      void unlistenPromise.then((unlisten) => unlisten())
    }
  }, [])

  const updateConfig = useCallback(async (updater: (prev: AppConfig) => AppConfig) => {
    setConfig((prev) => {
      if (!prev) return prev
      const next = updater(prev)
      applyThemeClass(next.general.theme)
      void invoke<AppConfig>('save_config', { config: next })
      return next
    })
  }, [])

  const saveFullConfig = useCallback(async (next: AppConfig) => {
    setConfig(next)
    applyThemeClass(next.general.theme)
    return invoke<AppConfig>('save_config', { config: next })
  }, [])

  return { config, loading, updateConfig, saveFullConfig }
}

export function resolveEffectiveModel(
  config: AppConfig,
  preferred?: ModelSelection
): { provider: ProviderConfig; modelId: string; enableWebSearch: boolean } | null {
  const candidates = [preferred, config.selection.defaultModel].filter(Boolean) as ModelSelection[]

  for (const sel of candidates) {
    const p = config.providers.find((item) => item.id === sel.providerId && item.enabled)
    if (p && (p.apiKey.trim() || p.id === 'ollama')) {
      const m = p.models.find((item) => item.id === sel.modelId)
      return {
        provider: p,
        modelId: sel.modelId,
        enableWebSearch: Boolean(m?.enableWebSearch),
      }
    }
  }

  for (const p of config.providers) {
    if (p.enabled && (p.apiKey.trim() || p.id === 'ollama') && p.models.length > 0) {
      return {
        provider: p,
        modelId: p.models[0].id,
        enableWebSearch: Boolean(p.models[0].enableWebSearch),
      }
    }
  }

  return null
}

export function getAllEnabledModels(
  config: AppConfig
): Array<{ provider: ProviderConfig; modelId: string; modelName: string; enableWebSearch: boolean }> {
  const result: Array<{
    provider: ProviderConfig
    modelId: string
    modelName: string
    enableWebSearch: boolean
  }> = []
  for (const p of config.providers) {
    if (!p.enabled) continue
    for (const m of p.models) {
      result.push({
        provider: p,
        modelId: m.id,
        modelName: m.name,
        enableWebSearch: Boolean(m.enableWebSearch),
      })
    }
  }
  return result
}
