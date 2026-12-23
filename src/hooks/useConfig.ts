import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useCallback, useEffect, useRef, useState } from 'react'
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

  const latestConfigRef = useRef<AppConfig | null>(null)
  const pendingSaveRef = useRef<AppConfig | null>(null)
  const saveTimerRef = useRef<number | null>(null)

  const flushPendingSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    const toSave = pendingSaveRef.current
    if (toSave) {
      pendingSaveRef.current = null
      void invoke<AppConfig>('save_config', { config: toSave }).catch(() => {
        void invoke<AppConfig>('get_config')
          .then((actual) => {
            latestConfigRef.current = actual
            setConfig(actual)
            applyThemeClass(actual.general.theme)
          })
          .catch(() => {})
      })
    }
  }, [])

  useEffect(() => {
    let mounted = true
    invoke<AppConfig>('get_config')
      .then((cfg) => {
        if (!mounted) return
        latestConfigRef.current = cfg
        setConfig(cfg)
        applyThemeClass(cfg.general.theme)
        setLoading(false)
      })
      .catch(() => {
        if (mounted) setLoading(false)
      })

    const unlistenPromise = listen<AppConfig>('config:updated', (event) => {
      // Ignore external broadcasts only if there is an unsaved local edit queued; otherwise sync cleanly
      if (pendingSaveRef.current) return
      latestConfigRef.current = event.payload
      setConfig(event.payload)
      applyThemeClass(event.payload.general.theme)
    })

    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onSystemThemeChange = () => {
      const curr = latestConfigRef.current
      if (curr) applyThemeClass(curr.general.theme)
    }
    mq.addEventListener('change', onSystemThemeChange)

    const onBeforeUnload = () => flushPendingSave()
    window.addEventListener('beforeunload', onBeforeUnload)

    return () => {
      mounted = false
      flushPendingSave()
      mq.removeEventListener('change', onSystemThemeChange)
      window.removeEventListener('beforeunload', onBeforeUnload)
      void unlistenPromise.then((unlisten) => unlisten())
    }
  }, [flushPendingSave])

  const updateConfig = useCallback(
    async (updater: (prev: AppConfig) => AppConfig) => {
      const base = latestConfigRef.current
      if (!base) return
      const next = updater(base)
      latestConfigRef.current = next
      setConfig(next)
      applyThemeClass(next.general.theme)

      pendingSaveRef.current = next
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current)
      }
      saveTimerRef.current = window.setTimeout(() => {
        flushPendingSave()
      }, 250)
    },
    [flushPendingSave]
  )

  const saveFullConfig = useCallback(async (next: AppConfig) => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    pendingSaveRef.current = null
    latestConfigRef.current = next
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
