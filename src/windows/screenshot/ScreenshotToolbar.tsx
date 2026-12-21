import {
  Check,
  Circle,
  Download,
  Grid2x2,
  ListOrdered,
  MoreHorizontal,
  MoveUpRight,
  Pencil,
  Square,
  Type,
  Undo2,
  X,
} from 'lucide-react'
import type { FC } from 'react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
  { id: 'md', dotPx: 10, labelKey: 'screenshot.sizeMedium' },
  { id: 'lg', dotPx: 14, labelKey: 'screenshot.sizeLarge' },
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
  onCopyDone,
  onCancel,
}) => {
  const barRef = useRef<HTMLDivElement>(null)
  const [barSize, setBarSize] = useState({ width: 620, height: 40 })
  const [moreOpen, setMoreOpen] = useState(false)

  useEffect(() => {
    if (customActions.length === 0) setMoreOpen(false)
  }, [customActions.length])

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
    if (belowSpace >= barSize.height + 16) {
      top = rect.y + rect.height + 8
      popoverAbove = false
    } else if (aboveSpace >= barSize.height + 16) {
      top = rect.y - barSize.height - 8
      popoverAbove = true
    } else {
      // Near full-screen selection: anchor inside bottom-right
      top = Math.max(8, rect.y + rect.height - barSize.height - 12)
      popoverAbove = true
    }
    top = Math.max(8, Math.min(top, vh - barSize.height - 8))

    const rawLeft = rect.x + rect.width - barSize.width
    const left = Math.max(8, Math.min(rawLeft, vw - barSize.width - 8))
    return { left, top, popoverAbove }
  }, [rect.x, rect.y, rect.width, rect.height, barSize.width, barSize.height])

  const popoverOffsetClass = layout.popoverAbove ? 'bottom-full mb-1.5' : 'top-full mt-1.5'

  return (
    <div
      ref={barRef}
      data-screenshot-bar="true"
      style={{ left: layout.left, top: layout.top }}
      className="animate-fade-in fixed z-30 flex cursor-default items-center gap-0.5 rounded-xl border border-border/90 bg-popover/95 px-1.5 py-1 text-popover-foreground shadow-[0_8px_28px_rgba(0,0,0,0.3)] backdrop-blur-md"
    >
      {/* Drawing Tools */}
      {DRAW_TOOLS.map((tool) => {
        const Icon = tool.icon
        const isActive = activeTool === tool.id
        return (
          <button
            key={tool.id}
            type="button"
            disabled={submitting}
            title={t(tool.labelKey)}
            onClick={() => {
              setMoreOpen(false)
              onSelectTool(tool.id)
            }}
            className={`flex size-7 cursor-pointer items-center justify-center rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              isActive
                ? 'bg-primary/15 text-primary ring-1 ring-primary/40'
                : 'text-foreground/85 hover:bg-accent hover:text-accent-foreground'
            }`}
          >
            <Icon size={15} strokeWidth={1.8} />
          </button>
        )
      })}

      {/* Undo */}
      <button
        type="button"
        disabled={submitting || !canUndo}
        title={t('screenshot.tool.undo')}
        onClick={onUndo}
        className="flex size-7 cursor-pointer items-center justify-center rounded-lg text-foreground/85 transition-colors hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-35"
      >
        <Undo2 size={15} strokeWidth={1.8} />
      </button>

      <div className="mx-1 h-4 w-px bg-border" />

      {/* Cherry AI Vision Actions */}
      {BUILTIN_VISION_ACTIONS.map((item) => {
        const label = t(item.labelKey)
        return (
          <button
            key={item.id}
            type="button"
            disabled={submitting}
            title={label}
            onClick={() => {
              setMoreOpen(false)
              onVisionAction({
                actionId: item.id,
                actionName: label,
                isBuiltIn: true,
                icon: item.icon,
              })
            }}
            className="flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-50"
          >
            <SelectionActionIcon name={item.icon} size={14} className="text-primary" />
            <span>{label}</span>
          </button>
        )
      })}

      {customActions.length > 0 && (
        <div className="relative">
          <button
            type="button"
            disabled={submitting}
            title={t('screenshot.moreActions')}
            onClick={() => setMoreOpen((v) => !v)}
            className={`flex size-7 cursor-pointer items-center justify-center rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              moreOpen ? 'bg-accent text-accent-foreground' : 'text-foreground/85 hover:bg-accent'
            }`}
          >
            <MoreHorizontal size={15} strokeWidth={1.8} />
          </button>
          {moreOpen && (
            <div
              className={`animate-fade-in absolute right-0 ${popoverOffsetClass} min-w-[148px] rounded-xl border border-border/90 bg-popover/96 p-1 shadow-xl backdrop-blur-md`}
            >
              {customActions.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setMoreOpen(false)
                    onVisionAction({
                      actionId: item.id,
                      actionName: item.name,
                      isBuiltIn: false,
                      icon: item.icon,
                      prompt: item.prompt,
                      modelProviderId: item.model?.providerId,
                      modelId: item.model?.modelId,
                    })
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:bg-accent"
                >
                  <SelectionActionIcon name={item.icon} size={14} className="text-primary" />
                  <span className="truncate">{item.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="mx-1 h-4 w-px bg-border" />

      {/* Output Actions */}
      <button
        type="button"
        disabled={submitting}
        title={t('screenshot.save')}
        onClick={() => {
          setMoreOpen(false)
          onSave()
        }}
        className="flex size-7 cursor-pointer items-center justify-center rounded-lg text-foreground/85 transition-colors hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Download size={15} strokeWidth={1.8} />
      </button>

      <button
        type="button"
        disabled={submitting}
        title={t('screenshot.cancel')}
        onClick={onCancel}
        className="flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive hover:text-destructive-foreground disabled:cursor-not-allowed disabled:opacity-50"
      >
        <X size={15} strokeWidth={1.9} />
      </button>

      <button
        type="button"
        disabled={submitting}
        title={t('screenshot.done')}
        onClick={() => {
          setMoreOpen(false)
          onCopyDone()
        }}
        className="ml-0.5 flex size-7 cursor-pointer items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Check size={16} strokeWidth={2.2} />
      </button>

      {/* Secondary Style Popover (Size & Color) */}
      {activeTool && (
        <div
          className={`animate-fade-in absolute left-0 ${popoverOffsetClass} flex items-center gap-2 rounded-xl border border-border/90 bg-popover/96 px-2.5 py-1.5 shadow-xl backdrop-blur-md`}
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
                  className={`flex size-6 cursor-pointer items-center justify-center rounded-md transition-colors ${
                    selected ? 'bg-primary/15 ring-1 ring-primary/40' : 'hover:bg-accent'
                  }`}
                >
                  <span
                    style={{ width: opt.dotPx, height: opt.dotPx }}
                    className={`rounded-full ${selected ? 'bg-primary' : 'bg-foreground/75'}`}
                  />
                </button>
              )
            })}
          </div>

          {activeTool !== 'mosaic' && (
            <>
              <div className="h-4 w-px bg-border" />
              <div className="flex items-center gap-1.5">
                {QQ_PALETTE.map((color) => {
                  const selected = toolStyle.color === color
                  return (
                    <button
                      key={color}
                      type="button"
                      onClick={() => onChangeStyle({ ...toolStyle, color })}
                      className={`flex size-5 cursor-pointer items-center justify-center rounded-full border transition-transform hover:scale-110 ${
                        selected
                          ? 'scale-110 border-primary ring-2 ring-primary/35'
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
