import type { Annotation, Point, SelectionRect } from './types'

function sampleRgb(
  sourceData: Uint8ClampedArray,
  sourceWidth: number,
  sourceHeight: number,
  px: number,
  py: number
): [number, number, number] {
  const cx = Math.max(0, Math.min(sourceWidth - 1, Math.floor(px)))
  const cy = Math.max(0, Math.min(sourceHeight - 1, Math.floor(py)))
  const idx = (cy * sourceWidth + cx) * 4
  return [sourceData[idx], sourceData[idx + 1], sourceData[idx + 2]]
}

function drawSmoothStroke(ctx: CanvasRenderingContext2D, points: Point[], offsetX: number, offsetY: number) {
  if (points.length === 0) return
  ctx.beginPath()
  if (points.length === 1) {
    const p = points[0]
    ctx.arc(p.x + offsetX, p.y + offsetY, ctx.lineWidth / 2, 0, Math.PI * 2)
    ctx.fill()
    return
  }
  ctx.moveTo(points[0].x + offsetX, points[0].y + offsetY)
  for (let i = 1; i < points.length - 1; i++) {
    const midX = (points[i].x + points[i + 1].x) / 2 + offsetX
    const midY = (points[i].y + points[i + 1].y) / 2 + offsetY
    ctx.quadraticCurveTo(points[i].x + offsetX, points[i].y + offsetY, midX, midY)
  }
  const last = points[points.length - 1]
  ctx.lineTo(last.x + offsetX, last.y + offsetY)
  ctx.stroke()
}

export function drawAnnotation(
  ctx: CanvasRenderingContext2D,
  ann: Annotation,
  sourceData: Uint8ClampedArray | null,
  sourceWidth: number,
  sourceHeight: number,
  offsetX = 0,
  offsetY = 0
) {
  ctx.save()

  switch (ann.type) {
    case 'rect': {
      ctx.strokeStyle = ann.color
      ctx.lineWidth = ann.strokeWidth
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      ctx.strokeRect(ann.x + offsetX, ann.y + offsetY, ann.width, ann.height)
      break
    }

    case 'ellipse': {
      const rx = Math.abs(ann.width) / 2
      const ry = Math.abs(ann.height) / 2
      if (rx < 0.5 || ry < 0.5) break
      const cx = ann.x + ann.width / 2 + offsetX
      const cy = ann.y + ann.height / 2 + offsetY
      ctx.strokeStyle = ann.color
      ctx.lineWidth = ann.strokeWidth
      ctx.beginPath()
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
      ctx.stroke()
      break
    }

    case 'arrow': {
      const x1 = ann.x1 + offsetX
      const y1 = ann.y1 + offsetY
      const x2 = ann.x2 + offsetX
      const y2 = ann.y2 + offsetY
      const dx = x2 - x1
      const dy = y2 - y1
      const dist = Math.hypot(dx, dy)
      if (dist < 2) break

      const angle = Math.atan2(dy, dx)
      const headLen = Math.min(dist * 0.65, Math.max(12, ann.strokeWidth * 4.2))
      const headWidth = headLen * 0.68
      const shaftEndX = x2 - Math.cos(angle) * (headLen * 0.72)
      const shaftEndY = y2 - Math.sin(angle) * (headLen * 0.72)

      ctx.strokeStyle = ann.color
      ctx.fillStyle = ann.color
      ctx.lineWidth = ann.strokeWidth
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'

      // Shaft
      ctx.beginPath()
      ctx.moveTo(x1, y1)
      ctx.lineTo(shaftEndX, shaftEndY)
      ctx.stroke()

      // Arrowhead
      const leftX = x2 - headLen * Math.cos(angle) - (headWidth / 2) * Math.sin(angle)
      const leftY = y2 - headLen * Math.sin(angle) + (headWidth / 2) * Math.cos(angle)
      const rightX = x2 - headLen * Math.cos(angle) + (headWidth / 2) * Math.sin(angle)
      const rightY = y2 - headLen * Math.sin(angle) - (headWidth / 2) * Math.cos(angle)
      const notchX = x2 - headLen * 0.78 * Math.cos(angle)
      const notchY = y2 - headLen * 0.78 * Math.sin(angle)

      ctx.beginPath()
      ctx.moveTo(x2, y2)
      ctx.lineTo(leftX, leftY)
      ctx.lineTo(notchX, notchY)
      ctx.lineTo(rightX, rightY)
      ctx.closePath()
      ctx.fill()
      break
    }

    case 'brush': {
      ctx.strokeStyle = ann.color
      ctx.fillStyle = ann.color
      ctx.lineWidth = ann.strokeWidth
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      drawSmoothStroke(ctx, ann.points, offsetX, offsetY)
      break
    }

    case 'mosaic': {
      if (!sourceData || sourceWidth <= 0 || sourceHeight <= 0 || ann.points.length === 0) break
      const bs = Math.max(4, ann.blockSize)
      const radius = Math.max(bs, ann.brushRadius)
      const blockRange = Math.ceil(radius / bs)
      const maxBx = Math.ceil(sourceWidth / bs)
      const visited = new Set<number>()

      const stampAt = (px: number, py: number) => {
        const cbx = Math.floor(px / bs)
        const cby = Math.floor(py / bs)
        for (let dy = -blockRange; dy <= blockRange; dy++) {
          for (let dx = -blockRange; dx <= blockRange; dx++) {
            const bx = cbx + dx
            const by = cby + dy
            if (bx < 0 || by < 0 || bx >= maxBx || by * bs >= sourceHeight) continue
            const cx = bx * bs + bs / 2
            const cy = by * bs + bs / 2
            if (Math.hypot(cx - px, cy - py) > radius) continue
            const key = by * maxBx + bx
            if (visited.has(key)) continue
            visited.add(key)

            const [r, g, b] = sampleRgb(sourceData, sourceWidth, sourceHeight, cx, cy)
            ctx.fillStyle = `rgb(${r},${g},${b})`
            ctx.fillRect(bx * bs + offsetX, by * bs + offsetY, bs + 0.5, bs + 0.5)
          }
        }
      }

      for (let i = 0; i < ann.points.length; i++) {
        const curr = ann.points[i]
        if (i === 0) {
          stampAt(curr.x, curr.y)
        } else {
          const prev = ann.points[i - 1]
          const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y)
          const steps = Math.max(1, Math.ceil(dist / (bs / 2)))
          for (let s = 1; s <= steps; s++) {
            const t = s / steps
            stampAt(prev.x + (curr.x - prev.x) * t, prev.y + (curr.y - prev.y) * t)
          }
        }
      }
      break
    }

    case 'text': {
      if (!ann.text.trim()) break
      ctx.font = `600 ${ann.fontSize}px "Noto Sans SC Variable", "Microsoft YaHei", sans-serif`
      ctx.textBaseline = 'top'
      ctx.fillStyle = ann.color
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)'
      ctx.shadowBlur = 3
      ctx.shadowOffsetX = 0
      ctx.shadowOffsetY = 1
      const lineHeight = ann.fontSize * 1.28
      const lines = ann.text.split('\n')
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], ann.x + offsetX, ann.y + offsetY + i * lineHeight)
      }
      break
    }

    case 'step': {
      const cx = ann.x + offsetX
      const cy = ann.y + offsetY
      const r = ann.radius
      ctx.shadowColor = 'rgba(0, 0, 0, 0.28)'
      ctx.shadowBlur = 4
      ctx.shadowOffsetY = 1
      ctx.fillStyle = ann.color
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.fill()

      ctx.shadowColor = 'transparent'
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 2
      ctx.stroke()

      const label = String(ann.index)
      const isDarkText = ann.color.toLowerCase() === '#ffffff'
      ctx.fillStyle = isDarkText ? '#18181b' : '#ffffff'
      ctx.font = `700 ${Math.round(r * (label.length > 1 ? 0.92 : 1.08))}px "Noto Sans SC Variable", "Microsoft YaHei", sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(label, cx, cy + 0.5)
      break
    }
  }

  ctx.restore()
}

export function exportAnnotatedPngBase64(
  sourceCanvas: HTMLCanvasElement,
  sourceData: Uint8ClampedArray | null,
  cropPhys: SelectionRect,
  annotations: Annotation[]
): string {
  const w = Math.max(1, Math.round(cropPhys.width))
  const h = Math.max(1, Math.round(cropPhys.height))
  const x = Math.max(0, Math.round(cropPhys.x))
  const y = Math.max(0, Math.round(cropPhys.y))

  const out = document.createElement('canvas')
  out.width = w
  out.height = h
  const ctx = out.getContext('2d')
  if (!ctx) return ''

  ctx.drawImage(sourceCanvas, x, y, w, h, 0, 0, w, h)

  for (const ann of annotations) {
    drawAnnotation(ctx, ann, sourceData, sourceCanvas.width, sourceCanvas.height, -x, -y)
  }

  const dataUrl = out.toDataURL('image/png')
  const prefix = 'data:image/png;base64,'
  return dataUrl.startsWith(prefix) ? dataUrl.slice(prefix.length) : dataUrl
}
