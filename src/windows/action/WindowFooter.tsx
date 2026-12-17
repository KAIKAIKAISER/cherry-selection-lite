import { CircleX, Copy, Loader2, Pause, RotateCw } from 'lucide-react'
import type { FC, ReactNode } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { TranslationKey } from '@/i18n'

interface WindowFooterProps {
  loading: boolean
  content: string
  onPause?: () => void
  onRegenerate?: () => void
  isWindowFocus: boolean
  onCopiedToast: (ok: boolean) => void
  t: (k: TranslationKey) => string
  children?: ReactNode
}

export const WindowFooter: FC<WindowFooterProps> = ({
  loading,
  content,
  onPause,
  onRegenerate,
  isWindowFocus,
  onCopiedToast,
  t,
  children,
}) => {
  const [isShowMe, setIsShowMe] = useState(true)
  const [isContainerHovered, setIsContainerHovered] = useState(false)
  const [isEscActive, setIsEscActive] = useState(false)
  const [isRegenActive, setIsRegenActive] = useState(false)
  const [isCopyActive, setIsCopyActive] = useState(false)
  const hideTimerRef = useRef<number | null>(null)

  const showBriefly = useCallback(() => {
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current)
    setIsShowMe(true)
    hideTimerRef.current = window.setTimeout(() => {
      setIsShowMe(false)
      hideTimerRef.current = null
    }, 2500)
  }, [])

  useEffect(() => {
    hideTimerRef.current = window.setTimeout(() => {
      setIsShowMe(false)
    }, 3000)
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current)
    }
  }, [])

  const handleCopy = useCallback(() => {
    if (!content || loading) return
    navigator.clipboard
      .writeText(content)
      .then(() => {
        onCopiedToast(true)
        setIsCopyActive(true)
        window.setTimeout(() => setIsCopyActive(false), 200)
      })
      .catch(() => onCopiedToast(false))
  }, [content, loading, onCopiedToast])

  const handleRegen = useCallback(() => {
    if (!onRegenerate || loading) return
    setIsRegenActive(true)
    window.setTimeout(() => setIsRegenActive(false), 200)
    onRegenerate()
  }, [loading, onRegenerate])

  const handleEsc = useCallback(() => {
    setIsEscActive(true)
    window.setTimeout(() => setIsEscActive(false), 200)
    onPause?.()
  }, [onPause])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const inInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')

      if (e.key === 'Escape') {
        e.preventDefault()
        showBriefly()
        handleEsc()
        return
      }
      if (inInput || e.ctrlKey || e.metaKey || e.altKey) return

      if (e.key.toLowerCase() === 'c') {
        e.preventDefault()
        showBriefly()
        handleCopy()
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault()
        showBriefly()
        handleRegen()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleCopy, handleEsc, handleRegen, showBriefly])

  const btnClass = (enabled: boolean, active: boolean, danger = false) =>
    `flex h-[22px] min-w-0 cursor-pointer flex-row items-center gap-1.5 overflow-hidden rounded bg-muted px-2 text-xs whitespace-nowrap text-muted-foreground transition-colors select-none ${
      enabled ? 'opacity-100' : 'opacity-30 cursor-not-allowed'
    } ${
      danger
        ? 'hover:text-error'
        : 'hover:text-foreground'
    } ${active ? (danger ? 'text-error' : 'text-foreground') : ''}`

  return (
    <div
      onMouseEnter={() => setIsContainerHovered(true)}
      onMouseLeave={() => setIsContainerHovered(false)}
      className={`absolute bottom-2 left-1/2 z-30 flex h-8 w-[calc(100%-16px)] max-w-[460px] -translate-x-1/2 flex-row items-center justify-center rounded-lg px-2 py-1.5 backdrop-blur-sm transition-all duration-300 ${
        isShowMe || isContainerHovered ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <div className="flex max-w-full min-w-0 flex-row items-center justify-center gap-1.5 text-xs">
        <button type="button" onClick={handleEsc} className={btnClass(isWindowFocus, isEscActive, loading)}>
          {loading ? (
            <>
              <span className="relative size-4 shrink-0">
                <Pause size={12} className="absolute top-0.5 left-0.5 text-error" />
                <Loader2 size={16} className="absolute top-0 left-0 animate-spin text-error" />
              </span>
              <span className="truncate">{t('window.escStop')}</span>
            </>
          ) : (
            <>
              <CircleX size={14} className="shrink-0" />
              <span className="truncate">{t('window.escClose')}</span>
            </>
          )}
        </button>

        {onRegenerate && (
          <button
            type="button"
            disabled={loading}
            onClick={handleRegen}
            className={btnClass(isWindowFocus && !loading, isRegenActive)}
          >
            <RotateCw size={13} className="shrink-0" />
            <span className="truncate">{t('window.rRegenerate')}</span>
          </button>
        )}

        <button
          type="button"
          disabled={loading || !content}
          onClick={handleCopy}
          className={btnClass(isWindowFocus && Boolean(content) && !loading, isCopyActive)}
        >
          <Copy size={13} className="shrink-0" />
          <span className="truncate">{t('window.cCopy')}</span>
        </button>

        {children}
      </div>
    </div>
  )
}
