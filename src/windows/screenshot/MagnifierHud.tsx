import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import type { SelectionRect } from './types'

export type MagnifierColorMode = 'rgb' | 'hex'

export interface MagnifierHudHandle {
  update: (
    cursorCss: { x: number; y: number },
    cursorPhys: { x: number; y: number },
    selectionPhys: SelectionRect | null
  ) => void
  setVisible: (visible: boolean) => void
  toggleColorMode: () => MagnifierColorMode
  getColorMode: () => MagnifierColorMode
}

interface MagnifierHudProps {
  sourceCanvas: HTMLCanvasElement | null
  sourceData: Uint8ClampedArray | null
  sourceWidth: number
  sourceHeight: number
  colorHint: string
  initialCursorCss: { x: number; y: number }
  initialCursorPhys: { x: number; y: number }
  initialSelectionPhys: SelectionRect | null
  initialVisible: boolean
}

const GRID_COLS = 13
const GRID_ROWS = 9
const CELL_PX = 10
const CANVAS_W = GRID_COLS * CELL_PX // 130
const CANVAS_H = GRID_ROWS * CELL_PX // 90
const HUD_W = 134
const HUD_H = 148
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
      colorHint,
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
    const swatchRef = useRef<HTMLSpanElement>(null)
    const colorTextRef = useRef<HTMLSpanElement>(null)

    const colorModeRef = useRef<MagnifierColorMode>('rgb')
    const lastStateRef = useRef<{
      cursorCss: { x: number; y: number }
      cursorPhys: { x: number; y: number }
      selectionPhys: SelectionRect | null
    }>({
      cursorCss: initialCursorCss,
      cursorPhys: initialCursorPhys,
      selectionPhys: initialSelectionPhys,
    })

    const propsRef = useRef({ sourceCanvas, sourceData, sourceWidth, sourceHeight })
    propsRef.current = { sourceCanvas, sourceData, sourceWidth, sourceHeight }

    const paintColorLine = (r: number, g: number, b: number) => {
      const hex = `#${toHex(r)}${toHex(g)}${toHex(b)}`
      if (swatchRef.current) {
        swatchRef.current.style.backgroundColor = hex
      }
      if (colorTextRef.current) {
        if (colorModeRef.current === 'rgb') {
          colorTextRef.current.textContent = `RGB:(${r}, ${g}, ${b})`
          colorTextRef.current.style.color = '#e4e7ed'
        } else {
          colorTextRef.current.textContent = `HEX:${hex}`
          colorTextRef.current.style.color = '#67b7ff'
        }
      }
    }

    const paint = (
      cursorCss: { x: number; y: number },
      cursorPhys: { x: number; y: number },
      selectionPhys: SelectionRect | null
    ) => {
      lastStateRef.current = { cursorCss, cursorPhys, selectionPhys }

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

        // Single native drawImage for zoomed pixel grid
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

        // Crisp QQ #1a9cff crosshair highlight bands
        const centerColX = Math.floor(GRID_COLS / 2) * CELL_PX
        const centerRowY = Math.floor(GRID_ROWS / 2) * CELL_PX
        ctx.fillStyle = 'rgba(26, 156, 255, 0.22)'
        ctx.fillRect(centerColX, 0, CELL_PX, centerRowY)
        ctx.fillRect(centerColX, centerRowY + CELL_PX, CELL_PX, CANVAS_H - (centerRowY + CELL_PX))
        ctx.fillRect(0, centerRowY, centerColX, CELL_PX)
        ctx.fillRect(centerColX + CELL_PX, centerRowY, CANVAS_W - (centerColX + CELL_PX), CELL_PX)

        // Center pixel outline
        ctx.strokeStyle = '#1a9cff'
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

      if (coordRef.current) {
        coordRef.current.textContent = selectionPhys
          ? `${Math.round(selectionPhys.width)} × ${Math.round(selectionPhys.height)}`
          : `(${cx}, ${cy})`
      }
      paintColorLine(r, g, b)
    }

    useImperativeHandle(ref, () => ({
      update: paint,
      setVisible: (visible: boolean) => {
        if (rootRef.current) {
          rootRef.current.style.display = visible ? 'block' : 'none'
        }
      },
      toggleColorMode: () => {
        const next: MagnifierColorMode = colorModeRef.current === 'rgb' ? 'hex' : 'rgb'
        colorModeRef.current = next
        const { cursorPhys } = lastStateRef.current
        const { sourceData: srcData, sourceWidth: sw, sourceHeight: sh } = propsRef.current
        let r = 0
        let g = 0
        let b = 0
        if (srcData && sw > 0 && sh > 0) {
          const cx = Math.max(0, Math.min(Math.max(0, sw - 1), Math.floor(cursorPhys.x)))
          const cy = Math.max(0, Math.min(Math.max(0, sh - 1), Math.floor(cursorPhys.y)))
          const idx = (cy * sw + cx) * 4
          r = srcData[idx] ?? 0
          g = srcData[idx + 1] ?? 0
          b = srcData[idx + 2] ?? 0
        }
        paintColorLine(r, g, b)
        return next
      },
      getColorMode: () => colorModeRef.current,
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
        className="pointer-events-none fixed z-40 overflow-hidden rounded-[4px] border border-[#1a9cff]/70 bg-[#1e2229]/95 shadow-[0_6px_18px_rgba(0,0,0,0.45)]"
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
        <div className="space-y-0.5 border-t border-white/10 bg-[#1e2229]/95 px-2 py-1.5 font-mono text-[10px] leading-tight text-[#e4e7ed]">
          <div className="flex items-center justify-between gap-1.5 text-[#e4e7ed]">
            <span ref={coordRef} className="truncate">
              (0, 0)
            </span>
            <span
              ref={swatchRef}
              className="inline-block size-2.5 shrink-0 rounded-[2px] border border-white/30"
              style={{ backgroundColor: '#000000' }}
            />
          </div>
          <div className="truncate text-[9.5px]">
            <span ref={colorTextRef} style={{ color: '#e4e7ed' }}>
              RGB:(0, 0, 0)
            </span>
          </div>
          <div className="truncate font-sans text-[9.5px] text-zinc-400">{colorHint}</div>
        </div>
      </div>
    )
  }
)

MagnifierHud.displayName = 'MagnifierHud'
