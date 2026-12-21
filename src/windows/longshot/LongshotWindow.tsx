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
  autoScrolling: boolean
  reachedBottom: boolean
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

  const handleToggleAuto = useCallback(() => {
    if (!progress || submitting) return
    void invoke('toggle_longshot_auto_scroll', { enabled: !progress.autoScrolling })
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

  // Auto-scroll preview to bottom as new frames stitch in
  useEffect(() => {
    if (!progress || !previewScrollRef.current) return
    if (progress.frameCount > lastFrameCountRef.current) {
      lastFrameCountRef.current = progress.frameCount
      const el = previewScrollRef.current
      el.scrollTop = el.scrollHeight
    }
  }, [progress])

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        handleCancel()
      } else if (e.key === ' ') {
        e.preventDefault()
        handleToggleAuto()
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
  }, [handleCancel, handleToggleAuto, handleCopyDone, handleSave])

  const startDrag = (e: React.MouseEvent) => {
    if (e.button === 0 && (e.target as HTMLElement).closest('button') === null) {
      void getCurrentWindow().startDragging()
    }
  }

  const statusText = !progress
    ? t('longshot.autoScrolling')
    : progress.reachedBottom
      ? t('longshot.reachedBottom')
      : progress.autoScrolling
        ? t('longshot.autoScrolling')
        : t('longshot.manualHint')

  const statusDotClass = progress?.reachedBottom
    ? 'bg-[#07c160]'
    : progress?.autoScrolling
      ? 'bg-[#1677ff] animate-pulse'
      : 'bg-zinc-400'

  return (
    <div className="h-screen w-screen bg-transparent p-1 select-none">
      <div className="flex h-full w-full flex-col overflow-hidden rounded-[10px] border border-border/90 bg-popover text-popover-foreground shadow-[0_10px_30px_rgba(0,0,0,0.28)]">
        {/* Draggable Header */}
        <div
          onMouseDown={startDrag}
          className="flex h-10 shrink-0 cursor-move items-center justify-between border-b border-border/70 bg-muted/70 px-3"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <span className={`size-2 shrink-0 rounded-full ${statusDotClass}`} />
              <span>{t('longshot.title')}</span>
            </div>
            {progress && (
              <div className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
                {progress.width} × {progress.height} · {progress.frameCount} {t('longshot.frames')}
              </div>
            )}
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
        <div className="shrink-0 border-b border-border/50 bg-background/60 px-3 py-1 text-[11px] text-muted-foreground">
          {statusText}
        </div>

        {/* Live Stitched Preview */}
        <div ref={previewScrollRef} className="flex-1 overflow-y-auto bg-zinc-950/90 p-2">
          {progress?.previewDataUrl ? (
            <img
              src={progress.previewDataUrl}
              alt=""
              draggable={false}
              className="mx-auto block w-full rounded border border-white/10 object-contain shadow-sm"
            />
          ) : (
            <div className="flex h-full items-center justify-center text-xs text-zinc-400">
              {t('longshot.autoScrolling')}
            </div>
          )}
        </div>

        {/* Control & Action Footer */}
        <div className="flex h-10 shrink-0 items-center justify-between gap-1 border-t border-border/70 bg-muted/60 px-2">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              disabled={submitting || !progress}
              onClick={handleToggleAuto}
              title={progress?.autoScrolling ? t('longshot.pause') : t('longshot.resume')}
              className={`flex size-7 cursor-pointer items-center justify-center rounded-md transition-colors disabled:opacity-45 ${
                progress?.autoScrolling
                  ? 'bg-[#1677ff]/15 text-[#1677ff] hover:bg-[#1677ff]/22'
                  : 'text-foreground hover:bg-accent'
              }`}
            >
              {progress?.autoScrolling ? <Pause size={14} /> : <Play size={14} />}
            </button>

            <div className="mx-0.5 h-4 w-px bg-border" />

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
                  <SelectionActionIcon name={item.icon} size={14} />
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              disabled={submitting || !progress}
              onClick={handleSave}
              title={t('screenshot.save')}
              className="flex size-7 cursor-pointer items-center justify-center rounded-md text-foreground/85 transition-colors hover:bg-accent disabled:opacity-45"
            >
              <Download size={14} />
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={handleCancel}
              title={t('screenshot.cancel')}
              className="flex size-7 cursor-pointer items-center justify-center rounded-md text-[#e5484d] transition-colors hover:bg-[#e5484d]/12 disabled:opacity-45"
            >
              <X size={15} strokeWidth={2.1} />
            </button>

            <button
              type="button"
              disabled={submitting || !progress}
              onClick={handleCopyDone}
              title={t('screenshot.done')}
              className="flex size-7 cursor-pointer items-center justify-center rounded-md text-[#07c160] transition-colors hover:bg-[#07c160]/14 disabled:opacity-45"
            >
              <Check size={16} strokeWidth={2.5} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
