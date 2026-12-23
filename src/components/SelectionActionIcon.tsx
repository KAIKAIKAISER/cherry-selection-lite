import type { LucideIcon } from 'lucide-react'
import {
  BookOpen,
  CheckCheck,
  ClipboardCopy,
  Code,
  FileQuestion,
  Globe,
  Languages,
  Lightbulb,
  MessageSquareHeart,
  Quote,
  ScanText,
  Search,
  Sparkles,
  Terminal,
  WandSparkles,
} from 'lucide-react'
import type { FC } from 'react'

export const ACTION_ICON_MAP: Record<string, LucideIcon> = {
  'clipboard-copy': ClipboardCopy,
  'file-question': FileQuestion,
  languages: Languages,
  quote: Quote,
  'scan-text': ScanText,
  search: Search,
  'wand-sparkles': WandSparkles,
  sparkles: Sparkles,
  'book-open': BookOpen,
  code: Code,
  'message-square-heart': MessageSquareHeart,
  lightbulb: Lightbulb,
  'check-check': CheckCheck,
  terminal: Terminal,
  globe: Globe,
}

export const SELECTABLE_ACTION_ICONS = [
  'sparkles',
  'wand-sparkles',
  'languages',
  'file-question',
  'scan-text',
  'book-open',
  'code',
  'terminal',
  'lightbulb',
  'check-check',
  'globe',
  'message-square-heart',
]

interface SelectionActionIconProps {
  name?: string
  size?: number
  strokeWidth?: number
  className?: string
}

export const SelectionActionIcon: FC<SelectionActionIconProps> = ({
  name,
  size = 16,
  strokeWidth,
  className,
}) => {
  const Icon = (name ? ACTION_ICON_MAP[name] : undefined) ?? MessageSquareHeart
  return <Icon size={size} strokeWidth={strokeWidth} className={className} />
}
