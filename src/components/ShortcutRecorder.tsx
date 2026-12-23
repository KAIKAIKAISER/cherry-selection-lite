import { RotateCcw } from 'lucide-react'
import type { FC, KeyboardEvent } from 'react'
import { useRef, useState } from 'react'

export interface ShortcutRecorderProps {
  value: string
  defaultValue: string
  recordingHint: string
  clickHint: string
  resetTitle: string
  onChange: (shortcut: string) => void
}

const SPECIAL_CODE_MAP: Record<string, string> = {
  PrintScreen: 'PrintScreen',
  Space: 'Space',
  Insert: 'Insert',
  Delete: 'Delete',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
}

const MODIFIER_KEYS = new Set(['Control', 'Alt', 'Shift', 'Meta', 'OS'])

function mapCodeToKey(code: string): string | null {
  const letter = /^Key([A-Z])$/.exec(code)
  if (letter) return letter[1]

  const digit = /^Digit([0-9])$/.exec(code)
  if (digit) return digit[1]

  const fnKey = /^F([1-9]|1[0-2])$/.exec(code)
  if (fnKey) return `F${fnKey[1]}`

  return SPECIAL_CODE_MAP[code] ?? null
}

export const ShortcutRecorder: FC<ShortcutRecorderProps> = ({
  value,
  defaultValue,
  recordingHint,
  clickHint,
  resetTitle,
  onChange,
}) => {
  const [recording, setRecording] = useState(false)
  const btnRef = useRef<HTMLButtonElement>(null)

  const displayValue = value || defaultValue

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!recording) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        setRecording(true)
      }
      return
    }

    e.preventDefault()
    e.stopPropagation()

    if (e.key === 'Escape') {
      setRecording(false)
      return
    }

    if (MODIFIER_KEYS.has(e.key) || e.metaKey) {
      return
    }

    const key = mapCodeToKey(e.code)
    if (!key) {
      return
    }

    const mods: string[] = []
    if (e.ctrlKey) mods.push('Ctrl')
    if (e.altKey) mods.push('Alt')
    if (e.shiftKey) mods.push('Shift')

    const isStandaloneAllowed = /^F([1-9]|1[0-2])$/.test(key) || key === 'PrintScreen'
    if (mods.length === 0 && !isStandaloneAllowed) {
      return
    }

    const combo = [...mods, key].join('+')
    setRecording(false)
    onChange(combo)
  }

  return (
    <div className="flex items-center gap-1.5">
      <button
        ref={btnRef}
        type="button"
        onClick={() => setRecording(true)}
        onBlur={() => setRecording(false)}
        onKeyDown={handleKeyDown}
        title={recording ? recordingHint : clickHint}
        className={`h-[34px] min-w-[164px] cursor-pointer rounded-[8px] border px-3 text-left text-sm font-mono transition-colors outline-none ${
          recording
            ? 'border-primary bg-primary/10 text-primary ring-2 ring-primary/20'
            : 'border-input bg-background text-foreground hover:border-primary/50'
        }`}
      >
        {recording ? recordingHint : displayValue}
      </button>
      {displayValue !== defaultValue && (
        <button
          type="button"
          onClick={() => {
            setRecording(false)
            onChange(defaultValue)
          }}
          title={resetTitle}
          aria-label={resetTitle}
          className="inline-flex h-[34px] w-[34px] shrink-0 cursor-pointer items-center justify-center rounded-[8px] border border-border bg-secondary text-muted-foreground transition-colors hover:bg-secondary-hover hover:text-foreground"
        >
          <RotateCcw size={14} strokeWidth={1.75} />
        </button>
      )}
    </div>
  )
}
