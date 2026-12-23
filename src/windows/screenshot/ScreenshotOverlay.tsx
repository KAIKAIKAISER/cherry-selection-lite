import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { FC, PointerEvent as ReactPointerEvent } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useConfig } from '@/hooks/useConfig'
import { createTranslator } from '@/i18n'
import type { ScreenshotPreviewPayload, WindowRect } from '@/types/config'
import {
  type AnnotationHandle,
  applyStylePatch,
  constrainDrawDraft,
  hitTestAnnotation,
  hitTestAnnotationHandle,
  resizeAnnotation,
  translateAnnotation,
} from './annotationHitTest'
import { drawAnnotation, drawSelectionGizmo, exportAnnotatedPngBase64 } from './canvasRenderer'
import { MagnifierHud, type MagnifierHudHandle } from './MagnifierHud'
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
  QQ_PALETTE,
  stepRadiusForSize,
  strokeWidthForSize,
} from './types'

type InteractionMode =
  | { kind: 'idle' }
  | { kind: 'selecting'; startCss: Point; hoveredWindow: WindowRect | null; moved: boolean }
  | { kind: 'moving'; startCss: Point; originRect: SelectionRect }
  | { kind: 'resizing'; handle: ResizeHandle; startCss: Point; originRect: SelectionRect }
  | { kind: 'drawing'; tool: Exclude<DrawTool, 'text' | 'step'>; startPhys: Point; draft: Annotation }
  | {
      kind: 'moving-ann'
      annId: string
      startPhys: Point
      originAnn: Annotation
      originAnnotations: Annotation[]
      moved: boolean
    }
  | {
      kind: 'resizing-ann'
      annId: string
      handle: AnnotationHandle
      startPhys: Point
      originAnn: Annotation
      originAnnotations: Annotation[]
      moved: boolean
    }

interface TextDraft {
  id: string
  editingId?: string
  physX: number
  physY: number
  cssX: number
  cssY: number
  value: string
  color: string
  fontSize: number
}

const DEFAULT_TOOL_STYLE: ToolStyle = {
  color: QQ_PALETTE[0],
  size: 'md',
  fontSize: 18,
  mosaicMode: 'pixel',
  mosaicIntensity: 12,
  brushHighlighter: false,
}

const HANDLES: Array<{ id: ResizeHandle; cursor: string; posClass: string }> = [
  { id: 'nw', cursor: 'nwse-resize', posClass: '-top-[3px] -left-[3px]' },
  { id: 'n', cursor: 'ns-resize', posClass: '-top-[3px] left-1/2 -translate-x-1/2' },
  { id: 'ne', cursor: 'nesw-resize', posClass: '-top-[3px] -right-[3px]' },
  { id: 'e', cursor: 'ew-resize', posClass: 'top-1/2 -right-[3px] -translate-y-1/2' },
  { id: 'se', cursor: 'nwse-resize', posClass: '-right-[3px] -bottom-[3px]' },
  { id: 's', cursor: 'ns-resize', posClass: '-bottom-[3px] left-1/2 -translate-x-1/2' },
  { id: 'sw', cursor: 'nesw-resize', posClass: '-bottom-[3px] -left-[3px]' },
  { id: 'w', cursor: 'ew-resize', posClass: 'top-1/2 -left-[3px] -translate-y-1/2' },
]

function cursorForAnnHandle(handle: AnnotationHandle): string {
  switch (handle) {
    case 'nw':
    case 'se':
      return 'nwse-resize'
    case 'ne':
    case 'sw':
      return 'nesw-resize'
    case 'n':
    case 's':
      return 'ns-resize'
    case 'e':
    case 'w':
      return 'ew-resize'
    case 'start':
    case 'end':
      return 'pointer'
  }
}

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

function hitTestWindowsAll(windows: WindowRect[], physX: number, physY: number): WindowRect[] {
  const hits: WindowRect[] = []
  for (const wr of windows) {
    if (physX >= wr.x && physX <= wr.x + wr.width && physY >= wr.y && physY <= wr.y + wr.height) {
      hits.push(wr)
    }
  }
  return hits
}

function sameWindowRect(a: WindowRect | null, b: WindowRect | null): boolean {
  if (!a || !b) return a === b
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

function setBox(el: HTMLDivElement | null, left: number, top: number, width: number, height: number) {
  if (!el) return
  if (width <= 0 || height <= 0) {
    el.style.display = 'none'
    return
  }
  el.style.display = 'block'
  el.style.left = `${left}px`
  el.style.top = `${top}px`
  el.style.width = `${width}px`
  el.style.height = `${height}px`
}

export const ScreenshotOverlay: FC = () => {
  const { config } = useConfig()
  const t = createTranslator(config?.general.language ?? 'zh-CN')

  const [preview, setPreview] = useState<ScreenshotPreviewPayload | null>(null)
  const [viewport, setViewport] = useState({ width: window.innerWidth, height: window.innerHeight })
  const [sourceReady, setSourceReady] = useState(false)

  const [rect, setRect] = useState<SelectionRect | null>(null)
  const [isSelectionLocked, setIsSelectionLocked] = useState(false)
  const [isInteracting, setIsInteracting] = useState(false)
  const [toolbarVisible, setToolbarVisible] = useState(true)

  const [activeTool, setActiveTool] = useState<DrawTool | null>(null)
  const [toolStyle, setToolStyle] = useState<ToolStyle>(DEFAULT_TOOL_STYLE)
  const [annotations, setAnnotations] = useState<Annotation[]>([])
  const [selectedAnnId, setSelectedAnnId] = useState<string | null>(null)
  const [historyMeta, setHistoryMeta] = useState({ canUndo: false, canRedo: false })
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null)
  const [hoverCursorCss, setHoverCursorCss] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [toastMsg, setToastMsg] = useState<string | null>(null)

  // Hot-path refs (zero React re-renders during drag/move/resize/hover)
  const previewRef = useRef<ScreenshotPreviewPayload | null>(null)
  previewRef.current = preview
  const viewportRef = useRef(viewport)
  viewportRef.current = viewport
  const rectRef = useRef<SelectionRect | null>(null)
  const lockedRef = useRef(false)
  lockedRef.current = isSelectionLocked
  const hoveredWinRef = useRef<WindowRect | null>(null)
  const tabIndexRef = useRef<number>(0)
  const primaryHitRef = useRef<WindowRect | null>(null)
  const cursorCssRef = useRef<Point>({ x: window.innerWidth / 2, y: window.innerHeight / 2 })
  const shiftPressedRef = useRef(false)
  const interactionRef = useRef<InteractionMode>({ kind: 'idle' })
  const annotationsRef = useRef<Annotation[]>([])
  annotationsRef.current = annotations
  const selectedAnnIdRef = useRef<string | null>(null)
  selectedAnnIdRef.current = selectedAnnId
  const activeToolRef = useRef<DrawTool | null>(null)
  activeToolRef.current = activeTool
  const editingTextIdRef = useRef<string | undefined>(undefined)
  editingTextIdRef.current = textDraft?.editingId

  const historyRef = useRef<Annotation[][]>([])
  const redoHistoryRef = useRef<Annotation[][]>([])
  const activeCaptureIdRef = useRef<number>(0)
  const committedTextOnSubmitRef = useRef(false)
  const rafIdRef = useRef<number | null>(null)
  const pendingMoveRef = useRef<{ x: number; y: number; shiftKey: boolean } | null>(null)
  const toastTimerRef = useRef<number | null>(null)

  // Direct DOM refs
  const rootRef = useRef<HTMLDivElement>(null)
  const bgCanvasRef = useRef<HTMLCanvasElement>(null)
  const sourceDataRef = useRef<Uint8ClampedArray | null>(null)
  const scrimFullRef = useRef<HTMLDivElement>(null)
  const scrimTopRef = useRef<HTMLDivElement>(null)
  const scrimBottomRef = useRef<HTMLDivElement>(null)
  const scrimLeftRef = useRef<HTMLDivElement>(null)
  const scrimRightRef = useRef<HTMLDivElement>(null)
  const cutoutRef = useRef<HTMLDivElement>(null)
  const dimBadgeRef = useRef<HTMLDivElement>(null)
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null)
  const magnifierRef = useRef<MagnifierHudHandle>(null)
  const textAreaRef = useRef<HTMLTextAreaElement>(null)

  const syncHistoryFlags = useCallback(() => {
    setHistoryMeta({
      canUndo: historyRef.current.length > 0,
      canRedo: redoHistoryRef.current.length > 0,
    })
  }, [])

  const commitAnnotations = useCallback(
    (next: Annotation[], recordHistory = true) => {
      if (recordHistory) {
        historyRef.current = [...historyRef.current.slice(-49), annotationsRef.current]
        redoHistoryRef.current = []
      }
      annotationsRef.current = next
      setAnnotations(next)
      syncHistoryFlags()
    },
    [syncHistoryFlags]
  )

  const getScales = useCallback(() => {
    const p = previewRef.current
    const v = viewportRef.current
    const sx = p && v.width > 0 ? p.width / v.width : window.devicePixelRatio || 1
    const sy = p && v.height > 0 ? p.height / v.height : window.devicePixelRatio || 1
    return { sx, sy }
  }, [])

  const toPhysicalPoint = useCallback(
    (p: Point): Point => {
      const { sx, sy } = getScales()
      return { x: p.x * sx, y: p.y * sy }
    },
    [getScales]
  )

  const toPhysicalRect = useCallback(
    (r: SelectionRect): SelectionRect => {
      const { sx, sy } = getScales()
      const p = previewRef.current
      const v = viewportRef.current
      const maxW = p?.width ?? Math.round(v.width * sx)
      const maxH = p?.height ?? Math.round(v.height * sy)
      const x = Math.max(0, Math.min(maxW - 1, Math.round(r.x * sx)))
      const y = Math.max(0, Math.min(maxH - 1, Math.round(r.y * sy)))
      const width = Math.max(1, Math.min(maxW - x, Math.round(r.width * sx)))
      const height = Math.max(1, Math.min(maxH - y, Math.round(r.height * sy)))
      return { x, y, width, height }
    },
    [getScales]
  )

  const toCssRect = useCallback(
    (wr: WindowRect): SelectionRect => {
      const { sx, sy } = getScales()
      return { x: wr.x / sx, y: wr.y / sy, width: wr.width / sx, height: wr.height / sy }
    },
    [getScales]
  )

  // Paint 4-scrim dark mask + cutout frame + dimension pill straight to DOM (zero React re-render)
  const paintSelectionChrome = useCallback(
    (displayRect: SelectionRect | null) => {
      const v = viewportRef.current
      const fullEl = scrimFullRef.current
      const cutout = cutoutRef.current
      const badge = dimBadgeRef.current

      if (!displayRect || displayRect.width < 2 || displayRect.height < 2) {
        if (fullEl) fullEl.style.display = 'block'
        setBox(scrimTopRef.current, 0, 0, 0, 0)
        setBox(scrimBottomRef.current, 0, 0, 0, 0)
        setBox(scrimLeftRef.current, 0, 0, 0, 0)
        setBox(scrimRightRef.current, 0, 0, 0, 0)
        if (cutout) cutout.style.display = 'none'
        return
      }

      if (fullEl) fullEl.style.display = 'none'
      const x = Math.max(0, Math.round(displayRect.x))
      const y = Math.max(0, Math.round(displayRect.y))
      const right = Math.min(v.width, Math.round(displayRect.x + displayRect.width))
      const bottom = Math.min(v.height, Math.round(displayRect.y + displayRect.height))
      const w = Math.max(0, right - x)
      const h = Math.max(0, bottom - y)

      setBox(scrimTopRef.current, 0, 0, v.width, y)
      setBox(scrimBottomRef.current, 0, bottom, v.width, v.height - bottom)
      setBox(scrimLeftRef.current, 0, y, x, h)
      setBox(scrimRightRef.current, right, y, v.width - right, h)

      if (cutout) {
        cutout.style.display = 'block'
        cutout.style.left = `${x}px`
        cutout.style.top = `${y}px`
        cutout.style.width = `${w}px`
        cutout.style.height = `${h}px`
      }

      if (badge) {
        const phys = toPhysicalRect({ x, y, width: w, height: h })
        badge.textContent = `${phys.width} × ${phys.height}`
        if (y < 26) {
          badge.style.top = '6px'
          badge.style.left = '6px'
        } else {
          badge.style.top = '-22px'
          badge.style.left = '0px'
        }
      }
    },
    [toPhysicalRect]
  )

  // Paint annotations + optional active selection gizmo onto clipped selection canvas
  const redrawAnnotations = useCallback(
    (
      activeRect: SelectionRect | null,
      anns: Annotation[],
      draft: Annotation | null,
      highlightId: string | null = selectedAnnIdRef.current
    ) => {
      const canvas = overlayCanvasRef.current
      const p = previewRef.current
      if (!canvas || !activeRect || !p) return
      const physCrop = toPhysicalRect(activeRect)
      const targetW = Math.max(1, Math.round(physCrop.width))
      const targetH = Math.max(1, Math.round(physCrop.height))
      if (canvas.width !== targetW) canvas.width = targetW
      if (canvas.height !== targetH) canvas.height = targetH

      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.clearRect(0, 0, targetW, targetH)

      const srcData = sourceDataRef.current
      const hiddenId = editingTextIdRef.current
      let selectedAnn: Annotation | null = null

      for (const ann of anns) {
        if (hiddenId && ann.id === hiddenId) continue
        drawAnnotation(ctx, ann, srcData, p.width, p.height, -physCrop.x, -physCrop.y)
        if (highlightId && ann.id === highlightId) {
          selectedAnn = ann
        }
      }
      if (draft) {
        drawAnnotation(ctx, draft, srcData, p.width, p.height, -physCrop.x, -physCrop.y)
        if (draft.type === 'mosaic') {
          const { sx } = getScales()
          const mx = (draft.width < 0 ? draft.x + draft.width : draft.x) - physCrop.x
          const my = (draft.height < 0 ? draft.y + draft.height : draft.y) - physCrop.y
          const mw = Math.abs(draft.width)
          const mh = Math.abs(draft.height)
          if (mw >= 1 && mh >= 1) {
            ctx.save()
            ctx.strokeStyle = '#059669'
            ctx.lineWidth = Math.max(1, 1.25 * sx)
            ctx.setLineDash([4 * sx, 3 * sx])
            ctx.strokeRect(mx, my, mw, mh)
            ctx.restore()
          }
        }
      }
      if (selectedAnn && !draft) {
        const { sx } = getScales()
        drawSelectionGizmo(ctx, selectedAnn, -physCrop.x, -physCrop.y, sx)
      }
    },
    [toPhysicalRect, getScales]
  )

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg)
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 1400)
  }, [])

  const handleCancel = useCallback(() => {
    void invoke('cancel_screenshot')
  }, [])

  const clearSessionState = useCallback(
    (releaseCanvas: boolean) => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current)
        rafIdRef.current = null
      }
      pendingMoveRef.current = null
      interactionRef.current = { kind: 'idle' }
      rectRef.current = null
      hoveredWinRef.current = null
      primaryHitRef.current = null
      tabIndexRef.current = 0
      historyRef.current = []
      redoHistoryRef.current = []
      annotationsRef.current = []
      selectedAnnIdRef.current = null
      committedTextOnSubmitRef.current = false

      setIsInteracting(false)
      setRect(null)
      setIsSelectionLocked(false)
      setToolbarVisible(true)
      setActiveTool(null)
      setAnnotations([])
      setSelectedAnnId(null)
      setHistoryMeta({ canUndo: false, canRedo: false })
      setTextDraft(null)
      setContextMenu(null)
      setHoverCursorCss(null)
      setSubmitting(false)
      setToastMsg(null)
      paintSelectionChrome(null)

      if (releaseCanvas) {
        activeCaptureIdRef.current = 0
        sourceDataRef.current = null
        previewRef.current = null
        setSourceReady(false)
        setPreview(null)
        const bg = bgCanvasRef.current
        if (bg) {
          bg.width = 1
          bg.height = 1
        }
      }
    },
    [paintSelectionChrome]
  )

  // Paint raw RGBA frame directly to visible <canvas>, then reveal after double rAF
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
        viewportRef.current = { width: vw, height: vh }
        previewRef.current = meta
        cursorCssRef.current = { x: meta.cursorX / sx, y: meta.cursorY / sy }
        const initHits = hitTestWindowsAll(meta.windows, meta.cursorX, meta.cursorY)
        const initHover = initHits[0] ?? null
        primaryHitRef.current = initHover
        hoveredWinRef.current = initHover
        tabIndexRef.current = 0

        setViewport({ width: vw, height: vh })
        setPreview(meta)
        setSourceReady(true)

        requestAnimationFrame(() => {
          paintSelectionChrome(initHover ? toCssRect(initHover) : null)
          magnifierRef.current?.setVisible(true)
          magnifierRef.current?.update(
            cursorCssRef.current,
            { x: meta.cursorX, y: meta.cursorY },
            initHover
          )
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
    [clearSessionState, paintSelectionChrome, toCssRect]
  )

  useEffect(() => {
    const onResize = () => {
      const next = { width: window.innerWidth, height: window.innerHeight }
      viewportRef.current = next
      setViewport(next)
      paintSelectionChrome(rectRef.current)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [paintSelectionChrome])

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
      if (rafIdRef.current !== null) cancelAnimationFrame(rafIdRef.current)
      void unlistenReady.then((u) => u())
      void unlistenClear.then((u) => u())
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    }
  }, [loadCapture, clearSessionState])

  // Sync selection chrome & annotations whenever React state updates
  useEffect(() => {
    if (!sourceReady) return
    if (isSelectionLocked && rect) {
      paintSelectionChrome(rect)
      redrawAnnotations(rect, annotations, null, selectedAnnId)
    } else if (!isSelectionLocked) {
      paintSelectionChrome(hoveredWinRef.current ? toCssRect(hoveredWinRef.current) : null)
    }
  }, [
    sourceReady,
    isSelectionLocked,
    rect,
    annotations,
    selectedAnnId,
    textDraft?.editingId,
    paintSelectionChrome,
    redrawAnnotations,
    toCssRect,
  ])

  useEffect(() => {
    if (textDraft && textAreaRef.current) {
      textAreaRef.current.focus()
    }
  }, [textDraft?.id])

  const customActions = useMemo(
    () => (config?.selection.actionItems ?? []).filter((a) => !a.isBuiltIn && a.enabled),
    [config?.selection.actionItems]
  )

  const selectedAnn = useMemo(
    () => (selectedAnnId ? annotations.find((a) => a.id === selectedAnnId) ?? null : null),
    [annotations, selectedAnnId]
  )

  const commitTextDraft = useCallback(
    (draftOverride?: TextDraft | null): Annotation[] => {
      const target = draftOverride !== undefined ? draftOverride : textDraft
      if (!target) return annotationsRef.current
      const trimmed = target.value.replace(/\s+$/, '')
      editingTextIdRef.current = undefined
      setTextDraft(null)

      if (target.editingId) {
        if (!trimmed) {
          const next = annotationsRef.current.filter((a) => a.id !== target.editingId)
          commitAnnotations(next, true)
          if (selectedAnnIdRef.current === target.editingId) setSelectedAnnId(null)
          return next
        }
        const existing = annotationsRef.current.find((a) => a.id === target.editingId)
        if (
          existing &&
          existing.type === 'text' &&
          existing.text === trimmed &&
          existing.color === target.color &&
          existing.fontSize === target.fontSize
        ) {
          return annotationsRef.current
        }
        const next = annotationsRef.current.map((a) =>
          a.id === target.editingId && a.type === 'text'
            ? { ...a, text: trimmed, color: target.color, fontSize: target.fontSize }
            : a
        )
        commitAnnotations(next, true)
        return next
      }

      if (!trimmed) return annotationsRef.current

      const newAnn: TextAnnotation = {
        id: target.id,
        type: 'text',
        x: target.physX,
        y: target.physY,
        text: trimmed,
        color: target.color,
        fontSize: target.fontSize,
      }
      const next = [...annotationsRef.current, newAnn]
      commitAnnotations(next, true)
      setSelectedAnnId(newAnn.id)
      return next
    },
    [textDraft, commitAnnotations]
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
    const activeRect = rectRef.current
    if (submitting || !activeRect) return
    setContextMenu(null)
    committedTextOnSubmitRef.current = true
    const finalAnnotations = commitTextDraft()
    setSubmitting(true)
    const { phys, annotatedPngBase64 } = buildExportPayload(activeRect, finalAnnotations)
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
  }, [submitting, commitTextDraft, buildExportPayload])

  const handleSaveFile = useCallback(async () => {
    const activeRect = rectRef.current
    if (submitting || !activeRect) return
    setContextMenu(null)
    committedTextOnSubmitRef.current = true
    const finalAnnotations = commitTextDraft()
    setSubmitting(true)
    const { phys, annotatedPngBase64 } = buildExportPayload(activeRect, finalAnnotations)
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
  }, [submitting, commitTextDraft, buildExportPayload])

  const handleStartLongshot = useCallback(async () => {
    const activeRect = rectRef.current
    if (submitting || !activeRect) return
    setContextMenu(null)
    committedTextOnSubmitRef.current = true
    commitTextDraft()
    setSubmitting(true)
    const phys = toPhysicalRect(activeRect)
    try {
      await invoke('start_long_screenshot', {
        x: phys.x,
        y: phys.y,
        width: phys.width,
        height: phys.height,
      })
    } catch (err) {
      committedTextOnSubmitRef.current = false
      setSubmitting(false)
      showToast(String(err))
    }
  }, [submitting, commitTextDraft, toPhysicalRect, showToast])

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
      const activeRect = rectRef.current
      if (submitting || !activeRect) return
      setContextMenu(null)
      committedTextOnSubmitRef.current = true
      const finalAnnotations = commitTextDraft()
      setSubmitting(true)
      const { phys, annotatedPngBase64 } = buildExportPayload(activeRect, finalAnnotations)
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
    [submitting, commitTextDraft, buildExportPayload]
  )

  const handleUndo = useCallback(() => {
    setContextMenu(null)
    if (textDraft) {
      editingTextIdRef.current = undefined
      setTextDraft(null)
      return
    }
    const stack = historyRef.current
    if (stack.length === 0) return
    const previous = stack[stack.length - 1]
    historyRef.current = stack.slice(0, -1)
    redoHistoryRef.current = [...redoHistoryRef.current, annotationsRef.current]
    annotationsRef.current = previous
    setAnnotations(previous)
    if (selectedAnnIdRef.current && !previous.some((a) => a.id === selectedAnnIdRef.current)) {
      setSelectedAnnId(null)
    }
    syncHistoryFlags()
  }, [textDraft, syncHistoryFlags])

  const handleRedo = useCallback(() => {
    setContextMenu(null)
    const stack = redoHistoryRef.current
    if (stack.length === 0) return
    const next = stack[stack.length - 1]
    redoHistoryRef.current = stack.slice(0, -1)
    historyRef.current = [...historyRef.current.slice(-49), annotationsRef.current]
    annotationsRef.current = next
    setAnnotations(next)
    if (selectedAnnIdRef.current && !next.some((a) => a.id === selectedAnnIdRef.current)) {
      setSelectedAnnId(null)
    }
    syncHistoryFlags()
  }, [syncHistoryFlags])

  const handleDeleteSelected = useCallback(() => {
    const id = selectedAnnIdRef.current
    if (!id) return
    const next = annotationsRef.current.filter((a) => a.id !== id)
    if (next.length !== annotationsRef.current.length) {
      setSelectedAnnId(null)
      commitAnnotations(next, true)
    }
  }, [commitAnnotations])

  const handleSelectTool = useCallback(
    (tool: DrawTool) => {
      setContextMenu(null)
      if (textDraft) commitTextDraft()
      setActiveTool((prev) => {
        const next = prev === tool ? null : tool
        if (next && selectedAnnIdRef.current) {
          const curSel = annotationsRef.current.find((a) => a.id === selectedAnnIdRef.current)
          if (curSel && curSel.type !== next) {
            setSelectedAnnId(null)
          }
        }
        return next
      })
    },
    [textDraft, commitTextDraft]
  )

  const handleChangeStyle = useCallback(
    (patch: Partial<ToolStyle>) => {
      setToolStyle((prev) => ({ ...prev, ...patch }))
      if (textDraft) {
        setTextDraft((prev) =>
          prev
            ? {
                ...prev,
                color: patch.color ?? prev.color,
                fontSize: patch.fontSize ?? prev.fontSize,
              }
            : null
        )
        return
      }
      const selId = selectedAnnIdRef.current
      if (selId) {
        const next = annotationsRef.current.map((ann) =>
          ann.id === selId ? applyStylePatch(ann, patch) : ann
        )
        commitAnnotations(next, true)
      }
    },
    [textDraft, commitAnnotations]
  )

  const handleSelectFullScreen = useCallback(() => {
    const v = viewportRef.current
    const fullRect: SelectionRect = { x: 0, y: 0, width: v.width, height: v.height }
    interactionRef.current = { kind: 'idle' }
    rectRef.current = fullRect
    hoveredWinRef.current = null
    setContextMenu(null)
    setIsInteracting(false)
    setRect(fullRect)
    setIsSelectionLocked(true)
    setToolbarVisible(true)
    magnifierRef.current?.setVisible(false)
    paintSelectionChrome(fullRect)
  }, [paintSelectionChrome])

  const handleCopyColor = useCallback(() => {
    const src = sourceDataRef.current
    const p = previewRef.current
    if (!src || !p) return
    const { sx, sy } = getScales()
    const px = Math.max(0, Math.min(p.width - 1, Math.floor(cursorCssRef.current.x * sx)))
    const py = Math.max(0, Math.min(p.height - 1, Math.floor(cursorCssRef.current.y * sy)))
    const idx = (py * p.width + px) * 4
    const r = src[idx] ?? 0
    const g = src[idx + 1] ?? 0
    const b = src[idx + 2] ?? 0
    const mode = magnifierRef.current?.getColorMode() ?? 'rgb'
    const colorText = mode === 'hex' ? `#${toHex(r)}${toHex(g)}${toHex(b)}` : `RGB(${r}, ${g}, ${b})`
    void invoke('copy_to_clipboard', { text: colorText }).then(() => {
      showToast(`${t('screenshot.colorCopied')} ${colorText}`)
    })
  }, [getScales, showToast, t])

  const resetToHover = useCallback(() => {
    interactionRef.current = { kind: 'idle' }
    rectRef.current = null
    historyRef.current = []
    redoHistoryRef.current = []
    annotationsRef.current = []
    selectedAnnIdRef.current = null
    editingTextIdRef.current = undefined
    setIsInteracting(false)
    setContextMenu(null)
    setHoverCursorCss(null)
    setTextDraft(null)
    setRect(null)
    setIsSelectionLocked(false)
    setToolbarVisible(true)
    setActiveTool(null)
    setSelectedAnnId(null)
    setAnnotations([])
    setHistoryMeta({ canUndo: false, canRedo: false })
    paintSelectionChrome(null)
    magnifierRef.current?.setVisible(true)
  }, [paintSelectionChrome])

  const openTextDraftForEdit = useCallback(
    (ann: TextAnnotation) => {
      const { sx, sy } = getScales()
      setContextMenu(null)
      setSelectedAnnId(ann.id)
      setTextDraft({
        id: ann.id,
        editingId: ann.id,
        physX: ann.x,
        physY: ann.y,
        cssX: ann.x / sx,
        cssY: ann.y / sy,
        value: ann.text,
        color: ann.color,
        fontSize: ann.fontSize,
      })
    },
    [getScales]
  )

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      shiftPressedRef.current = e.shiftKey
      const target = e.target as HTMLElement | null
      const inTextarea = target?.tagName === 'TEXTAREA'

      if (e.key === 'Escape') {
        e.preventDefault()
        if (contextMenu) {
          setContextMenu(null)
          return
        }
        if (textDraft) {
          commitTextDraft()
          return
        }
        if (selectedAnnIdRef.current) {
          setSelectedAnnId(null)
          return
        }
        handleCancel()
        return
      }

      if (inTextarea) {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault()
          commitTextDraft()
        }
        return
      }

      if (e.key === 'Shift' && !e.repeat && !lockedRef.current) {
        magnifierRef.current?.toggleColorMode()
        return
      }

      if (e.key === 'Tab' && !lockedRef.current) {
        e.preventDefault()
        const p = previewRef.current
        if (!p) return
        const physPt = toPhysicalPoint(cursorCssRef.current)
        const hits = hitTestWindowsAll(p.windows, physPt.x, physPt.y)
        if (hits.length > 1) {
          tabIndexRef.current = (tabIndexRef.current + 1) % hits.length
          const nextHit = hits[tabIndexRef.current]
          hoveredWinRef.current = nextHit
          paintSelectionChrome(toCssRect(nextHit))
          magnifierRef.current?.update(cursorCssRef.current, physPt, nextHit)
        }
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        handleSelectFullScreen()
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

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedAnnIdRef.current) {
        e.preventDefault()
        handleDeleteSelected()
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (rectRef.current && lockedRef.current) {
          e.preventDefault()
          void handleSaveFile()
        }
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        if (rectRef.current && lockedRef.current) {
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

      if (e.key === 'Enter' && rectRef.current && lockedRef.current) {
        e.preventDefault()
        void handleCopyDone()
        return
      }

      if (
        rectRef.current &&
        lockedRef.current &&
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)
      ) {
        e.preventDefault()
        const prev = rectRef.current
        const v = viewportRef.current
        const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
        const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
        let next: SelectionRect
        if (e.shiftKey) {
          next = {
            ...prev,
            width: Math.max(12, Math.min(v.width - prev.x, prev.width + dx)),
            height: Math.max(12, Math.min(v.height - prev.y, prev.height + dy)),
          }
        } else {
          next = {
            ...prev,
            x: Math.max(0, Math.min(v.width - prev.width, prev.x + dx)),
            y: Math.max(0, Math.min(v.height - prev.height, prev.y + dy)),
          }
        }
        rectRef.current = next
        setRect(next)
      }
    }

    const onKeyUp = (e: KeyboardEvent) => {
      shiftPressedRef.current = e.shiftKey
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [
    contextMenu,
    textDraft,
    commitTextDraft,
    handleCancel,
    handleSelectFullScreen,
    handleUndo,
    handleRedo,
    handleDeleteSelected,
    handleSaveFile,
    handleCopyDone,
    handleCopyColor,
    paintSelectionChrome,
    toPhysicalPoint,
    toCssRect,
  ])

  const pointInRect = (p: Point, r: SelectionRect) =>
    p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height

  // Flush queued pointer move once per animation frame with ZERO React re-renders
  const flushPointerMove = useCallback(() => {
    rafIdRef.current = null
    const raw = pendingMoveRef.current
    const p = previewRef.current
    if (!raw || !p) return

    shiftPressedRef.current = raw.shiftKey
    const v = viewportRef.current
    const pt = clampToViewport(raw.x, raw.y, v.width, v.height)
    cursorCssRef.current = pt
    const { sx, sy } = getScales()
    const physPt = { x: pt.x * sx, y: pt.y * sy }
    const mode = interactionRef.current

    if (mode.kind === 'idle') {
      if (!lockedRef.current) {
        const hits = hitTestWindowsAll(p.windows, physPt.x, physPt.y)
        const firstHit = hits[0] ?? null
        if (!sameWindowRect(firstHit, primaryHitRef.current)) {
          primaryHitRef.current = firstHit
          tabIndexRef.current = 0
        }
        const activeHit = hits.length > 0 ? hits[tabIndexRef.current % hits.length] : null
        hoveredWinRef.current = activeHit
        paintSelectionChrome(activeHit ? toCssRect(activeHit) : null)
        magnifierRef.current?.update(pt, physPt, activeHit)
      } else if (rootRef.current) {
        // Direct DOM cursor feedback for annotation handles / selectable annotations (zero React render!)
        let nextCursor =
          activeToolRef.current === 'text'
            ? 'text'
            : activeToolRef.current
              ? 'crosshair'
              : rectRef.current && pointInRect(pt, rectRef.current)
                ? 'move'
                : 'default'

        const selId = selectedAnnIdRef.current
        if (selId) {
          const sel = annotationsRef.current.find((a) => a.id === selId)
          if (sel) {
            const h = hitTestAnnotationHandle(sel, physPt, sx)
            if (h) {
              nextCursor = cursorForAnnHandle(h)
              if (rootRef.current.style.cursor !== nextCursor) {
                rootRef.current.style.cursor = nextCursor
              }
              return
            }
          }
        }
        if (rectRef.current && pointInRect(pt, rectRef.current)) {
          const hit = hitTestAnnotation(annotationsRef.current, physPt, sx)
          if (hit && (!activeToolRef.current || hit.id === selId || hit.type === 'text')) {
            nextCursor = hit.type === 'text' && activeToolRef.current === 'text' ? 'text' : 'move'
          }
        }
        if (rootRef.current.style.cursor !== nextCursor) {
          rootRef.current.style.cursor = nextCursor
        }
      }
      return
    }

    if (mode.kind === 'selecting') {
      const dist = Math.hypot(pt.x - mode.startCss.x, pt.y - mode.startCss.y)
      if (!mode.moved && dist >= 5) {
        mode.moved = true
      }
      if (mode.moved) {
        const nextRect = normalizeRect(mode.startCss, pt)
        rectRef.current = nextRect
        paintSelectionChrome(nextRect)
        magnifierRef.current?.update(pt, physPt, toPhysicalRect(nextRect))
      } else {
        magnifierRef.current?.update(pt, physPt, mode.hoveredWindow)
      }
      return
    }

    if (mode.kind === 'moving') {
      const dx = pt.x - mode.startCss.x
      const dy = pt.y - mode.startCss.y
      const nx = Math.max(0, Math.min(v.width - mode.originRect.width, mode.originRect.x + dx))
      const ny = Math.max(0, Math.min(v.height - mode.originRect.height, mode.originRect.y + dy))
      const nextRect = { ...mode.originRect, x: nx, y: ny }
      rectRef.current = nextRect
      paintSelectionChrome(nextRect)
      return
    }

    if (mode.kind === 'resizing') {
      const dx = pt.x - mode.startCss.x
      const dy = pt.y - mode.startCss.y
      const nextRect = applyResize(mode.originRect, mode.handle, dx, dy, v.width, v.height)
      rectRef.current = nextRect
      paintSelectionChrome(nextRect)
      magnifierRef.current?.update(pt, physPt, toPhysicalRect(nextRect))
      return
    }

    if (mode.kind === 'moving-ann') {
      const dx = physPt.x - mode.startPhys.x
      const dy = physPt.y - mode.startPhys.y
      if (!mode.moved && Math.hypot(dx, dy) >= 2) mode.moved = true
      const movedAnn = translateAnnotation(mode.originAnn, dx, dy)
      const nextList = mode.originAnnotations.map((a) => (a.id === mode.annId ? movedAnn : a))
      annotationsRef.current = nextList
      redrawAnnotations(rectRef.current, nextList, null, mode.annId)
      return
    }

    if (mode.kind === 'resizing-ann') {
      const dx = physPt.x - mode.startPhys.x
      const dy = physPt.y - mode.startPhys.y
      if (!mode.moved && Math.hypot(dx, dy) >= 2) mode.moved = true
      const resizedAnn = resizeAnnotation(
        mode.originAnn,
        mode.handle,
        dx,
        dy,
        shiftPressedRef.current
      )
      const nextList = mode.originAnnotations.map((a) => (a.id === mode.annId ? resizedAnn : a))
      annotationsRef.current = nextList
      redrawAnnotations(rectRef.current, nextList, null, mode.annId)
      return
    }

    if (mode.kind === 'drawing') {
      const activeRect = rectRef.current
      const clampedCss = activeRect
        ? {
            x: Math.max(activeRect.x, Math.min(activeRect.x + activeRect.width, pt.x)),
            y: Math.max(activeRect.y, Math.min(activeRect.y + activeRect.height, pt.y)),
          }
        : pt
      const drawPhys = toPhysicalPoint(clampedCss)
      constrainDrawDraft(mode.draft, mode.startPhys, drawPhys, shiftPressedRef.current)
      redrawAnnotations(activeRect, annotationsRef.current, mode.draft, null)
    }
  }, [getScales, paintSelectionChrome, toCssRect, toPhysicalRect, toPhysicalPoint, redrawAnnotations])

  const handleRootPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    pendingMoveRef.current = { x: e.clientX, y: e.clientY, shiftKey: e.shiftKey }
    if (rafIdRef.current === null) {
      rafIdRef.current = requestAnimationFrame(flushPointerMove)
    }
  }

  const handleResizePointerDown = (e: ReactPointerEvent<HTMLDivElement>, handle: ResizeHandle) => {
    const activeRect = rectRef.current
    if (submitting || !activeRect || e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    setContextMenu(null)
    if (textDraft) commitTextDraft()
    const v = viewportRef.current
    const pt = clampToViewport(e.clientX, e.clientY, v.width, v.height)
    interactionRef.current = {
      kind: 'resizing',
      handle,
      startCss: pt,
      originRect: activeRect,
    }
    setIsInteracting(true)
    magnifierRef.current?.setVisible(true)
    magnifierRef.current?.update(pt, toPhysicalPoint(pt), toPhysicalRect(activeRect))
    rootRef.current?.setPointerCapture(e.pointerId)
  }

  const handleRootPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (submitting) return
    const target = e.target as HTMLElement | null
    if (
      target?.closest('[data-screenshot-bar="true"]') ||
      target?.closest('[data-screenshot-text="true"]') ||
      target?.closest('[data-screenshot-menu="true"]')
    ) {
      return
    }
    if (contextMenu) {
      setContextMenu(null)
    }
    if (e.button !== 0) return

    e.preventDefault()
    shiftPressedRef.current = e.shiftKey
    const v = viewportRef.current
    const pt = clampToViewport(e.clientX, e.clientY, v.width, v.height)
    cursorCssRef.current = pt
    const p = previewRef.current
    const { sx, sy } = getScales()
    const physPt = { x: pt.x * sx, y: pt.y * sy }

    if (!lockedRef.current || !rectRef.current) {
      const hovered = p ? hitTestWindowsAll(p.windows, physPt.x, physPt.y)[tabIndexRef.current] ?? null : null
      interactionRef.current = { kind: 'selecting', startCss: pt, hoveredWindow: hovered, moved: false }
      setIsInteracting(true)
      magnifierRef.current?.setVisible(true)
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }

    if (textDraft) {
      commitTextDraft()
      return
    }

    const activeRect = rectRef.current
    if (pointInRect(pt, activeRect)) {
      // 1. Check handles of currently selected annotation
      if (selectedAnnIdRef.current) {
        const curSel = annotationsRef.current.find((a) => a.id === selectedAnnIdRef.current)
        if (curSel) {
          const handle = hitTestAnnotationHandle(curSel, physPt, sx)
          if (handle) {
            setHoverCursorCss(cursorForAnnHandle(handle))
            interactionRef.current = {
              kind: 'resizing-ann',
              annId: curSel.id,
              handle,
              startPhys: physPt,
              originAnn: curSel,
              originAnnotations: annotationsRef.current,
              moved: false,
            }
            e.currentTarget.setPointerCapture(e.pointerId)
            return
          }
        }
      }

      // 2. Check clicking on an existing annotation (when no draw tool is active, or clicking selected annotation, or clicking existing text when text tool is active)
      const hitAnn = hitTestAnnotation(annotationsRef.current, physPt, sx)
      if (
        hitAnn &&
        (!activeTool ||
          hitAnn.id === selectedAnnIdRef.current ||
          (activeTool === 'text' && hitAnn.type === 'text'))
      ) {
        setSelectedAnnId(hitAnn.id)
        setHoverCursorCss('move')
        interactionRef.current = {
          kind: 'moving-ann',
          annId: hitAnn.id,
          startPhys: physPt,
          originAnn: hitAnn,
          originAnnotations: annotationsRef.current,
          moved: false,
        }
        e.currentTarget.setPointerCapture(e.pointerId)
        return
      }

      // 3. No active draw tool -> deselect annotation & move capture box
      if (!activeTool) {
        if (selectedAnnIdRef.current) setSelectedAnnId(null)
        interactionRef.current = { kind: 'moving', startCss: pt, originRect: activeRect }
        setIsInteracting(true)
        e.currentTarget.setPointerCapture(e.pointerId)
        return
      }

      // 4. Create new annotation with activeTool
      if (activeTool === 'text') {
        setSelectedAnnId(null)
        setTextDraft({
          id: `txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          physX: physPt.x,
          physY: physPt.y,
          cssX: pt.x,
          cssY: pt.y,
          value: '',
          color: toolStyle.color,
          fontSize: toolStyle.fontSize,
        })
        return
      }

      if (activeTool === 'step') {
        const nextIdx = nextStepNumber(annotationsRef.current)
        const stepId = `step-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        const next = [
          ...annotationsRef.current,
          {
            id: stepId,
            type: 'step' as const,
            x: physPt.x,
            y: physPt.y,
            index: nextIdx,
            color: toolStyle.color,
            radius: stepRadiusForSize(toolStyle.size),
          },
        ]
        commitAnnotations(next, true)
        setSelectedAnnId(stepId)
        return
      }

      setSelectedAnnId(null)
      const id = `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      const sw = strokeWidthForSize(toolStyle.size)
      let draft: Annotation
      switch (activeTool) {
        case 'rect':
          draft = {
            id,
            type: 'rect',
            x: physPt.x,
            y: physPt.y,
            width: 0,
            height: 0,
            color: toolStyle.color,
            strokeWidth: sw,
          }
          break
        case 'ellipse':
          draft = {
            id,
            type: 'ellipse',
            x: physPt.x,
            y: physPt.y,
            width: 0,
            height: 0,
            color: toolStyle.color,
            strokeWidth: sw,
          }
          break
        case 'arrow':
          draft = {
            id,
            type: 'arrow',
            x1: physPt.x,
            y1: physPt.y,
            x2: physPt.x,
            y2: physPt.y,
            color: toolStyle.color,
            strokeWidth: sw,
          }
          break
        case 'brush':
          draft = {
            id,
            type: 'brush',
            points: [physPt],
            color: toolStyle.color,
            strokeWidth: sw,
            highlighter: toolStyle.brushHighlighter,
          }
          break
        case 'mosaic':
          draft = {
            id,
            type: 'mosaic',
            x: physPt.x,
            y: physPt.y,
            width: 0,
            height: 0,
            blockSize: toolStyle.mosaicIntensity,
            mode: toolStyle.mosaicMode,
          }
          break
      }

      interactionRef.current = { kind: 'drawing', tool: activeTool, startPhys: physPt, draft }
      e.currentTarget.setPointerCapture(e.pointerId)
    } else if (!activeTool && annotationsRef.current.length === 0) {
      const hovered = p ? hitTestWindowsAll(p.windows, physPt.x, physPt.y)[0] ?? null : null
      rectRef.current = null
      lockedRef.current = false
      setIsSelectionLocked(false)
      setSelectedAnnId(null)
      setRect(null)
      interactionRef.current = { kind: 'selecting', startCss: pt, hoveredWindow: hovered, moved: false }
      setIsInteracting(true)
      magnifierRef.current?.setVisible(true)
      e.currentTarget.setPointerCapture(e.pointerId)
    } else if (selectedAnnIdRef.current) {
      setSelectedAnnId(null)
    }
  }

  const finishInteraction = (e: ReactPointerEvent<HTMLDivElement>) => {
    const current = interactionRef.current
    if (current.kind === 'idle') return

    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current)
      rafIdRef.current = null
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }

    interactionRef.current = { kind: 'idle' }
    shiftPressedRef.current = e.shiftKey
    const v = viewportRef.current
    const pt = clampToViewport(e.clientX, e.clientY, v.width, v.height)
    const { sx } = getScales()
    const physPt = toPhysicalPoint(pt)

    if (current.kind === 'selecting') {
      setIsInteracting(false)
      if (!current.moved && current.hoveredWindow) {
        const lockedRect = toCssRect(current.hoveredWindow)
        rectRef.current = lockedRect
        hoveredWinRef.current = null
        setRect(lockedRect)
        setIsSelectionLocked(true)
        magnifierRef.current?.setVisible(false)
      } else {
        const finalRect = normalizeRect(current.startCss, pt)
        if (finalRect.width >= 12 && finalRect.height >= 12) {
          rectRef.current = finalRect
          hoveredWinRef.current = null
          setRect(finalRect)
          setIsSelectionLocked(true)
          magnifierRef.current?.setVisible(false)
        } else {
          rectRef.current = null
          setRect(null)
          setIsSelectionLocked(false)
          paintSelectionChrome(null)
        }
      }
      return
    }

    if (current.kind === 'moving' || current.kind === 'resizing') {
      setIsInteracting(false)
      magnifierRef.current?.setVisible(false)
      if (rectRef.current) {
        setRect({ ...rectRef.current })
      }
      return
    }

    if (current.kind === 'moving-ann' || current.kind === 'resizing-ann') {
      setHoverCursorCss(null)
      if (current.moved) {
        historyRef.current = [...historyRef.current.slice(-49), current.originAnnotations]
        redoHistoryRef.current = []
        setAnnotations([...annotationsRef.current])
        syncHistoryFlags()
      } else {
        annotationsRef.current = current.originAnnotations
        redrawAnnotations(rectRef.current, current.originAnnotations, null, current.annId)
      }
      return
    }

    if (current.kind === 'drawing') {
      let finalized: Annotation | null = current.draft
      if (finalized.type === 'rect' || finalized.type === 'ellipse' || finalized.type === 'mosaic') {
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
        const next = [...annotationsRef.current, finalized]
        commitAnnotations(next, true)
        setSelectedAnnId(finalized.id)
      } else {
        // Tiny click without dragging -> select existing annotation underneath if present
        const hit = hitTestAnnotation(annotationsRef.current, physPt, sx)
        if (hit) {
          setSelectedAnnId(hit.id)
        } else {
          setSelectedAnnId(null)
          redrawAnnotations(rectRef.current, annotationsRef.current, null, null)
        }
      }
    }
  }

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (submitting) return
    const target = e.target as HTMLElement | null
    if (target?.closest('[data-screenshot-bar="true"]') || target?.closest('[data-screenshot-menu="true"]')) {
      return
    }

    if (textDraft) {
      commitTextDraft()
      return
    }

    const activeRect = rectRef.current
    if (lockedRef.current && activeRect) {
      if (pointInRect({ x: e.clientX, y: e.clientY }, activeRect)) {
        const menuW = 196
        const menuH = 420
        const mx = Math.max(8, Math.min(e.clientX, viewportRef.current.width - menuW - 8))
        const my = Math.max(8, Math.min(e.clientY, viewportRef.current.height - menuH - 8))
        setContextMenu({ x: mx, y: my })
      } else if (annotationsRef.current.length === 0) {
        resetToHover()
      } else {
        setContextMenu(null)
      }
      return
    }

    handleCancel()
  }

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const activeRect = rectRef.current
    if (submitting || !lockedRef.current || !activeRect) return
    const target = e.target as HTMLElement | null
    if (
      target?.closest('[data-screenshot-bar="true"]') ||
      target?.closest('[data-screenshot-menu="true"]') ||
      target?.closest('[data-screenshot-text="true"]')
    ) {
      return
    }

    const { sx, sy } = getScales()
    const physPt = { x: e.clientX * sx, y: e.clientY * sy }
    const hit = hitTestAnnotation(annotationsRef.current, physPt, sx)
    if (hit && hit.type === 'text') {
      openTextDraftForEdit(hit)
      return
    }

    if (!activeTool && pointInRect({ x: e.clientX, y: e.clientY }, activeRect)) {
      void handleCopyDone()
    }
  }

  const showToolbar =
    isSelectionLocked &&
    toolbarVisible &&
    !isInteracting &&
    Boolean(rect && rect.width >= 12 && rect.height >= 12)

  const rootCursor = hoverCursorCss
    ? hoverCursorCss
    : activeTool === 'text'
      ? 'text'
      : isSelectionLocked && !activeTool
        ? 'default'
        : 'crosshair'

  const menuTools: Array<{ id: DrawTool; labelKey: Parameters<typeof t>[0] }> = [
    { id: 'rect', labelKey: 'screenshot.tool.rect' },
    { id: 'ellipse', labelKey: 'screenshot.tool.ellipse' },
    { id: 'arrow', labelKey: 'screenshot.tool.arrow' },
    { id: 'brush', labelKey: 'screenshot.tool.brush' },
    { id: 'mosaic', labelKey: 'screenshot.tool.mosaic' },
    { id: 'text', labelKey: 'screenshot.tool.text' },
    { id: 'step', labelKey: 'screenshot.tool.step' },
  ]

  return (
    <div
      ref={rootRef}
      style={{ cursor: rootCursor }}
      onPointerDown={handleRootPointerDown}
      onPointerMove={handleRootPointerMove}
      onPointerUp={finishInteraction}
      onPointerCancel={finishInteraction}
      onContextMenu={handleContextMenu}
      onDoubleClick={handleDoubleClick}
      className="fixed inset-0 h-screen w-screen overflow-hidden bg-black select-none"
    >
      {/* Direct raw RGBA background canvas — zero PNG encode/decode */}
      <canvas ref={bgCanvasRef} className="pointer-events-none block h-full w-full select-none" />

      {/* 4 zero-shadow dark scrims */}
      <div
        ref={scrimFullRef}
        style={{ display: sourceReady ? 'block' : 'none' }}
        className="pointer-events-none fixed inset-0 z-10 bg-black/48"
      />
      <div ref={scrimTopRef} style={{ display: 'none' }} className="pointer-events-none fixed z-10 bg-black/48" />
      <div ref={scrimBottomRef} style={{ display: 'none' }} className="pointer-events-none fixed z-10 bg-black/48" />
      <div ref={scrimLeftRef} style={{ display: 'none' }} className="pointer-events-none fixed z-10 bg-black/48" />
      <div ref={scrimRightRef} style={{ display: 'none' }} className="pointer-events-none fixed z-10 bg-black/48" />

      {/* Top Hint Pill */}
      {sourceReady && !isSelectionLocked && !isInteracting && (
        <div className="pointer-events-none fixed top-5 left-1/2 z-20 -translate-x-1/2 rounded-full border border-white/15 bg-black/78 px-4 py-1.5 text-xs font-medium text-white shadow-md">
          {t('screenshot.hint')}
        </div>
      )}

      {/* QQ #1a9cff Selection / Window Auto-Detect Cutout */}
      <div
        ref={cutoutRef}
        style={{ display: 'none' }}
        className={`fixed z-15 border-[1.5px] border-[#1a9cff] ${
          !isSelectionLocked ? 'pointer-events-none' : ''
        }`}
      >
        {/* Clipped Live Annotation Canvas */}
        <canvas
          ref={overlayCanvasRef}
          style={{ display: isSelectionLocked ? 'block' : 'none' }}
          className="pointer-events-none absolute inset-0 h-full w-full"
        />

        {/* Physical Dimension Badge */}
        <div
          ref={dimBadgeRef}
          className="pointer-events-none absolute top-[-22px] left-0 rounded-[2px] bg-[#1e2229]/90 px-1.5 py-0.5 font-mono text-[11px] leading-tight whitespace-nowrap text-white"
        />

        {/* 8 QQ Solid Blue Resize Handles */}
        {isSelectionLocked &&
          !isInteracting &&
          HANDLES.map((h) => (
            <div
              key={h.id}
              onPointerDown={(e) => handleResizePointerDown(e, h.id)}
              style={{ cursor: h.cursor }}
              className={`absolute z-20 size-[6px] rounded-[1px] border border-white bg-[#1a9cff] ${h.posClass}`}
            />
          ))}
      </div>

      {/* Inline Auto-Focus Text Editor */}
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
            fontSize: `${Math.max(12, Math.round(textDraft.fontSize / getScales().sy))}px`,
            lineHeight: 1.28,
            fontFamily: '"Noto Sans SC Variable", "Microsoft YaHei", sans-serif',
            textShadow: '0 1px 3px rgba(0,0,0,0.55)',
          }}
          className="fixed z-35 min-w-[120px] max-w-[420px] resize rounded-[2px] border border-dashed border-[#1a9cff] bg-black/30 px-1.5 py-0.5 font-semibold outline-none"
        />
      )}

      {/* Classic QQ Magnifier HUD */}
      {preview && (
        <MagnifierHud
          ref={magnifierRef}
          sourceCanvas={bgCanvasRef.current}
          sourceData={sourceDataRef.current}
          sourceWidth={preview.width}
          sourceHeight={preview.height}
          colorHint={t('screenshot.colorModeHint')}
          initialCursorCss={cursorCssRef.current}
          initialCursorPhys={{ x: preview.cursorX, y: preview.cursorY }}
          initialSelectionPhys={hoveredWinRef.current}
          initialVisible={sourceReady && !isSelectionLocked}
        />
      )}

      {/* Classic QQ Single-Row Icon-Only Toolbar */}
      {showToolbar && rect && (
        <ScreenshotToolbar
          rect={rect}
          activeTool={activeTool}
          selectedAnnotationType={selectedAnn?.type ?? null}
          toolStyle={toolStyle}
          canUndo={historyMeta.canUndo || Boolean(textDraft)}
          canRedo={historyMeta.canRedo}
          submitting={submitting}
          customActions={customActions}
          t={t}
          onSelectTool={handleSelectTool}
          onChangeStyle={handleChangeStyle}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onVisionAction={(opts) => void handleVisionAction(opts)}
          onSave={() => void handleSaveFile()}
          onStartLongshot={() => void handleStartLongshot()}
          onCopyDone={() => void handleCopyDone()}
          onCancel={handleCancel}
        />
      )}

      {/* QQ Right-Click Context Menu */}
      {contextMenu && (
        <div
          data-screenshot-menu="true"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-50 w-[196px] rounded-[4px] border border-[#d6dbe3] bg-white py-1 text-[12px] text-[#2c3035] shadow-[0_6px_20px_rgba(0,0,0,0.22)]"
        >
          <button
            type="button"
            onClick={() => void handleCopyDone()}
            className="flex w-full cursor-pointer items-center justify-between px-3 py-1.5 text-left font-medium hover:bg-[#e8f4ff] hover:text-[#1a9cff]"
          >
            <span>{t('screenshot.menu.done')}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSaveFile()}
            className="flex w-full cursor-pointer items-center justify-between px-3 py-1.5 text-left hover:bg-[#e8f4ff] hover:text-[#1a9cff]"
          >
            <span>{t('screenshot.menu.save')}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleStartLongshot()}
            className="flex w-full cursor-pointer items-center justify-between px-3 py-1.5 text-left hover:bg-[#e8f4ff] hover:text-[#1a9cff]"
          >
            <span>{t('screenshot.menu.longshot')}</span>
          </button>

          <div className="my-1 h-px bg-[#ebeef5]" />

          {menuTools.map((mt) => {
            const isActive = activeTool === mt.id
            return (
              <button
                key={mt.id}
                type="button"
                onClick={() => handleSelectTool(mt.id)}
                className={`flex w-full cursor-pointer items-center justify-between px-3 py-1 text-left hover:bg-[#e8f4ff] hover:text-[#1a9cff] ${
                  isActive ? 'font-semibold text-[#1a9cff]' : ''
                }`}
              >
                <span>{t(mt.labelKey)}</span>
                {isActive && <span className="text-[11px]">✓</span>}
              </button>
            )
          })}

          <button
            type="button"
            disabled={!historyMeta.canUndo && !textDraft}
            onClick={handleUndo}
            className="flex w-full cursor-pointer items-center justify-between px-3 py-1 text-left hover:bg-[#e8f4ff] hover:text-[#1a9cff] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span>{t('screenshot.tool.undo')}</span>
          </button>
          <button
            type="button"
            disabled={!historyMeta.canRedo}
            onClick={handleRedo}
            className="flex w-full cursor-pointer items-center justify-between px-3 py-1 text-left hover:bg-[#e8f4ff] hover:text-[#1a9cff] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span>{t('screenshot.tool.redo')}</span>
          </button>

          <div className="my-1 h-px bg-[#ebeef5]" />

          <button
            type="button"
            onClick={handleSelectFullScreen}
            className="flex w-full cursor-pointer items-center justify-between px-3 py-1.5 text-left hover:bg-[#e8f4ff] hover:text-[#1a9cff]"
          >
            <span>{t('screenshot.menu.fullscreen')}</span>
          </button>
          <button
            type="button"
            onClick={resetToHover}
            className="flex w-full cursor-pointer items-center justify-between px-3 py-1.5 text-left hover:bg-[#e8f4ff] hover:text-[#1a9cff]"
          >
            <span>{t('screenshot.menu.reselect')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setToolbarVisible((v) => !v)
              setContextMenu(null)
            }}
            className="flex w-full cursor-pointer items-center justify-between px-3 py-1.5 text-left hover:bg-[#e8f4ff] hover:text-[#1a9cff]"
          >
            <span>
              {toolbarVisible
                ? t('screenshot.menu.hideToolbar')
                : t('screenshot.menu.showToolbar')}
            </span>
          </button>
          <button
            type="button"
            onClick={handleCancel}
            className="flex w-full cursor-pointer items-center justify-between px-3 py-1.5 text-left text-[#e53935] hover:bg-[#fdecec]"
          >
            <span>{t('screenshot.menu.exit')}</span>
          </button>
        </div>
      )}

      {/* Brief Color Copy / Error Toast */}
      {toastMsg && (
        <div className="pointer-events-none fixed top-14 left-1/2 z-50 -translate-x-1/2 rounded-full border border-white/15 bg-black/85 px-3.5 py-1 text-xs font-medium text-white shadow-md">
          {toastMsg}
        </div>
      )}
    </div>
  )
}
