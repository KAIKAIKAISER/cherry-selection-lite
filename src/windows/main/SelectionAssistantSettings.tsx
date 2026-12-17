import { invoke } from '@tauri-apps/api/core'
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Command,
  Edit2,
  Filter,
  FlaskConical,
  Keyboard,
  MousePointerClick,
  Plus,
  Trash2,
  X,
} from 'lucide-react'
import type { FC } from 'react'
import { useMemo, useState } from 'react'
import { SELECTABLE_ACTION_ICONS, SelectionActionIcon } from '@/components/SelectionActionIcon'
import { SelectionToolbarView } from '@/components/SelectionToolbarView'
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

  return (
    <div className="mx-auto flex max-w-[800px] flex-col gap-5 pb-10">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            {t('selection.title')}
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">{t('selection.desc')}</p>
        </div>
        <button
          type="button"
          onClick={() => void invoke('open_test_toolbar')}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground shadow-xs transition-colors hover:border-primary/40 hover:bg-accent"
        >
          <FlaskConical size={14} className="text-primary" />
          <span>{t('selection.testToolbar')}</span>
        </button>
      </div>

      {/* Live Preview Showcase */}
      <div className="preview-dots flex flex-col items-center justify-center gap-3 rounded-2xl border border-border bg-card px-6 py-6 shadow-xs">
        <span className="rounded-full bg-muted px-2.5 py-0.5 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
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
        <div className="mt-1 rounded-md bg-muted/60 px-3 py-1.5 text-xs text-muted-foreground">
          <span className="rounded bg-primary/20 px-1 py-0.5 font-medium text-foreground">
            {t('selection.previewMockText')}
          </span>
        </div>
      </div>

      {/* Trigger & Filter */}
      <section className="space-y-2">
        <h2 className="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {t('selection.sectionTrigger')}
        </h2>
        <div className="divide-y divide-border rounded-2xl border border-border bg-card shadow-xs">
          <div className="flex items-center justify-between px-4 py-3.5">
            <div>
              <div className="text-[13.5px] font-medium text-foreground">{t('selection.enabled')}</div>
              <div className="mt-0.5 text-xs text-muted-foreground">{t('selection.enabledDesc')}</div>
            </div>
            <Switch checked={selection.enabled} onChange={(enabled) => patchSelection({ enabled })} />
          </div>

          <div className={`px-4 py-4 ${!selection.enabled ? 'pointer-events-none opacity-50' : ''}`}>
            <div className="mb-3 text-[13.5px] font-medium text-foreground">{t('selection.triggerMode')}</div>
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
                    className={`flex cursor-pointer flex-col items-start rounded-xl border p-3.5 text-left transition-all ${
                      active
                        ? 'border-primary bg-primary/8 shadow-xs'
                        : 'border-border bg-background/50 hover:border-border-strong hover:bg-muted/40'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        <Icon size={14} className={active ? 'text-primary' : 'text-muted-foreground'} />
                        <span>{title}</span>
                      </span>
                      {active ? (
                        <CheckCircle2 size={14} className="text-primary" />
                      ) : (
                        <span className="size-3.5 rounded-full border border-border-strong" />
                      )}
                    </div>
                    <span className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                      {desc}
                    </span>
                  </button>
                )
              })}
            </div>

            {selection.triggerMode === 'ctrlkey' && (
              <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 bg-muted/35 px-3.5 py-2.5">
                <div>
                  <div className="text-xs font-medium text-foreground">{t('selection.ctrlDelay')}</div>
                  <div className="text-[11px] text-muted-foreground">{t('selection.ctrlDelayDesc')}</div>
                </div>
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
                  <span className="w-14 rounded-md bg-card px-2 py-0.5 text-center font-mono text-[11px] font-medium text-foreground ring-1 ring-border">
                    {ctrlDelayMs}ms
                  </span>
                </div>
              </div>
            )}

            {selection.triggerMode === 'shortcut' && (
              <div className="mt-3.5 flex items-center justify-between rounded-xl border border-border/80 bg-muted/35 px-3.5 py-2.5">
                <span className="text-xs font-medium text-foreground">{t('selection.shortcut')}</span>
                <input
                  type="text"
                  value={selection.shortcut}
                  onChange={(e) => patchSelection({ shortcut: e.target.value })}
                  placeholder="Alt+S"
                  className="w-44 rounded-lg border border-input bg-card px-2.5 py-1 font-mono text-xs text-foreground outline-none focus:border-primary"
                />
              </div>
            )}
          </div>

          <div
            className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 ${
              !selection.enabled ? 'pointer-events-none opacity-50' : ''
            }`}
          >
            <span className="text-[13.5px] font-medium text-foreground">{t('selection.filterMode')}</span>
            <div className="flex items-center gap-2">
              <select
                value={selection.filterMode}
                onChange={(e) =>
                  patchSelection({ filterMode: e.target.value as AppConfig['selection']['filterMode'] })
                }
                className="cursor-pointer rounded-lg border border-input bg-background px-3 py-1.5 text-xs text-foreground outline-none focus:border-primary"
              >
                <option value="default">{t('selection.filter.default')}</option>
                <option value="blacklist">{t('selection.filter.blacklist')}</option>
                <option value="whitelist">{t('selection.filter.whitelist')}</option>
              </select>
              {selection.filterMode !== 'default' && (
                <button
                  type="button"
                  onClick={() => setFilterModalOpen(true)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border bg-secondary px-2.5 py-1.5 text-xs text-secondary-foreground hover:bg-secondary-hover"
                >
                  <Filter size={12} />
                  <span>
                    {t('selection.filterManage')} ({selection.filterList.length})
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Window & Display Behavior */}
      <section className="space-y-2">
        <h2 className="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {t('selection.sectionWindow')}
        </h2>
        <div
          className={`divide-y divide-border rounded-2xl border border-border bg-card shadow-xs ${
            !selection.enabled ? 'pointer-events-none opacity-50' : ''
          }`}
        >
          {[
            {
              label: t('selection.compact'),
              desc: t('selection.compactDesc'),
              checked: selection.compact,
              onChange: (compact: boolean) => patchSelection({ compact }),
            },
            {
              label: t('selection.autoClose'),
              desc: t('selection.autoCloseDesc'),
              checked: selection.autoClose,
              onChange: (autoClose: boolean) => patchSelection({ autoClose }),
            },
            {
              label: t('selection.autoPin'),
              desc: t('selection.autoPinDesc'),
              checked: selection.autoPin,
              onChange: (autoPin: boolean) => patchSelection({ autoPin }),
            },
            {
              label: t('selection.followToolbar'),
              desc: t('selection.followToolbarDesc'),
              checked: selection.followToolbar,
              onChange: (followToolbar: boolean) => patchSelection({ followToolbar }),
            },
            {
              label: t('selection.rememberWinSize'),
              desc: t('selection.rememberWinSizeDesc'),
              checked: selection.rememberWinSize,
              onChange: (rememberWinSize: boolean) => patchSelection({ rememberWinSize }),
            },
          ].map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-4 px-4 py-3.5">
              <div>
                <div className="text-[13.5px] font-medium text-foreground">{row.label}</div>
                <div className="mt-0.5 text-xs text-muted-foreground">{row.desc}</div>
              </div>
              <Switch checked={row.checked} onChange={row.onChange} />
            </div>
          ))}

          <div className="flex items-center justify-between gap-4 px-4 py-3.5">
            <span className="text-[13.5px] font-medium text-foreground">{t('selection.opacity')}</span>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={25}
                max={100}
                value={selection.actionWindowOpacity}
                onChange={(e) => patchSelection({ actionWindowOpacity: Number(e.target.value) })}
                className="w-36 cursor-pointer accent-primary"
              />
              <span className="w-12 rounded-md bg-muted px-2 py-0.5 text-center font-mono text-[11px] font-medium text-foreground">
                {selection.actionWindowOpacity}%
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Default Models */}
      <section className="rounded-2xl border border-border bg-card p-4 shadow-xs">
        <div className="mb-3 text-[13.5px] font-medium text-foreground">{t('selection.models')}</div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs text-muted-foreground">
              {t('selection.defaultModel')}
            </label>
            <select
              value={modelValue(selection.defaultModel)}
              onChange={(e) => patchSelection({ defaultModel: parseModelValue(e.target.value) })}
              className="w-full cursor-pointer rounded-lg border border-input bg-background px-3 py-2 text-xs text-foreground outline-none focus:border-primary"
            >
              <option value="">--</option>
              {enabledModels.map((item) => (
                <option key={`${item.provider.id}::${item.modelId}`} value={`${item.provider.id}::${item.modelId}`}>
                  {item.provider.name} / {item.modelName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-muted-foreground">
              {t('selection.translateModel')}
            </label>
            <select
              value={modelValue(selection.translateModel)}
              onChange={(e) => patchSelection({ translateModel: parseModelValue(e.target.value) })}
              className="w-full cursor-pointer rounded-lg border border-input bg-background px-3 py-2 text-xs text-foreground outline-none focus:border-primary"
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

      {/* Toolbar Actions List */}
      <section className="rounded-2xl border border-border bg-card p-4 shadow-xs">
        <div className="mb-3.5 flex items-center justify-between gap-2">
          <div>
            <div className="text-[13.5px] font-medium text-foreground">{t('selection.actions')}</div>
            <div className="mt-0.5 text-xs text-muted-foreground">{t('selection.actionsDesc')}</div>
          </div>
          <button
            type="button"
            onClick={openAddActionModal}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground shadow-xs transition-opacity hover:opacity-90"
          >
            <Plus size={13} />
            <span>{t('selection.addAction')}</span>
          </button>
        </div>

        <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
          {selection.actionItems.map((action, idx) => (
            <div
              key={action.id}
              className="flex items-center justify-between px-3.5 py-2.5 transition-colors hover:bg-muted/25"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
                  <SelectionActionIcon name={action.icon} size={15} />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-foreground">
                    {getActionDisplayName(action, t)}
                  </div>
                  {!action.isBuiltIn && action.prompt && (
                    <div className="max-w-[320px] truncate text-[11px] text-muted-foreground">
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
                  className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <ArrowUp size={13} />
                </button>
                <button
                  type="button"
                  disabled={idx === selection.actionItems.length - 1}
                  onClick={() => moveAction(idx, 1)}
                  className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <ArrowDown size={13} />
                </button>
                {(action.id === 'search' || !action.isBuiltIn) && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsNewAction(false)
                      setEditingAction({ ...action })
                    }}
                    className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <Edit2 size={13} />
                  </button>
                )}
                {!action.isBuiltIn && (
                  <button
                    type="button"
                    onClick={() => deleteAction(action.id)}
                    className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/15 hover:text-error"
                  >
                    <Trash2 size={13} />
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
          <div className="animate-fade-in w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">{t('selection.filterManage')}</h3>
              <button
                type="button"
                onClick={() => setFilterModalOpen(false)}
                className="cursor-pointer rounded-md p-1 text-muted-foreground hover:bg-accent"
              >
                <X size={15} />
              </button>
            </div>
            <div className="mb-3 flex gap-2">
              <input
                type="text"
                value={newFilterApp}
                onChange={(e) => setNewFilterApp(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && addFilterItem()}
                placeholder={t('selection.filterPlaceholder')}
                className="flex-1 rounded-lg border border-input bg-background px-3 py-1.5 text-xs text-foreground outline-none focus:border-primary"
              />
              <button
                type="button"
                onClick={addFilterItem}
                className="cursor-pointer rounded-lg bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground"
              >
                {t('common.add')}
              </button>
            </div>
            <div className="max-h-52 space-y-1.5 overflow-y-auto">
              {selection.filterList.map((app) => (
                <div
                  key={app}
                  className="flex items-center justify-between rounded-lg bg-muted px-3 py-2 text-xs"
                >
                  <span className="font-mono">{app}</span>
                  <button
                    type="button"
                    onClick={() =>
                      patchSelection({
                        filterList: selection.filterList.filter((item) => item !== app),
                      })
                    }
                    className="cursor-pointer text-muted-foreground hover:text-error"
                  >
                    <Trash2 size={13} />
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
          <div className="animate-fade-in w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">
                {isNewAction ? t('selection.addAction') : t('selection.editAction')}
              </h3>
              <button
                type="button"
                onClick={() => setEditingAction(null)}
                className="cursor-pointer rounded-md p-1 text-muted-foreground hover:bg-accent"
              >
                <X size={15} />
              </button>
            </div>

            {editingAction.id === 'search' ? (
              <div className="space-y-3">
                <label className="block text-xs text-muted-foreground">{t('selection.searchEngine')}</label>
                <select
                  value={editingAction.searchEngine || 'bing'}
                  onChange={(e) => setEditingAction({ ...editingAction, searchEngine: e.target.value })}
                  className="w-full rounded-lg border border-input bg-background px-3 py-2 text-xs text-foreground outline-none focus:border-primary"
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
                  <label className="mb-1 block text-xs text-muted-foreground">{t('selection.actionName')}</label>
                  <input
                    type="text"
                    value={editingAction.name}
                    onChange={(e) => setEditingAction({ ...editingAction, name: e.target.value })}
                    className="w-full rounded-lg border border-input bg-background px-3 py-2 text-xs text-foreground outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">{t('selection.actionIcon')}</label>
                  <div className="flex flex-wrap gap-1.5">
                    {SELECTABLE_ACTION_ICONS.map((iconName) => (
                      <button
                        type="button"
                        key={iconName}
                        onClick={() => setEditingAction({ ...editingAction, icon: iconName })}
                        className={`flex size-8 cursor-pointer items-center justify-center rounded-lg border ${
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
                  <label className="mb-1 block text-xs text-muted-foreground">{t('selection.actionPrompt')}</label>
                  <textarea
                    rows={4}
                    value={editingAction.prompt || ''}
                    onChange={(e) => setEditingAction({ ...editingAction, prompt: e.target.value })}
                    placeholder="{{text}}"
                    className="w-full rounded-lg border border-input bg-background px-3 py-2 text-xs text-foreground outline-none focus:border-primary"
                  />
                  <p className="mt-1 text-[11px] text-muted-foreground">{t('selection.actionPromptHint')}</p>
                </div>
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">{t('selection.actionModel')}</label>
                  <select
                    value={modelValue(editingAction.model)}
                    onChange={(e) =>
                      setEditingAction({ ...editingAction, model: parseModelValue(e.target.value) })
                    }
                    className="w-full rounded-lg border border-input bg-background px-3 py-2 text-xs text-foreground outline-none focus:border-primary"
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
                className="cursor-pointer rounded-lg border border-border px-3.5 py-1.5 text-xs hover:bg-accent"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={saveEditingAction}
                className="cursor-pointer rounded-lg bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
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
