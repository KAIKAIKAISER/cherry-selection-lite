import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { Camera, Pause, Play, RotateCcw } from 'lucide-react'
import type { FC } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { SelectionActionIcon } from '@/components/SelectionActionIcon'
import { useConfig } from '@/hooks/useConfig'
import { createTranslator } from '@/i18n'
import { QqCheckIcon, QqCloseIcon, QqSaveIcon } from '@/windows/screenshot/qqIcons'

interface LongshotProgressEvent {
  width: number
  height: number
  frameCount: number
  autoScrolling: boolean
  capturing: boolean
  reachedBottom: boolean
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
  const stickToBottomRef = useRef(true)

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

  const handleToggleAutoScroll = useCallback(() => {
    if (!progress || submitting || progress.maxHeightReached) return
    void invoke('set_longshot_auto_scroll', { enabled: !progress.autoScrolling })
  }, [progress, submitting])

  const handleManualCapture = useCallback(() => {
    if (!progress || submitting || progress.maxHeightReached) return
    void invoke('manual_capture_longshot_frame')
  }, [progress, submitting])

  const handleReset = useCallback(() => {
    if (!progress || submitting) return
    lastFrameCountRef.current = 0
    stickToBottomRef.current = true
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

  const handlePreviewScroll = useCallback(() => {
    const el = previewScrollRef.current
    if (!el) return
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }, [])

  useEffect(() => {
    if (!progress || !previewScrollRef.current) return
    if (progress.frameCount > lastFrameCountRef.current) {
      lastFrameCountRef.current = progress.frameCount
      if (stickToBottomRef.current) {
        const el = previewScrollRef.current
        el.scrollTop = el.scrollHeight
      }
    }
  }, [progress])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        handleCancel()
      } else if (e.key === ' ') {
        e.preventDefault()
        handleToggleAutoScroll()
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
  }, [handleCancel, handleToggleAutoScroll, handleCopyDone, handleSave])

  const startDrag = (e: React.MouseEvent) => {
    if (e.button === 0 && (e.target as HTMLElement).closest('button') === null) {
      void getCurrentWindow().startDragging()
    }
  }

  const isAutoScrolling = Boolean(progress?.autoScrolling)
  const isReachedBottom = Boolean(progress?.reachedBottom)
  const isMaxHeight = Boolean(progress?.maxHeightReached)
  const hasOverlapWarn = Boolean(progress?.overlapWarning)
  const frameCount = progress?.frameCount ?? 0

  const showFloatingPill =
    hasOverlapWarn || isAutoScrolling || isReachedBottom || isMaxHeight || frameCount <= 1

  const statusText = !progress
    ? t('longshot.readyHint')
    : hasOverlapWarn
      ? t('longshot.overlapWarning')
      : isMaxHeight
        ? t('longshot.maxHeight')
        : isAutoScrolling
          ? t('longshot.capturingHint')
          : isReachedBottom
            ? t('longshot.reachedBottom')
            : t('longshot.readyHint')

  const statusDotClass = hasOverlapWarn
    ? 'bg-amber-500 animate-pulse'
    : isAutoScrolling
      ? 'bg-[#059669] animate-pulse'
      : isReachedBottom || isMaxHeight
        ? 'bg-[#059669]'
        : 'bg-zinc-300'

  const pillClass = hasOverlapWarn
    ? 'pointer-events-auto border-amber-200/90 bg-amber-50/95 text-amber-900'
    : isAutoScrolling || isReachedBottom
      ? 'pointer-events-none border-[#059669]/25 bg-white/92 text-[#059669]'
      : 'pointer-events-none border-black/8 bg-white/90 text-[#4b5563]'

  const primaryBtnLabel = isAutoScrolling ? t('longshot.pause') : t('longshot.start')

  const iconBtnClass =
    'flex size-[34px] shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-[#2c313a] transition-colors hover:bg-[#f0f2f5] hover:text-[#111827] disabled:cursor-not-allowed disabled:opacity-40'

  return (
    <div className="h-screen w-screen bg-transparent p-2 select-none">
      <div className="flex h-full w-full flex-col overflow-hidden rounded-[12px] border border-black/10 bg-white text-[#2c313a] shadow-[0_12px_36px_rgba(15,23,42,0.18),0_2px_8px_rgba(15,23,42,0.08)]">
        {/* Draggable Minimal Header */}
        <div
          onMouseDown={startDrag}
          className="flex h-11 shrink-0 cursor-move items-center justify-between border-b border-zinc-100 bg-white px-3.5"
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className={`size-2 shrink-0 rounded-full ${statusDotClass}`} />
            <span className="truncate text-[14px] font-semibold text-[#111827]">
              {t('longshot.title')}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {progress && (
              <span className="rounded-full bg-[#f4f5f7] px-2 py-0.5 text-[12px] font-medium tabular-nums text-[#6b7280]">
                {progress.width} × {progress.height}
              </span>
            )}
            <button
              type="button"
              disabled={submitting}
              onClick={handleCancel}
              title={t('screenshot.cancel')}
              className="flex size-7 cursor-pointer items-center justify-center rounded-[6px] text-[#6b7280] transition-colors hover:bg-[#f0f2f5] hover:text-[#111827] disabled:opacity-40"
            >
              <QqCloseIcon size={17} />
            </button>
          </div>
        </div>

        {/* Clean Paper-Style Live Preview Stage */}
        <div className="relative flex-1 overflow-hidden bg-[#f3f4f6]">
          <div
            ref={previewScrollRef}
            onScroll={handlePreviewScroll}
            className="h-full w-full overflow-y-auto p-3"
          >
            {progress?.previewDataUrl ? (
              <img
                src={progress.previewDataUrl}
                alt=""
                draggable={false}
                className="mx-auto block w-full rounded-[6px] bg-white object-contain shadow-[0_1px_4px_rgba(15,23,42,0.10)] ring-1 ring-black/6"
              />
            ) : (
              <div className="flex h-full items-center justify-center px-4 text-center text-xs text-[#6b7280]">
                {t('longshot.readyHint')}
              </div>
            )}
          </div>

          {showFloatingPill && (
            <div className="pointer-events-none absolute inset-x-3 bottom-3 flex justify-center">
              <div
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[12px] font-medium shadow-sm backdrop-blur-md ${pillClass}`}
              >
                <span className={`size-1.5 shrink-0 rounded-full ${statusDotClass}`} />
                <span>{statusText}</span>
                {hasOverlapWarn && (
                  <button
                    type="button"
                    disabled={submitting || !progress || isMaxHeight}
                    onClick={handleManualCapture}
                    className="inline-flex h-5 cursor-pointer items-center gap-1 rounded-full bg-amber-500/15 px-2 text-[11px] font-semibold text-amber-900 transition-colors hover:bg-amber-500/25 disabled:opacity-45"
                  >
                    <Camera size={12} strokeWidth={2} />
                    <span>{t('longshot.manualCapture')}</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Two-Tier Commercial Bottom Dock */}
        <div className="flex shrink-0 flex-col border-t border-zinc-100 bg-white text-[#2c313a]">
          <div className="flex items-center gap-2 px-3 pt-2.5 pb-2">
            <button
              type="button"
              disabled={submitting || !progress || isMaxHeight}
              onClick={handleToggleAutoScroll}
              className={`inline-flex h-[34px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[8px] px-3 text-[13px] font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                isAutoScrolling
                  ? 'border border-[#059669]/35 bg-[#059669]/10 text-[#059669] hover:bg-[#059669]/16'
                  : 'bg-[#059669] text-white shadow-[0_1px_2px_rgba(5,150,105,0.22)] hover:bg-[#047857]'
              }`}
            >
              {isAutoScrolling ? <Pause size={15} strokeWidth={2} /> : <Play size={15} strokeWidth={2} />}
              <span>{primaryBtnLabel}</span>
            </button>

            <button
              type="button"
              disabled={submitting || !progress}
              onClick={handleReset}
              title={t('longshot.reset')}
              className="inline-flex h-[34px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[8px] border border-zinc-200 bg-white px-3 text-[13px] font-medium whitespace-nowrap text-[#4b5563] transition-colors hover:bg-[#f4f5f7] hover:text-[#111827] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <RotateCcw size={14} strokeWidth={1.9} />
              <span>{t('longshot.reset')}</span>
            </button>
          </div>

          <div className="flex items-center justify-between border-t border-zinc-100 px-2.5 py-2">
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
                    className={iconBtnClass}
                  >
                    <SelectionActionIcon name={item.icon} size={20} strokeWidth={1.85} />
                  </button>
                )
              })}
            </div>

            <div className="h-4 w-px bg-zinc-200" />

            <div className="flex items-center gap-0.5">
              <button
                type="button"
                disabled={submitting || !progress}
                onClick={handleSave}
                title={t('screenshot.save')}
                className={iconBtnClass}
              >
                <QqSaveIcon size={20} />
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={handleCancel}
                title={t('screenshot.cancel')}
                className={iconBtnClass}
              >
                <QqCloseIcon size={20} />
              </button>

              <button
                type="button"
                disabled={submitting || !progress}
                onClick={handleCopyDone}
                title={t('screenshot.done')}
                className={iconBtnClass}
              >
                <QqCheckIcon size={20} />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
