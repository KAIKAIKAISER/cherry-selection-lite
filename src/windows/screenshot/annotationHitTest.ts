import {
  stepRadiusForSize,
  strokeWidthForSize,
  type Annotation,
  type Point,
  type ResizeHandle,
  type SelectionRect,
  type ToolStyle
} from './types'

export type AnnotationHandle = ResizeHandle | 'start' | 'end'

let measureCtx: CanvasRenderingContext2D | null | undefined

function getMeasureCtx(): CanvasRenderingContext2D | null {
  if (measureCtx !== undefined) return measureCtx
  if (typeof document === 'undefined') {
    measureCtx = null
    return null
  }
  const canvas = document.createElement('canvas')
  measureCtx = canvas.getContext('2d')
  return measureCtx
}

function normalizeRect(x: number, y: number, width: number, height: number): SelectionRect {
  return {
    x: width < 0 ? x + width : x,
    y: height < 0 ? y + height : y,
    width: Math.abs(width),
    height: Math.abs(height)
  }
}

function pointToSegmentDist(pt: Point, a: Point, b: Point): number {
  const vx = b.x - a.x
  const vy = b.y - a.y
  const lenSq = vx * vx + vy * vy
  if (lenSq < 1e-6) {
    return Math.hypot(pt.x - a.x, pt.y - a.y)
  }
  const t = Math.max(0, Math.min(1, ((pt.x - a.x) * vx + (pt.y - a.y) * vy) / lenSq))
  const projX = a.x + t * vx
  const projY = a.y + t * vy
  return Math.hypot(pt.x - projX, pt.y - projY)
}

function snapVector45(anchor: Point, target: Point): Point {
  const dx = target.x - anchor.x
  const dy = target.y - anchor.y
  const len = Math.hypot(dx, dy)
  if (len < 1e-6) return { x: target.x, y: target.y }
  const angle = Math.atan2(dy, dx)
  const snapped = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4)
  return {
    x: anchor.x + Math.cos(snapped) * len,
    y: anchor.y + Math.sin(snapped) * len
  }
}

export function getAnnotationBounds(ann: Annotation): SelectionRect {
  switch (ann.type) {
    case 'rect':
    case 'ellipse':
    case 'mosaic':
      return normalizeRect(ann.x, ann.y, ann.width, ann.height)

    case 'arrow': {
      const pad = Math.max(8, ann.strokeWidth * 2.5)
      const minX = Math.min(ann.x1, ann.x2) - pad
      const minY = Math.min(ann.y1, ann.y2) - pad
      const maxX = Math.max(ann.x1, ann.x2) + pad
      const maxY = Math.max(ann.y1, ann.y2) + pad
      return {
        x: minX,
        y: minY,
        width: maxX - minX,
        height: maxY - minY
      }
    }

    case 'brush': {
      if (ann.points.length === 0) {
        return { x: 0, y: 0, width: 0, height: 0 }
      }
      const pad = ann.highlighter ? ann.strokeWidth * 1.8 : ann.strokeWidth
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      for (const p of ann.points) {
        if (p.x < minX) minX = p.x
        if (p.y < minY) minY = p.y
        if (p.x > maxX) maxX = p.x
        if (p.y > maxY) maxY = p.y
      }
      return {
        x: minX - pad,
        y: minY - pad,
        width: maxX - minX + pad * 2,
        height: maxY - minY + pad * 2
      }
    }

    case 'text': {
      const lines = ann.text.split('\n')
      const lineHeight = ann.fontSize * 1.28
      const ctx = getMeasureCtx()
      let maxLineW = 0
      if (ctx) {
        ctx.font = `600 ${ann.fontSize}px "Noto Sans SC Variable", "Microsoft YaHei", sans-serif`
        for (const line of lines) {
          const w = ctx.measureText(line).width
          if (w > maxLineW) maxLineW = w
        }
      } else {
        for (const line of lines) {
          let w = 0
          for (const ch of line) {
            w += ch.charCodeAt(0) > 127 ? ann.fontSize : ann.fontSize * 0.6
          }
          if (w > maxLineW) maxLineW = w
        }
      }
      return {
        x: ann.x,
        y: ann.y,
        width: Math.max(maxLineW, ann.fontSize * 0.6),
        height: Math.max(1, lines.length) * lineHeight
      }
    }

    case 'step':
      return {
        x: ann.x - ann.radius,
        y: ann.y - ann.radius,
        width: ann.radius * 2,
        height: ann.radius * 2
      }
  }
}

export function hitTestAnnotation(annotations: Annotation[], pt: Point, scale: number): Annotation | null {
  const tol = Math.max(6, 7 * scale)

  for (let i = annotations.length - 1; i >= 0; i--) {
    const ann = annotations[i]

    switch (ann.type) {
      case 'rect': {
        const b = normalizeRect(ann.x, ann.y, ann.width, ann.height)
        const t = tol + ann.strokeWidth / 2
        const onHoriz =
          pt.x >= b.x - t &&
          pt.x <= b.x + b.width + t &&
          (Math.abs(pt.y - b.y) <= t || Math.abs(pt.y - (b.y + b.height)) <= t)
        const onVert =
          pt.y >= b.y - t &&
          pt.y <= b.y + b.height + t &&
          (Math.abs(pt.x - b.x) <= t || Math.abs(pt.x - (b.x + b.width)) <= t)
        if (onHoriz || onVert) return ann
        break
      }

      case 'ellipse': {
        const b = normalizeRect(ann.x, ann.y, ann.width, ann.height)
        const rx = b.width / 2
        const ry = b.height / 2
        const cx = b.x + rx
        const cy = b.y + ry
        const t = tol + ann.strokeWidth / 2
        const dx = pt.x - cx
        const dy = pt.y - cy
        if (rx < 1 || ry < 1) {
          if (Math.hypot(dx, dy) <= Math.max(rx, ry) + t) return ann
          break
        }
        const outerDist = Math.hypot(dx / (rx + t), dy / (ry + t))
        if (outerDist <= 1) {
          if (rx <= t || ry <= t) return ann
          const innerDist = Math.hypot(dx / (rx - t), dy / (ry - t))
          if (innerDist >= 1) return ann
        }
        break
      }

      case 'arrow': {
        const dist = pointToSegmentDist(pt, { x: ann.x1, y: ann.y1 }, { x: ann.x2, y: ann.y2 })
        if (dist <= tol + ann.strokeWidth * 1.5) return ann
        break
      }

      case 'mosaic': {
        const b = normalizeRect(ann.x, ann.y, ann.width, ann.height)
        const pad = 4 * scale
        if (
          pt.x >= b.x - pad &&
          pt.x <= b.x + b.width + pad &&
          pt.y >= b.y - pad &&
          pt.y <= b.y + b.height + pad
        ) {
          return ann
        }
        break
      }

      case 'brush': {
        if (ann.points.length === 0) break
        const radius = ann.highlighter ? ann.strokeWidth * 1.6 : ann.strokeWidth / 2
        const hitDist = radius + tol
        if (ann.points.length === 1) {
          const p0 = ann.points[0]
          if (Math.hypot(pt.x - p0.x, pt.y - p0.y) <= hitDist) return ann
        } else {
          for (let j = 0; j < ann.points.length - 1; j++) {
            if (pointToSegmentDist(pt, ann.points[j], ann.points[j + 1]) <= hitDist) {
              return ann
            }
          }
        }
        break
      }

      case 'text': {
        const b = getAnnotationBounds(ann)
        const pad = 4 * scale
        if (
          pt.x >= b.x - pad &&
          pt.x <= b.x + b.width + pad &&
          pt.y >= b.y - pad &&
          pt.y <= b.y + b.height + pad
        ) {
          return ann
        }
        break
      }

      case 'step': {
        if (Math.hypot(pt.x - ann.x, pt.y - ann.y) <= ann.radius + 4 * scale) {
          return ann
        }
        break
      }
    }
  }

  return null
}

export function hitTestAnnotationHandle(ann: Annotation, pt: Point, scale: number): AnnotationHandle | null {
  const r = Math.max(7, 8 * scale)

  if (ann.type === 'arrow') {
    if (Math.hypot(pt.x - ann.x2, pt.y - ann.y2) <= r) return 'end'
    if (Math.hypot(pt.x - ann.x1, pt.y - ann.y1) <= r) return 'start'
    return null
  }

  if (ann.type === 'rect' || ann.type === 'ellipse' || ann.type === 'mosaic') {
    const b = normalizeRect(ann.x, ann.y, ann.width, ann.height)
    const handles: Array<[ResizeHandle, number, number]> = [
      ['nw', b.x, b.y],
      ['n', b.x + b.width / 2, b.y],
      ['ne', b.x + b.width, b.y],
      ['e', b.x + b.width, b.y + b.height / 2],
      ['se', b.x + b.width, b.y + b.height],
      ['s', b.x + b.width / 2, b.y + b.height],
      ['sw', b.x, b.y + b.height],
      ['w', b.x, b.y + b.height / 2]
    ]
    for (const [name, hx, hy] of handles) {
      if (Math.hypot(pt.x - hx, pt.y - hy) <= r) {
        return name
      }
    }
  }

  return null
}

export function translateAnnotation(ann: Annotation, dx: number, dy: number): Annotation {
  switch (ann.type) {
    case 'rect':
    case 'ellipse':
    case 'mosaic':
    case 'text':
    case 'step':
      return { ...ann, x: ann.x + dx, y: ann.y + dy }

    case 'arrow':
      return {
        ...ann,
        x1: ann.x1 + dx,
        y1: ann.y1 + dy,
        x2: ann.x2 + dx,
        y2: ann.y2 + dy
      }

    case 'brush':
      return {
        ...ann,
        points: ann.points.map((p) => ({ x: p.x + dx, y: p.y + dy }))
      }
  }
}

export function resizeAnnotation(
  ann: Annotation,
  handle: AnnotationHandle,
  dx: number,
  dy: number,
  shiftKey: boolean
): Annotation {
  if (ann.type === 'arrow') {
    if (handle === 'start') {
      const target = { x: ann.x1 + dx, y: ann.y1 + dy }
      const next = shiftKey ? snapVector45({ x: ann.x2, y: ann.y2 }, target) : target
      return { ...ann, x1: next.x, y1: next.y }
    }
    if (handle === 'end') {
      const target = { x: ann.x2 + dx, y: ann.y2 + dy }
      const next = shiftKey ? snapVector45({ x: ann.x1, y: ann.y1 }, target) : target
      return { ...ann, x2: next.x, y2: next.y }
    }
    return ann
  }

  if (ann.type === 'rect' || ann.type === 'ellipse' || ann.type === 'mosaic') {
    const MIN_SIZE = 4
    const b = normalizeRect(ann.x, ann.y, ann.width, ann.height)
    let left = b.x
    let top = b.y
    let right = b.x + b.width
    let bottom = b.y + b.height

    const hasW = handle === 'nw' || handle === 'w' || handle === 'sw'
    const hasE = handle === 'ne' || handle === 'e' || handle === 'se'
    const hasN = handle === 'nw' || handle === 'n' || handle === 'ne'
    const hasS = handle === 'sw' || handle === 's' || handle === 'se'

    if (hasW) left += dx
    if (hasE) right += dx
    if (hasN) top += dy
    if (hasS) bottom += dy

    if (right - left < MIN_SIZE) {
      if (hasW && !hasE) left = right - MIN_SIZE
      else right = left + MIN_SIZE
    }
    if (bottom - top < MIN_SIZE) {
      if (hasN && !hasS) top = bottom - MIN_SIZE
      else bottom = top + MIN_SIZE
    }

    if (shiftKey && (handle === 'nw' || handle === 'ne' || handle === 'sw' || handle === 'se')) {
      const side = Math.max(MIN_SIZE, right - left, bottom - top)
      if (handle === 'nw') {
        left = right - side
        top = bottom - side
      } else if (handle === 'ne') {
        right = left + side
        top = bottom - side
      } else if (handle === 'sw') {
        left = right - side
        bottom = top + side
      } else {
        right = left + side
        bottom = top + side
      }
    }

    return {
      ...ann,
      x: left,
      y: top,
      width: right - left,
      height: bottom - top
    }
  }

  return ann
}

export function applyStylePatch(ann: Annotation, patch: Partial<ToolStyle>): Annotation {
  switch (ann.type) {
    case 'rect':
    case 'ellipse':
    case 'arrow':
      return {
        ...ann,
        color: patch.color ?? ann.color,
        strokeWidth: patch.size !== undefined ? strokeWidthForSize(patch.size) : ann.strokeWidth
      }

    case 'brush':
      return {
        ...ann,
        color: patch.color ?? ann.color,
        strokeWidth: patch.size !== undefined ? strokeWidthForSize(patch.size) : ann.strokeWidth,
        highlighter: patch.brushHighlighter !== undefined ? patch.brushHighlighter : ann.highlighter
      }

    case 'text':
      return {
        ...ann,
        color: patch.color ?? ann.color,
        fontSize: patch.fontSize !== undefined ? patch.fontSize : ann.fontSize
      }

    case 'step':
      return {
        ...ann,
        color: patch.color ?? ann.color,
        radius: patch.size !== undefined ? stepRadiusForSize(patch.size) : ann.radius
      }

    case 'mosaic':
      return {
        ...ann,
        mode: patch.mosaicMode !== undefined ? patch.mosaicMode : ann.mode,
        blockSize: patch.mosaicIntensity !== undefined ? patch.mosaicIntensity : ann.blockSize
      }
  }
}

export function constrainDrawDraft(
  draft: Annotation,
  startPt: Point,
  currPt: Point,
  shiftKey: boolean
): void {
  switch (draft.type) {
    case 'rect':
    case 'ellipse':
    case 'mosaic': {
      const dx = currPt.x - startPt.x
      const dy = currPt.y - startPt.y
      if (shiftKey) {
        const side = Math.max(Math.abs(dx), Math.abs(dy))
        draft.width = (dx < 0 ? -1 : 1) * side
        draft.height = (dy < 0 ? -1 : 1) * side
      } else {
        draft.width = dx
        draft.height = dy
      }
      break
    }

    case 'arrow': {
      if (shiftKey) {
        const snapped = snapVector45(startPt, currPt)
        draft.x2 = snapped.x
        draft.y2 = snapped.y
      } else {
        draft.x2 = currPt.x
        draft.y2 = currPt.y
      }
      break
    }

    case 'brush': {
      if (shiftKey) {
        draft.points = [startPt, currPt]
      } else {
        draft.points.push(currPt)
      }
      break
    }

    default:
      break
  }
}
