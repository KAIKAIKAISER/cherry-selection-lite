import { invoke } from '@tauri-apps/api/core'
import {
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import type { FC } from 'react'
import { useMemo, useState } from 'react'
import { Switch } from '@/components/Switch'
import type { TranslationKey } from '@/i18n'
import type { AppConfig, ModelConfig, ProviderConfig, ProviderType } from '@/types/config'

interface Props {
  config: AppConfig
  onUpdate: (updater: (prev: AppConfig) => AppConfig) => void
  t: (k: TranslationKey) => string
}

const AVATAR_STYLES: Record<string, { bg: string; label: string }> = {
  openai: { bg: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400', label: 'OA' },
  anthropic: { bg: 'bg-amber-500/15 text-amber-600 dark:text-amber-400', label: 'AN' },
  gemini: { bg: 'bg-blue-500/15 text-blue-600 dark:text-blue-400', label: 'GM' },
  deepseek: { bg: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400', label: 'DS' },
  siliconflow: { bg: 'bg-violet-500/15 text-violet-600 dark:text-violet-400', label: 'SF' },
  openrouter: { bg: 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400', label: 'OR' },
  ollama: { bg: 'bg-zinc-500/15 text-zinc-700 dark:text-zinc-300', label: 'OL' },
}

const ProviderAvatar: FC<{ provider: ProviderConfig; size?: 'sm' | 'lg' }> = ({
  provider,
  size = 'sm',
}) => {
  const style = AVATAR_STYLES[provider.id] ?? {
    bg: 'bg-primary/15 text-primary',
    label: provider.name.slice(0, 2).toUpperCase() || 'AI',
  }
  const dims = size === 'lg' ? 'size-9 rounded-xl text-xs' : 'size-6 rounded-lg text-[10px]'
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center font-bold tracking-tight ${dims} ${style.bg}`}
    >
      {style.label}
    </span>
  )
}

export const ProviderSettings: FC<Props> = ({ config, onUpdate, t }) => {
  const [selectedId, setSelectedId] = useState<string>(config.providers[0]?.id ?? 'openai')
  const [showKey, setShowKey] = useState(false)
  const [newModelId, setNewModelId] = useState('')

  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null)

  const [fetchingModels, setFetchingModels] = useState(false)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [fetchedModels, setFetchedModels] = useState<ModelConfig[] | null>(null)
  const [selectedRemoteIds, setSelectedRemoteIds] = useState<Set<string>>(new Set())
  const [modelSearch, setModelSearch] = useState('')

  const currentProvider = useMemo(
    () => config.providers.find((p) => p.id === selectedId) ?? config.providers[0],
    [config.providers, selectedId]
  )

  const resolvedEndpointPreview = useMemo(() => {
    if (!currentProvider) return ''
    const host = currentProvider.apiHost.trim()
    if (!host) return ''
    if (host.endsWith('#')) return host.slice(0, -1)
    const clean = host.replace(/\/+$/, '')
    if (currentProvider.type === 'gemini') {
      const base = clean.endsWith('/v1beta') || clean.endsWith('/v1') ? clean : `${clean}/v1beta`
      return `${base}/models/{model}:streamGenerateContent`
    }
    if (currentProvider.type === 'anthropic') {
      return clean.endsWith('/v1') ? `${clean}/messages` : `${clean}/v1/messages`
    }
    return clean.endsWith('/v1') || clean.endsWith('/v4') || clean.includes('/v1/')
      ? `${clean}/chat/completions`
      : `${clean}/v1/chat/completions`
  }, [currentProvider])

  const patchProvider = (id: string, patch: Partial<ProviderConfig>) => {
    setTestResult(null)
    setFetchError(null)
    onUpdate((prev) => ({
      ...prev,
      providers: prev.providers.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }))
  }

  const handleAddProvider = () => {
    const id = `custom-${Date.now()}`
    const newProvider: ProviderConfig = {
      id,
      name: 'Custom Provider',
      type: 'openai',
      enabled: true,
      apiKey: '',
      apiHost: 'https://api.openai.com',
      models: [{ id: 'gpt-4o-mini', name: 'gpt-4o-mini' }],
      isSystem: false,
    }
    onUpdate((prev) => ({
      ...prev,
      providers: [...prev.providers, newProvider],
    }))
    setSelectedId(id)
    setTestResult(null)
    setFetchError(null)
  }

  const handleDeleteProvider = (id: string) => {
    onUpdate((prev) => {
      const remaining = prev.providers.filter((p) => p.id !== id)
      setSelectedId(remaining[0]?.id ?? '')
      return { ...prev, providers: remaining }
    })
  }

  const handleTest = async () => {
    if (!currentProvider) return
    setTesting(true)
    setTestResult(null)
    const startedAt = performance.now()
    try {
      const firstModel = currentProvider.models[0]?.id ?? ''
      await invoke<string>('test_provider_connection', {
        provider: {
          ...currentProvider,
          apiKey: currentProvider.apiKey.trim(),
          apiHost: currentProvider.apiHost.trim(),
        },
        modelId: firstModel,
      })
      const ms = Math.round(performance.now() - startedAt)
      setTestResult({ ok: true, text: `${t('providers.testOk')} · ${ms}ms` })
    } catch (err) {
      setTestResult({ ok: false, text: String(err) })
    } finally {
      setTesting(false)
    }
  }

  const handleFetchModels = async () => {
    if (!currentProvider) return
    setFetchingModels(true)
    setFetchError(null)
    try {
      const list = await invoke<ModelConfig[]>('fetch_provider_models', {
        provider: {
          ...currentProvider,
          apiKey: currentProvider.apiKey.trim(),
          apiHost: currentProvider.apiHost.trim(),
        },
      })
      const existingSet = new Set(currentProvider.models.map((m) => m.id))
      setSelectedRemoteIds(existingSet)
      setFetchedModels(list)
      setModelSearch('')
    } catch (err) {
      setFetchError(String(err))
    } finally {
      setFetchingModels(false)
    }
  }

  const handleSyncFetchedModels = () => {
    if (!currentProvider || !fetchedModels) return
    const existingById = new Map(currentProvider.models.map((m) => [m.id, m]))
    const map = new Map<string, ModelConfig>()
    for (const m of fetchedModels) {
      if (selectedRemoteIds.has(m.id)) {
        const old = existingById.get(m.id)
        map.set(m.id, { ...m, enableWebSearch: Boolean(old?.enableWebSearch) })
      }
    }
    for (const m of currentProvider.models) {
      if (selectedRemoteIds.has(m.id) && !map.has(m.id)) map.set(m.id, m)
    }
    patchProvider(currentProvider.id, { models: Array.from(map.values()) })
    setFetchedModels(null)
  }

  const handleAddManualModel = () => {
    if (!currentProvider) return
    const id = newModelId.trim()
    if (!id) return
    if (!currentProvider.models.some((m) => m.id === id)) {
      patchProvider(currentProvider.id, {
        models: [...currentProvider.models, { id, name: id, enableWebSearch: false }],
      })
    }
    setNewModelId('')
  }

  if (!currentProvider) return null

  return (
    <div className="mx-auto flex h-full max-w-[840px] flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">{t('providers.title')}</h1>
        <p className="mt-1 text-xs text-muted-foreground">{t('providers.desc')}</p>
      </div>

      <div className="flex min-h-[480px] flex-1 overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
        {/* Left Provider List */}
        <div className="flex w-56 shrink-0 flex-col border-r border-border bg-muted/20">
          <div className="flex-1 space-y-1 overflow-y-auto p-2.5">
            {config.providers.map((p) => {
              const selected = p.id === currentProvider.id
              return (
                <button
                  type="button"
                  key={p.id}
                  onClick={() => {
                    setSelectedId(p.id)
                    setTestResult(null)
                    setFetchError(null)
                  }}
                  className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition-all ${
                    selected
                      ? 'border border-border/80 bg-card font-medium text-foreground shadow-xs'
                      : 'border border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <ProviderAvatar provider={p} size="sm" />
                    <span className="truncate">{p.name}</span>
                  </span>
                  {p.enabled && (
                    <span className="shrink-0 rounded-full bg-primary/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-primary">
                      ON
                    </span>
                  )}
                </button>
              )
            })}
          </div>
          <div className="border-t border-border p-2.5">
            <button
              type="button"
              onClick={handleAddProvider}
              className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-dashed border-border py-2 text-xs font-medium text-muted-foreground transition-colors hover:border-primary hover:bg-primary/5 hover:text-primary"
            >
              <Plus size={13} />
              <span>{t('providers.add')}</span>
            </button>
          </div>
        </div>

        {/* Right Provider Details */}
        <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-5">
          <div className="flex items-center justify-between border-b border-border pb-3.5">
            <div className="flex items-center gap-3">
              <ProviderAvatar provider={currentProvider} size="lg" />
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-base font-semibold text-foreground">{currentProvider.name}</span>
                  <span className="rounded-md bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground uppercase">
                    {currentProvider.type}
                  </span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              {!currentProvider.isSystem && (
                <button
                  type="button"
                  onClick={() => handleDeleteProvider(currentProvider.id)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-xs text-error hover:bg-error-subtle"
                >
                  <Trash2 size={13} />
                  <span>{t('providers.deleteProvider')}</span>
                </button>
              )}
              <Switch
                checked={currentProvider.enabled}
                onChange={(enabled) => patchProvider(currentProvider.id, { enabled })}
              />
            </div>
          </div>

          {!currentProvider.isSystem && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                  {t('providers.name')}
                </label>
                <input
                  type="text"
                  value={currentProvider.name}
                  onChange={(e) => patchProvider(currentProvider.id, { name: e.target.value })}
                  className="w-full rounded-lg border border-input bg-background px-3 py-1.5 text-xs text-foreground outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                  {t('providers.type')}
                </label>
                <select
                  value={currentProvider.type}
                  onChange={(e) =>
                    patchProvider(currentProvider.id, { type: e.target.value as ProviderType })
                  }
                  className="w-full cursor-pointer rounded-lg border border-input bg-background px-3 py-1.5 text-xs text-foreground outline-none focus:border-primary"
                >
                  <option value="openai">OpenAI Compatible</option>
                  <option value="anthropic">Anthropic</option>
                  <option value="gemini">Google Gemini</option>
                </select>
              </div>
            </div>
          )}

          {/* API Key */}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
              {t('providers.apiKey')}
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={currentProvider.apiKey}
                  onChange={(e) => patchProvider(currentProvider.id, { apiKey: e.target.value })}
                  placeholder={t('providers.apiKeyPlaceholder')}
                  className="w-full rounded-lg border border-input bg-background py-2 pr-9 pl-3 font-mono text-xs text-foreground outline-none focus:border-primary"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground"
                >
                  {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
              <button
                type="button"
                disabled={testing}
                onClick={() => void handleTest()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-secondary px-3.5 py-2 text-xs font-medium text-secondary-foreground hover:bg-secondary-hover disabled:opacity-50"
              >
                {testing && <Loader2 size={13} className="animate-spin" />}
                <span>{testing ? t('providers.testing') : t('providers.test')}</span>
              </button>
            </div>
            {testResult && (
              <div
                className={`mt-2 flex items-start gap-1.5 rounded-lg px-2.5 py-1.5 text-xs break-all ${
                  testResult.ok
                    ? 'bg-primary/10 text-primary'
                    : 'border border-error-border bg-error-subtle text-error-subtle-foreground'
                }`}
              >
                {testResult.ok && <CheckCircle2 size={14} className="mt-0.5 shrink-0" />}
                <span>{testResult.text}</span>
              </div>
            )}
          </div>

          {/* API Host */}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
              {t('providers.apiHost')}
            </label>
            <input
              type="text"
              value={currentProvider.apiHost}
              onChange={(e) => patchProvider(currentProvider.id, { apiHost: e.target.value })}
              className="w-full rounded-lg border border-input bg-background px-3 py-2 font-mono text-xs text-foreground outline-none focus:border-primary"
            />
            <p className="mt-1.5 text-[11px] text-muted-foreground">{t('providers.apiHostHint')}</p>
            {resolvedEndpointPreview && (
              <p className="mt-1 truncate rounded-md bg-muted/50 px-2 py-1 font-mono text-[11px] text-muted-foreground">
                {t('providers.previewUrl')}
                {resolvedEndpointPreview}
              </p>
            )}
          </div>

          {/* Models */}
          <div>
            <div className="mb-2.5 flex items-center justify-between">
              <label className="text-xs font-semibold text-foreground">
                {t('providers.models')} ({currentProvider.models.length})
              </label>
              <button
                type="button"
                disabled={fetchingModels}
                onClick={() => void handleFetchModels()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground hover:bg-secondary-hover disabled:opacity-50"
              >
                <RefreshCw size={12} className={fetchingModels ? 'animate-spin' : ''} />
                <span>{fetchingModels ? t('providers.fetching') : t('providers.fetchModels')}</span>
              </button>
            </div>

            {fetchError && (
              <div className="mb-2.5 rounded-lg border border-error-border bg-error-subtle px-3 py-2 text-xs break-all text-error-subtle-foreground">
                {fetchError}
              </div>
            )}

            <div className="mb-3 flex gap-2">
              <input
                type="text"
                value={newModelId}
                onChange={(e) => setNewModelId(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddManualModel()}
                placeholder={t('providers.addModelPlaceholder')}
                className="flex-1 rounded-lg border border-input bg-background px-3 py-1.5 font-mono text-xs text-foreground outline-none focus:border-primary"
              />
              <button
                type="button"
                onClick={handleAddManualModel}
                className="cursor-pointer rounded-lg bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground shadow-xs hover:opacity-90"
              >
                {t('providers.addModelBtn')}
              </button>
            </div>

            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-background/40">
              {currentProvider.models.map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-3 px-3 py-2 transition-colors hover:bg-muted/35"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-foreground">{m.name}</div>
                    {m.name !== m.id && (
                      <div className="truncate font-mono text-[10.5px] text-muted-foreground">
                        {m.id}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      title={m.enableWebSearch ? t('providers.webSearchOn') : t('providers.webSearchOff')}
                      onClick={() =>
                        patchProvider(currentProvider.id, {
                          models: currentProvider.models.map((item) =>
                            item.id === m.id
                              ? { ...item, enableWebSearch: !item.enableWebSearch }
                              : item
                          ),
                        })
                      }
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                        m.enableWebSearch
                          ? 'bg-primary/15 text-primary'
                          : 'bg-muted text-muted-foreground hover:bg-accent hover:text-foreground'
                      }`}
                    >
                      <Globe size={11} />
                      <span>
                        {m.enableWebSearch
                          ? t('providers.webSearchBadgeOn')
                          : t('providers.webSearchBadgeOff')}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        patchProvider(currentProvider.id, {
                          models: currentProvider.models.filter((item) => item.id !== m.id),
                        })
                      }
                      className="flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-error"
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Fetch Models Modal */}
      {fetchedModels && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <div className="animate-fade-in flex max-h-[80vh] w-full max-w-lg flex-col rounded-2xl border border-border bg-card p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">{t('providers.selectModelsTitle')}</h3>
              <button
                type="button"
                onClick={() => setFetchedModels(null)}
                className="cursor-pointer rounded-md p-1 text-muted-foreground hover:bg-accent"
              >
                <X size={15} />
              </button>
            </div>
            <div className="relative mb-3">
              <Search size={13} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={modelSearch}
                onChange={(e) => setModelSearch(e.target.value)}
                placeholder={t('providers.searchModels')}
                className="w-full rounded-lg border border-input bg-background py-2 pr-3 pl-8.5 text-xs text-foreground outline-none focus:border-primary"
              />
            </div>
            <div className="flex-1 space-y-1 overflow-y-auto pr-1">
              {fetchedModels
                .filter((m) => m.id.toLowerCase().includes(modelSearch.toLowerCase()))
                .map((m) => {
                  const checked = selectedRemoteIds.has(m.id)
                  return (
                    <button
                      type="button"
                      key={m.id}
                      onClick={() => {
                        const next = new Set(selectedRemoteIds)
                        if (next.has(m.id)) next.delete(m.id)
                        else next.add(m.id)
                        setSelectedRemoteIds(next)
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-left text-xs hover:bg-muted"
                    >
                      <span className="truncate font-mono">{m.id}</span>
                      <span
                        className={`flex size-4 items-center justify-center rounded border ${
                          checked ? 'border-primary bg-primary text-primary-foreground' : 'border-border-strong'
                        }`}
                      >
                        {checked && <Check size={11} />}
                      </span>
                    </button>
                  )
                })}
            </div>
            <div className="mt-4 flex justify-end gap-2 border-t border-border pt-3">
              <button
                type="button"
                onClick={() => setFetchedModels(null)}
                className="cursor-pointer rounded-lg border border-border px-3.5 py-1.5 text-xs hover:bg-accent"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={handleSyncFetchedModels}
                className="cursor-pointer rounded-lg bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground"
              >
                {t('providers.confirmAdd')} ({selectedRemoteIds.size})
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
