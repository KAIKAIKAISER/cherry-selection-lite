import type { ComponentType, FC, MouseEvent } from 'react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { SelectionActionIcon } from '@/components/SelectionActionIcon'
import type { TranslationKey } from '@/i18n'
import type { SelectionActionItem } from '@/types/config'
import {
  QqArrowIcon,
  QqBlurIcon,
  QqBrushIcon,
  QqCheckIcon,
  QqCloseIcon,
  QqEllipseIcon,
  QqHighlighterIcon,
  type QqIconProps,
  QqLongshotIcon,
  QqMosaicIcon,
  QqRectIcon,
  QqRedoIcon,
  QqSaveIcon,
  QqStepIcon,
  QqTextIcon,
  QqUndoIcon,
} from './qqIcons'
import type { DrawTool, SelectionRect, StrokeSize, ToolStyle } from './types'
import { QQ_FONT_SIZES, QQ_PALETTE } from './types'

interface ScreenshotToolbarProps {
  rect: SelectionRect
  activeTool: DrawTool | null
  selectedAnnotationType?: DrawTool | null
  toolStyle: ToolStyle
  canUndo: boolean
  canRedo: boolean
  submitting: boolean
  customActions: SelectionActionItem[]
  t: (k: TranslationKey) => string
  onSelectTool: (tool: DrawTool) => void
  onChangeStyle: (patch: Partial<ToolStyle>) => void
  onUndo: () => void
  onRedo: () => void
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
  icon: ComponentType<QqIconProps>
  labelKey: TranslationKey
}> = [
  { id: 'rect', icon: QqRectIcon, labelKey: 'screenshot.tool.rect' },
  { id: 'ellipse', icon: QqEllipseIcon, labelKey: 'screenshot.tool.ellipse' },
  { id: 'arrow', icon: QqArrowIcon, labelKey: 'screenshot.tool.arrow' },
  { id: 'brush', icon: QqBrushIcon, labelKey: 'screenshot.tool.brush' },
  { id: 'mosaic', icon: QqMosaicIcon, labelKey: 'screenshot.tool.mosaic' },
  { id: 'text', icon: QqTextIcon, labelKey: 'screenshot.tool.text' },
  { id: 'step', icon: QqStepIcon, labelKey: 'screenshot.tool.step' },
]

const SIZE_OPTIONS: Array<{ id: StrokeSize; dotPx: number; labelKey: TranslationKey }> = [
  { id: 'sm', dotPx: 6, labelKey: 'screenshot.sizeSmall' },
  { id: 'md', dotPx: 9, labelKey: 'screenshot.sizeMedium' },
  { id: 'lg', dotPx: 13, labelKey: 'screenshot.sizeLarge' },
]

export const ScreenshotToolbar: FC<ScreenshotToolbarProps> = ({
  rect,
  activeTool,
  selectedAnnotationType,
  toolStyle,
  canUndo,
  canRedo,
  submitting,
  customActions,
  t,
  onSelectTool,
  onChangeStyle,
  onUndo,
  onRedo,
  onVisionAction,
  onSave,
  onStartLongshot,
  onCopyDone,
  onCancel,
}) => {
  const barRef = useRef<HTMLDivElement>(null)
  const subBarRef = useRef<HTMLDivElement>(null)
  const toolBtnRefs = useRef<Partial<Record<DrawTool, HTMLButtonElement | null>>>({})

  const [barSize, setBarSize] = useState({ width: 470, height: 36 })
  const [subBarWidth, setSubBarWidth] = useState(290)
  const [toolCenterX, setToolCenterX] = useState<number | null>(null)
  const [hoveredTip, setHoveredTip] = useState<{ label: string; centerX: number } | null>(null)

  const panelTool: DrawTool | null = activeTool ?? selectedAnnotationType ?? null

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
  }, [customActions.length, panelTool])

  useLayoutEffect(() => {
    if (!panelTool) {
      setToolCenterX(null)
      return
    }
    const btn = toolBtnRefs.current[panelTool]
    if (btn) {
      const nextCenter = btn.offsetLeft + btn.offsetWidth / 2
      setToolCenterX((prev) => (prev !== null && Math.abs(prev - nextCenter) < 0.5 ? prev : nextCenter))
    }
    if (subBarRef.current) {
      const measuredW = subBarRef.current.getBoundingClientRect().width
      if (measuredW > 0) {
        setSubBarWidth((prev) => (Math.abs(prev - measuredW) < 1 ? prev : measuredW))
      }
    }
  }, [panelTool, barSize.width])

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
    return { left, top, popoverAbove, vw }
  }, [rect.x, rect.y, rect.width, rect.height, barSize.width, barSize.height])

  const subBarLayout = useMemo(() => {
    const anchorX = toolCenterX ?? 60
    const idealLeft = anchorX - subBarWidth / 2
    const minLeft = 6 - layout.left
    const maxLeft = layout.vw - 6 - subBarWidth - layout.left
    const clampedLeft = Math.max(minLeft, Math.min(idealLeft, maxLeft))
    const caretLeft = Math.max(12, Math.min(anchorX - clampedLeft, subBarWidth - 12))
    return { left: clampedLeft, caretLeft }
  }, [toolCenterX, subBarWidth, layout.left, layout.vw])

  const showTip = (e: MouseEvent<HTMLButtonElement>, label: string) => {
    setHoveredTip({
      label,
      centerX: e.currentTarget.offsetLeft + e.currentTarget.offsetWidth / 2,
    })
  }
  const clearTip = () => setHoveredTip(null)

  const popoverOffsetClass = layout.popoverAbove ? 'bottom-full mb-[7px]' : 'top-full mt-[7px]'

  // Place tooltip opposite the active style sub-bar so they never overlap
  let tipAbove = true
  if (panelTool) {
    tipAbove = !layout.popoverAbove
    if (tipAbove && layout.top < 32) tipAbove = false
    if (!tipAbove && layout.top + barSize.height + 32 > window.innerHeight) tipAbove = true
  } else {
    tipAbove = layout.top >= 32
  }
  const tipOffsetClass = tipAbove ? 'bottom-full mb-1.5' : 'top-full mt-1.5'

  const renderSizeDots = () => (
    <div className="flex items-center gap-1">
      {SIZE_OPTIONS.map((opt) => {
        const selected = toolStyle.size === opt.id
        return (
          <button
            key={opt.id}
            type="button"
            title={t(opt.labelKey)}
            onClick={() => onChangeStyle({ size: opt.id })}
            className={`flex size-[22px] cursor-pointer items-center justify-center rounded-[3px] transition-colors ${
              selected ? 'bg-[#e8f4ff] ring-1 ring-[#1a9cff]/50' : 'hover:bg-[#f1f3f6]'
            }`}
          >
            <span
              style={{ width: opt.dotPx, height: opt.dotPx }}
              className={`rounded-full ${selected ? 'bg-[#1a9cff]' : 'bg-[#5f6368]'}`}
            />
          </button>
        )
      })}
    </div>
  )

  const renderPalette = () => (
    <div className="flex items-center gap-1">
      {QQ_PALETTE.map((color) => {
        const selected = toolStyle.color === color
        return (
          <button
            key={color}
            type="button"
            aria-label={color}
            onClick={() => onChangeStyle({ color })}
            className={`size-[16px] cursor-pointer rounded-[2px] border transition-transform hover:scale-110 ${
              selected
                ? 'scale-105 border-[#1a9cff] ring-1 ring-[#1a9cff]'
                : 'border-black/25'
            }`}
            style={{ backgroundColor: color }}
          />
        )
      })}
    </div>
  )

  return (
    <div
      ref={barRef}
      data-screenshot-bar="true"
      style={{ left: layout.left, top: layout.top }}
      className="fixed z-30 flex h-[36px] flex-nowrap cursor-default items-center gap-[2px] rounded-[4px] border border-[#d6dbe3] bg-white px-1.5 text-[#3c4043] shadow-[0_4px_16px_rgba(0,0,0,0.20)]"
    >
      {/* 1. Long Screenshot (at front) */}
      <button
        type="button"
        disabled={submitting}
        aria-label={t('screenshot.longshot')}
        onMouseEnter={(e) => showTip(e, t('screenshot.longshot'))}
        onMouseLeave={clearTip}
        onClick={onStartLongshot}
        className="flex size-[28px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] text-[#1a9cff] transition-colors hover:bg-[#e8f4ff] disabled:cursor-not-allowed disabled:opacity-45"
      >
        <QqLongshotIcon size={16} />
      </button>

      {/* 2. Divider */}
      <div className="mx-1 h-[18px] w-px shrink-0 bg-[#e4e7ed]" />

      {/* 3. 7 Draw Tools */}
      {DRAW_TOOLS.map((tool) => {
        const Icon = tool.icon
        const isActive = activeTool === tool.id
        const label = t(tool.labelKey)
        return (
          <button
            key={tool.id}
            ref={(el) => {
              toolBtnRefs.current[tool.id] = el
            }}
            type="button"
            disabled={submitting}
            aria-label={label}
            onMouseEnter={(e) => showTip(e, label)}
            onMouseLeave={clearTip}
            onClick={() => onSelectTool(tool.id)}
            className={`flex size-[28px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
              isActive
                ? 'bg-[#e8f4ff] text-[#1a9cff]'
                : 'text-[#3c4043] hover:bg-[#f1f3f6]'
            }`}
          >
            <Icon size={16} />
          </button>
        )
      })}

      {/* 4. Undo & Redo */}
      <button
        type="button"
        disabled={submitting || !canUndo}
        aria-label={t('screenshot.tool.undo')}
        onMouseEnter={(e) => showTip(e, t('screenshot.tool.undo'))}
        onMouseLeave={clearTip}
        onClick={onUndo}
        className="flex size-[28px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] text-[#3c4043] transition-colors hover:bg-[#f1f3f6] disabled:cursor-not-allowed disabled:opacity-35"
      >
        <QqUndoIcon size={16} />
      </button>

      <button
        type="button"
        disabled={submitting || !canRedo}
        aria-label={t('screenshot.tool.redo')}
        onMouseEnter={(e) => showTip(e, t('screenshot.tool.redo'))}
        onMouseLeave={clearTip}
        onClick={onRedo}
        className="flex size-[28px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] text-[#3c4043] transition-colors hover:bg-[#f1f3f6] disabled:cursor-not-allowed disabled:opacity-35"
      >
        <QqRedoIcon size={16} />
      </button>

      {/* 5. Divider */}
      <div className="mx-1 h-[18px] w-px shrink-0 bg-[#e4e7ed]" />

      {/* 6. Built-in Vision Actions + Custom Actions ALL inline */}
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
            className="flex size-[28px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] text-[#10b981] transition-colors hover:bg-[#ecfdf5] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <SelectionActionIcon name={item.icon} size={15} />
          </button>
        )
      })}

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
          className="flex size-[28px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] text-[#10b981] transition-colors hover:bg-[#ecfdf5] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <SelectionActionIcon name={item.icon} size={15} />
        </button>
      ))}

      {/* 7. Divider */}
      <div className="mx-1 h-[18px] w-px shrink-0 bg-[#e4e7ed]" />

      {/* 8. Save, Cancel, Finish */}
      <button
        type="button"
        disabled={submitting}
        aria-label={t('screenshot.save')}
        onMouseEnter={(e) => showTip(e, t('screenshot.save'))}
        onMouseLeave={clearTip}
        onClick={onSave}
        className="flex size-[28px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] text-[#3c4043] transition-colors hover:bg-[#f1f3f6] disabled:cursor-not-allowed disabled:opacity-45"
      >
        <QqSaveIcon size={16} />
      </button>

      <button
        type="button"
        disabled={submitting}
        aria-label={t('screenshot.cancel')}
        onMouseEnter={(e) => showTip(e, t('screenshot.cancel'))}
        onMouseLeave={clearTip}
        onClick={onCancel}
        className="flex size-[28px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] text-[#e53935] transition-colors hover:bg-[#fdecec] disabled:cursor-not-allowed disabled:opacity-45"
      >
        <QqCloseIcon size={16} />
      </button>

      <button
        type="button"
        disabled={submitting}
        aria-label={t('screenshot.done')}
        onMouseEnter={(e) => showTip(e, t('screenshot.done'))}
        onMouseLeave={clearTip}
        onClick={onCopyDone}
        className="flex size-[28px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] text-[#07c160] transition-colors hover:bg-[#e8f8ef] disabled:cursor-not-allowed disabled:opacity-45"
      >
        <QqCheckIcon size={16} />
      </button>

      {/* Instant Hover Tooltip */}
      {hoveredTip && (
        <div
          style={{ left: hoveredTip.centerX }}
          className={`pointer-events-none absolute ${tipOffsetClass} z-40 -translate-x-1/2 rounded-[4px] bg-[#1e2229]/95 px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-white shadow-md`}
        >
          {hoveredTip.label}
        </div>
      )}

      {/* Attached QQ Secondary Sub-bar with Pointer Caret */}
      {panelTool && (
        <div
          ref={subBarRef}
          style={{ left: subBarLayout.left }}
          className={`absolute ${popoverOffsetClass} flex h-[34px] items-center gap-2 rounded-[4px] border border-[#d6dbe3] bg-white px-2.5 whitespace-nowrap shadow-[0_4px_14px_rgba(0,0,0,0.18)]`}
        >
          {/* Pointer Caret */}
          <span
            style={{ left: subBarLayout.caretLeft }}
            className={`pointer-events-none absolute size-2 -translate-x-1/2 rotate-45 bg-white ${
              layout.popoverAbove
                ? '-bottom-[4.5px] border-r border-b border-[#d6dbe3]'
                : '-top-[4.5px] border-t border-l border-[#d6dbe3]'
            }`}
          />

          {(panelTool === 'rect' ||
            panelTool === 'ellipse' ||
            panelTool === 'arrow' ||
            panelTool === 'step') && (
            <>
              {renderSizeDots()}
              <div className="h-[16px] w-px shrink-0 bg-[#e4e7ed]" />
              {renderPalette()}
            </>
          )}

          {panelTool === 'brush' && (
            <>
              {renderSizeDots()}
              <button
                type="button"
                title={t('screenshot.tool.highlighter')}
                aria-label={t('screenshot.tool.highlighter')}
                onClick={() =>
                  onChangeStyle({ brushHighlighter: !toolStyle.brushHighlighter })
                }
                className={`flex size-[24px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] transition-colors ${
                  toolStyle.brushHighlighter
                    ? 'bg-[#e8f4ff] text-[#1a9cff] ring-1 ring-[#1a9cff]/40'
                    : 'text-[#3c4043] hover:bg-[#f1f3f6]'
                }`}
              >
                <QqHighlighterIcon size={15} />
              </button>
              <div className="h-[16px] w-px shrink-0 bg-[#e4e7ed]" />
              {renderPalette()}
            </>
          )}

          {panelTool === 'mosaic' && (
            <>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  title={t('screenshot.mosaicMode.pixel')}
                  aria-label={t('screenshot.mosaicMode.pixel')}
                  onClick={() => onChangeStyle({ mosaicMode: 'pixel' })}
                  className={`flex size-[24px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] transition-colors ${
                    toolStyle.mosaicMode === 'pixel'
                      ? 'bg-[#e8f4ff] text-[#1a9cff] ring-1 ring-[#1a9cff]/40'
                      : 'text-[#3c4043] hover:bg-[#f1f3f6]'
                  }`}
                >
                  <QqMosaicIcon size={15} />
                </button>
                <button
                  type="button"
                  title={t('screenshot.mosaicMode.blur')}
                  aria-label={t('screenshot.mosaicMode.blur')}
                  onClick={() => onChangeStyle({ mosaicMode: 'blur' })}
                  className={`flex size-[24px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] transition-colors ${
                    toolStyle.mosaicMode === 'blur'
                      ? 'bg-[#e8f4ff] text-[#1a9cff] ring-1 ring-[#1a9cff]/40'
                      : 'text-[#3c4043] hover:bg-[#f1f3f6]'
                  }`}
                >
                  <QqBlurIcon size={15} />
                </button>
              </div>
              {renderSizeDots()}
              <div className="h-[16px] w-px shrink-0 bg-[#e4e7ed]" />
              <label className="flex items-center gap-1.5 text-[11px] text-[#5f6368]">
                <span>{t('screenshot.blurIntensity')}</span>
                <input
                  type="range"
                  min={6}
                  max={24}
                  value={toolStyle.mosaicIntensity}
                  onChange={(e) =>
                    onChangeStyle({ mosaicIntensity: Number(e.target.value) })
                  }
                  className="h-1.5 w-[72px] cursor-pointer accent-[#1a9cff]"
                />
              </label>
            </>
          )}

          {panelTool === 'text' && (
            <>
              <select
                aria-label={t('screenshot.fontSize')}
                title={t('screenshot.fontSize')}
                value={toolStyle.fontSize}
                onChange={(e) => onChangeStyle({ fontSize: Number(e.target.value) })}
                className="h-[24px] cursor-pointer rounded-[3px] border border-[#d6dbe3] bg-white px-1.5 text-[11px] font-medium text-[#3c4043] outline-none focus:border-[#1a9cff]"
              >
                {QQ_FONT_SIZES.map((sz) => (
                  <option key={sz} value={sz}>
                    {sz}
                  </option>
                ))}
              </select>
              <div className="h-[16px] w-px shrink-0 bg-[#e4e7ed]" />
              {renderPalette()}
            </>
          )}
        </div>
      )}
    </div>
  )
}
