import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Camera,
  CheckCircle2,
  Circle,
  Command,
  Contrast,
  Cpu,
  Edit2,
  Filter,
  FlaskConical,
  Keyboard,
  Languages,
  LayoutGrid,
  LocateFixed,
  Maximize2,
  MousePointerClick,
  Pin,
  Plus,
  Power,
  SlidersHorizontal,
  Timer,
  Trash2,
  X,
  XCircle,
} from 'lucide-react'
import type { FC } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { SELECTABLE_ACTION_ICONS, SelectionActionIcon } from '@/components/SelectionActionIcon'
import { SelectionToolbarView } from '@/components/SelectionToolbarView'
import { ShortcutRecorder } from '@/components/ShortcutRecorder'
import { Switch } from '@/components/Switch'
import { getAllEnabledModels } from '@/hooks/useConfig'
import type { TranslationKey } from '@/i18n'
import { getActionDisplayName } from '@/i18n'
import type { AppConfig, ModelSelection, SelectionActionItem } from '@/types/config'

interface Props {
  config: AppConfig
  onUpdate: (updater: (prev: AppConfig) => AppConfig) => void
  t: (k: TranslationKey) => string
}

export const SelectionAssistantSettings: FC<Props> = ({ config, onUpdate, t }) => {
  const { selection } = config
  const enabledModels = useMemo(() => getAllEnabledModels(config), [config])
  const ctrlDelayMs = selection.ctrlLongPressMs ?? 600

  const [previewCopyStatus, setPreviewCopyStatus] = useState<'normal' | 'success' | 'fail'>('normal')
  const [previewCopyAnim, setPreviewCopyAnim] = useState<'none' | 'enter' | 'exit'>('none')

  const [filterModalOpen, setFilterModalOpen] = useState(false)
  const [newFilterApp, setNewFilterApp] = useState('')

  const [editingAction, setEditingAction] = useState<SelectionActionItem | null>(null)
  const [isNewAction, setIsNewAction] = useState(false)
  const [shortcutError, setShortcutError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    let unlisten: (() => void) | undefined

    void invoke<string | null>('get_screenshot_shortcut_error')
      .then((err) => {
        if (active) setShortcutError(err)
      })
      .catch(() => {})

    void listen<string | null>('screenshot:shortcut-status', (e) => {
      if (active) setShortcutError(e.payload)
    })
      .then((fn) => {
        if (active) {
          unlisten = fn
        } else {
          fn()
        }
      })
      .catch(() => {})

    return () => {
      active = false
      unlisten?.()
    }
  }, [])

  const patchSelection = (patch: Partial<AppConfig['selection']>) => {
    onUpdate((prev) => ({
      ...prev,
      selection: { ...prev.selection, ...patch },
    }))
  }

  const handlePreviewAction = (action: SelectionActionItem) => {
    if (action.id === 'copy') {
      setPreviewCopyStatus('success')
      setPreviewCopyAnim('enter')
      window.setTimeout(() => {
        setPreviewCopyAnim('exit')
        window.setTimeout(() => {
          setPreviewCopyStatus('normal')
          setPreviewCopyAnim('none')
        }, 220)
      }, 650)
    }
  }

  const moveAction = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta
    if (nextIdx < 0 || nextIdx >= selection.actionItems.length) return
    const items = [...selection.actionItems]
    const [moved] = items.splice(index, 1)
    items.splice(nextIdx, 0, moved)
    patchSelection({ actionItems: items })
  }

  const toggleAction = (id: string, enabled: boolean) => {
    patchSelection({
      actionItems: selection.actionItems.map((a) => (a.id === id ? { ...a, enabled } : a)),
    })
  }

  const deleteAction = (id: string) => {
    patchSelection({
      actionItems: selection.actionItems.filter((a) => a.id !== id),
    })
  }

  const openAddActionModal = () => {
    setIsNewAction(true)
    setEditingAction({
      id: `custom-${Date.now()}`,
      name: '',
      enabled: true,
      isBuiltIn: false,
      icon: 'sparkles',
      prompt: '',
    })
  }

  const saveEditingAction = () => {
    if (!editingAction) return
    if (!editingAction.isBuiltIn && !editingAction.name.trim()) return
    const items = isNewAction
      ? [...selection.actionItems, editingAction]
      : selection.actionItems.map((a) => (a.id === editingAction.id ? editingAction : a))
    patchSelection({ actionItems: items })
    setEditingAction(null)
  }

  const parseModelValue = (val: string): ModelSelection | undefined => {
    if (!val) return undefined
    const [providerId, ...rest] = val.split('::')
    return { providerId, modelId: rest.join('::') }
  }

  const modelValue = (sel?: ModelSelection) => (sel ? `${sel.providerId}::${sel.modelId}` : '')

  const addFilterItem = () => {
    const trimmed = newFilterApp.trim()
    if (!trimmed) return
    if (!selection.filterList.includes(trimmed)) {
      patchSelection({ filterList: [...selection.filterList, trimmed] })
    }
    setNewFilterApp('')
  }

  const windowBehaviorRows = [
    {
      key: 'compact',
      icon: LayoutGrid,
      label: t('selection.compact'),
      checked: selection.compact,
      onChange: (compact: boolean) => patchSelection({ compact }),
    },
    {
      key: 'autoClose',
      icon: XCircle,
      label: t('selection.autoClose'),
      desc: t('selection.autoCloseDesc'),
      checked: selection.autoClose,
      onChange: (autoClose: boolean) => patchSelection({ autoClose }),
    },
    {
      key: 'autoPin',
      icon: Pin,
      label: t('selection.autoPin'),
      checked: selection.autoPin,
      onChange: (autoPin: boolean) => patchSelection({ autoPin }),
    },
    {
      key: 'followToolbar',
      icon: LocateFixed,
      label: t('selection.followToolbar'),
      desc: t('selection.followToolbarDesc'),
      checked: selection.followToolbar,
      onChange: (followToolbar: boolean) => patchSelection({ followToolbar }),
    },
    {
      key: 'rememberWinSize',
      icon: Maximize2,
      label: t('selection.rememberWinSize'),
      checked: selection.rememberWinSize,
      onChange: (rememberWinSize: boolean) => patchSelection({ rememberWinSize }),
    },
  ]

  return (
    <div className="mx-auto flex max-w-[800px] flex-col gap-5 pb-10">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] leading-tight font-semibold tracking-tight text-foreground">
            {t('selection.title')}
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">{t('selection.desc')}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void invoke('start_screenshot_capture', { hideMainFirst: true })}
            className="inline-flex h-[34px] cursor-pointer items-center gap-1.5 rounded-[8px] border border-border bg-card px-3 text-sm font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-accent"
          >
            <Camera size={15} strokeWidth={1.75} className="text-primary" />
            <span>{t('selection.captureNow')}</span>
          </button>
          <button
            type="button"
            onClick={() => void invoke('open_test_toolbar')}
            className="inline-flex h-[34px] cursor-pointer items-center gap-1.5 rounded-[8px] border border-border bg-card px-3 text-sm font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-accent"
          >
            <FlaskConical size={15} strokeWidth={1.75} className="text-primary" />
            <span>{t('selection.testToolbar')}</span>
          </button>
        </div>
      </div>

      {/* Live Preview Showcase */}
      <div className="preview-dots flex flex-col items-center justify-center gap-2.5 rounded-[10px] border border-border bg-card px-5 py-4">
        <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
          {t('selection.preview')}
        </span>
        <SelectionToolbarView
          actionItems={selection.actionItems}
          isCompact={selection.compact}
          handleAction={handlePreviewAction}
          copyIconStatus={previewCopyStatus}
          copyIconAnimation={previewCopyAnim}
          t={t}
        />
        <div className="rounded-[6px] bg-muted/60 px-3 py-1 text-xs text-muted-foreground">
          <span className="rounded bg-primary/15 px-1.5 py-0.5 font-medium text-foreground">
            {t('selection.previewMockText')}
          </span>
        </div>
      </div>

      {/* Trigger, Filter & Default Models */}
      <section className="space-y-3">
        <h2 className="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {t('selection.sectionTrigger')}
        </h2>
        <div className="divide-y divide-border rounded-[10px] border border-border bg-card">
          <div className="flex h-[48px] items-center justify-between px-4">
            <span className="flex items-center gap-2.5 text-sm font-medium text-foreground">
              <Power size={16} strokeWidth={1.75} className="text-muted-foreground" />
              <span>{t('selection.enabled')}</span>
            </span>
            <Switch checked={selection.enabled} onChange={(enabled) => patchSelection({ enabled })} />
          </div>

          <div className={`px-4 py-3.5 ${!selection.enabled ? 'pointer-events-none opacity-50' : ''}`}>
            <div className="mb-3 flex items-center gap-2.5 text-sm font-medium text-foreground">
              <MousePointerClick size={16} strokeWidth={1.75} className="text-muted-foreground" />
              <span>{t('selection.triggerMode')}</span>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {(
                [
                  [
                    'selected',
                    t('selection.trigger.selected'),
                    t('selection.trigger.selectedDesc'),
                    MousePointerClick,
                  ],
                  [
                    'ctrlkey',
                    t('selection.trigger.ctrlkey'),
                    t('selection.trigger.ctrlkeyDesc'),
                    Keyboard,
                  ],
                  [
                    'shortcut',
                    t('selection.trigger.shortcut'),
                    t('selection.trigger.shortcutDesc'),
                    Command,
                  ],
                ] as const
              ).map(([value, title, desc, Icon]) => {
                const active = selection.triggerMode === value
                return (
                  <button
                    type="button"
                    key={value}
                    onClick={() => patchSelection({ triggerMode: value })}
                    className={`flex cursor-pointer flex-col items-start rounded-[10px] border p-3 text-left transition-colors ${
                      active
                        ? 'border-primary bg-primary/8 dark:bg-primary/15'
                        : 'border-border bg-background/50 hover:border-border-strong hover:bg-muted/40'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                        <Icon
                          size={15}
                          strokeWidth={1.75}
                          className={active ? 'text-primary dark:text-emerald-400' : 'text-muted-foreground'}
                        />
                        <span>{title}</span>
                      </span>
                      {active ? (
                        <CheckCircle2 size={15} strokeWidth={2} className="shrink-0 text-primary dark:text-emerald-400" />
                      ) : (
                        <Circle size={15} strokeWidth={1.75} className="shrink-0 text-border-strong" />
                      )}
                    </div>
                    <span className="mt-1.5 text-xs text-muted-foreground">{desc}</span>
                  </button>
                )
              })}
            </div>

            {selection.triggerMode === 'ctrlkey' && (
              <div className="mt-3 flex h-[48px] items-center justify-between gap-3 rounded-[8px] border border-border/80 bg-muted/35 px-3">
                <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <Timer size={15} strokeWidth={1.75} className="text-muted-foreground" />
                  <span>{t('selection.ctrlDelay')}</span>
                </span>
                <div className="flex items-center gap-2.5">
                  <input
                    type="range"
                    min={300}
                    max={1500}
                    step={50}
                    value={ctrlDelayMs}
                    onChange={(e) => patchSelection({ ctrlLongPressMs: Number(e.target.value) })}
                    className="w-36 cursor-pointer accent-primary"
                  />
                  <span className="w-14 rounded-[6px] bg-card px-2 py-0.5 text-center text-xs font-medium tabular-nums text-foreground ring-1 ring-border">
                    {ctrlDelayMs}ms
                  </span>
                </div>
              </div>
            )}

            {selection.triggerMode === 'shortcut' && (
              <div className="mt-3 flex h-[48px] items-center justify-between gap-3 rounded-[8px] border border-border/80 bg-muted/35 px-3">
                <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <Command size={15} strokeWidth={1.75} className="text-muted-foreground" />
                  <span>{t('selection.shortcut')}</span>
                </span>
                <ShortcutRecorder
                  value={(selection.shortcut ?? '').trim() || 'Alt+S'}
                  defaultValue="Alt+S"
                  recordingHint={t('selection.shortcutRecording')}
                  clickHint={t('selection.shortcutClickToRecord')}
                  resetTitle={t('selection.shortcutReset')}
                  onChange={(shortcut) => patchSelection({ shortcut })}
                />
              </div>
            )}
          </div>

          <div
            className={`flex h-[48px] items-center justify-between gap-3 px-4 ${
              !selection.enabled ? 'pointer-events-none opacity-50' : ''
            }`}
          >
            <span className="flex items-center gap-2.5 text-sm font-medium text-foreground">
              <Filter size={16} strokeWidth={1.75} className="text-muted-foreground" />
              <span>{t('selection.filterMode')}</span>
            </span>
            <div className="flex items-center gap-2">
              <select
                value={selection.filterMode}
                onChange={(e) =>
                  patchSelection({ filterMode: e.target.value as AppConfig['selection']['filterMode'] })
                }
                className="h-[34px] cursor-pointer rounded-[8px] border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary"
              >
                <option value="default">{t('selection.filter.default')}</option>
                <option value="blacklist">{t('selection.filter.blacklist')}</option>
                <option value="whitelist">{t('selection.filter.whitelist')}</option>
              </select>
              {selection.filterMode !== 'default' && (
                <button
                  type="button"
                  onClick={() => setFilterModalOpen(true)}
                  className="inline-flex h-[34px] cursor-pointer items-center gap-1.5 rounded-[8px] border border-border bg-secondary px-3 text-sm text-secondary-foreground hover:bg-secondary-hover"
                >
                  <Filter size={13} strokeWidth={1.75} />
                  <span>
                    {t('selection.filterManage')} ({selection.filterList.length})
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Screenshot AI */}
        <div className="divide-y divide-border rounded-[10px] border border-border bg-card">
          <div className="flex h-[60px] items-center justify-between gap-4 px-4">
            <div className="flex min-w-0 items-center gap-2.5">
              <Camera size={16} strokeWidth={1.75} className="shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-foreground">
                  {t('selection.screenshotEnabled')}
                </div>
                <div className="mt-0.5 truncate text-xs text-muted-foreground">
                  {t('selection.screenshotEnabledDesc')}
                </div>
              </div>
            </div>
            <Switch
              checked={selection.screenshotEnabled ?? true}
              onChange={(screenshotEnabled) => patchSelection({ screenshotEnabled })}
            />
          </div>

          {(selection.screenshotEnabled ?? true) && (
            <div className="px-4 py-2.5">
              <div className="flex h-[34px] items-center justify-between gap-4">
                <span className="flex items-center gap-2.5 text-sm font-medium text-foreground">
                  <Command size={16} strokeWidth={1.75} className="text-muted-foreground" />
                  <span>{t('selection.screenshotShortcut')}</span>
                </span>
                <ShortcutRecorder
                  value={(selection.screenshotShortcut ?? '').trim() || 'Ctrl+Alt+A'}
                  defaultValue="Ctrl+Alt+A"
                  recordingHint={t('selection.shortcutRecording')}
                  clickHint={t('selection.shortcutClickToRecord')}
                  resetTitle={t('selection.shortcutReset')}
                  onChange={(screenshotShortcut) => patchSelection({ screenshotShortcut })}
                />
              </div>
              {shortcutError && (
                <div className="mt-2.5 flex items-start gap-2 rounded-[8px] border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                  <AlertTriangle size={14} strokeWidth={2} className="mt-0.5 shrink-0" />
                  <div className="min-w-0 space-y-1">
                    {shortcutError.startsWith('INVALID::') ? (
                      <div>{t('selection.screenshotShortcutInvalid')}</div>
                    ) : shortcutError.startsWith('CONFLICT::') ? (
                      <>
                        <div>{t('selection.screenshotShortcutConflict')}</div>
                        {shortcutError.slice('CONFLICT::'.length) && (
                          <span className="inline-block rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[11px] font-medium">
                            {shortcutError.slice('CONFLICT::'.length)}
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        <div>{t('selection.screenshotShortcutConflict')}</div>
                        <div className="font-mono text-[11px] opacity-80 break-all">{shortcutError}</div>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Default Models (Adjacent to Trigger Mode) */}
        <div className="divide-y divide-border rounded-[10px] border border-border bg-card">
          <div className="flex h-[48px] items-center justify-between gap-4 px-4">
            <span className="flex items-center gap-2.5 text-sm font-medium text-foreground">
              <Cpu size={16} strokeWidth={1.75} className="text-muted-foreground" />
              <span>{t('selection.defaultModel')}</span>
            </span>
            <select
              value={modelValue(selection.defaultModel)}
              onChange={(e) => patchSelection({ defaultModel: parseModelValue(e.target.value) })}
              className="h-[34px] w-[260px] cursor-pointer rounded-[8px] border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary"
            >
              <option value="">--</option>
              {enabledModels.map((item) => (
                <option key={`${item.provider.id}::${item.modelId}`} value={`${item.provider.id}::${item.modelId}`}>
                  {item.provider.name} / {item.modelName}
                </option>
              ))}
            </select>
          </div>

          <div className="flex h-[48px] items-center justify-between gap-4 px-4">
            <span className="flex items-center gap-2.5 text-sm font-medium text-foreground">
              <Languages size={16} strokeWidth={1.75} className="text-muted-foreground" />
              <span>{t('selection.translateModel')}</span>
            </span>
            <select
              value={modelValue(selection.translateModel)}
              onChange={(e) => patchSelection({ translateModel: parseModelValue(e.target.value) })}
              className="h-[34px] w-[260px] cursor-pointer rounded-[8px] border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary"
            >
              <option value="">{t('selection.followDefaultModel')}</option>
              {enabledModels.map((item) => (
                <option key={`${item.provider.id}::${item.modelId}`} value={`${item.provider.id}::${item.modelId}`}>
                  {item.provider.name} / {item.modelName}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Window & Display Behavior */}
      <section className="space-y-2">
        <h2 className="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {t('selection.sectionWindow')}
        </h2>
        <div
          className={`divide-y divide-border rounded-[10px] border border-border bg-card ${
            !selection.enabled ? 'pointer-events-none opacity-50' : ''
          }`}
        >
          {windowBehaviorRows.map((row) => {
            const Icon = row.icon
            const hasDesc = Boolean(row.desc)
            return (
              <div
                key={row.key}
                className={`flex items-center justify-between gap-4 px-4 ${
                  hasDesc ? 'h-[60px]' : 'h-[48px]'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <Icon size={16} strokeWidth={1.75} className="shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-foreground">{row.label}</div>
                    {hasDesc && (
                      <div className="mt-0.5 truncate text-xs text-muted-foreground">{row.desc}</div>
                    )}
                  </div>
                </div>
                <Switch checked={row.checked} onChange={row.onChange} />
              </div>
            )
          })}

          <div className="flex h-[48px] items-center justify-between gap-4 px-4">
            <span className="flex items-center gap-2.5 text-sm font-medium text-foreground">
              <Contrast size={16} strokeWidth={1.75} className="text-muted-foreground" />
              <span>{t('selection.opacity')}</span>
            </span>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={25}
                max={100}
                value={selection.actionWindowOpacity}
                onChange={(e) => patchSelection({ actionWindowOpacity: Number(e.target.value) })}
                className="w-36 cursor-pointer accent-primary"
              />
              <span className="w-12 rounded-[6px] bg-muted px-2 py-0.5 text-center text-xs font-medium tabular-nums text-foreground">
                {selection.actionWindowOpacity}%
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Toolbar Actions List */}
      <section className="rounded-[10px] border border-border bg-card p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 text-sm font-semibold text-foreground">
            <SlidersHorizontal size={16} strokeWidth={1.75} className="text-muted-foreground" />
            <span>{t('selection.actions')}</span>
          </div>
          <button
            type="button"
            onClick={openAddActionModal}
            className="inline-flex h-[34px] cursor-pointer items-center gap-1.5 rounded-[8px] bg-primary px-3 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
          >
            <Plus size={14} strokeWidth={1.75} />
            <span>{t('selection.addAction')}</span>
          </button>
        </div>

        <div className="divide-y divide-border overflow-hidden rounded-[10px] border border-border">
          {selection.actionItems.map((action, idx) => (
            <div
              key={action.id}
              className="flex min-h-[48px] items-center justify-between px-3.5 py-2 transition-colors hover:bg-muted/25"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-muted text-foreground">
                  <SelectionActionIcon name={action.icon} size={15} />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-foreground">
                    {getActionDisplayName(action, t)}
                  </div>
                  {!action.isBuiltIn && action.prompt && (
                    <div className="max-w-[320px] truncate text-xs text-muted-foreground">
                      {action.prompt}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => moveAction(idx, -1)}
                  className="flex size-7 cursor-pointer items-center justify-center rounded-[6px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <ArrowUp size={14} strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  disabled={idx === selection.actionItems.length - 1}
                  onClick={() => moveAction(idx, 1)}
                  className="flex size-7 cursor-pointer items-center justify-center rounded-[6px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <ArrowDown size={14} strokeWidth={1.75} />
                </button>
                {(action.id === 'search' || !action.isBuiltIn) && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsNewAction(false)
                      setEditingAction({ ...action })
                    }}
                    className="flex size-7 cursor-pointer items-center justify-center rounded-[6px] text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <Edit2 size={14} strokeWidth={1.75} />
                  </button>
                )}
                {!action.isBuiltIn && (
                  <button
                    type="button"
                    onClick={() => deleteAction(action.id)}
                    className="flex size-7 cursor-pointer items-center justify-center rounded-[6px] text-muted-foreground hover:bg-destructive/15 hover:text-error"
                  >
                    <Trash2 size={14} strokeWidth={1.75} />
                  </button>
                )}
                <div className="ml-1.5">
                  <Switch checked={action.enabled} onChange={(val) => toggleAction(action.id, val)} />
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Filter Modal */}
      {filterModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <div className="animate-fade-in w-full max-w-md rounded-[10px] border border-border bg-card p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">{t('selection.filterManage')}</h3>
              <button
                type="button"
                onClick={() => setFilterModalOpen(false)}
                className="cursor-pointer rounded-[6px] p-1 text-muted-foreground hover:bg-accent"
              >
                <X size={15} strokeWidth={1.75} />
              </button>
            </div>
            <div className="mb-3 flex gap-2">
              <input
                type="text"
                value={newFilterApp}
                onChange={(e) => setNewFilterApp(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && addFilterItem()}
                placeholder={t('selection.filterPlaceholder')}
                className="h-[34px] flex-1 rounded-[8px] border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary"
              />
              <button
                type="button"
                onClick={addFilterItem}
                className="h-[34px] cursor-pointer rounded-[8px] bg-primary px-3.5 text-sm font-medium text-primary-foreground"
              >
                {t('common.add')}
              </button>
            </div>
            <div className="max-h-52 space-y-1.5 overflow-y-auto">
              {selection.filterList.map((app) => (
                <div
                  key={app}
                  className="flex items-center justify-between rounded-[8px] bg-muted px-3 py-2 text-sm"
                >
                  <span className="text-sm">{app}</span>
                  <button
                    type="button"
                    onClick={() =>
                      patchSelection({
                        filterList: selection.filterList.filter((item) => item !== app),
                      })
                    }
                    className="cursor-pointer text-muted-foreground hover:text-error"
                  >
                    <Trash2 size={14} strokeWidth={1.75} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Edit / Add Action Modal */}
      {editingAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <div className="animate-fade-in w-full max-w-md rounded-[10px] border border-border bg-card p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">
                {isNewAction ? t('selection.addAction') : t('selection.editAction')}
              </h3>
              <button
                type="button"
                onClick={() => setEditingAction(null)}
                className="cursor-pointer rounded-[6px] p-1 text-muted-foreground hover:bg-accent"
              >
                <X size={15} strokeWidth={1.75} />
              </button>
            </div>

            {editingAction.id === 'search' ? (
              <div className="space-y-3">
                <label className="block text-sm font-medium text-foreground">{t('selection.searchEngine')}</label>
                <select
                  value={editingAction.searchEngine || 'bing'}
                  onChange={(e) => setEditingAction({ ...editingAction, searchEngine: e.target.value })}
                  className="h-[34px] w-full rounded-[8px] border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary"
                >
                  <option value="bing">Bing</option>
                  <option value="google">Google</option>
                  <option value="baidu">Baidu</option>
                  <option value="duckduckgo">DuckDuckGo</option>
                </select>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-foreground">{t('selection.actionName')}</label>
                  <input
                    type="text"
                    value={editingAction.name}
                    onChange={(e) => setEditingAction({ ...editingAction, name: e.target.value })}
                    className="h-[34px] w-full rounded-[8px] border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-foreground">{t('selection.actionIcon')}</label>
                  <div className="flex flex-wrap gap-1.5">
                    {SELECTABLE_ACTION_ICONS.map((iconName) => (
                      <button
                        type="button"
                        key={iconName}
                        onClick={() => setEditingAction({ ...editingAction, icon: iconName })}
                        className={`flex size-8 cursor-pointer items-center justify-center rounded-[8px] border ${
                          editingAction.icon === iconName
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border bg-background text-foreground hover:bg-accent'
                        }`}
                      >
                        <SelectionActionIcon name={iconName} size={15} />
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-foreground">{t('selection.actionPrompt')}</label>
                  <textarea
                    rows={4}
                    value={editingAction.prompt || ''}
                    onChange={(e) => setEditingAction({ ...editingAction, prompt: e.target.value })}
                    placeholder="{{text}}"
                    className="w-full rounded-[8px] border border-input bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary"
                  />
                  <p className="mt-1 text-xs text-muted-foreground">{t('selection.actionPromptHint')}</p>
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-foreground">{t('selection.actionModel')}</label>
                  <select
                    value={modelValue(editingAction.model)}
                    onChange={(e) =>
                      setEditingAction({ ...editingAction, model: parseModelValue(e.target.value) })
                    }
                    className="h-[34px] w-full rounded-[8px] border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary"
                  >
                    <option value="">{t('selection.followDefaultModel')}</option>
                    {enabledModels.map((item) => (
                      <option
                        key={`${item.provider.id}::${item.modelId}`}
                        value={`${item.provider.id}::${item.modelId}`}
                      >
                        {item.provider.name} / {item.modelName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingAction(null)}
                className="h-[34px] cursor-pointer rounded-[8px] border border-border px-3.5 text-sm hover:bg-accent"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={saveEditingAction}
                className="h-[34px] cursor-pointer rounded-[8px] bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:opacity-90"
              >
                {t('common.save')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
