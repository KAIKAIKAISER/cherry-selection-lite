import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { FC, PointerEvent as ReactPointerEvent } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useConfig } from '@/hooks/useConfig'
import { createTranslator } from '@/i18n'
import type { ScreenshotPreviewPayload, WindowRect } from '@/types/config'
import { drawAnnotation, exportAnnotatedPngBase64 } from './canvasRenderer'
import { MagnifierHud } from './MagnifierHud'
import { ScreenshotToolbar } from './ScreenshotToolbar'
import type {
  Annotation,
  DrawTool,
  Point,
  ResizeHandle,
  SelectionRect,
  TextAnnotation,
  ToolStyle,
} from './types'
import {
  fontSizeForSize,
  mosaicBlockForSize,
  mosaicBrushRadiusForSize,
  QQ_PALETTE,
  stepRadiusForSize,
  strokeWidthForSize,
} from './types'

type InteractionMode =
  | { kind: 'idle' }
  | { kind: 'selecting'; startCss: Point; hoveredWindow: WindowRect | null; moved: boolean }
  | { kind: 'moving'; startCss: Point; originRect: SelectionRect }
  | { kind: 'resizing'; handle: ResizeHandle; startCss: Point; originRect: SelectionRect }
  | { kind: 'drawing'; tool: Exclude<DrawTool, 'text' | 'step'>; draft: Annotation }

interface TextDraft {
  id: string
  physX: number
  physY: number
  cssX: number
  cssY: number
  value: string
  color: string
  fontSize: number
}

const HANDLES: Array<{ id: ResizeHandle; cursor: string; posClass: string }> = [
  { id: 'nw', cursor: 'nwse-resize', posClass: '-top-[3.5px] -left-[3.5px]' },
  { id: 'n', cursor: 'ns-resize', posClass: '-top-[3.5px] left-1/2 -translate-x-1/2' },
  { id: 'ne', cursor: 'nesw-resize', posClass: '-top-[3.5px] -right-[3.5px]' },
  { id: 'e', cursor: 'ew-resize', posClass: 'top-1/2 -right-[3.5px] -translate-y-1/2' },
  { id: 'se', cursor: 'nwse-resize', posClass: '-right-[3.5px] -bottom-[3.5px]' },
  { id: 's', cursor: 'ns-resize', posClass: '-bottom-[3.5px] left-1/2 -translate-x-1/2' },
  { id: 'sw', cursor: 'nesw-resize', posClass: '-bottom-[3.5px] -left-[3.5px]' },
  { id: 'w', cursor: 'ew-resize', posClass: 'top-1/2 -left-[3.5px] -translate-y-1/2' },
]

function normalizeRect(start: Point, end: Point): SelectionRect {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  }
}

function clampToViewport(x: number, y: number, vw: number, vh: number): Point {
  return {
    x: Math.max(0, Math.min(vw, x)),
    y: Math.max(0, Math.min(vh, y)),
  }
}

function applyResize(
  origin: SelectionRect,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  vw: number,
  vh: number
): SelectionRect {
  let left = origin.x
  let top = origin.y
  let right = origin.x + origin.width
  let bottom = origin.y + origin.height

  if (handle.includes('w')) left = Math.max(0, Math.min(vw, left + dx))
  if (handle.includes('e')) right = Math.max(0, Math.min(vw, right + dx))
  if (handle.includes('n')) top = Math.max(0, Math.min(vh, top + dy))
  if (handle.includes('s')) bottom = Math.max(0, Math.min(vh, bottom + dy))

  return {
    x: Math.min(left, right),
    y: Math.min(top, bottom),
    width: Math.max(1, Math.abs(right - left)),
    height: Math.max(1, Math.abs(bottom - top)),
  }
}

function nextStepNumber(annotations: Annotation[]): number {
  let maxIdx = 0
  for (const a of annotations) {
    if (a.type === 'step' && a.index > maxIdx) maxIdx = a.index
  }
  return maxIdx + 1
}

function formatTimestampName(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `CherryShot_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.png`
}

function toHex(v: number): string {
  return v.toString(16).padStart(2, '0').toUpperCase()
}

function hitTestWindows(windows: WindowRect[], physX: number, physY: number): WindowRect | null {
  for (const wr of windows) {
    if (physX >= wr.x && physX <= wr.x + wr.width && physY >= wr.y && physY <= wr.y + wr.height) {
      return wr
    }
  }
  return null
}

export const ScreenshotOverlay: FC = () => {
  const { config } = useConfig()
  const t = createTranslator(config?.general.language ?? 'zh-CN')

  const [preview, setPreview] = useState<ScreenshotPreviewPayload | null>(null)
  const [viewport, setViewport] = useState({ width: window.innerWidth, height: window.innerHeight })
  const [sourceReady, setSourceReady] = useState(false)

  const [rect, setRect] = useState<SelectionRect | null>(null)
  const [isSelectionLocked, setIsSelectionLocked] = useState(false)
  const [hoveredWindow, setHoveredWindow] = useState<WindowRect | null>(null)
  const [cursorCss, setCursorCss] = useState<Point>({ x: window.innerWidth / 2, y: window.innerHeight / 2 })
  const [interaction, setInteraction] = useState<InteractionMode>({ kind: 'idle' })

  const [activeTool, setActiveTool] = useState<DrawTool | null>(null)
  const [toolStyle, setToolStyle] = useState<ToolStyle>({ color: QQ_PALETTE[0], size: 'md' })
  const [annotations, setAnnotations] = useState<Annotation[]>([])
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [toastMsg, setToastMsg] = useState<string | null>(null)

  const annotationsRef = useRef<Annotation[]>([])
  annotationsRef.current = annotations
  const redoStackRef = useRef<Annotation[]>([])
  const activeCaptureIdRef = useRef<number>(0)
  const bgCanvasRef = useRef<HTMLCanvasElement>(null)
  const sourceDataRef = useRef<Uint8ClampedArray | null>(null)
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null)
  const textAreaRef = useRef<HTMLTextAreaElement>(null)
  const toastTimerRef = useRef<number | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const committedTextOnSubmitRef = useRef(false)

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg)
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 1400)
  }, [])

  const handleCancel = useCallback(() => {
    void invoke('cancel_screenshot')
  }, [])

  const clearSessionState = useCallback((releaseCanvas: boolean) => {
    setInteraction({ kind: 'idle' })
    setRect(null)
    setIsSelectionLocked(false)
    setHoveredWindow(null)
    setActiveTool(null)
    setAnnotations([])
    redoStackRef.current = []
    setTextDraft(null)
    setSubmitting(false)
    setToastMsg(null)
    committedTextOnSubmitRef.current = false
    if (releaseCanvas) {
      activeCaptureIdRef.current = 0
      sourceDataRef.current = null
      setSourceReady(false)
      setPreview(null)
      const bg = bgCanvasRef.current
      if (bg) {
        bg.width = 1
        bg.height = 1
      }
    }
  }, [])

  // Paint raw RGBA frame straight onto visible <canvas>, then reveal after double rAF to eliminate flash
  const loadCapture = useCallback(
    async (meta: ScreenshotPreviewPayload) => {
      if (meta.captureId === activeCaptureIdRef.current) return
      activeCaptureIdRef.current = meta.captureId

      try {
        const buf = await invoke<ArrayBuffer>('get_screenshot_rgba')
        if (activeCaptureIdRef.current !== meta.captureId) return

        const expectedLen = meta.width * meta.height * 4
        const rgba = new Uint8ClampedArray(buf)
        if (rgba.byteLength !== expectedLen) {
          void invoke('cancel_screenshot')
          return
        }

        const canvas = bgCanvasRef.current
        if (canvas) {
          canvas.width = meta.width
          canvas.height = meta.height
          const ctx = canvas.getContext('2d')
          if (ctx) {
            ctx.putImageData(new ImageData(rgba, meta.width, meta.height), 0, 0)
          }
        }

        sourceDataRef.current = rgba
        clearSessionState(false)

        const vw = window.innerWidth
        const vh = window.innerHeight
        const sx = vw > 0 ? meta.width / vw : 1
        const sy = vh > 0 ? meta.height / vh : 1
        setViewport({ width: vw, height: vh })
        setCursorCss({ x: meta.cursorX / sx, y: meta.cursorY / sy })
        setHoveredWindow(hitTestWindows(meta.windows, meta.cursorX, meta.cursorY))
        setPreview(meta)
        setSourceReady(true)

        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (activeCaptureIdRef.current === meta.captureId) {
              void invoke('show_screenshot_overlay', { captureId: meta.captureId })
            }
          })
        })
      } catch {
        if (activeCaptureIdRef.current === meta.captureId) {
          void invoke('cancel_screenshot')
        }
      }
    },
    [clearSessionState]
  )

  // Track viewport size in case OS/Tauri updates window bounds after SetWindowPos
  useEffect(() => {
    const onResize = () => setViewport({ width: window.innerWidth, height: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Initial pull + warm-window reuse listeners
  useEffect(() => {
    let active = true
    void invoke<ScreenshotPreviewPayload | null>('get_screenshot_preview')
      .then((payload) => {
        if (!active || !payload) return
        void loadCapture(payload)
      })
      .catch(() => {
        if (active) void invoke('cancel_screenshot')
      })

    const unlistenReady = listen<ScreenshotPreviewPayload>('screenshot:ready', (event) => {
      if (!active) return
      void loadCapture(event.payload)
    })

    const unlistenClear = listen('screenshot:clear', () => {
      if (!active) return
      clearSessionState(true)
    })

    return () => {
      active = false
      void unlistenReady.then((u) => u())
      void unlistenClear.then((u) => u())
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    }
  }, [loadCapture, clearSessionState])

  const scaleX = preview && viewport.width > 0 ? preview.width / viewport.width : window.devicePixelRatio || 1
  const scaleY = preview && viewport.height > 0 ? preview.height / viewport.height : window.devicePixelRatio || 1

  const toPhysicalPoint = useCallback(
    (p: Point): Point => ({ x: p.x * scaleX, y: p.y * scaleY }),
    [scaleX, scaleY]
  )

  const toPhysicalRect = useCallback(
    (r: SelectionRect): SelectionRect => {
      const maxW = preview?.width ?? Math.round(viewport.width * scaleX)
      const maxH = preview?.height ?? Math.round(viewport.height * scaleY)
      const x = Math.max(0, Math.min(maxW - 1, Math.round(r.x * scaleX)))
      const y = Math.max(0, Math.min(maxH - 1, Math.round(r.y * scaleY)))
      const width = Math.max(1, Math.min(maxW - x, Math.round(r.width * scaleX)))
      const height = Math.max(1, Math.min(maxH - y, Math.round(r.height * scaleY)))
      return { x, y, width, height }
    },
    [preview, viewport.width, viewport.height, scaleX, scaleY]
  )

  const toCssRect = useCallback(
    (wr: WindowRect): SelectionRect => ({
      x: wr.x / scaleX,
      y: wr.y / scaleY,
      width: wr.width / scaleX,
      height: wr.height / scaleY,
    }),
    [scaleX, scaleY]
  )

  // Include ALL enabled custom actions inline (no overflow dropdown)
  const customActions = useMemo(
    () => (config?.selection.actionItems ?? []).filter((a) => !a.isBuiltIn && a.enabled),
    [config?.selection.actionItems]
  )

  // Focus inline textarea when created
  useEffect(() => {
    if (textDraft && textAreaRef.current) {
      textAreaRef.current.focus()
    }
  }, [textDraft?.id])

  // Render annotations onto live overlay canvas clipped to selection
  useEffect(() => {
    const canvas = overlayCanvasRef.current
    if (!canvas || !rect || !preview) return
    const physCrop = toPhysicalRect(rect)
    const targetW = Math.max(1, Math.round(physCrop.width))
    const targetH = Math.max(1, Math.round(physCrop.height))
    if (canvas.width !== targetW) canvas.width = targetW
    if (canvas.height !== targetH) canvas.height = targetH

    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, targetW, targetH)

    const srcData = sourceDataRef.current
    for (const ann of annotations) {
      drawAnnotation(ctx, ann, srcData, preview.width, preview.height, -physCrop.x, -physCrop.y)
    }
    if (interaction.kind === 'drawing') {
      drawAnnotation(ctx, interaction.draft, srcData, preview.width, preview.height, -physCrop.x, -physCrop.y)
    }
  }, [annotations, interaction, rect, preview, sourceReady, toPhysicalRect])

  const commitTextDraft = useCallback(
    (draftOverride?: TextDraft | null): Annotation[] => {
      const target = draftOverride !== undefined ? draftOverride : textDraft
      if (!target) return annotations
      const trimmed = target.value.replace(/\s+$/, '')
      setTextDraft(null)
      if (!trimmed) return annotations

      const newAnn: TextAnnotation = {
        id: target.id,
        type: 'text',
        x: target.physX,
        y: target.physY,
        text: trimmed,
        color: target.color,
        fontSize: target.fontSize,
      }
      const next = [...annotations, newAnn]
      setAnnotations(next)
      redoStackRef.current = []
      return next
    },
    [annotations, textDraft]
  )

  const buildExportPayload = useCallback(
    (finalRect: SelectionRect, finalAnnotations: Annotation[]) => {
      const phys = toPhysicalRect(finalRect)
      let annotatedPngBase64: string | undefined
      if (finalAnnotations.length > 0 && bgCanvasRef.current) {
        const b64 = exportAnnotatedPngBase64(
          bgCanvasRef.current,
          sourceDataRef.current,
          phys,
          finalAnnotations
        )
        if (b64) annotatedPngBase64 = b64
      }
      return { phys, annotatedPngBase64 }
    },
    [toPhysicalRect]
  )

  const handleCopyDone = useCallback(async () => {
    if (submitting || !rect) return
    committedTextOnSubmitRef.current = true
    const finalAnnotations = commitTextDraft()
    setSubmitting(true)
    const { phys, annotatedPngBase64 } = buildExportPayload(rect, finalAnnotations)
    try {
      await invoke('copy_screenshot_region', {
        x: phys.x,
        y: phys.y,
        width: phys.width,
        height: phys.height,
        annotatedPngBase64,
      })
    } catch {
      committedTextOnSubmitRef.current = false
      setSubmitting(false)
    }
  }, [submitting, rect, commitTextDraft, buildExportPayload])

  const handleSaveFile = useCallback(async () => {
    if (submitting || !rect) return
    committedTextOnSubmitRef.current = true
    const finalAnnotations = commitTextDraft()
    setSubmitting(true)
    const { phys, annotatedPngBase64 } = buildExportPayload(rect, finalAnnotations)
    try {
      await invoke('save_screenshot_file', {
        x: phys.x,
        y: phys.y,
        width: phys.width,
        height: phys.height,
        suggestedName: formatTimestampName(),
        annotatedPngBase64,
      })
    } catch {
      committedTextOnSubmitRef.current = false
      setSubmitting(false)
    }
  }, [submitting, rect, commitTextDraft, buildExportPayload])

  const handleVisionAction = useCallback(
    async (opts: {
      actionId: string
      actionName: string
      isBuiltIn: boolean
      icon?: string
      prompt?: string
      modelProviderId?: string
      modelId?: string
    }) => {
      if (submitting || !rect) return
      committedTextOnSubmitRef.current = true
      const finalAnnotations = commitTextDraft()
      setSubmitting(true)
      const { phys, annotatedPngBase64 } = buildExportPayload(rect, finalAnnotations)
      const sessionId = `screenshot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      try {
        await invoke('submit_screenshot_action', {
          request: {
            x: phys.x,
            y: phys.y,
            width: phys.width,
            height: phys.height,
            sessionId,
            actionId: opts.actionId,
            actionName: opts.actionName,
            isBuiltIn: opts.isBuiltIn,
            icon: opts.icon,
            prompt: opts.prompt,
            modelProviderId: opts.modelProviderId,
            modelId: opts.modelId,
            annotatedPngBase64,
          },
        })
      } catch {
        committedTextOnSubmitRef.current = false
        setSubmitting(false)
      }
    },
    [submitting, rect, commitTextDraft, buildExportPayload]
  )

  const handleUndo = useCallback(() => {
    if (textDraft) {
      setTextDraft(null)
      return
    }
    const prev = annotationsRef.current
    if (prev.length === 0) return
    const last = prev[prev.length - 1]
    redoStackRef.current = [...redoStackRef.current, last]
    setAnnotations(prev.slice(0, -1))
  }, [textDraft])

  const handleRedo = useCallback(() => {
    const stack = redoStackRef.current
    if (stack.length === 0) return
    const last = stack[stack.length - 1]
    redoStackRef.current = stack.slice(0, -1)
    setAnnotations((a) => [...a, last])
  }, [])

  const handleSelectTool = useCallback(
    (tool: DrawTool) => {
      if (textDraft) commitTextDraft()
      setActiveTool((prev) => (prev === tool ? null : tool))
    },
    [textDraft, commitTextDraft]
  )

  const handleCopyColor = useCallback(() => {
    const src = sourceDataRef.current
    if (!src || !preview) return
    const px = Math.max(0, Math.min(preview.width - 1, Math.floor(cursorCss.x * scaleX)))
    const py = Math.max(0, Math.min(preview.height - 1, Math.floor(cursorCss.y * scaleY)))
    const idx = (py * preview.width + px) * 4
    const hex = `#${toHex(src[idx] ?? 0)}${toHex(src[idx + 1] ?? 0)}${toHex(src[idx + 2] ?? 0)}`
    void invoke('copy_to_clipboard', { text: hex }).then(() => {
      showToast(`${t('screenshot.colorCopied')} ${hex}`)
    })
  }, [preview, cursorCss.x, cursorCss.y, scaleX, scaleY, showToast, t])

  const resetToHover = useCallback(() => {
    setTextDraft(null)
    setInteraction({ kind: 'idle' })
    setRect(null)
    setIsSelectionLocked(false)
    setActiveTool(null)
    setAnnotations([])
    redoStackRef.current = []
  }, [])

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const inTextarea = target?.tagName === 'TEXTAREA'

      if (e.key === 'Escape') {
        e.preventDefault()
        if (textDraft) {
          commitTextDraft()
        } else {
          handleCancel()
        }
        return
      }

      if (inTextarea) {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault()
          commitTextDraft()
        }
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) handleRedo()
        else handleUndo()
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        handleRedo()
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (rect && isSelectionLocked) {
          e.preventDefault()
          void handleSaveFile()
        }
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        if (rect && isSelectionLocked) {
          e.preventDefault()
          void handleCopyDone()
        }
        return
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'c') {
        e.preventDefault()
        handleCopyColor()
        return
      }

      if (e.key === 'Enter' && rect && isSelectionLocked) {
        e.preventDefault()
        void handleCopyDone()
        return
      }

      if (rect && isSelectionLocked && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault()
        setRect((prev) => {
          if (!prev) return prev
          const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
          const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
          return {
            ...prev,
            x: Math.max(0, Math.min(viewport.width - prev.width, prev.x + dx)),
            y: Math.max(0, Math.min(viewport.height - prev.height, prev.y + dy)),
          }
        })
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    textDraft,
    commitTextDraft,
    handleCancel,
    handleUndo,
    handleRedo,
    rect,
    isSelectionLocked,
    handleSaveFile,
    handleCopyDone,
    handleCopyColor,
    viewport.width,
    viewport.height,
  ])

  const findWindowAtCss = useCallback(
    (cssPt: Point): WindowRect | null => {
      if (!preview?.windows?.length) return null
      return hitTestWindows(preview.windows, cssPt.x * scaleX, cssPt.y * scaleY)
    },
    [preview, scaleX, scaleY]
  )

  const pointInRect = (p: Point, r: SelectionRect) =>
    p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height

  const handleResizePointerDown = (e: ReactPointerEvent<HTMLDivElement>, handle: ResizeHandle) => {
    if (submitting || !rect || e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    if (textDraft) commitTextDraft()
    setInteraction({
      kind: 'resizing',
      handle,
      startCss: clampToViewport(e.clientX, e.clientY, viewport.width, viewport.height),
      originRect: rect,
    })
    rootRef.current?.setPointerCapture(e.pointerId)
  }

  const handleRootPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (submitting) return
    const target = e.target as HTMLElement | null
    if (target?.closest('[data-screenshot-bar="true"]') || target?.closest('[data-screenshot-text="true"]')) {
      return
    }
    if (e.button !== 0) return

    e.preventDefault()
    const pt = clampToViewport(e.clientX, e.clientY, viewport.width, viewport.height)
    setCursorCss(pt)

    if (!isSelectionLocked || !rect) {
      const hovered = findWindowAtCss(pt)
      setInteraction({ kind: 'selecting', startCss: pt, hoveredWindow: hovered, moved: false })
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }

    if (textDraft) {
      commitTextDraft()
      return
    }

    if (pointInRect(pt, rect)) {
      if (!activeTool) {
        setInteraction({ kind: 'moving', startCss: pt, originRect: rect })
        e.currentTarget.setPointerCapture(e.pointerId)
        return
      }

      const physPt = toPhysicalPoint(pt)
      if (activeTool === 'text') {
        setTextDraft({
          id: `txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          physX: physPt.x,
          physY: physPt.y,
          cssX: pt.x,
          cssY: pt.y,
          value: '',
          color: toolStyle.color,
          fontSize: fontSizeForSize(toolStyle.size),
        })
        return
      }

      if (activeTool === 'step') {
        const nextIdx = nextStepNumber(annotations)
        setAnnotations((prev) => [
          ...prev,
          {
            id: `step-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            type: 'step',
            x: physPt.x,
            y: physPt.y,
            index: nextIdx,
            color: toolStyle.color,
            radius: stepRadiusForSize(toolStyle.size),
          },
        ])
        redoStackRef.current = []
        return
      }

      const id = `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      const sw = strokeWidthForSize(toolStyle.size)
      let draft: Annotation
      switch (activeTool) {
        case 'rect':
          draft = { id, type: 'rect', x: physPt.x, y: physPt.y, width: 0, height: 0, color: toolStyle.color, strokeWidth: sw }
          break
        case 'ellipse':
          draft = { id, type: 'ellipse', x: physPt.x, y: physPt.y, width: 0, height: 0, color: toolStyle.color, strokeWidth: sw }
          break
        case 'arrow':
          draft = { id, type: 'arrow', x1: physPt.x, y1: physPt.y, x2: physPt.x, y2: physPt.y, color: toolStyle.color, strokeWidth: sw }
          break
        case 'brush':
          draft = { id, type: 'brush', points: [physPt], color: toolStyle.color, strokeWidth: sw }
          break
        case 'mosaic':
          draft = {
            id,
            type: 'mosaic',
            points: [physPt],
            blockSize: mosaicBlockForSize(toolStyle.size),
            brushRadius: mosaicBrushRadiusForSize(toolStyle.size),
          }
          break
      }

      setInteraction({ kind: 'drawing', tool: activeTool, draft })
      e.currentTarget.setPointerCapture(e.pointerId)
    } else if (!activeTool && annotations.length === 0) {
      const hovered = findWindowAtCss(pt)
      setIsSelectionLocked(false)
      setRect(null)
      setInteraction({ kind: 'selecting', startCss: pt, hoveredWindow: hovered, moved: false })
      e.currentTarget.setPointerCapture(e.pointerId)
    }
  }

  const handleRootPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const pt = clampToViewport(e.clientX, e.clientY, viewport.width, viewport.height)
    setCursorCss(pt)

    if (interaction.kind === 'idle') {
      if (!isSelectionLocked) {
        setHoveredWindow(findWindowAtCss(pt))
      }
      return
    }

    if (interaction.kind === 'selecting') {
      const dist = Math.hypot(pt.x - interaction.startCss.x, pt.y - interaction.startCss.y)
      if (!interaction.moved && dist >= 5) {
        setInteraction({ ...interaction, moved: true })
        setRect(normalizeRect(interaction.startCss, pt))
      } else if (interaction.moved) {
        setRect(normalizeRect(interaction.startCss, pt))
      }
      return
    }

    if (interaction.kind === 'moving') {
      const dx = pt.x - interaction.startCss.x
      const dy = pt.y - interaction.startCss.y
      const nx = Math.max(0, Math.min(viewport.width - interaction.originRect.width, interaction.originRect.x + dx))
      const ny = Math.max(0, Math.min(viewport.height - interaction.originRect.height, interaction.originRect.y + dy))
      setRect({ ...interaction.originRect, x: nx, y: ny })
      return
    }

    if (interaction.kind === 'resizing') {
      const dx = pt.x - interaction.startCss.x
      const dy = pt.y - interaction.startCss.y
      setRect(applyResize(interaction.originRect, interaction.handle, dx, dy, viewport.width, viewport.height))
      return
    }

    if (interaction.kind === 'drawing') {
      const clampedCss = rect
        ? {
            x: Math.max(rect.x, Math.min(rect.x + rect.width, pt.x)),
            y: Math.max(rect.y, Math.min(rect.y + rect.height, pt.y)),
          }
        : pt
      const physPt = toPhysicalPoint(clampedCss)
      const d = interaction.draft
      let nextDraft: Annotation = d

      if (d.type === 'rect' || d.type === 'ellipse') {
        nextDraft = { ...d, width: physPt.x - d.x, height: physPt.y - d.y }
      } else if (d.type === 'arrow') {
        nextDraft = { ...d, x2: physPt.x, y2: physPt.y }
      } else if (d.type === 'brush' || d.type === 'mosaic') {
        nextDraft = { ...d, points: [...d.points, physPt] }
      }

      setInteraction({ ...interaction, draft: nextDraft })
    }
  }

  const finishInteraction = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (interaction.kind === 'idle') return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }

    const current = interaction
    setInteraction({ kind: 'idle' })

    if (current.kind === 'selecting') {
      const pt = clampToViewport(e.clientX, e.clientY, viewport.width, viewport.height)
      if (!current.moved && current.hoveredWindow) {
        setRect(toCssRect(current.hoveredWindow))
        setIsSelectionLocked(true)
        setHoveredWindow(null)
      } else {
        const finalRect = normalizeRect(current.startCss, pt)
        if (finalRect.width >= 12 && finalRect.height >= 12) {
          setRect(finalRect)
          setIsSelectionLocked(true)
          setHoveredWindow(null)
        } else {
          setRect(null)
          setIsSelectionLocked(false)
        }
      }
      return
    }

    if (current.kind === 'drawing') {
      let finalized: Annotation | null = current.draft
      if (finalized.type === 'rect' || finalized.type === 'ellipse') {
        const nw = Math.abs(finalized.width)
        const nh = Math.abs(finalized.height)
        if (nw < 3 && nh < 3) {
          finalized = null
        } else {
          finalized = {
            ...finalized,
            x: finalized.width < 0 ? finalized.x + finalized.width : finalized.x,
            y: finalized.height < 0 ? finalized.y + finalized.height : finalized.y,
            width: nw,
            height: nh,
          }
        }
      } else if (finalized.type === 'arrow') {
        if (Math.hypot(finalized.x2 - finalized.x1, finalized.y2 - finalized.y1) < 4) {
          finalized = null
        }
      }

      if (finalized) {
        setAnnotations((prev) => [...prev, finalized!])
        redoStackRef.current = []
      }
    }
  }

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (submitting) return
    if (textDraft) {
      commitTextDraft()
    } else if (rect || isSelectionLocked) {
      resetToHover()
    } else {
      handleCancel()
    }
  }

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (submitting || !isSelectionLocked || !rect || activeTool) return
    const target = e.target as HTMLElement | null
    if (target?.closest('[data-screenshot-bar="true"]')) return
    const pt = { x: e.clientX, y: e.clientY }
    if (pointInRect(pt, rect)) {
      void handleCopyDone()
    }
  }

  const activeDisplayRect: SelectionRect | null = useMemo(() => {
    if (rect && rect.width >= 2 && rect.height >= 2) return rect
    if (!isSelectionLocked && hoveredWindow && interaction.kind === 'idle') {
      return toCssRect(hoveredWindow)
    }
    return null
  }, [rect, isSelectionLocked, hoveredWindow, interaction.kind, toCssRect])

  const showToolbar =
    isSelectionLocked &&
    Boolean(rect && rect.width >= 12 && rect.height >= 12) &&
    interaction.kind !== 'selecting' &&
    interaction.kind !== 'resizing' &&
    interaction.kind !== 'moving'
  const showMagnifier =
    sourceReady && (!isSelectionLocked || interaction.kind === 'selecting' || interaction.kind === 'resizing')
  const selectionPhys = activeDisplayRect ? toPhysicalRect(activeDisplayRect) : null
  const cursorPhys = { x: cursorCss.x * scaleX, y: cursorCss.y * scaleY }
  const isHoverPreview = !isSelectionLocked && interaction.kind === 'idle' && Boolean(hoveredWindow)

  const rootCursor =
    interaction.kind === 'moving'
      ? 'cursor-grabbing'
      : activeTool === 'text'
        ? 'cursor-text'
        : isSelectionLocked && !activeTool
          ? 'cursor-default'
          : 'cursor-crosshair'

  return (
    <div
      ref={rootRef}
      onPointerDown={handleRootPointerDown}
      onPointerMove={handleRootPointerMove}
      onPointerUp={finishInteraction}
      onPointerCancel={finishInteraction}
      onContextMenu={handleContextMenu}
      onDoubleClick={handleDoubleClick}
      className={`fixed inset-0 h-screen w-screen overflow-hidden bg-black select-none ${rootCursor}`}
    >
      {/* Direct raw RGBA background canvas — zero PNG encode/decode */}
      <canvas ref={bgCanvasRef} className="pointer-events-none block h-full w-full select-none" />

      {!activeDisplayRect && sourceReady && <div className="pointer-events-none fixed inset-0 bg-black/38" />}

      {/* Top Hint Pill */}
      {sourceReady && !isSelectionLocked && interaction.kind === 'idle' && (
        <div className="pointer-events-none fixed top-5 left-1/2 z-20 -translate-x-1/2 rounded-full border border-white/15 bg-black/68 px-4 py-1.5 text-xs font-medium text-white shadow-lg backdrop-blur-md">
          {t('screenshot.hint')}
        </div>
      )}

      {/* Selection / Window Auto-Detect Cutout (QQ blue #1677ff) */}
      {activeDisplayRect && selectionPhys && (
        <div
          style={{
            left: activeDisplayRect.x,
            top: activeDisplayRect.y,
            width: activeDisplayRect.width,
            height: activeDisplayRect.height,
            boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.48)',
          }}
          className={`fixed z-10 border-[1.5px] ${
            isHoverPreview
              ? 'pointer-events-none border-[#1677ff]/90'
              : activeTool
                ? 'cursor-crosshair border-[#1677ff]'
                : 'cursor-move border-[#1677ff]'
          }`}
        >
          {/* Clipped Live Annotation Canvas */}
          {isSelectionLocked && (
            <canvas
              ref={overlayCanvasRef}
              className="pointer-events-none absolute inset-0 h-full w-full"
            />
          )}

          {/* Physical Dimension Badge */}
          <div
            className={`pointer-events-none absolute left-0 rounded-[3px] bg-black/78 px-1.5 py-0.5 font-mono text-[11px] leading-tight whitespace-nowrap text-white shadow-sm backdrop-blur-xs ${
              activeDisplayRect.y < 26 ? 'top-1.5 left-1.5' : '-top-[22px]'
            }`}
          >
            {selectionPhys.width} × {selectionPhys.height}
          </div>

          {/* 8 Interactive QQ-Style Solid Blue Resize Handles */}
          {isSelectionLocked &&
            HANDLES.map((h) => (
              <div
                key={h.id}
                onPointerDown={(e) => handleResizePointerDown(e, h.id)}
                style={{ cursor: h.cursor }}
                className={`absolute z-20 size-[7px] rounded-[1px] border border-white bg-[#1677ff] shadow-xs ${h.posClass}`}
              />
            ))}
        </div>
      )}

      {/* Inline Text Editor */}
      {textDraft && (
        <textarea
          ref={textAreaRef}
          data-screenshot-text="true"
          value={textDraft.value}
          onChange={(e) => setTextDraft({ ...textDraft, value: e.target.value })}
          onBlur={() => {
            if (!committedTextOnSubmitRef.current) {
              commitTextDraft()
            }
          }}
          placeholder={t('screenshot.textPlaceholder')}
          rows={1}
          style={{
            left: textDraft.cssX,
            top: textDraft.cssY,
            color: textDraft.color,
            fontSize: `${Math.max(12, Math.round(textDraft.fontSize / scaleY))}px`,
            lineHeight: 1.28,
            fontFamily: '"Noto Sans SC Variable", "Microsoft YaHei", sans-serif',
            textShadow: '0 1px 3px rgba(0,0,0,0.55)',
          }}
          className="fixed z-35 min-w-[120px] max-w-[420px] resize rounded border border-[#1677ff]/80 bg-black/25 px-1 py-0.5 font-semibold outline-none backdrop-blur-[1px]"
        />
      )}

      {/* Floating Magnifier HUD */}
      {showMagnifier && preview && (
        <MagnifierHud
          cursorCss={cursorCss}
          cursorPhys={cursorPhys}
          selectionPhys={selectionPhys}
          sourceData={sourceDataRef.current}
          sourceWidth={preview.width}
          sourceHeight={preview.height}
          copyColorHint={config?.general.language.startsWith('en') ? 'C Copy color' : 'C 复制色值'}
        />
      )}

      {/* Classic QQ Single-Row Icon-Only Toolbar */}
      {showToolbar && rect && (
        <ScreenshotToolbar
          rect={rect}
          activeTool={activeTool}
          toolStyle={toolStyle}
          canUndo={annotations.length > 0 || Boolean(textDraft)}
          submitting={submitting}
          customActions={customActions}
          t={t}
          onSelectTool={handleSelectTool}
          onChangeStyle={setToolStyle}
          onUndo={handleUndo}
          onVisionAction={(opts) => void handleVisionAction(opts)}
          onSave={() => void handleSaveFile()}
          onCopyDone={() => void handleCopyDone()}
          onCancel={handleCancel}
        />
      )}

      {/* Brief Color Copy Toast */}
      {toastMsg && (
        <div className="animate-fade-in pointer-events-none fixed top-14 left-1/2 z-50 -translate-x-1/2 rounded-full border border-white/15 bg-black/80 px-3.5 py-1 text-xs font-medium text-white shadow-lg backdrop-blur-md">
          {toastMsg}
        </div>
      )}
    </div>
  )
}
