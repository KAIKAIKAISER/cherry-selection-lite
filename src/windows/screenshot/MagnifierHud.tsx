import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import type { SelectionRect } from './types'

export interface MagnifierHudHandle {
  update: (
    cursorCss: { x: number; y: number },
    cursorPhys: { x: number; y: number },
    selectionPhys: SelectionRect | null
  ) => void
  setVisible: (visible: boolean) => void
}

interface MagnifierHudProps {
  sourceCanvas: HTMLCanvasElement | null
  sourceData: Uint8ClampedArray | null
  sourceWidth: number
  sourceHeight: number
  copyColorHint: string
  initialCursorCss: { x: number; y: number }
  initialCursorPhys: { x: number; y: number }
  initialSelectionPhys: SelectionRect | null
  initialVisible: boolean
}

const GRID_COLS = 11
const GRID_ROWS = 7
const CELL_PX = 12
const CANVAS_W = GRID_COLS * CELL_PX // 132
const CANVAS_H = GRID_ROWS * CELL_PX // 84
const HUD_W = CANVAS_W + 4
const HUD_H = CANVAS_H + 58
const OFFSET = 18

function toHex(v: number): string {
  return v.toString(16).padStart(2, '0').toUpperCase()
}

export const MagnifierHud = forwardRef<MagnifierHudHandle, MagnifierHudProps>(
  (
    {
      sourceCanvas,
      sourceData,
      sourceWidth,
      sourceHeight,
      copyColorHint,
      initialCursorCss,
      initialCursorPhys,
      initialSelectionPhys,
      initialVisible,
    },
    ref
  ) => {
    const rootRef = useRef<HTMLDivElement>(null)
    const canvasRef = useRef<HTMLCanvasElement>(null)
    const coordRef = useRef<HTMLSpanElement>(null)
    const hexRef = useRef<HTMLSpanElement>(null)
    const swatchRef = useRef<HTMLSpanElement>(null)
    const rgbRef = useRef<HTMLSpanElement>(null)

    const propsRef = useRef({ sourceCanvas, sourceData, sourceWidth, sourceHeight })
    propsRef.current = { sourceCanvas, sourceData, sourceWidth, sourceHeight }

    const paint = (
      cursorCss: { x: number; y: number },
      cursorPhys: { x: number; y: number },
      selectionPhys: SelectionRect | null
    ) => {
      const root = rootRef.current
      const canvas = canvasRef.current
      if (!root || !canvas) return

      const {
        sourceCanvas: srcCanvas,
        sourceData: srcData,
        sourceWidth: sw,
        sourceHeight: sh,
      } = propsRef.current

      // Position near cursor, auto-flipping left/up near edges
      let left = cursorCss.x + OFFSET
      let top = cursorCss.y + OFFSET
      if (left + HUD_W > window.innerWidth - 8) left = cursorCss.x - HUD_W - OFFSET
      if (top + HUD_H > window.innerHeight - 8) top = cursorCss.y - HUD_H - OFFSET
      left = Math.max(8, left)
      top = Math.max(8, top)
      root.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`

      const cx = Math.max(0, Math.min(Math.max(0, sw - 1), Math.floor(cursorPhys.x)))
      const cy = Math.max(0, Math.min(Math.max(0, sh - 1), Math.floor(cursorPhys.y)))

      const ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.fillStyle = '#09090b'
        ctx.fillRect(0, 0, CANVAS_W, CANVAS_H)

        // Single native drawImage instead of 77 JS fillRect calls
        if (srcCanvas && sw > 0 && sh > 0) {
          const halfCol = Math.floor(GRID_COLS / 2)
          const halfRow = Math.floor(GRID_ROWS / 2)
          const rawSx = cx - halfCol
          const rawSy = cy - halfRow

          const srcX = Math.max(0, rawSx)
          const srcY = Math.max(0, rawSy)
          const srcRight = Math.min(sw, rawSx + GRID_COLS)
          const srcBottom = Math.min(sh, rawSy + GRID_ROWS)
          const validW = srcRight - srcX
          const validH = srcBottom - srcY

          if (validW > 0 && validH > 0) {
            const dstX = (srcX - rawSx) * CELL_PX
            const dstY = (srcY - rawSy) * CELL_PX
            ctx.imageSmoothingEnabled = false
            ctx.drawImage(
              srcCanvas,
              srcX,
              srcY,
              validW,
              validH,
              dstX,
              dstY,
              validW * CELL_PX,
              validH * CELL_PX
            )
          }
        }

        // Subtle pixel grid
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

        // Crosshair highlight bands
        const centerColX = Math.floor(GRID_COLS / 2) * CELL_PX
        const centerRowY = Math.floor(GRID_ROWS / 2) * CELL_PX
        ctx.fillStyle = 'rgba(22, 119, 255, 0.2)'
        ctx.fillRect(centerColX, 0, CELL_PX, centerRowY)
        ctx.fillRect(centerColX, centerRowY + CELL_PX, CELL_PX, CANVAS_H - (centerRowY + CELL_PX))
        ctx.fillRect(0, centerRowY, centerColX, CELL_PX)
        ctx.fillRect(centerColX + CELL_PX, centerRowY, CANVAS_W - (centerColX + CELL_PX), CELL_PX)

        // Center pixel outline
        ctx.strokeStyle = '#1677ff'
        ctx.lineWidth = 1.5
        ctx.strokeRect(centerColX + 0.75, centerRowY + 0.75, CELL_PX - 1.5, CELL_PX - 1.5)
      }

      let r = 0
      let g = 0
      let b = 0
      if (srcData && sw > 0 && sh > 0) {
        const idx = (cy * sw + cx) * 4
        r = srcData[idx] ?? 0
        g = srcData[idx + 1] ?? 0
        b = srcData[idx + 2] ?? 0
      }
      const hex = `#${toHex(r)}${toHex(g)}${toHex(b)}`

      if (coordRef.current) {
        coordRef.current.textContent = selectionPhys
          ? `${Math.round(selectionPhys.width)} × ${Math.round(selectionPhys.height)}`
          : `(${cx}, ${cy})`
      }
      if (hexRef.current) hexRef.current.textContent = hex
      if (swatchRef.current) swatchRef.current.style.backgroundColor = hex
      if (rgbRef.current) rgbRef.current.textContent = `RGB(${r},${g},${b})`
    }

    useImperativeHandle(ref, () => ({
      update: paint,
      setVisible: (visible: boolean) => {
        if (rootRef.current) {
          rootRef.current.style.display = visible ? 'block' : 'none'
        }
      },
    }))

    useEffect(() => {
      if (rootRef.current) {
        rootRef.current.style.display = initialVisible ? 'block' : 'none'
      }
      if (initialVisible) {
        paint(initialCursorCss, initialCursorPhys, initialSelectionPhys)
      }
    }, [sourceCanvas, sourceWidth, sourceHeight, initialVisible])

    return (
      <div
        ref={rootRef}
        style={{ width: HUD_W, left: 0, top: 0, display: initialVisible ? 'block' : 'none' }}
        className="pointer-events-none fixed z-40 overflow-hidden rounded-[4px] border border-[#1677ff]/65 bg-zinc-900/95 shadow-[0_6px_18px_rgba(0,0,0,0.45)]"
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
            <span ref={coordRef}>(0, 0)</span>
            <span ref={hexRef} className="text-[9.5px] text-[#60a5fa]">
              #000000
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-zinc-300">
            <span
              ref={swatchRef}
              className="inline-block size-2.5 shrink-0 rounded-[2px] border border-white/30"
              style={{ backgroundColor: '#000000' }}
            />
            <span ref={rgbRef} className="truncate text-[9.5px]">
              RGB(0,0,0)
            </span>
          </div>
          <div className="font-sans text-[9.5px] text-zinc-400">{copyColorHint}</div>
        </div>
      </div>
    )
  }
)

MagnifierHud.displayName = 'MagnifierHud'
