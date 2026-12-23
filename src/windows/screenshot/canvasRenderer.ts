import { getAnnotationBounds } from './annotationHitTest'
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

      const ux = dx / dist
      const uy = dy / dist
      const nx = -uy
      const ny = ux

      const tailHalfW = Math.max(1, ann.strokeWidth * 0.28)
      const neckHalfW = Math.max(2.2, ann.strokeWidth * 0.85)
      const headLen = Math.min(dist * 0.6, Math.max(14, ann.strokeWidth * 4.4))
      const headHalfW = Math.max(6.5, ann.strokeWidth * 2.45)

      const neckDist = Math.max(0, dist - headLen * 0.78)
      const wingDist = Math.max(0, dist - headLen)
      const neckCx = x1 + ux * neckDist
      const neckCy = y1 + uy * neckDist
      const wingCx = x1 + ux * wingDist
      const wingCy = y1 + uy * wingDist

      const angle = Math.atan2(uy, ux)

      ctx.fillStyle = ann.color
      ctx.beginPath()
      // Rounded tail cap from tail-right around back to tail-left
      ctx.arc(x1, y1, tailHalfW, angle - Math.PI / 2, angle + Math.PI / 2, true)
      // Left taper -> left wing -> tip -> right wing -> right taper
      ctx.lineTo(neckCx + nx * neckHalfW, neckCy + ny * neckHalfW)
      ctx.lineTo(wingCx + nx * headHalfW, wingCy + ny * headHalfW)
      ctx.lineTo(x2, y2)
      ctx.lineTo(wingCx - nx * headHalfW, wingCy - ny * headHalfW)
      ctx.lineTo(neckCx - nx * neckHalfW, neckCy - ny * neckHalfW)
      ctx.closePath()
      ctx.fill()
      break
    }

    case 'brush': {
      ctx.strokeStyle = ann.color
      ctx.fillStyle = ann.color
      if (ann.highlighter) {
        ctx.globalAlpha = 0.36
        ctx.lineWidth = ann.strokeWidth * 3.2
      } else {
        ctx.lineWidth = ann.strokeWidth
      }
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      drawSmoothStroke(ctx, ann.points, offsetX, offsetY)
      break
    }

    case 'mosaic': {
      if (!sourceData || sourceWidth <= 0 || sourceHeight <= 0 || ann.points.length === 0) break
      const bs = Math.max(4, ann.blockSize)

      if (ann.mode === 'blur') {
        const cell = Math.max(5, Math.round(bs * 0.55))
        const radius = Math.max(cell, ann.brushRadius)
        const cellRange = Math.ceil(radius / cell)
        const maxBx = Math.ceil(sourceWidth / cell)
        const blurRadius = Math.max(4, Math.round(bs * 0.75))
        const stride = Math.max(1, Math.round(blurRadius / 2))
        const visited = new Set<number>()

        const stampBlurAt = (px: number, py: number) => {
          const cbx = Math.floor(px / cell)
          const cby = Math.floor(py / cell)
          for (let dy = -cellRange; dy <= cellRange; dy++) {
            for (let dx = -cellRange; dx <= cellRange; dx++) {
              const bx = cbx + dx
              const by = cby + dy
              if (bx < 0 || by < 0 || bx >= maxBx || by * cell >= sourceHeight) continue
              const cx = bx * cell + cell / 2
              const cy = by * cell + cell / 2
              if (Math.hypot(cx - px, cy - py) > radius) continue
              const key = by * maxBx + bx
              if (visited.has(key)) continue
              visited.add(key)

              let sumR = 0
              let sumG = 0
              let sumB = 0
              for (let oy = -2; oy <= 2; oy++) {
                const sy = cy + oy * stride
                for (let ox = -2; ox <= 2; ox++) {
                  const [r, g, b] = sampleRgb(sourceData, sourceWidth, sourceHeight, cx + ox * stride, sy)
                  sumR += r
                  sumG += g
                  sumB += b
                }
              }
              ctx.fillStyle = `rgb(${Math.round(sumR / 25)},${Math.round(sumG / 25)},${Math.round(sumB / 25)})`
              ctx.fillRect(bx * cell + offsetX, by * cell + offsetY, cell + 0.5, cell + 0.5)
            }
          }
        }

        for (let i = 0; i < ann.points.length; i++) {
          const curr = ann.points[i]
          if (i === 0) {
            stampBlurAt(curr.x, curr.y)
          } else {
            const prev = ann.points[i - 1]
            const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y)
            const steps = Math.max(1, Math.ceil(dist / (cell / 2)))
            for (let s = 1; s <= steps; s++) {
              const t = s / steps
              stampBlurAt(prev.x + (curr.x - prev.x) * t, prev.y + (curr.y - prev.y) * t)
            }
          }
        }
        break
      }

      const radius = Math.max(bs, ann.brushRadius)
      const blockRange = Math.ceil(radius / bs)
      const maxBx = Math.ceil(sourceWidth / bs)
      const visited = new Set<number>()

      const stampPixelAt = (px: number, py: number) => {
        const cbx = Math.floor(px / bs)
        const cby = Math.floor(py / bs)
        for (let dy = -blockRange; dy <= blockRange; dy++) {
          for (let dx = -blockRange; dx <= blockRange; dx++) {
            const bx = cbx + dx
            const by = cby + dy
            if (bx < 0 || by < 0 || bx >= maxBx || by * bs >= sourceHeight) continue
            const x0 = bx * bs
            const y0 = by * bs
            const cx = x0 + bs / 2
            const cy = y0 + bs / 2
            if (Math.hypot(cx - px, cy - py) > radius) continue
            const key = by * maxBx + bx
            if (visited.has(key)) continue
            visited.add(key)

            const xMax = x0 + Math.max(0, bs - 1)
            const yMax = y0 + Math.max(0, bs - 1)
            const [r0, g0, b0] = sampleRgb(sourceData, sourceWidth, sourceHeight, cx, cy)
            const [r1, g1, b1] = sampleRgb(sourceData, sourceWidth, sourceHeight, x0, y0)
            const [r2, g2, b2] = sampleRgb(sourceData, sourceWidth, sourceHeight, xMax, y0)
            const [r3, g3, b3] = sampleRgb(sourceData, sourceWidth, sourceHeight, x0, yMax)
            const [r4, g4, b4] = sampleRgb(sourceData, sourceWidth, sourceHeight, xMax, yMax)
            const r = Math.round((r0 + r1 + r2 + r3 + r4) / 5)
            const g = Math.round((g0 + g1 + g2 + g3 + g4) / 5)
            const b = Math.round((b0 + b1 + b2 + b3 + b4) / 5)
            ctx.fillStyle = `rgb(${r},${g},${b})`
            ctx.fillRect(x0 + offsetX, y0 + offsetY, bs + 0.5, bs + 0.5)
          }
        }
      }

      for (let i = 0; i < ann.points.length; i++) {
        const curr = ann.points[i]
        if (i === 0) {
          stampPixelAt(curr.x, curr.y)
        } else {
          const prev = ann.points[i - 1]
          const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y)
          const steps = Math.max(1, Math.ceil(dist / (bs / 2)))
          for (let s = 1; s <= steps; s++) {
            const t = s / steps
            stampPixelAt(prev.x + (curr.x - prev.x) * t, prev.y + (curr.y - prev.y) * t)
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

export function drawSelectionGizmo(
  ctx: CanvasRenderingContext2D,
  ann: Annotation,
  offsetX = 0,
  offsetY = 0,
  scale = 1
) {
  ctx.save()

  ctx.strokeStyle = '#1a9cff'
  ctx.lineWidth = Math.max(1, 1.2 * scale)
  ctx.setLineDash([4 * scale, 3 * scale])

  if (ann.type === 'arrow') {
    ctx.beginPath()
    ctx.moveTo(ann.x1 + offsetX, ann.y1 + offsetY)
    ctx.lineTo(ann.x2 + offsetX, ann.y2 + offsetY)
    ctx.stroke()
  } else {
    const b = getAnnotationBounds(ann)
    ctx.strokeRect(b.x + offsetX, b.y + offsetY, b.width, b.height)
  }

  ctx.setLineDash([])
  const handleR = 4 * scale
  ctx.fillStyle = '#ffffff'
  ctx.strokeStyle = '#1a9cff'
  ctx.lineWidth = Math.max(1, 1.4 * scale)

  const drawHandle = (hx: number, hy: number) => {
    ctx.beginPath()
    ctx.arc(hx, hy, handleR, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }

  if (ann.type === 'arrow') {
    drawHandle(ann.x1 + offsetX, ann.y1 + offsetY)
    drawHandle(ann.x2 + offsetX, ann.y2 + offsetY)
  } else if (ann.type === 'rect' || ann.type === 'ellipse') {
    const x = (ann.width < 0 ? ann.x + ann.width : ann.x) + offsetX
    const y = (ann.height < 0 ? ann.y + ann.height : ann.y) + offsetY
    const w = Math.abs(ann.width)
    const h = Math.abs(ann.height)
    const cx = x + w / 2
    const cy = y + h / 2

    drawHandle(x, y)
    drawHandle(cx, y)
    drawHandle(x + w, y)
    drawHandle(x + w, cy)
    drawHandle(x + w, y + h)
    drawHandle(cx, y + h)
    drawHandle(x, y + h)
    drawHandle(x, cy)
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
