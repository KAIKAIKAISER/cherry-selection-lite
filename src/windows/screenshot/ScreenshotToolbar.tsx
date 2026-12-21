import {
  Check,
  Circle,
  Download,
  Grid2x2,
  ListOrdered,
  MoveUpRight,
  Pencil,
  ScrollText,
  Square,
  Type,
  Undo2,
  X,
} from 'lucide-react'
import type { FC, MouseEvent } from 'react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { SelectionActionIcon } from '@/components/SelectionActionIcon'
import type { TranslationKey } from '@/i18n'
import type { SelectionActionItem } from '@/types/config'
import type { DrawTool, SelectionRect, StrokeSize, ToolStyle } from './types'
import { QQ_PALETTE } from './types'

interface ScreenshotToolbarProps {
  rect: SelectionRect
  activeTool: DrawTool | null
  toolStyle: ToolStyle
  canUndo: boolean
  submitting: boolean
  customActions: SelectionActionItem[]
  t: (k: TranslationKey) => string
  onSelectTool: (tool: DrawTool) => void
  onChangeStyle: (style: ToolStyle) => void
  onUndo: () => void
  onVisionAction: (opts: {
    actionId: string
    actionName: string
    isBuiltIn: boolean
    icon?: string
    prompt?: string
    modelProviderId?: string
    modelId?: string
  }) => void
  onSave: () => void
  onStartLongshot: () => void
  onCopyDone: () => void
  onCancel: () => void
}

const BUILTIN_VISION_ACTIONS = [
  { id: 'translate', icon: 'languages', labelKey: 'action.translate' as const },
  { id: 'ocr', icon: 'scan-text', labelKey: 'action.ocr' as const },
  { id: 'explain', icon: 'file-question', labelKey: 'action.explain' as const },
  { id: 'summary', icon: 'sparkles', labelKey: 'action.summary' as const },
]

const DRAW_TOOLS: Array<{
  id: DrawTool
  icon: typeof Square
  labelKey: TranslationKey
}> = [
  { id: 'rect', icon: Square, labelKey: 'screenshot.tool.rect' },
  { id: 'ellipse', icon: Circle, labelKey: 'screenshot.tool.ellipse' },
  { id: 'arrow', icon: MoveUpRight, labelKey: 'screenshot.tool.arrow' },
  { id: 'brush', icon: Pencil, labelKey: 'screenshot.tool.brush' },
  { id: 'mosaic', icon: Grid2x2, labelKey: 'screenshot.tool.mosaic' },
  { id: 'text', icon: Type, labelKey: 'screenshot.tool.text' },
  { id: 'step', icon: ListOrdered, labelKey: 'screenshot.tool.step' },
]

const SIZE_OPTIONS: Array<{ id: StrokeSize; dotPx: number; labelKey: TranslationKey }> = [
  { id: 'sm', dotPx: 6, labelKey: 'screenshot.sizeSmall' },
  { id: 'md', dotPx: 9, labelKey: 'screenshot.sizeMedium' },
  { id: 'lg', dotPx: 13, labelKey: 'screenshot.sizeLarge' },
]

export const ScreenshotToolbar: FC<ScreenshotToolbarProps> = ({
  rect,
  activeTool,
  toolStyle,
  canUndo,
  submitting,
  customActions,
  t,
  onSelectTool,
  onChangeStyle,
  onUndo,
  onVisionAction,
  onSave,
  onStartLongshot,
  onCopyDone,
  onCancel,
}) => {
  const barRef = useRef<HTMLDivElement>(null)
  const [barSize, setBarSize] = useState({ width: 430, height: 34 })
  const [hoveredTip, setHoveredTip] = useState<{ label: string; centerX: number } | null>(null)

  useLayoutEffect(() => {
    if (!barRef.current) return
    const measured = barRef.current.getBoundingClientRect()
    if (measured.width > 0 && measured.height > 0) {
      setBarSize((prev) =>
        Math.abs(prev.width - measured.width) < 1 && Math.abs(prev.height - measured.height) < 1
          ? prev
          : { width: measured.width, height: measured.height }
      )
    }
  }, [customActions.length, activeTool])

  const layout = useMemo(() => {
    const vw = window.innerWidth
    const vh = window.innerHeight
    const belowSpace = vh - (rect.y + rect.height)
    const aboveSpace = rect.y

    let top: number
    let popoverAbove = false
    if (belowSpace >= barSize.height + 12) {
      top = rect.y + rect.height + 6
      popoverAbove = false
    } else if (aboveSpace >= barSize.height + 12) {
      top = rect.y - barSize.height - 6
      popoverAbove = true
    } else {
      top = Math.max(6, rect.y + rect.height - barSize.height - 10)
      popoverAbove = true
    }
    top = Math.max(6, Math.min(top, vh - barSize.height - 6))

    const rawLeft = rect.x + rect.width - barSize.width
    const left = Math.max(6, Math.min(rawLeft, vw - barSize.width - 6))
    return { left, top, popoverAbove }
  }, [rect.x, rect.y, rect.width, rect.height, barSize.width, barSize.height])

  const showTip = (e: MouseEvent<HTMLButtonElement>, label: string) => {
    setHoveredTip({
      label,
      centerX: e.currentTarget.offsetLeft + e.currentTarget.offsetWidth / 2,
    })
  }
  const clearTip = () => setHoveredTip(null)

  const popoverOffsetClass = layout.popoverAbove ? 'bottom-full mb-1.5' : 'top-full mt-1.5'

  // Place tooltip opposite the active style sub-bar so they never overlap
  let tipAbove = true
  if (activeTool) {
    tipAbove = !layout.popoverAbove
    if (tipAbove && layout.top < 32) tipAbove = false
    if (!tipAbove && layout.top + barSize.height + 32 > window.innerHeight) tipAbove = true
  } else {
    tipAbove = layout.top >= 32
  }
  const tipOffsetClass = tipAbove ? 'bottom-full mb-1.5' : 'top-full mt-1.5'

  return (
    <div
      ref={barRef}
      data-screenshot-bar="true"
      style={{ left: layout.left, top: layout.top }}
      className="fixed z-30 flex h-[34px] flex-nowrap cursor-default items-center gap-[1px] rounded-[4px] border border-[#cfd5de] bg-[#f5f6f8]/98 px-1 text-zinc-700 shadow-[0_4px_16px_rgba(0,0,0,0.24)] backdrop-blur-md dark:border-[#3e424b] dark:bg-[#23262b]/98 dark:text-zinc-200"
    >
      {/* Long Screenshot (placed at front) */}
      <button
        type="button"
        disabled={submitting}
        aria-label={t('screenshot.longshot')}
        onMouseEnter={(e) => showTip(e, t('screenshot.longshot'))}
        onMouseLeave={clearTip}
        onClick={onStartLongshot}
        className="flex size-[26px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] text-[#1677ff] transition-colors hover:bg-[#1677ff]/12 disabled:cursor-not-allowed disabled:opacity-45 dark:text-[#60a5fa]"
      >
        <ScrollText size={15} strokeWidth={1.85} />
      </button>

      <div className="mx-1 h-[18px] w-px shrink-0 bg-zinc-300 dark:bg-zinc-600/80" />

      {/* Drawing Tools */}
      {DRAW_TOOLS.map((tool) => {
        const Icon = tool.icon
        const isActive = activeTool === tool.id
        const label = t(tool.labelKey)
        return (
          <button
            key={tool.id}
            type="button"
            disabled={submitting}
            aria-label={label}
            onMouseEnter={(e) => showTip(e, label)}
            onMouseLeave={clearTip}
            onClick={() => onSelectTool(tool.id)}
            className={`flex size-[26px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
              isActive
                ? 'bg-[#1677ff]/14 text-[#1677ff] dark:bg-[#3b82f6]/22 dark:text-[#60a5fa]'
                : 'text-zinc-700 hover:bg-black/7 dark:text-zinc-200 dark:hover:bg-white/10'
            }`}
          >
            <Icon size={15} strokeWidth={1.85} />
          </button>
        )
      })}

      {/* Undo */}
      <button
        type="button"
        disabled={submitting || !canUndo}
        aria-label={t('screenshot.tool.undo')}
        onMouseEnter={(e) => showTip(e, t('screenshot.tool.undo'))}
        onMouseLeave={clearTip}
        onClick={onUndo}
        className="flex size-[26px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] text-zinc-700 transition-colors hover:bg-black/7 disabled:cursor-not-allowed disabled:opacity-35 dark:text-zinc-200 dark:hover:bg-white/10"
      >
        <Undo2 size={15} strokeWidth={1.85} />
      </button>

      <div className="mx-1 h-[18px] w-px shrink-0 bg-zinc-300 dark:bg-zinc-600/80" />

      {/* Built-in Cherry AI Vision Actions (icon-only, inline) */}
      {BUILTIN_VISION_ACTIONS.map((item) => {
        const label = t(item.labelKey)
        return (
          <button
            key={item.id}
            type="button"
            disabled={submitting}
            aria-label={label}
            onMouseEnter={(e) => showTip(e, label)}
            onMouseLeave={clearTip}
            onClick={() =>
              onVisionAction({
                actionId: item.id,
                actionName: label,
                isBuiltIn: true,
                icon: item.icon,
              })
            }
            className="flex size-[26px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] text-[#10b981] transition-colors hover:bg-[#10b981]/12 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <SelectionActionIcon name={item.icon} size={15} />
          </button>
        )
      })}

      {/* Enabled Custom Actions (ALL inline, zero overflow dropdown) */}
      {customActions.map((item) => (
        <button
          key={item.id}
          type="button"
          disabled={submitting}
          aria-label={item.name}
          onMouseEnter={(e) => showTip(e, item.name)}
          onMouseLeave={clearTip}
          onClick={() =>
            onVisionAction({
              actionId: item.id,
              actionName: item.name,
              isBuiltIn: false,
              icon: item.icon,
              prompt: item.prompt,
              modelProviderId: item.model?.providerId,
              modelId: item.model?.modelId,
            })
          }
          className="flex size-[26px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] text-[#10b981] transition-colors hover:bg-[#10b981]/12 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <SelectionActionIcon name={item.icon} size={15} />
        </button>
      ))}

      <div className="mx-1 h-[18px] w-px shrink-0 bg-zinc-300 dark:bg-zinc-600/80" />

      {/* Output Actions */}
      <button
        type="button"
        disabled={submitting}
        aria-label={t('screenshot.save')}
        onMouseEnter={(e) => showTip(e, t('screenshot.save'))}
        onMouseLeave={clearTip}
        onClick={onSave}
        className="flex size-[26px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] text-zinc-700 transition-colors hover:bg-black/7 disabled:cursor-not-allowed disabled:opacity-45 dark:text-zinc-200 dark:hover:bg-white/10"
      >
        <Download size={15} strokeWidth={1.85} />
      </button>

      <button
        type="button"
        disabled={submitting}
        aria-label={t('screenshot.cancel')}
        onMouseEnter={(e) => showTip(e, t('screenshot.cancel'))}
        onMouseLeave={clearTip}
        onClick={onCancel}
        className="flex size-[26px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] text-[#e5484d] transition-colors hover:bg-[#e5484d]/12 disabled:cursor-not-allowed disabled:opacity-45"
      >
        <X size={16} strokeWidth={2.1} />
      </button>

      <button
        type="button"
        disabled={submitting}
        aria-label={t('screenshot.done')}
        onMouseEnter={(e) => showTip(e, t('screenshot.done'))}
        onMouseLeave={clearTip}
        onClick={onCopyDone}
        className="flex size-[26px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] text-[#07c160] transition-colors hover:bg-[#07c160]/14 disabled:cursor-not-allowed disabled:opacity-45"
      >
        <Check size={17} strokeWidth={2.5} />
      </button>

      {/* Instant Hover Tooltip */}
      {hoveredTip && (
        <div
          style={{ left: hoveredTip.centerX }}
          className={`pointer-events-none absolute ${tipOffsetClass} z-40 -translate-x-1/2 rounded-[4px] bg-zinc-900/92 px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-white shadow-md`}
        >
          {hoveredTip.label}
        </div>
      )}

      {/* QQ-Style Secondary Size & Color Sub-bar */}
      {activeTool && (
        <div
          className={`absolute left-0 ${popoverOffsetClass} flex h-[32px] items-center gap-2 rounded-[4px] border border-[#cfd5de] bg-[#f5f6f8]/98 px-2 shadow-[0_4px_16px_rgba(0,0,0,0.22)] backdrop-blur-md dark:border-[#3e424b] dark:bg-[#23262b]/98`}
        >
          <div className="flex items-center gap-1">
            {SIZE_OPTIONS.map((opt) => {
              const selected = toolStyle.size === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  title={t(opt.labelKey)}
                  onClick={() => onChangeStyle({ ...toolStyle, size: opt.id })}
                  className={`flex size-[22px] cursor-pointer items-center justify-center rounded-[3px] transition-colors ${
                    selected
                      ? 'bg-[#1677ff]/14 ring-1 ring-[#1677ff]/50'
                      : 'hover:bg-black/7 dark:hover:bg-white/10'
                  }`}
                >
                  <span
                    style={{ width: opt.dotPx, height: opt.dotPx }}
                    className={`rounded-full ${
                      selected ? 'bg-[#1677ff]' : 'bg-zinc-600 dark:bg-zinc-300'
                    }`}
                  />
                </button>
              )
            })}
          </div>

          {activeTool !== 'mosaic' && (
            <>
              <div className="h-[16px] w-px bg-zinc-300 dark:bg-zinc-600/80" />
              <div className="flex items-center gap-1">
                {QQ_PALETTE.map((color) => {
                  const selected = toolStyle.color === color
                  return (
                    <button
                      key={color}
                      type="button"
                      onClick={() => onChangeStyle({ ...toolStyle, color })}
                      className={`size-[16px] cursor-pointer rounded-[2px] border transition-transform hover:scale-110 ${
                        selected
                          ? 'scale-105 border-[#1677ff] ring-1 ring-[#1677ff]'
                          : 'border-black/25 dark:border-white/25'
                      }`}
                      style={{ backgroundColor: color }}
                    />
                  )
                })}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
