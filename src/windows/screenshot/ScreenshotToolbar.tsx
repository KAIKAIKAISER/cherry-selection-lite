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
  { id: 'sm', dotPx: 7, labelKey: 'screenshot.sizeSmall' },
  { id: 'md', dotPx: 10, labelKey: 'screenshot.sizeMedium' },
  { id: 'lg', dotPx: 14, labelKey: 'screenshot.sizeLarge' },
]

const BASE_BTN_CLASS =
  'flex size-[34px] shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-[#2c313a] transition-colors hover:bg-[#f0f2f5] hover:text-[#111827] disabled:cursor-not-allowed disabled:opacity-40'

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

  const [barSize, setBarSize] = useState({ width: 640, height: 44 })
  const [subBarWidth, setSubBarWidth] = useState(320)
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
    const caretLeft = Math.max(14, Math.min(anchorX - clampedLeft, subBarWidth - 14))
    return { left: clampedLeft, caretLeft }
  }, [toolCenterX, subBarWidth, layout.left, layout.vw])

  const showTip = (e: MouseEvent<HTMLButtonElement>, label: string) => {
    setHoveredTip({
      label,
      centerX: e.currentTarget.offsetLeft + e.currentTarget.offsetWidth / 2,
    })
  }
  const clearTip = () => setHoveredTip(null)

  const popoverOffsetClass = layout.popoverAbove ? 'bottom-full mb-[8px]' : 'top-full mt-[8px]'

  // Place tooltip opposite the active style sub-bar so they never overlap
  let tipAbove = true
  if (panelTool) {
    tipAbove = !layout.popoverAbove
    if (tipAbove && layout.top < 36) tipAbove = false
    if (!tipAbove && layout.top + barSize.height + 36 > window.innerHeight) tipAbove = true
  } else {
    tipAbove = layout.top >= 36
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
            className={`flex size-[26px] cursor-pointer items-center justify-center rounded-[5px] transition-colors ${
              selected ? 'bg-[#059669]/12 ring-1 ring-[#059669]/50' : 'hover:bg-[#f0f2f5]'
            }`}
          >
            <span
              style={{ width: opt.dotPx, height: opt.dotPx }}
              className={`rounded-full ${selected ? 'bg-[#059669]' : 'bg-[#5f6368]'}`}
            />
          </button>
        )
      })}
    </div>
  )

  const renderPalette = () => (
    <div className="flex items-center gap-1.5">
      {QQ_PALETTE.map((color) => {
        const selected = toolStyle.color === color
        return (
          <button
            key={color}
            type="button"
            aria-label={color}
            onClick={() => onChangeStyle({ color })}
            className={`size-[18px] cursor-pointer rounded-[3px] border transition-transform hover:scale-110 ${
              selected
                ? 'scale-105 border-[#059669] ring-1 ring-[#059669]'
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
      className="fixed z-30 flex h-[44px] flex-nowrap cursor-default items-center gap-1 rounded-[8px] border border-[#d6dbe3] bg-white px-2 text-[#2c313a] shadow-[0_6px_20px_rgba(0,0,0,0.20)]"
    >
      {/* 1. 7 Draw Tools */}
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
            className={`flex size-[34px] shrink-0 cursor-pointer items-center justify-center rounded-[6px] transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              isActive
                ? 'bg-[#059669]/12 text-[#059669]'
                : 'text-[#2c313a] hover:bg-[#f0f2f5] hover:text-[#111827]'
            }`}
          >
            <Icon size={20} />
          </button>
        )
      })}

      {/* 2. Undo & Redo */}
      <button
        type="button"
        disabled={submitting || !canUndo}
        aria-label={t('screenshot.tool.undo')}
        onMouseEnter={(e) => showTip(e, t('screenshot.tool.undo'))}
        onMouseLeave={clearTip}
        onClick={onUndo}
        className={BASE_BTN_CLASS}
      >
        <QqUndoIcon size={20} />
      </button>

      <button
        type="button"
        disabled={submitting || !canRedo}
        aria-label={t('screenshot.tool.redo')}
        onMouseEnter={(e) => showTip(e, t('screenshot.tool.redo'))}
        onMouseLeave={clearTip}
        onClick={onRedo}
        className={BASE_BTN_CLASS}
      >
        <QqRedoIcon size={20} />
      </button>

      {/* 3. Divider */}
      <div className="mx-1 h-[20px] w-px shrink-0 bg-[#e4e7ed]" />

      {/* 4. Built-in Vision Actions + Custom Actions ALL inline */}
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
            className={BASE_BTN_CLASS}
          >
            <SelectionActionIcon name={item.icon} size={20} strokeWidth={1.85} />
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
          className={BASE_BTN_CLASS}
        >
          <SelectionActionIcon name={item.icon} size={20} strokeWidth={1.85} />
        </button>
      ))}

      {/* 5. Divider */}
      <div className="mx-1 h-[20px] w-px shrink-0 bg-[#e4e7ed]" />

      {/* 6. Long Screenshot (NOT first), Save, Cancel, Finish */}
      <button
        type="button"
        disabled={submitting}
        aria-label={t('screenshot.longshot')}
        onMouseEnter={(e) => showTip(e, t('screenshot.longshot'))}
        onMouseLeave={clearTip}
        onClick={onStartLongshot}
        className={BASE_BTN_CLASS}
      >
        <QqLongshotIcon size={20} />
      </button>

      <button
        type="button"
        disabled={submitting}
        aria-label={t('screenshot.save')}
        onMouseEnter={(e) => showTip(e, t('screenshot.save'))}
        onMouseLeave={clearTip}
        onClick={onSave}
        className={BASE_BTN_CLASS}
      >
        <QqSaveIcon size={20} />
      </button>

      <button
        type="button"
        disabled={submitting}
        aria-label={t('screenshot.cancel')}
        onMouseEnter={(e) => showTip(e, t('screenshot.cancel'))}
        onMouseLeave={clearTip}
        onClick={onCancel}
        className={BASE_BTN_CLASS}
      >
        <QqCloseIcon size={20} />
      </button>

      <button
        type="button"
        disabled={submitting}
        aria-label={t('screenshot.done')}
        onMouseEnter={(e) => showTip(e, t('screenshot.done'))}
        onMouseLeave={clearTip}
        onClick={onCopyDone}
        className={BASE_BTN_CLASS}
      >
        <QqCheckIcon size={20} />
      </button>

      {/* Instant Hover Tooltip */}
      {hoveredTip && (
        <div
          style={{ left: hoveredTip.centerX }}
          className={`pointer-events-none absolute ${tipOffsetClass} z-40 -translate-x-1/2 rounded-[5px] bg-[#1e2229]/95 px-2.5 py-1 text-xs font-medium whitespace-nowrap text-white shadow-md`}
        >
          {hoveredTip.label}
        </div>
      )}

      {/* Attached Secondary Sub-bar with Pointer Caret */}
      {panelTool && (
        <div
          ref={subBarRef}
          style={{ left: subBarLayout.left }}
          className={`absolute ${popoverOffsetClass} flex h-[40px] items-center gap-2.5 rounded-[8px] border border-[#d6dbe3] bg-white px-3 whitespace-nowrap shadow-[0_6px_18px_rgba(0,0,0,0.18)]`}
        >
          {/* Pointer Caret */}
          <span
            style={{ left: subBarLayout.caretLeft }}
            className={`pointer-events-none absolute size-2.5 -translate-x-1/2 rotate-45 bg-white ${
              layout.popoverAbove
                ? '-bottom-[5px] border-r border-b border-[#d6dbe3]'
                : '-top-[5px] border-t border-l border-[#d6dbe3]'
            }`}
          />

          {(panelTool === 'rect' ||
            panelTool === 'ellipse' ||
            panelTool === 'arrow' ||
            panelTool === 'step') && (
            <>
              {renderSizeDots()}
              <div className="h-[18px] w-px shrink-0 bg-[#e4e7ed]" />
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
                className={`flex size-[30px] shrink-0 cursor-pointer items-center justify-center rounded-[5px] transition-colors ${
                  toolStyle.brushHighlighter
                    ? 'bg-[#059669]/12 text-[#059669] ring-1 ring-[#059669]/40'
                    : 'text-[#2c313a] hover:bg-[#f0f2f5]'
                }`}
              >
                <QqHighlighterIcon size={18} />
              </button>
              <div className="h-[18px] w-px shrink-0 bg-[#e4e7ed]" />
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
                  className={`flex size-[30px] shrink-0 cursor-pointer items-center justify-center rounded-[5px] transition-colors ${
                    toolStyle.mosaicMode === 'pixel'
                      ? 'bg-[#059669]/12 text-[#059669] ring-1 ring-[#059669]/40'
                      : 'text-[#2c313a] hover:bg-[#f0f2f5]'
                  }`}
                >
                  <QqMosaicIcon size={18} />
                </button>
                <button
                  type="button"
                  title={t('screenshot.mosaicMode.blur')}
                  aria-label={t('screenshot.mosaicMode.blur')}
                  onClick={() => onChangeStyle({ mosaicMode: 'blur' })}
                  className={`flex size-[30px] shrink-0 cursor-pointer items-center justify-center rounded-[5px] transition-colors ${
                    toolStyle.mosaicMode === 'blur'
                      ? 'bg-[#059669]/12 text-[#059669] ring-1 ring-[#059669]/40'
                      : 'text-[#2c313a] hover:bg-[#f0f2f5]'
                  }`}
                >
                  <QqBlurIcon size={18} />
                </button>
              </div>
              {renderSizeDots()}
              <div className="h-[18px] w-px shrink-0 bg-[#e4e7ed]" />
              <label className="flex items-center gap-2 text-xs text-[#4b5563]">
                <span>{t('screenshot.blurIntensity')}</span>
                <input
                  type="range"
                  min={6}
                  max={24}
                  value={toolStyle.mosaicIntensity}
                  onChange={(e) =>
                    onChangeStyle({ mosaicIntensity: Number(e.target.value) })
                  }
                  className="h-1.5 w-[76px] cursor-pointer accent-[#059669]"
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
                className="h-[28px] cursor-pointer rounded-[5px] border border-[#d6dbe3] bg-white px-2 text-xs font-medium text-[#2c313a] outline-none focus:border-[#059669]"
              >
                {QQ_FONT_SIZES.map((sz) => (
                  <option key={sz} value={sz}>
                    {sz}
                  </option>
                ))}
              </select>
              <div className="h-[18px] w-px shrink-0 bg-[#e4e7ed]" />
              {renderPalette()}
            </>
          )}
        </div>
      )}
    </div>
  )
}
