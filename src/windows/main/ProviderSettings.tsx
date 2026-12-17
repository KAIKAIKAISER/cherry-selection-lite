import { invoke } from '@tauri-apps/api/core'
import { Check, Eye, EyeOff, Globe, Loader2, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react'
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
      setTestResult({ ok: true, text: t('providers.testOk') })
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
    const map = new Map<string, ModelConfig>()
    for (const m of fetchedModels) {
      if (selectedRemoteIds.has(m.id)) map.set(m.id, m)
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
        models: [...currentProvider.models, { id, name: id }],
      })
    }
    setNewModelId('')
  }

  if (!currentProvider) return null

  return (
    <div className="mx-auto flex h-full max-w-[820px] flex-col gap-4">
      <div>
        <h1 className="text-lg font-semibold text-foreground">{t('providers.title')}</h1>
        <p className="mt-1 text-xs text-muted-foreground">{t('providers.desc')}</p>
      </div>

      <div className="flex min-h-[460px] flex-1 overflow-hidden rounded-xl border border-border bg-card">
        {/* Left Provider List */}
        <div className="flex w-52 shrink-0 flex-col border-r border-border bg-muted/20">
          <div className="flex-1 space-y-0.5 overflow-y-auto p-2">
            {config.providers.map((p) => {
              const selected = p.id === currentProvider.id
              return (
                <button
                  type="button"
                  key={p.id}
                  onClick={() => {
                    setSelectedId(p.id)
                    setTestResult(null)
                  }}
                  className={`flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                    selected
                      ? 'bg-accent font-medium text-foreground'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                  }`}
                >
                  <span className="truncate">{p.name}</span>
                  <span
                    className={`size-2 shrink-0 rounded-full ${
                      p.enabled ? 'bg-primary' : 'bg-muted-foreground/30'
                    }`}
                  />
                </button>
              )
            })}
          </div>
          <div className="border-t border-border p-2">
            <button
              type="button"
              onClick={handleAddProvider}
              className="flex w-full cursor-pointer items-center justify-center gap-1 rounded-lg border border-dashed border-border py-1.5 text-xs text-muted-foreground transition-colors hover:border-primary hover:text-primary"
            >
              <Plus size={13} />
              <span>{t('providers.add')}</span>
            </button>
          </div>
        </div>

        {/* Right Provider Details */}
        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-5">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <div className="flex items-center gap-2">
              <span className="text-base font-semibold text-foreground">{currentProvider.name}</span>
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground uppercase">
                {currentProvider.type}
              </span>
            </div>
            <div className="flex items-center gap-3">
              {!currentProvider.isSystem && (
                <button
                  type="button"
                  onClick={() => handleDeleteProvider(currentProvider.id)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-xs text-error hover:bg-error-subtle"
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
                <label className="mb-1 block text-xs text-muted-foreground">{t('providers.name')}</label>
                <input
                  type="text"
                  value={currentProvider.name}
                  onChange={(e) => patchProvider(currentProvider.id, { name: e.target.value })}
                  className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">{t('providers.type')}</label>
                <select
                  value={currentProvider.type}
                  onChange={(e) =>
                    patchProvider(currentProvider.id, { type: e.target.value as ProviderType })
                  }
                  className="w-full cursor-pointer rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-primary"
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
            <label className="mb-1 block text-xs text-muted-foreground">{t('providers.apiKey')}</label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={currentProvider.apiKey}
                  onChange={(e) => patchProvider(currentProvider.id, { apiKey: e.target.value })}
                  placeholder={t('providers.apiKeyPlaceholder')}
                  className="w-full rounded-md border border-input bg-background py-1.5 pr-8 pl-2.5 text-xs text-foreground outline-none focus:border-primary"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground"
                >
                  {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
              <button
                type="button"
                disabled={testing}
                onClick={() => void handleTest()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground hover:bg-secondary-hover disabled:opacity-50"
              >
                {testing && <Loader2 size={13} className="animate-spin" />}
                <span>{testing ? t('providers.testing') : t('providers.test')}</span>
              </button>
            </div>
            {testResult && (
              <div
                className={`mt-1.5 text-xs break-all ${
                  testResult.ok ? 'text-primary' : 'text-error'
                }`}
              >
                {testResult.text}
              </div>
            )}
          </div>

          {/* API Host */}
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">{t('providers.apiHost')}</label>
            <input
              type="text"
              value={currentProvider.apiHost}
              onChange={(e) => patchProvider(currentProvider.id, { apiHost: e.target.value })}
              className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-primary"
            />
            <p className="mt-1 text-[11px] text-muted-foreground">{t('providers.apiHostHint')}</p>
            {resolvedEndpointPreview && (
              <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground/80">
                {t('providers.previewUrl')}
                {resolvedEndpointPreview}
              </p>
            )}
          </div>

          {/* Models */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <label className="text-xs font-medium text-foreground">
                {t('providers.models')} ({currentProvider.models.length})
              </label>
              <button
                type="button"
                disabled={fetchingModels}
                onClick={() => void handleFetchModels()}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-secondary px-2.5 py-1 text-xs text-secondary-foreground hover:bg-secondary-hover disabled:opacity-50"
              >
                <RefreshCw size={12} className={fetchingModels ? 'animate-spin' : ''} />
                <span>{fetchingModels ? t('providers.fetching') : t('providers.fetchModels')}</span>
              </button>
            </div>

            {fetchError && (
              <div className="mb-2.5 rounded-md border border-error-border bg-error-subtle px-2.5 py-1.5 text-xs break-all text-error-subtle-foreground">
                {fetchError}
              </div>
            )}

            <div className="mb-2.5 flex gap-2">
              <input
                type="text"
                value={newModelId}
                onChange={(e) => setNewModelId(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddManualModel()}
                placeholder={t('providers.addModelPlaceholder')}
                className="flex-1 rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-primary"
              />
              <button
                type="button"
                onClick={handleAddManualModel}
                className="cursor-pointer rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
              >
                {t('providers.addModelBtn')}
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {currentProvider.models.map((m) => (
                <div
                  key={m.id}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/50 px-2 py-1 text-xs text-foreground"
                >
                  <span>{m.name}</span>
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
                    className={`cursor-pointer rounded p-0.5 transition-colors hover:bg-accent ${
                      m.enableWebSearch ? 'text-primary' : 'text-muted-foreground/60 hover:text-foreground'
                    }`}
                  >
                    <Globe size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      patchProvider(currentProvider.id, {
                        models: currentProvider.models.filter((item) => item.id !== m.id),
                      })
                    }
                    className="cursor-pointer text-muted-foreground hover:text-error"
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Fetch Models Modal */}
      {fetchedModels && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <div className="flex max-h-[80vh] w-full max-w-lg flex-col rounded-xl border border-border bg-card p-4 shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">{t('providers.selectModelsTitle')}</h3>
              <button
                type="button"
                onClick={() => setFetchedModels(null)}
                className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-accent"
              >
                <X size={15} />
              </button>
            </div>
            <div className="relative mb-3">
              <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={modelSearch}
                onChange={(e) => setModelSearch(e.target.value)}
                placeholder={t('providers.searchModels')}
                className="w-full rounded-md border border-input bg-background py-1.5 pr-2.5 pl-8 text-xs text-foreground outline-none focus:border-primary"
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
                      className="flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-muted"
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
            <div className="mt-3 flex justify-end gap-2 border-t border-border pt-3">
              <button
                type="button"
                onClick={() => setFetchedModels(null)}
                className="cursor-pointer rounded-md border border-border px-3 py-1.5 text-xs hover:bg-accent"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={handleSyncFetchedModels}
                className="cursor-pointer rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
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
