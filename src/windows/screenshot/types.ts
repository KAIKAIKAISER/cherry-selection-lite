export interface SelectionRect {
  x: number
  y: number
  width: number
  height: number
}

export interface Point {
  x: number
  y: number
}

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

export type DrawTool = 'rect' | 'ellipse' | 'arrow' | 'brush' | 'mosaic' | 'text' | 'step'

export type StrokeSize = 'sm' | 'md' | 'lg'

export type MosaicMode = 'pixel' | 'blur'

export interface ToolStyle {
  color: string
  size: StrokeSize
  fontSize: number // 12 | 14 | 16 | 18 | 20 | 24 | 28 | 36 (default 18)
  mosaicMode: MosaicMode // 'pixel' | 'blur'
  mosaicIntensity: number // 6..24 (default 12)
  brushHighlighter: boolean // false = normal brush, true = translucent highlighter
}

export interface RectAnnotation {
  id: string
  type: 'rect'
  x: number
  y: number
  width: number
  height: number
  color: string
  strokeWidth: number
}

export interface EllipseAnnotation {
  id: string
  type: 'ellipse'
  x: number
  y: number
  width: number
  height: number
  color: string
  strokeWidth: number
}

export interface ArrowAnnotation {
  id: string
  type: 'arrow'
  x1: number
  y1: number
  x2: number
  y2: number
  color: string
  strokeWidth: number
}

export interface BrushAnnotation {
  id: string
  type: 'brush'
  points: Point[]
  color: string
  strokeWidth: number
  highlighter?: boolean
}

export interface MosaicAnnotation {
  id: string
  type: 'mosaic'
  points: Point[]
  blockSize: number
  brushRadius: number
  mode?: MosaicMode
}

export interface TextAnnotation {
  id: string
  type: 'text'
  x: number
  y: number
  text: string
  color: string
  fontSize: number
}

export interface StepAnnotation {
  id: string
  type: 'step'
  x: number
  y: number
  index: number
  color: string
  radius: number
}

export type Annotation =
  | RectAnnotation
  | EllipseAnnotation
  | ArrowAnnotation
  | BrushAnnotation
  | MosaicAnnotation
  | TextAnnotation
  | StepAnnotation

export const QQ_FONT_SIZES = [12, 14, 16, 18, 20, 24, 28, 36] as const

export const QQ_PALETTE = [
  '#e53935',
  '#ff8f00',
  '#fdd835',
  '#07c160',
  '#00bcd4',
  '#1a9cff',
  '#9c27b0',
  '#ff4081',
  '#1f2329',
  '#8c939d',
  '#ffffff'
] as const

export function strokeWidthForSize(size: StrokeSize): number {
  switch (size) {
    case 'sm':
      return 2
    case 'lg':
      return 7
    default:
      return 4
  }
}

export function fontSizeForSize(size: StrokeSize): number {
  switch (size) {
    case 'sm':
      return 16
    case 'lg':
      return 30
    default:
      return 22
  }
}

export function mosaicBlockForSize(size: StrokeSize): number {
  switch (size) {
    case 'sm':
      return 8
    case 'lg':
      return 20
    default:
      return 14
  }
}

export function mosaicBrushRadiusForSize(size: StrokeSize): number {
  switch (size) {
    case 'sm':
      return 14
    case 'lg':
      return 32
    default:
      return 22
  }
}

export function stepRadiusForSize(size: StrokeSize): number {
  switch (size) {
    case 'sm':
      return 12
    case 'lg':
      return 19
    default:
      return 15
  }
}
