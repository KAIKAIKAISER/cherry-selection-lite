import { invoke } from '@tauri-apps/api/core'
import { ClipboardCopy, X } from 'lucide-react'
import type { FC, PointerEvent as ReactPointerEvent } from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { SelectionActionIcon } from '@/components/SelectionActionIcon'
import { useConfig } from '@/hooks/useConfig'
import { createTranslator } from '@/i18n'
import type { ScreenshotPreviewPayload, SelectionActionItem } from '@/types/config'

interface SelectionRect {
  x: number
  y: number
  width: number
  height: number
}

interface Point {
  x: number
  y: number
}

const BUILTIN_VISION_ACTIONS = [
  { id: 'translate', icon: 'languages', labelKey: 'action.translate' as const },
  { id: 'ocr', icon: 'scan-text', labelKey: 'action.ocr' as const },
  { id: 'explain', icon: 'file-question', labelKey: 'action.explain' as const },
  { id: 'summary', icon: 'sparkles', labelKey: 'action.summary' as const },
]

function normalizeRect(start: Point, end: Point): SelectionRect {
  const x = Math.min(start.x, end.x)
  const y = Math.min(start.y, end.y)
  return {
    x,
    y,
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  }
}

function clampToViewport(x: number, y: number): Point {
  return {
    x: Math.max(0, Math.min(window.innerWidth, x)),
    y: Math.max(0, Math.min(window.innerHeight, y)),
  }
}

export const ScreenshotOverlay: FC = () => {
  const { config } = useConfig()
  const t = createTranslator(config?.general.language ?? 'zh-CN')

  const [preview, setPreview] = useState<ScreenshotPreviewPayload | null>(null)
  const [rect, setRect] = useState<SelectionRect | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [barSize, setBarSize] = useState({ width: 420, height: 40 })

  const dragStartRef = useRef<Point | null>(null)
  const barRef = useRef<HTMLDivElement>(null)

  const handleCancel = useCallback(() => {
    void invoke('cancel_screenshot')
  }, [])

  useEffect(() => {
    let active = true
    void invoke<ScreenshotPreviewPayload | null>('get_screenshot_preview')
      .then((payload) => {
        if (!active) return
        if (!payload) {
          void invoke('cancel_screenshot')
          return
        }
        setPreview(payload)
      })
      .catch(() => {
        if (active) void invoke('cancel_screenshot')
      })

    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        handleCancel()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleCancel])

  const customActions = useMemo(
    () => (config?.selection.actionItems ?? []).filter((a) => !a.isBuiltIn && a.enabled).slice(0, 4),
    [config?.selection.actionItems]
  )

  const showActionBar = !isDragging && Boolean(rect && rect.width >= 12 && rect.height >= 12)

  useLayoutEffect(() => {
    if (!showActionBar || !barRef.current) return
    const measured = barRef.current.getBoundingClientRect()
    if (measured.width > 0 && measured.height > 0) {
      setBarSize((prev) =>
        Math.abs(prev.width - measured.width) < 1 && Math.abs(prev.height - measured.height) < 1
          ? prev
          : { width: measured.width, height: measured.height }
      )
    }
  }, [showActionBar, customActions.length, config?.general.language])

  const scaleX = preview && window.innerWidth > 0 ? preview.width / window.innerWidth : window.devicePixelRatio || 1
  const scaleY = preview && window.innerHeight > 0 ? preview.height / window.innerHeight : window.devicePixelRatio || 1

  const toPhysicalCoords = useCallback(
    (r: SelectionRect) => {
      const x = Math.max(0, Math.round(r.x * scaleX))
      const y = Math.max(0, Math.round(r.y * scaleY))
      const width = Math.max(1, Math.round(r.width * scaleX))
      const height = Math.max(1, Math.round(r.height * scaleY))
      return { x, y, width, height }
    },
    [scaleX, scaleY]
  )

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (submitting) return
    if ((e.target as HTMLElement | null)?.closest('[data-screenshot-bar="true"]')) {
      return
    }
    if (e.button !== 0) return

    e.preventDefault()
    const start = clampToViewport(e.clientX, e.clientY)
    dragStartRef.current = start
    setIsDragging(true)
    setRect({ x: start.x, y: start.y, width: 0, height: 0 })
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDragging || !dragStartRef.current) return
    const current = clampToViewport(e.clientX, e.clientY)
    setRect(normalizeRect(dragStartRef.current, current))
  }

  const finishDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDragging) return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    const start = dragStartRef.current
    dragStartRef.current = null
    setIsDragging(false)
    if (!start) return

    const finalRect = normalizeRect(start, clampToViewport(e.clientX, e.clientY))
    if (finalRect.width < 12 || finalRect.height < 12) {
      setRect(null)
    } else {
      setRect(finalRect)
    }
  }

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (submitting) return
    if (rect) {
      dragStartRef.current = null
      setIsDragging(false)
      setRect(null)
    } else {
      handleCancel()
    }
  }

  const handleSubmitAction = async (opts: {
    actionId: string
    actionName: string
    isBuiltIn: boolean
    icon?: string
    prompt?: string
    modelProviderId?: string
    modelId?: string
  }) => {
    if (submitting || !rect) return
    setSubmitting(true)
    const { x, y, width, height } = toPhysicalCoords(rect)
    const sessionId = `screenshot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    try {
      await invoke('submit_screenshot_action', {
        request: {
          x,
          y,
          width,
          height,
          sessionId,
          actionId: opts.actionId,
          actionName: opts.actionName,
          isBuiltIn: opts.isBuiltIn,
          icon: opts.icon,
          prompt: opts.prompt,
          modelProviderId: opts.modelProviderId,
          modelId: opts.modelId,
        },
      })
    } catch {
      setSubmitting(false)
    }
  }

  const handleCopyRegion = async () => {
    if (submitting || !rect) return
    setSubmitting(true)
    const { x, y, width, height } = toPhysicalCoords(rect)
    try {
      await invoke('copy_screenshot_region', { x, y, width, height })
    } catch {
      setSubmitting(false)
    }
  }

  const hasCutout = Boolean(rect && rect.width >= 2 && rect.height >= 2)
  const showHint = !isDragging && (!rect || rect.width < 12 || rect.height < 12)

  const barPosition = useMemo(() => {
    if (!rect) return { left: 8, top: 8 }
    const placeAbove = rect.y + rect.height + 56 > window.innerHeight
    const rawTop = placeAbove ? rect.y - barSize.height - 8 : rect.y + rect.height + 8
    const top = Math.max(8, Math.min(rawTop, window.innerHeight - barSize.height - 8))
    const rawLeft = rect.x + rect.width / 2 - barSize.width / 2
    const left = Math.max(8, Math.min(rawLeft, window.innerWidth - barSize.width - 8))
    return { left, top }
  }, [rect, barSize.height, barSize.width])

  const physWidth = rect ? Math.round(rect.width * scaleX) : 0
  const physHeight = rect ? Math.round(rect.height * scaleY) : 0

  return (
    <div
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onContextMenu={handleContextMenu}
      className="fixed inset-0 h-screen w-screen cursor-crosshair overflow-hidden bg-black select-none"
    >
      {preview && (
        <img
          src={preview.dataUrl}
          alt=""
          draggable={false}
          className="pointer-events-none h-full w-full object-fill select-none"
        />
      )}

      {!hasCutout && <div className="pointer-events-none fixed inset-0 bg-black/35" />}

      {showHint && (
        <div className="pointer-events-none fixed top-5 left-1/2 z-20 -translate-x-1/2 rounded-full border border-white/15 bg-black/65 px-4 py-1.5 text-xs font-medium text-white shadow-lg backdrop-blur-md">
          {t('screenshot.hint')}
        </div>
      )}

      {hasCutout && rect && (
        <div
          style={{
            left: rect.x,
            top: rect.y,
            width: rect.width,
            height: rect.height,
            boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.48)',
          }}
          className="pointer-events-none fixed z-10 border-[1.5px] border-primary"
        >
          {/* 4 corner markers */}
          <span className="absolute -top-[3px] -left-[3px] size-1.5 rounded-[1px] bg-primary shadow-xs" />
          <span className="absolute -top-[3px] -right-[3px] size-1.5 rounded-[1px] bg-primary shadow-xs" />
          <span className="absolute -bottom-[3px] -left-[3px] size-1.5 rounded-[1px] bg-primary shadow-xs" />
          <span className="absolute -right-[3px] -bottom-[3px] size-1.5 rounded-[1px] bg-primary shadow-xs" />

          {/* Physical pixel dimension badge */}
          <div
            className={`absolute left-0 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[11px] leading-tight whitespace-nowrap text-white shadow-sm backdrop-blur-xs ${
              rect.y < 28 ? 'top-1.5 left-1.5' : '-top-6'
            }`}
          >
            {physWidth} × {physHeight}
          </div>
        </div>
      )}

      {showActionBar && rect && (
        <div
          ref={barRef}
          data-screenshot-bar="true"
          style={{ left: barPosition.left, top: barPosition.top }}
          className="animate-fade-in fixed z-30 flex cursor-default items-center gap-0.5 rounded-xl border border-border/90 bg-popover/95 px-1.5 py-1 text-popover-foreground shadow-[0_8px_28px_rgba(0,0,0,0.28)] backdrop-blur-md"
        >
          {BUILTIN_VISION_ACTIONS.map((item) => {
            const label = t(item.labelKey)
            return (
              <button
                key={item.id}
                type="button"
                disabled={submitting}
                onClick={() =>
                  void handleSubmitAction({
                    actionId: item.id,
                    actionName: label,
                    isBuiltIn: true,
                    icon: item.icon,
                  })
                }
                className="flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-50"
              >
                <SelectionActionIcon name={item.icon} size={14} className="text-primary" />
                <span>{label}</span>
              </button>
            )
          })}

          {customActions.map((item: SelectionActionItem) => (
            <button
              key={item.id}
              type="button"
              disabled={submitting}
              onClick={() =>
                void handleSubmitAction({
                  actionId: item.id,
                  actionName: item.name,
                  isBuiltIn: false,
                  icon: item.icon,
                  prompt: item.prompt,
                  modelProviderId: item.model?.providerId,
                  modelId: item.model?.modelId,
                })
              }
              className="flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-50"
            >
              <SelectionActionIcon name={item.icon} size={14} />
              <span>{item.name}</span>
            </button>
          ))}

          <div className="mx-0.5 h-4 w-px bg-border" />

          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleCopyRegion()}
            className="flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ClipboardCopy size={14} />
            <span>{t('screenshot.copyImage')}</span>
          </button>

          <button
            type="button"
            disabled={submitting}
            onClick={handleCancel}
            title={t('screenshot.cancel')}
            className="flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive hover:text-destructive-foreground disabled:cursor-not-allowed disabled:opacity-50"
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  )
}
