import type { FC } from 'react'
import { useEffect, useMemo, useRef } from 'react'
import type { SelectionRect } from './types'

interface MagnifierHudProps {
  cursorCss: { x: number; y: number }
  cursorPhys: { x: number; y: number }
  selectionPhys: SelectionRect | null
  sourceData: Uint8ClampedArray | null
  sourceWidth: number
  sourceHeight: number
  copyColorHint: string
}

const GRID_COLS = 11
const GRID_ROWS = 7
const CELL_PX = 12
const CANVAS_W = GRID_COLS * CELL_PX // 132
const CANVAS_H = GRID_ROWS * CELL_PX // 84

function toHex(v: number): string {
  return v.toString(16).padStart(2, '0').toUpperCase()
}

export const MagnifierHud: FC<MagnifierHudProps> = ({
  cursorCss,
  cursorPhys,
  selectionPhys,
  sourceData,
  sourceWidth,
  sourceHeight,
  copyColorHint,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const clampedX = Math.max(0, Math.min(Math.max(0, sourceWidth - 1), Math.floor(cursorPhys.x)))
  const clampedY = Math.max(0, Math.min(Math.max(0, sourceHeight - 1), Math.floor(cursorPhys.y)))

  const rgb = useMemo<[number, number, number]>(() => {
    if (!sourceData || sourceWidth <= 0 || sourceHeight <= 0) return [0, 0, 0]
    const idx = (clampedY * sourceWidth + clampedX) * 4
    return [sourceData[idx] ?? 0, sourceData[idx + 1] ?? 0, sourceData[idx + 2] ?? 0]
  }, [sourceData, sourceWidth, sourceHeight, clampedX, clampedY])

  const hex = `#${toHex(rgb[0])}${toHex(rgb[1])}${toHex(rgb[2])}`

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H)
    ctx.fillStyle = '#09090b'
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H)

    if (sourceData && sourceWidth > 0 && sourceHeight > 0) {
      const halfCol = Math.floor(GRID_COLS / 2)
      const halfRow = Math.floor(GRID_ROWS / 2)
      for (let row = 0; row < GRID_ROWS; row++) {
        const sy = clampedY + (row - halfRow)
        if (sy < 0 || sy >= sourceHeight) continue
        for (let col = 0; col < GRID_COLS; col++) {
          const sx = clampedX + (col - halfCol)
          if (sx < 0 || sx >= sourceWidth) continue
          const idx = (sy * sourceWidth + sx) * 4
          const r = sourceData[idx]
          const g = sourceData[idx + 1]
          const b = sourceData[idx + 2]
          ctx.fillStyle = `rgb(${r},${g},${b})`
          ctx.fillRect(col * CELL_PX, row * CELL_PX, CELL_PX, CELL_PX)
        }
      }
    }

    // Subtle pixel grid lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)'
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let c = 1; c < GRID_COLS; c++) {
      ctx.moveTo(c * CELL_PX + 0.5, 0)
      ctx.lineTo(c * CELL_PX + 0.5, CANVAS_H)
    }
    for (let r = 1; r < GRID_ROWS; r++) {
      ctx.moveTo(0, r * CELL_PX + 0.5)
      ctx.lineTo(CANVAS_W, r * CELL_PX + 0.5)
    }
    ctx.stroke()

    // Crosshair bands highlighting center row & column
    const centerColX = Math.floor(GRID_COLS / 2) * CELL_PX
    const centerRowY = Math.floor(GRID_ROWS / 2) * CELL_PX
    ctx.fillStyle = 'rgba(22, 119, 255, 0.2)'
    ctx.fillRect(centerColX, 0, CELL_PX, centerRowY)
    ctx.fillRect(centerColX, centerRowY + CELL_PX, CELL_PX, CANVAS_H - (centerRowY + CELL_PX))
    ctx.fillRect(0, centerRowY, centerColX, CELL_PX)
    ctx.fillRect(centerColX + CELL_PX, centerRowY, CANVAS_W - (centerColX + CELL_PX), CELL_PX)

    // Crisp center pixel outline
    ctx.strokeStyle = '#1677ff'
    ctx.lineWidth = 1.5
    ctx.strokeRect(centerColX + 0.75, centerRowY + 0.75, CELL_PX - 1.5, CELL_PX - 1.5)
  }, [sourceData, sourceWidth, sourceHeight, clampedX, clampedY])

  const hudW = CANVAS_W + 4
  const hudH = CANVAS_H + 58
  const offset = 18

  let left = cursorCss.x + offset
  let top = cursorCss.y + offset
  if (left + hudW > window.innerWidth - 8) {
    left = cursorCss.x - hudW - offset
  }
  if (top + hudH > window.innerHeight - 8) {
    top = cursorCss.y - hudH - offset
  }
  left = Math.max(8, left)
  top = Math.max(8, top)

  return (
    <div
      style={{ left, top, width: hudW }}
      className="pointer-events-none fixed z-40 overflow-hidden rounded-[4px] border border-[#1677ff]/60 bg-zinc-900/92 shadow-[0_8px_24px_rgba(0,0,0,0.45)] backdrop-blur-md"
    >
      <div className="p-0.5">
        <canvas
          ref={canvasRef}
          width={CANVAS_W}
          height={CANVAS_H}
          className="block rounded-[2px]"
          style={{ imageRendering: 'pixelated' }}
        />
      </div>
      <div className="space-y-0.5 border-t border-white/10 px-2 py-1.5 font-mono text-[10px] leading-tight text-zinc-100">
        <div className="flex items-center justify-between gap-1 text-zinc-200">
          <span>
            {selectionPhys
              ? `${Math.round(selectionPhys.width)} × ${Math.round(selectionPhys.height)}`
              : `(${clampedX}, ${clampedY})`}
          </span>
          <span className="text-[9.5px] text-[#60a5fa]">{hex}</span>
        </div>
        <div className="flex items-center gap-1.5 text-zinc-300">
          <span
            className="inline-block size-2.5 shrink-0 rounded-[2px] border border-white/30"
            style={{ backgroundColor: hex }}
          />
          <span className="truncate text-[9.5px]">
            RGB({rgb[0]},{rgb[1]},{rgb[2]})
          </span>
        </div>
        <div className="font-sans text-[9.5px] text-zinc-400">{copyColorHint}</div>
      </div>
    </div>
  )
}
