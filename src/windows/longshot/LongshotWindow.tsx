import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { Camera, Check, Download, Pause, Play, RotateCcw, X } from 'lucide-react'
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

  const handleManualCapture = useCallback(() => {
    if (!progress || submitting || progress.maxHeightReached) return
    void invoke('manual_capture_longshot_frame')
  }, [progress, submitting])

  const handleReset = useCallback(() => {
    if (!progress || submitting) return
    lastFrameCountRef.current = 0
    void invoke('reset_longshot')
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
    ? 'bg-emerald-600'
    : hasOverlapWarn
      ? 'bg-amber-500 animate-pulse'
      : isCapturing
        ? 'bg-[#1677ff] animate-pulse'
        : 'bg-zinc-400'

  const statusBarClass = hasOverlapWarn
    ? 'border-amber-300 bg-amber-50 text-amber-900'
    : 'border-zinc-200 bg-zinc-50 text-zinc-800'

  const primaryBtnLabel = isCapturing
    ? t('longshot.pause')
    : hasMultipleFrames
      ? t('longshot.resume')
      : t('longshot.start')

  const iconBtnClass =
    'flex size-8 cursor-pointer items-center justify-center rounded-md border border-zinc-200 bg-white text-black transition-colors hover:border-zinc-400 hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40'

  return (
    <div className="h-screen w-screen bg-transparent p-1 select-none">
      <div className="flex h-full w-full flex-col overflow-hidden rounded-[10px] border border-zinc-300 bg-white text-black shadow-[0_14px_40px_rgba(0,0,0,0.32)]">
        {/* Draggable White Header with Black Text */}
        <div
          onMouseDown={startDrag}
          className="flex h-11 shrink-0 cursor-move items-center justify-between border-b border-zinc-200 bg-white px-4 text-black"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-black">
              <span className={`size-2 shrink-0 rounded-full ${statusDotClass}`} />
              <span>{t('longshot.title')}</span>
              {progress && (
                <span className="font-mono text-xs font-normal text-zinc-600">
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
            className="flex size-7 cursor-pointer items-center justify-center rounded-md border border-zinc-200 bg-white text-black transition-colors hover:border-zinc-400 hover:bg-zinc-100"
          >
            <X size={15} />
          </button>
        </div>

        {/* Status Strip */}
        <div className={`shrink-0 border-b px-4 py-1.5 text-xs font-medium ${statusBarClass}`}>
          {statusText}
        </div>

        {/* Enlarged Live Stitched Preview */}
        <div ref={previewScrollRef} className="flex-1 overflow-y-auto bg-zinc-900 p-3">
          {progress?.previewDataUrl ? (
            <img
              src={progress.previewDataUrl}
              alt=""
              draggable={false}
              className="mx-auto block w-full rounded border border-white/15 object-contain shadow-sm"
            />
          ) : (
            <div className="flex h-full items-center justify-center px-4 text-center text-xs text-zinc-300">
              {t('longshot.readyHint')}
            </div>
          )}
        </div>

        {/* White Background & Black Icons Toolbar */}
        <div className="flex min-h-13 shrink-0 flex-wrap items-center justify-between gap-2 border-t border-zinc-200 bg-white px-3 py-2 text-black">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={submitting || !progress || isMaxHeight}
              onClick={handleToggleCapturing}
              className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-xs font-semibold whitespace-nowrap text-black transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                isCapturing
                  ? 'border-zinc-500 bg-zinc-100 hover:bg-zinc-200'
                  : 'border-zinc-800 bg-white hover:bg-zinc-100'
              }`}
            >
              {isCapturing ? <Pause size={14} className="text-black" /> : <Play size={14} className="text-black" />}
              <span>{primaryBtnLabel}</span>
            </button>

            <button
              type="button"
              disabled={submitting || !progress || isMaxHeight}
              onClick={handleManualCapture}
              title={t('longshot.manualCapture')}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-zinc-300 bg-white px-2.5 text-xs font-medium whitespace-nowrap text-black transition-colors hover:border-zinc-500 hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Camera size={13} className="text-black" />
              <span>{t('longshot.manualCapture')}</span>
            </button>

            <button
              type="button"
              disabled={submitting || !progress}
              onClick={handleReset}
              title={t('longshot.reset')}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-zinc-300 bg-white px-2.5 text-xs font-medium whitespace-nowrap text-black transition-colors hover:border-zinc-500 hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <RotateCcw size={13} className="text-black" />
              <span>{t('longshot.reset')}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {BUILTIN_VISION_ACTIONS.map((item) => {
              const label = t(item.labelKey)
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={submitting || !progress}
                  title={label}
                  onClick={() => handleVisionAction(item.id, label, item.icon)}
                  className={iconBtnClass}
                >
                  <SelectionActionIcon name={item.icon} size={15} className="text-black" />
                </button>
              )
            })}

            <div className="mx-0.5 h-5 w-px bg-zinc-200" />

            <button
              type="button"
              disabled={submitting || !progress}
              onClick={handleSave}
              title={t('screenshot.save')}
              className={iconBtnClass}
            >
              <Download size={15} className="text-black" />
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={handleCancel}
              title={t('screenshot.cancel')}
              className={iconBtnClass}
            >
              <X size={16} strokeWidth={2.1} className="text-black" />
            </button>

            <button
              type="button"
              disabled={submitting || !progress}
              onClick={handleCopyDone}
              title={t('screenshot.done')}
              className={iconBtnClass}
            >
              <Check size={17} strokeWidth={2.4} className="text-black" />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
