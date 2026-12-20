import { invoke } from '@tauri-apps/api/core'
import {
  Check,
  CheckCircle2,
  ChevronRight,
  Eye,
  EyeOff,
  Globe,
  HelpCircle,
  Loader2,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
  XCircle,
} from 'lucide-react'
import type { FC } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ProviderIcon } from '@/components/ProviderIcon'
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
  const [showHelp, setShowHelp] = useState(false)
  const [showHostDetails, setShowHostDetails] = useState(false)

  const [addingModel, setAddingModel] = useState(false)
  const [newModelId, setNewModelId] = useState('')
  const [openMenuModelId, setOpenMenuModelId] = useState<string | null>(null)

  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{
    ok: boolean
    text: string
    durationMs?: number
  } | null>(null)

  const [fetchingModels, setFetchingModels] = useState(false)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [fetchedModels, setFetchedModels] = useState<ModelConfig[] | null>(null)
  const [selectedRemoteIds, setSelectedRemoteIds] = useState<Set<string>>(new Set())
  const [modelSearch, setModelSearch] = useState('')

  const helpRef = useRef<HTMLDivElement>(null)
  const menuContainerRef = useRef<HTMLDivElement>(null)
  const selectedIdRef = useRef(selectedId)
  selectedIdRef.current = selectedId
  const testReqIdRef = useRef(0)
  const fetchReqIdRef = useRef(0)

  useEffect(() => {
    if (!showHelp && !openMenuModelId) return
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (showHelp && helpRef.current && !helpRef.current.contains(target)) {
        setShowHelp(false)
      }
      if (openMenuModelId && menuContainerRef.current && !menuContainerRef.current.contains(target)) {
        setOpenMenuModelId(null)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowHelp(false)
        setOpenMenuModelId(null)
      }
    }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [showHelp, openMenuModelId])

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

  const selectProvider = (id: string) => {
    selectedIdRef.current = id
    testReqIdRef.current++
    fetchReqIdRef.current++
    setSelectedId(id)
    setTesting(false)
    setFetchingModels(false)
    setTestResult(null)
    setFetchError(null)
    setFetchedModels(null)
    setShowHostDetails(false)
    setAddingModel(false)
    setNewModelId('')
    setOpenMenuModelId(null)
  }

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
    selectProvider(id)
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
    const targetId = currentProvider.id
    const reqId = ++testReqIdRef.current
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
      if (selectedIdRef.current !== targetId || testReqIdRef.current !== reqId) return
      const ms = Math.round(performance.now() - startedAt)
      setTestResult({ ok: true, text: t('providers.testOk'), durationMs: ms })
    } catch (err) {
      if (selectedIdRef.current !== targetId || testReqIdRef.current !== reqId) return
      setTestResult({ ok: false, text: String(err) })
    } finally {
      if (selectedIdRef.current === targetId && testReqIdRef.current === reqId) {
        setTesting(false)
      }
    }
  }

  const handleFetchModels = async () => {
    if (!currentProvider) return
    const targetId = currentProvider.id
    const reqId = ++fetchReqIdRef.current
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
      if (selectedIdRef.current !== targetId || fetchReqIdRef.current !== reqId) return
      const existingSet = new Set(currentProvider.models.map((m) => m.id))
      setSelectedRemoteIds(existingSet)
      setFetchedModels(list)
      setModelSearch('')
    } catch (err) {
      if (selectedIdRef.current !== targetId || fetchReqIdRef.current !== reqId) return
      setFetchError(String(err))
    } finally {
      if (selectedIdRef.current === targetId && fetchReqIdRef.current === reqId) {
        setFetchingModels(false)
      }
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
    setAddingModel(false)
  }

  if (!currentProvider) return null

  return (
    <div className="mx-auto flex h-full max-w-[840px] flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="relative flex items-center gap-2" ref={helpRef}>
            <h1 className="text-[22px] leading-tight font-semibold tracking-tight text-foreground">
              {t('providers.title')}
            </h1>
            <button
              type="button"
              aria-label={t('providers.helpTitle')}
              onClick={() => setShowHelp((v) => !v)}
              className="flex size-6 cursor-pointer items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <HelpCircle size={15} strokeWidth={1.75} />
            </button>
            {showHelp && (
              <div className="animate-fade-in absolute top-full left-0 z-40 mt-2 w-[280px] rounded-[10px] border border-border bg-popover p-3 text-xs leading-relaxed text-muted-foreground shadow-lg">
                <div className="mb-1 font-medium text-foreground">{t('providers.helpTitle')}</div>
                <p>{t('providers.helpDesc')}</p>
              </div>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{t('providers.desc')}</p>
        </div>
      </div>

      <div className="flex min-h-[480px] flex-1 overflow-hidden rounded-[10px] border border-border bg-card">
        {/* Left Provider List */}
        <div className="flex w-[188px] shrink-0 flex-col border-r border-border bg-muted/20">
          <div className="flex-1 space-y-1 overflow-y-auto p-2.5">
            {config.providers.map((p) => {
              const selected = p.id === currentProvider.id
              return (
                <button
                  type="button"
                  key={p.id}
                  onClick={() => selectProvider(p.id)}
                  className={`flex h-[38px] w-full cursor-pointer items-center justify-between gap-2 rounded-[8px] px-2.5 text-left text-sm transition-colors ${
                    selected
                      ? 'bg-primary/10 font-medium text-primary dark:bg-primary/20 dark:text-emerald-400'
                      : 'text-foreground/80 hover:bg-muted/70 hover:text-foreground'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <ProviderIcon provider={p} size="sm" />
                    <span className="truncate">{p.name}</span>
                  </span>
                  {p.enabled && (
                    <span className="size-1.5 shrink-0 rounded-full bg-primary dark:bg-emerald-400" />
                  )}
                </button>
              )
            })}
          </div>
          <div className="border-t border-border p-2.5">
            <button
              type="button"
              onClick={handleAddProvider}
              className="flex h-[34px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-[8px] border border-dashed border-border text-sm font-medium text-muted-foreground transition-colors hover:border-primary hover:bg-primary/5 hover:text-primary"
            >
              <Plus size={14} strokeWidth={1.75} />
              <span>{t('providers.add')}</span>
            </button>
          </div>
        </div>

        {/* Right Provider Details */}
        <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-5">
          <div className="flex items-center justify-between border-b border-border pb-3.5">
            <div className="flex items-center gap-3">
              <ProviderIcon provider={currentProvider} size="lg" />
              <span className="text-base font-semibold text-foreground">{currentProvider.name}</span>
            </div>
            <div className="flex items-center gap-3">
              {!currentProvider.isSystem && (
                <button
                  type="button"
                  onClick={() => handleDeleteProvider(currentProvider.id)}
                  className="inline-flex h-[34px] cursor-pointer items-center gap-1.5 rounded-[8px] px-2.5 text-sm text-error hover:bg-error-subtle"
                >
                  <Trash2 size={14} strokeWidth={1.75} />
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
                <label className="mb-1.5 block text-sm font-medium text-foreground">
                  {t('providers.name')}
                </label>
                <input
                  type="text"
                  value={currentProvider.name}
                  onChange={(e) => patchProvider(currentProvider.id, { name: e.target.value })}
                  className="h-[34px] w-full rounded-[8px] border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-foreground">
                  {t('providers.type')}
                </label>
                <select
                  value={currentProvider.type}
                  onChange={(e) =>
                    patchProvider(currentProvider.id, { type: e.target.value as ProviderType })
                  }
                  className="h-[34px] w-full cursor-pointer rounded-[8px] border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary"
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
            <label className="mb-1.5 block text-sm font-medium text-foreground">
              {t('providers.apiKey')}
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={currentProvider.apiKey}
                  onChange={(e) => patchProvider(currentProvider.id, { apiKey: e.target.value })}
                  placeholder={t('providers.apiKeyPlaceholder')}
                  className="h-[34px] w-full rounded-[8px] border border-input bg-background pr-9 pl-3 text-sm text-foreground outline-none focus:border-primary"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground"
                >
                  {showKey ? <EyeOff size={15} strokeWidth={1.75} /> : <Eye size={15} strokeWidth={1.75} />}
                </button>
              </div>
              <button
                type="button"
                disabled={testing}
                onClick={() => void handleTest()}
                className="inline-flex h-[34px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px] border border-border bg-secondary px-3.5 text-sm font-medium text-secondary-foreground transition-colors hover:bg-secondary-hover disabled:opacity-50"
              >
                {testing && <Loader2 size={14} className="animate-spin" />}
                <span>{testing ? t('providers.testing') : t('providers.test')}</span>
              </button>
            </div>
            {testResult && (
              <div
                className={`mt-2 flex items-start gap-2 rounded-[8px] border px-3 py-2 text-xs ${
                  testResult.ok
                    ? 'border-primary/20 bg-primary/8 text-primary dark:text-emerald-400'
                    : 'border-error-border bg-error-subtle text-error-subtle-foreground'
                }`}
              >
                {testResult.ok ? (
                  <>
                    <CheckCircle2 size={14} strokeWidth={2} className="mt-0.5 shrink-0" />
                    <span className="font-medium">{testResult.text}</span>
                    {testResult.durationMs !== undefined && (
                      <span className="tabular-nums opacity-85">
                        · {testResult.durationMs} ms
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <XCircle size={14} strokeWidth={2} className="mt-0.5 shrink-0" />
                    <span className="break-words">
                      <span className="font-medium">{t('providers.testFailed')}：</span>
                      {testResult.text}
                    </span>
                  </>
                )}
              </div>
            )}
          </div>

          {/* API Host */}
          <div>
            <label className="mb-1.5 block text-sm font-medium text-foreground">
              {t('providers.apiHost')}
            </label>
            <input
              type="text"
              value={currentProvider.apiHost}
              onChange={(e) => patchProvider(currentProvider.id, { apiHost: e.target.value })}
              className="h-[34px] w-full rounded-[8px] border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary"
            />
            <button
              type="button"
              onClick={() => setShowHostDetails((v) => !v)}
              className="mt-1.5 inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              <ChevronRight
                size={13}
                strokeWidth={1.75}
                className={`transition-transform ${showHostDetails ? 'rotate-90' : ''}`}
              />
              <span>{t('providers.endpointDetails')}</span>
            </button>
            {showHostDetails && (
              <div className="mt-2 space-y-1.5 rounded-[8px] border border-border/70 bg-muted/40 p-2.5 text-xs text-muted-foreground">
                <p>{t('providers.apiHostHint')}</p>
                {resolvedEndpointPreview && (
                  <p className="break-all text-foreground/80">
                    {t('providers.previewUrl')}
                    {resolvedEndpointPreview}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Models */}
          <div>
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <label className="text-sm font-semibold text-foreground">
                {t('providers.models')} ({currentProvider.models.length})
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={fetchingModels}
                  onClick={() => void handleFetchModels()}
                  className="inline-flex h-[34px] cursor-pointer items-center gap-1.5 rounded-[8px] border border-border bg-secondary px-3 text-sm font-medium text-secondary-foreground transition-colors hover:bg-secondary-hover disabled:opacity-50"
                >
                  <RefreshCw size={14} strokeWidth={1.75} className={fetchingModels ? 'animate-spin' : ''} />
                  <span>{fetchingModels ? t('providers.fetching') : t('providers.fetchModels')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAddingModel((v) => !v)}
                  className="inline-flex h-[34px] cursor-pointer items-center gap-1.5 rounded-[8px] bg-primary px-3 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
                >
                  <Plus size={14} strokeWidth={1.75} />
                  <span>{t('providers.addModelBtn')}</span>
                </button>
              </div>
            </div>

            {fetchError && (
              <div className="mb-2.5 rounded-[8px] border border-error-border bg-error-subtle px-3 py-2 text-xs break-words text-error-subtle-foreground">
                {fetchError}
              </div>
            )}

            {addingModel && (
              <div className="mb-3 flex items-center gap-2">
                <input
                  type="text"
                  autoFocus
                  value={newModelId}
                  onChange={(e) => setNewModelId(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddManualModel()
                    if (e.key === 'Escape') {
                      setAddingModel(false)
                      setNewModelId('')
                    }
                  }}
                  placeholder={t('providers.addModelPlaceholder')}
                  className="h-[34px] flex-1 rounded-[8px] border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary"
                />
                <button
                  type="button"
                  onClick={handleAddManualModel}
                  className="h-[34px] cursor-pointer rounded-[8px] bg-primary px-3.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
                >
                  {t('common.add')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddingModel(false)
                    setNewModelId('')
                  }}
                  className="h-[34px] cursor-pointer rounded-[8px] border border-border px-3 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  {t('common.cancel')}
                </button>
              </div>
            )}

            <div
              ref={menuContainerRef}
              className="divide-y divide-border rounded-[10px] border border-border bg-background/40"
            >
              {currentProvider.models.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-muted-foreground">
                  {t('providers.noModels')}
                </div>
              ) : (
                currentProvider.models.map((m, idx) => {
                  const menuOpen = openMenuModelId === m.id
                  const openUpward = currentProvider.models.length > 2 && idx >= currentProvider.models.length - 2
                  return (
                    <div
                      key={m.id}
                      className="flex min-h-[44px] items-center justify-between gap-3 px-3.5 py-2 transition-colors first:rounded-t-[9px] last:rounded-b-[9px] hover:bg-muted/35"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-foreground">{m.name}</div>
                        {m.name !== m.id && (
                          <div className="truncate text-xs text-muted-foreground">
                            {m.id}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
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
                          className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors ${
                            m.enableWebSearch
                              ? 'bg-primary/12 text-primary dark:bg-primary/20 dark:text-emerald-400'
                              : 'bg-muted text-muted-foreground hover:bg-accent hover:text-foreground'
                          }`}
                        >
                          <Globe size={12} strokeWidth={1.75} />
                          <span>
                            {m.enableWebSearch
                              ? t('providers.webSearchBadgeOn')
                              : t('providers.webSearchBadgeOff')}
                          </span>
                        </button>

                        <div className="relative">
                          <button
                            type="button"
                            aria-label={t('providers.moreActions')}
                            onClick={() => setOpenMenuModelId(menuOpen ? null : m.id)}
                            className="flex size-7 cursor-pointer items-center justify-center rounded-[7px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          >
                            <MoreHorizontal size={15} strokeWidth={1.75} />
                          </button>
                          {menuOpen && (
                            <div
                              className={`animate-fade-in absolute right-0 z-30 min-w-[128px] rounded-[10px] border border-border bg-popover p-1 shadow-lg ${
                                openUpward ? 'bottom-full mb-1' : 'top-full mt-1'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuModelId(null)
                                  patchProvider(currentProvider.id, {
                                    models: currentProvider.models.filter((item) => item.id !== m.id),
                                  })
                                }}
                                className="flex w-full cursor-pointer items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-sm font-medium text-error transition-colors hover:bg-error-subtle"
                              >
                                <Trash2 size={14} strokeWidth={1.75} />
                                <span>{t('providers.deleteModel')}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Fetch Models Modal */}
      {fetchedModels && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <div className="animate-fade-in flex max-h-[80vh] w-full max-w-lg flex-col rounded-[10px] border border-border bg-card p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">{t('providers.selectModelsTitle')}</h3>
              <button
                type="button"
                onClick={() => setFetchedModels(null)}
                className="cursor-pointer rounded-[6px] p-1 text-muted-foreground hover:bg-accent"
              >
                <X size={15} strokeWidth={1.75} />
              </button>
            </div>
            <div className="relative mb-3">
              <Search size={14} strokeWidth={1.75} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={modelSearch}
                onChange={(e) => setModelSearch(e.target.value)}
                placeholder={t('providers.searchModels')}
                className="h-[34px] w-full rounded-[8px] border border-input bg-background pr-3 pl-9 text-sm text-foreground outline-none focus:border-primary"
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
                      className="flex w-full cursor-pointer items-center justify-between rounded-[8px] px-3 py-2 text-left text-sm hover:bg-muted"
                    >
                      <span className="truncate text-sm">{m.id}</span>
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
                className="h-[34px] cursor-pointer rounded-[8px] border border-border px-3.5 text-sm hover:bg-accent"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={handleSyncFetchedModels}
                className="h-[34px] cursor-pointer rounded-[8px] bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:opacity-90"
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
