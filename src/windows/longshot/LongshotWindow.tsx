import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { Check, Download, Pause, Play, X } from 'lucide-react'
import type { FC } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { SelectionActionIcon } from '@/components/SelectionActionIcon'
import { useConfig } from '@/hooks/useConfig'
import { createTranslator } from '@/i18n'

interface LongshotProgressEvent {
  width: number
  height: number
  frameCount: number
  capturing: boolean
  maxHeightReached: boolean
  overlapWarning: boolean
  previewDataUrl: string
}

const BUILTIN_VISION_ACTIONS = [
  { id: 'translate', icon: 'languages', labelKey: 'action.translate' as const },
  { id: 'ocr', icon: 'scan-text', labelKey: 'action.ocr' as const },
  { id: 'explain', icon: 'file-question', labelKey: 'action.explain' as const },
  { id: 'summary', icon: 'sparkles', labelKey: 'action.summary' as const },
]

function formatLongshotName(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `CherryLongShot_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.png`
}

export const LongshotWindow: FC = () => {
  const { config } = useConfig()
  const t = createTranslator(config?.general.language ?? 'zh-CN')

  const [progress, setProgress] = useState<LongshotProgressEvent | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const previewScrollRef = useRef<HTMLDivElement>(null)
  const lastFrameCountRef = useRef(0)

  const handleCancel = useCallback(() => {
    if (submitting) return
    setSubmitting(true)
    void invoke('cancel_longshot').catch(() => setSubmitting(false))
  }, [submitting])

  const handleCopyDone = useCallback(() => {
    if (submitting) return
    setSubmitting(true)
    void invoke('copy_longshot').catch(() => setSubmitting(false))
  }, [submitting])

  const handleSave = useCallback(() => {
    if (submitting) return
    setSubmitting(true)
    void invoke('save_longshot_file', { suggestedName: formatLongshotName() }).catch(() =>
      setSubmitting(false)
    )
  }, [submitting])

  const handleToggleCapturing = useCallback(() => {
    if (!progress || submitting) return
    void invoke('set_longshot_capturing', { capturing: !progress.capturing })
  }, [progress, submitting])

  const handleVisionAction = useCallback(
    (actionId: string, actionName: string, icon: string) => {
      if (submitting) return
      setSubmitting(true)
      const sessionId = `longshot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      void invoke('submit_longshot_action', {
        request: {
          sessionId,
          actionId,
          actionName,
          isBuiltIn: true,
          icon,
        },
      }).catch(() => setSubmitting(false))
    },
    [submitting]
  )

  useEffect(() => {
    let active = true
    void invoke<LongshotProgressEvent | null>('get_longshot_state').then((state) => {
      if (active && state) setProgress(state)
    })

    const unlisten = listen<LongshotProgressEvent>('longshot:progress', (event) => {
      if (!active) return
      setProgress(event.payload)
    })

    return () => {
      active = false
      void unlisten.then((u) => u())
    }
  }, [])

  // Auto-scroll preview to bottom as new stitched frames arrive
  useEffect(() => {
    if (!progress || !previewScrollRef.current) return
    if (progress.frameCount > lastFrameCountRef.current) {
      lastFrameCountRef.current = progress.frameCount
      const el = previewScrollRef.current
      el.scrollTop = el.scrollHeight
    }
  }, [progress])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        handleCancel()
      } else if (e.key === ' ') {
        e.preventDefault()
        handleToggleCapturing()
      } else if (e.key === 'Enter') {
        e.preventDefault()
        handleCopyDone()
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        handleSave()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleCancel, handleToggleCapturing, handleCopyDone, handleSave])

  const startDrag = (e: React.MouseEvent) => {
    if (e.button === 0 && (e.target as HTMLElement).closest('button') === null) {
      void getCurrentWindow().startDragging()
    }
  }

  const isCapturing = Boolean(progress?.capturing)
  const hasMultipleFrames = (progress?.frameCount ?? 0) > 1
  const isMaxHeight = Boolean(progress?.maxHeightReached)
  const hasOverlapWarn = isCapturing && Boolean(progress?.overlapWarning)

  const statusText = !progress
    ? t('longshot.readyHint')
    : isMaxHeight
      ? t('longshot.maxHeight')
      : hasOverlapWarn
        ? t('longshot.overlapWarning')
        : isCapturing
          ? t('longshot.capturingHint')
          : hasMultipleFrames
            ? t('longshot.pausedHint')
            : t('longshot.readyHint')

  const statusDotClass = isMaxHeight
    ? 'bg-[#07c160]'
    : hasOverlapWarn
      ? 'bg-amber-500 animate-pulse'
      : isCapturing
        ? 'bg-[#1677ff] animate-pulse'
        : 'bg-zinc-400'

  const statusBarClass = hasOverlapWarn
    ? 'border-amber-500/30 bg-amber-500/12 text-amber-700 dark:text-amber-300'
    : 'border-border/50 bg-background/65 text-muted-foreground'

  const primaryBtnLabel = isCapturing
    ? t('longshot.pause')
    : hasMultipleFrames
      ? t('longshot.resume')
      : t('longshot.start')

  return (
    <div className="h-screen w-screen bg-transparent p-1 select-none">
      <div className="flex h-full w-full flex-col overflow-hidden rounded-[10px] border border-border/90 bg-popover text-popover-foreground shadow-[0_12px_36px_rgba(0,0,0,0.3)]">
        {/* Draggable Header */}
        <div
          onMouseDown={startDrag}
          className="flex h-11 shrink-0 cursor-move items-center justify-between border-b border-border/70 bg-muted/75 px-3.5"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
              <span className={`size-2 shrink-0 rounded-full ${statusDotClass}`} />
              <span>{t('longshot.title')}</span>
              {progress && (
                <span className="font-mono text-[10.5px] font-normal text-muted-foreground">
                  {progress.width} × {progress.height} · {progress.frameCount} {t('longshot.frames')}
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={handleCancel}
            title={t('screenshot.cancel')}
            className="flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive hover:text-destructive-foreground"
          >
            <X size={14} />
          </button>
        </div>

        {/* Status Strip */}
        <div className={`shrink-0 border-b px-3.5 py-1.5 text-[11.5px] transition-colors ${statusBarClass}`}>
          {statusText}
        </div>

        {/* Enlarged Live Stitched Preview */}
        <div ref={previewScrollRef} className="flex-1 overflow-y-auto bg-zinc-950/92 p-2.5">
          {progress?.previewDataUrl ? (
            <img
              src={progress.previewDataUrl}
              alt=""
              draggable={false}
              className="mx-auto block w-full rounded border border-white/12 object-contain shadow-sm"
            />
          ) : (
            <div className="flex h-full items-center justify-center px-4 text-center text-xs text-zinc-400">
              {t('longshot.readyHint')}
            </div>
          )}
        </div>

        {/* Control & Action Footer */}
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-t border-border/70 bg-muted/65 px-3">
          <button
            type="button"
            disabled={submitting || !progress || isMaxHeight}
            onClick={handleToggleCapturing}
            className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-3.5 text-xs font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
              isCapturing
                ? 'border border-amber-500/40 bg-amber-500/15 text-amber-700 hover:bg-amber-500/22 dark:text-amber-300'
                : 'bg-[#1677ff] text-white shadow-xs hover:bg-[#1677ff]/90'
            }`}
          >
            {isCapturing ? <Pause size={14} /> : <Play size={14} />}
            <span>{primaryBtnLabel}</span>
          </button>

          <div className="flex items-center gap-0.5">
            {BUILTIN_VISION_ACTIONS.map((item) => {
              const label = t(item.labelKey)
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={submitting || !progress}
                  title={label}
                  onClick={() => handleVisionAction(item.id, label, item.icon)}
                  className="flex size-7 cursor-pointer items-center justify-center rounded-md text-[#10b981] transition-colors hover:bg-[#10b981]/14 disabled:opacity-45"
                >
                  <SelectionActionIcon name={item.icon} size={15} />
                </button>
              )
            })}

            <div className="mx-1 h-4 w-px bg-border" />

            <button
              type="button"
              disabled={submitting || !progress}
              onClick={handleSave}
              title={t('screenshot.save')}
              className="flex size-7 cursor-pointer items-center justify-center rounded-md text-foreground/85 transition-colors hover:bg-accent disabled:opacity-45"
            >
              <Download size={15} />
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={handleCancel}
              title={t('screenshot.cancel')}
              className="flex size-7 cursor-pointer items-center justify-center rounded-md text-[#e5484d] transition-colors hover:bg-[#e5484d]/12 disabled:opacity-45"
            >
              <X size={16} strokeWidth={2.1} />
            </button>

            <button
              type="button"
              disabled={submitting || !progress}
              onClick={handleCopyDone}
              title={t('screenshot.done')}
              className="flex size-7 cursor-pointer items-center justify-center rounded-md text-[#07c160] transition-colors hover:bg-[#07c160]/14 disabled:opacity-45"
            >
              <Check size={17} strokeWidth={2.5} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
