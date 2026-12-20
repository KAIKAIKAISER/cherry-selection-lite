import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  Droplet,
  Globe,
  Loader2,
  Minus,
  Pin,
  Send,
  Settings,
  X,
} from 'lucide-react'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MarkdownResult } from '@/components/MarkdownResult'
import { SelectionActionIcon } from '@/components/SelectionActionIcon'
import { getAllEnabledModels, resolveEffectiveModel, useConfig } from '@/hooks/useConfig'
import { createTranslator } from '@/i18n'
import type {
  ActionTriggerPayload,
  LlmChunkEvent,
  LlmDoneEvent,
  LlmErrorEvent,
  ModelSelection,
} from '@/types/config'
import { WindowFooter } from './WindowFooter'

const LANGUAGES = [
  { code: 'zh-CN', label: '简体中文', enName: 'Simplified Chinese' },
  { code: 'zh-TW', label: '繁體中文', enName: 'Traditional Chinese' },
  { code: 'en-US', label: 'English', enName: 'English' },
  { code: 'ja-JP', label: '日本語', enName: 'Japanese' },
  { code: 'ko-KR', label: '한국어', enName: 'Korean' },
  { code: 'fr-FR', label: 'Français', enName: 'French' },
  { code: 'de-DE', label: 'Deutsch', enName: 'German' },
  { code: 'es-ES', label: 'Español', enName: 'Spanish' },
  { code: 'ru-RU', label: 'Русский', enName: 'Russian' },
]

function detectDefaultTargetLang(text: string, preferred: string, alter: string): string {
  const cjkMatches = text.match(/[\u4e00-\u9fff]/g)?.length ?? 0
  const ratio = text.length > 0 ? cjkMatches / text.length : 0
  if (ratio > 0.15) {
    return preferred.startsWith('zh') ? alter : preferred
  }
  return preferred
}

function buildBuiltinPrompt(
  actionId: string,
  selectedText: string,
  targetLangName?: string,
  hasImage?: boolean
): {
  system: string
  user: string
} {
  if (hasImage) {
    switch (actionId) {
      case 'translate':
        return {
          system: `You are a professional translator. Accurately read all visible text in the screenshot and translate it naturally into ${targetLangName || 'Simplified Chinese'}. Output only the translated text without extra explanation or quotes.`,
          user: `Translate all text in this screenshot into ${targetLangName || 'Simplified Chinese'}.`,
        }
      case 'ocr':
        return {
          system:
            'You are a precise OCR engine. Extract all visible text from the screenshot verbatim, preserving formatting, line breaks, tables, and code blocks. Output only the extracted text without extra commentary.',
          user: 'Extract all text from this screenshot.',
        }
      case 'explain':
        return {
          system:
            'You are a knowledgeable assistant. Analyze and explain the content shown in the screenshot clearly, concisely, and accurately in the same language as the screenshot context (or Chinese if ambiguous). Break down key concepts if helpful.',
          user: 'Explain what is shown in this screenshot.',
        }
      case 'summary':
        return {
          system:
            'You are an expert editor. Summarize the key points visible in the screenshot cleanly using concise bullet points.',
          user: 'Summarize the key points in this screenshot.',
        }
      case 'refine':
        return {
          system:
            'You are a writing assistant. Read and refine the text shown in the screenshot to improve clarity, fluency, and grammar while preserving its original meaning and language.',
          user: 'Refine the text shown in this screenshot.',
        }
      default:
        return {
          system: 'You are a helpful multimodal AI assistant.',
          user: 'Analyze this screenshot.',
        }
    }
  }

  switch (actionId) {
    case 'translate':
      return {
        system: `You are a professional translator. Translate the user's text accurately and naturally into ${targetLangName || 'Simplified Chinese'}. Output only the translated text without extra explanation or quotes.`,
        user: selectedText,
      }
    case 'ocr':
      return {
        system:
          'You are a text extraction assistant. Extract and preserve the provided text verbatim, maintaining formatting, line breaks, tables, and code blocks.',
        user: selectedText,
      }
    case 'explain':
      return {
        system:
          'You are a knowledgeable assistant. Explain the given text clearly, concisely, and accurately in the same language as the explanation context (or Chinese if ambiguous). Break down key concepts if helpful.',
        user: selectedText,
      }
    case 'summary':
      return {
        system:
          'You are an expert editor. Summarize the core points of the provided text cleanly using concise bullet points or a brief paragraph.',
        user: selectedText,
      }
    case 'refine':
      return {
        system:
          'You are a writing assistant. Polish and refine the provided text to improve clarity, fluency, and grammar while preserving its original meaning and language.',
        user: selectedText,
      }
    default:
      return {
        system: 'You are a helpful AI assistant.',
        user: selectedText,
      }
  }
}

export const ActionWindow: FC = () => {
  const { config } = useConfig()
  const t = createTranslator(config?.general.language ?? 'zh-CN')

  const [action, setAction] = useState<ActionTriggerPayload | null>(null)
  const [isPinned, setIsPinned] = useState(false)
  const [isWindowFocus, setIsWindowFocus] = useState(true)
  const [opacity, setOpacity] = useState(100)
  const [showOpacitySlider, setShowOpacitySlider] = useState(false)
  const [showOriginal, setShowOriginal] = useState(false)
  const [showScreenshot, setShowScreenshot] = useState(true)
  const [originalCopied, setOriginalCopied] = useState(false)

  const [targetLang, setTargetLang] = useState('zh-CN')
  const [modelOverride, setModelOverride] = useState<ModelSelection | null>(null)
  const [webSearchEnabled, setWebSearchEnabled] = useState(false)
  const [followUpInput, setFollowUpInput] = useState('')
  const [followUpHistory, setFollowUpHistory] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([])

  const [streamText, setStreamText] = useState('')
  const [streamReasoning, setStreamReasoning] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [toastMsg, setToastMsg] = useState<string | null>(null)

  const activeSessionRef = useRef<string>('')
  const lastTriggeredIdRef = useRef<string>('')
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottomRef = useRef(true)
  const resizeTimerRef = useRef<number | null>(null)
  const configRef = useRef(config)
  configRef.current = config

  const enabledModels = useMemo(() => (config ? getAllEnabledModels(config) : []), [config])

  const effectiveModel = useMemo(() => {
    if (!config) return null
    if (modelOverride) {
      return resolveEffectiveModel(config, modelOverride)
    }
    if (action?.modelProviderId && action.modelId) {
      return resolveEffectiveModel(config, {
        providerId: action.modelProviderId,
        modelId: action.modelId,
      })
    }
    if (action?.actionId === 'translate' && config.selection.translateModel) {
      return resolveEffectiveModel(config, config.selection.translateModel)
    }
    return resolveEffectiveModel(config)
  }, [action, config, modelOverride])

  const runLlmSession = useCallback(
    async (
      payload: ActionTriggerPayload,
      chosenTargetLang: string,
      overrideModel?: ModelSelection | null,
      history?: Array<{ role: 'user' | 'assistant'; content: string }>,
      cfgOverride?: typeof config,
      webSearchOverride?: boolean
    ) => {
      const activeCfg = cfgOverride ?? configRef.current
      if (!activeCfg) return
      const preferred =
        overrideModel ??
        (payload.modelProviderId && payload.modelId
          ? { providerId: payload.modelProviderId, modelId: payload.modelId }
          : payload.actionId === 'translate'
            ? activeCfg.selection.translateModel
            : undefined)

      const resolved = resolveEffectiveModel(activeCfg, preferred)
      if (!resolved) {
        setIsLoading(false)
        setErrorMsg('NO_MODEL')
        return
      }

      const useWebSearch =
        typeof webSearchOverride === 'boolean' ? webSearchOverride : resolved.enableWebSearch

      if (activeSessionRef.current) {
        void invoke('stop_llm_stream', { sessionId: activeSessionRef.current })
      }

      const sid = `${payload.sessionId}-${Date.now()}`
      activeSessionRef.current = sid
      stickToBottomRef.current = true
      setIsLoading(true)
      setErrorMsg(null)
      setStreamText('')
      setStreamReasoning('')

      const hasImage = Boolean(payload.imageBase64)
      const langObj = LANGUAGES.find((l) => l.code === chosenTargetLang)
      let systemPrompt: string
      let initialUserText: string

      if (!payload.isBuiltIn && payload.prompt?.trim()) {
        systemPrompt = 'You are a helpful AI assistant.'
        if (hasImage && !payload.selectedText) {
          initialUserText = payload.prompt.includes('{{text}}')
            ? payload.prompt.replaceAll('{{text}}', '').trim()
            : payload.prompt.trim()
        } else if (payload.prompt.includes('{{text}}')) {
          initialUserText = payload.prompt.replaceAll('{{text}}', payload.selectedText)
        } else {
          initialUserText = `${payload.prompt.trim()}\n\n${payload.selectedText}`
        }
      } else {
        const built = buildBuiltinPrompt(payload.actionId, payload.selectedText, langObj?.enName, hasImage)
        systemPrompt = built.system
        initialUserText = built.user
      }

      const messages: Array<{
        role: string
        content: string
        imageBase64?: string
        imageMime?: string
      }> = [
        {
          role: 'user',
          content: initialUserText,
          ...(payload.imageBase64
            ? {
                imageBase64: payload.imageBase64,
                imageMime: payload.imageMime || 'image/png',
              }
            : {}),
        },
      ]
      if (history && history.length > 0) {
        for (const msg of history) {
          messages.push({ role: msg.role, content: msg.content })
        }
      }

      try {
        await invoke('start_llm_stream', {
          request: {
            sessionId: sid,
            providerId: resolved.provider.id,
            modelId: resolved.modelId,
            systemPrompt,
            messages,
            enableWebSearch: payload.imageBase64 ? false : useWebSearch,
          },
        })
      } catch (err) {
        if (activeSessionRef.current === sid) {
          setIsLoading(false)
          setErrorMsg(String(err))
        }
      }
    },
    []
  )

  useEffect(() => {
    const handleTrigger = async (payload: ActionTriggerPayload) => {
      if (!payload.sessionId || lastTriggeredIdRef.current === payload.sessionId) return
      lastTriggeredIdRef.current = payload.sessionId

      setAction(payload)
      stickToBottomRef.current = true
      setShowOriginal(false)
      setShowScreenshot(Boolean(payload.imageBase64))
      setShowOpacitySlider(false)
      setModelOverride(null)
      setFollowUpHistory([])
      setFollowUpInput('')

      const activeCfg = configRef.current ?? (await invoke<NonNullable<typeof config>>('get_config'))
      setIsPinned(activeCfg.selection.autoPin)
      setOpacity(activeCfg.selection.actionWindowOpacity)
      const autoTarget =
        payload.imageBase64 && !payload.selectedText
          ? activeCfg.translate.preferredLang
          : detectDefaultTargetLang(
              payload.selectedText,
              activeCfg.translate.preferredLang,
              activeCfg.translate.alterLang
            )
      setTargetLang(autoTarget)

      const initialPreferred =
        payload.modelProviderId && payload.modelId
          ? { providerId: payload.modelProviderId, modelId: payload.modelId }
          : payload.actionId === 'translate'
            ? activeCfg.selection.translateModel
            : undefined
      const resolvedInitial = resolveEffectiveModel(activeCfg, initialPreferred)
      const initialWeb = payload.imageBase64 ? false : Boolean(resolvedInitial?.enableWebSearch)
      setWebSearchEnabled(initialWeb)

      void runLlmSession(payload, autoTarget, null, [], activeCfg, initialWeb)
      scrollRef.current?.scrollTo({ top: 0 })
    }

    void invoke<ActionTriggerPayload | null>('get_pending_action').then((pending) => {
      if (pending) void handleTrigger(pending)
    })

    const unlistenTrigger = listen<ActionTriggerPayload>('selection:action-trigger', (event) => {
      void handleTrigger(event.payload)
    })

    const unlistenChunk = listen<LlmChunkEvent>('llm:chunk', (event) => {
      if (event.payload.sessionId !== activeSessionRef.current) return
      if (event.payload.delta) {
        setStreamText((prev) => prev + event.payload.delta)
      }
      if (event.payload.reasoningDelta) {
        setStreamReasoning((prev) => prev + event.payload.reasoningDelta)
      }
    })

    const unlistenDone = listen<LlmDoneEvent>('llm:done', (event) => {
      if (event.payload.sessionId !== activeSessionRef.current) return
      setIsLoading(false)
    })

    const unlistenErr = listen<LlmErrorEvent>('llm:error', (event) => {
      if (event.payload.sessionId !== activeSessionRef.current) return
      setIsLoading(false)
      setErrorMsg(event.payload.message)
    })

    return () => {
      void unlistenTrigger.then((u) => u())
      void unlistenChunk.then((u) => u())
      void unlistenDone.then((u) => u())
      void unlistenErr.then((u) => u())
    }
  }, [runLlmSession])

  useEffect(() => {
    if (isLoading && stickToBottomRef.current && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [streamText, streamReasoning, isLoading])

  useEffect(() => {
    const onFocus = () => setIsWindowFocus(true)
    const onBlur = () => {
      setIsWindowFocus(false)
      if (config?.selection.autoClose && !isPinned) {
        if (activeSessionRef.current) {
          void invoke('stop_llm_stream', { sessionId: activeSessionRef.current })
        }
        void invoke('close_action_window')
      }
    }
    const onResize = () => {
      if (!config?.selection.rememberWinSize) return
      if (resizeTimerRef.current) window.clearTimeout(resizeTimerRef.current)
      resizeTimerRef.current = window.setTimeout(() => {
        void invoke('save_action_window_size', {
          width: Math.round(window.innerWidth),
          height: Math.round(window.innerHeight),
        })
      }, 350)
    }

    window.addEventListener('focus', onFocus)
    window.addEventListener('blur', onBlur)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('resize', onResize)
    }
  }, [config?.selection.autoClose, config?.selection.rememberWinSize, isPinned])

  const handleClose = useCallback(() => {
    if (activeSessionRef.current) {
      void invoke('stop_llm_stream', { sessionId: activeSessionRef.current })
    }
    setIsLoading(false)
    void invoke('close_action_window')
  }, [])

  const handlePauseOrClose = useCallback(() => {
    if (isLoading && activeSessionRef.current) {
      void invoke('stop_llm_stream', { sessionId: activeSessionRef.current })
      setIsLoading(false)
    } else {
      handleClose()
    }
  }, [handleClose, isLoading])

  const handleTogglePin = () => {
    const next = !isPinned
    setIsPinned(next)
    void invoke('pin_action_window', { pinned: next })
  }

  const handleRegenerate = () => {
    if (!action) return
    void runLlmSession(action, targetLang, modelOverride, followUpHistory, undefined, webSearchEnabled)
  }

  const handleTargetLangChange = (nextLang: string) => {
    setTargetLang(nextLang)
    if (action) {
      void runLlmSession(action, nextLang, modelOverride, [], undefined, webSearchEnabled)
    }
  }

  const handleSwapLang = () => {
    if (!config) return
    const pref = config.translate.preferredLang
    const alt = config.translate.alterLang
    const next = targetLang === pref ? alt : pref
    handleTargetLangChange(next)
  }

  const handleModelChange = (combined: string) => {
    const [providerId, ...rest] = combined.split('::')
    const modelId = rest.join('::')
    const nextSel = { providerId, modelId }
    setModelOverride(nextSel)
    const matched = enabledModels.find(
      (item) => item.provider.id === providerId && item.modelId === modelId
    )
    const nextWeb = Boolean(matched?.enableWebSearch)
    setWebSearchEnabled(nextWeb)
    if (action) {
      void runLlmSession(action, targetLang, nextSel, followUpHistory, undefined, nextWeb)
    }
  }

  const handleToggleWebSearch = () => {
    const nextWeb = !webSearchEnabled
    setWebSearchEnabled(nextWeb)
    if (action) {
      void runLlmSession(action, targetLang, modelOverride, followUpHistory, undefined, nextWeb)
    }
  }

  const handleSendFollowUp = () => {
    if (!action || !followUpInput.trim() || isLoading) return
    const nextHistory: Array<{ role: 'user' | 'assistant'; content: string }> = [
      ...followUpHistory,
      ...(streamText ? [{ role: 'assistant' as const, content: streamText }] : []),
      { role: 'user' as const, content: followUpInput.trim() },
    ]
    setFollowUpHistory(nextHistory)
    setFollowUpInput('')
    void runLlmSession(action, targetLang, modelOverride, nextHistory, undefined, webSearchEnabled)
  }

  const showToast = (ok: boolean) => {
    setToastMsg(ok ? t('window.copied') : t('window.copyFailed'))
    window.setTimeout(() => setToastMsg(null), 1600)
  }

  const startDrag = (e: React.MouseEvent) => {
    if (e.button === 0 && (e.target as HTMLElement).closest('button, select, input') === null) {
      void getCurrentWindow().startDragging()
    }
  }

  const isTranslate = action?.isBuiltIn && action.actionId === 'translate'

  return (
    <div className="h-screen w-screen bg-transparent p-1 select-none">
      <div
        data-ui="selection.action"
        style={{ opacity: opacity / 100 }}
        className="animate-fade-in relative flex h-full w-full flex-col overflow-hidden rounded-[10px] border border-border/90 bg-popover shadow-[0_10px_32px_rgba(0,0,0,0.18)]"
      >
        {/* Title Bar */}
        <div
          onMouseDown={startDrag}
          className={`flex h-9 shrink-0 flex-row items-center border-b border-border/60 px-2.5 transition-colors duration-200 ${
            isWindowFocus ? 'bg-muted/80' : 'bg-secondary/70'
          }`}
        >
          {action?.icon && (
            <div className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary">
              <SelectionActionIcon name={action.icon} size={13} />
            </div>
          )}
          <div className="ml-2 flex-1 truncate text-[13px] font-semibold text-foreground">
            {action?.actionName || 'Cherry Selection Lite'}
          </div>

          {enabledModels.length > 0 && effectiveModel && (
            <select
              value={`${effectiveModel.provider.id}::${effectiveModel.modelId}`}
              onChange={(e) => handleModelChange(e.target.value)}
              className="mr-1.5 max-w-[155px] cursor-pointer truncate rounded-md border border-border bg-card/85 px-2 py-0.5 text-[11px] font-medium text-muted-foreground outline-none hover:text-foreground"
            >
              {enabledModels.map((item) => (
                <option key={`${item.provider.id}::${item.modelId}`} value={`${item.provider.id}::${item.modelId}`}>
                  {item.modelName}
                </option>
              ))}
            </select>
          )}

          <div className="relative flex items-center gap-0.5">
            {!isTranslate && !action?.imageBase64 && (
              <button
                type="button"
                onClick={handleToggleWebSearch}
                title={webSearchEnabled ? t('window.webSearchOn') : t('window.webSearchOff')}
                className={`flex size-6 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-accent hover:text-accent-foreground ${
                  webSearchEnabled ? 'bg-primary/15 text-primary' : 'text-muted-foreground'
                }`}
              >
                <Globe size={13} />
              </button>
            )}

            <button
              type="button"
              onClick={handleTogglePin}
              title={isPinned ? t('window.pinned') : t('window.pin')}
              className={`flex size-6 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-accent hover:text-accent-foreground ${
                isPinned ? 'bg-accent text-primary' : 'text-muted-foreground'
              }`}
            >
              <Pin size={13} className={`transition-transform ${isPinned ? 'rotate-45' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => setShowOpacitySlider((v) => !v)}
              title={t('window.opacity')}
              className={`flex size-6 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-accent hover:text-accent-foreground ${
                showOpacitySlider ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
              }`}
            >
              <Droplet size={13} />
            </button>

            {showOpacitySlider && (
              <div className="animate-fade-in absolute top-full right-10 z-50 mt-1.5 flex h-28 flex-col items-center justify-between rounded-xl border border-border bg-popover px-2.5 py-2 shadow-xl">
                <input
                  type="range"
                  min={25}
                  max={100}
                  value={opacity}
                  onChange={(e) => setOpacity(Number(e.target.value))}
                  className="h-16 w-2 cursor-pointer accent-primary [writing-mode:vertical-lr] [direction:rtl]"
                />
                <span className="font-mono text-[10px] text-muted-foreground">{opacity}%</span>
              </div>
            )}

            <button
              type="button"
              onClick={() => void invoke('minimize_action_window')}
              title={t('window.minimize')}
              className="flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              <Minus size={14} />
            </button>

            <button
              type="button"
              onClick={handleClose}
              title={t('window.close')}
              className="flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive hover:text-destructive-foreground"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {/* Main Scroll Content */}
        <div
          ref={scrollRef}
          onScroll={(e) => {
            const el = e.currentTarget
            stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 44
          }}
          className="relative flex flex-1 flex-col overflow-y-auto px-4 pt-3.5 pb-14 text-sm select-text"
        >
          {/* Translate Language Bar */}
          {isTranslate && (
            <div className="mb-3 flex items-center justify-between rounded-xl border border-border bg-muted/45 px-3 py-1.5">
              <span className="rounded-md bg-background/70 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                {t('window.sourceLang')}
              </span>
              <div className="flex items-center gap-1.5">
                <ArrowRight size={13} className="text-muted-foreground" />
                <button
                  type="button"
                  onClick={handleSwapLang}
                  title={t('window.swapLang')}
                  className="flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <ArrowLeftRight size={11} />
                </button>
              </div>
              <select
                value={targetLang}
                onChange={(e) => handleTargetLangChange(e.target.value)}
                className="cursor-pointer rounded-md bg-background/70 px-2 py-0.5 text-xs font-medium text-foreground outline-none hover:bg-accent"
              >
                {LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code} className="bg-popover text-popover-foreground">
                    {lang.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Original Text Collapsible */}
          {action?.selectedText && (
            <div className="mb-2.5 flex w-full flex-col">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowOriginal((v) => !v)}
                  className="flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <span>{showOriginal ? t('window.originalHide') : t('window.originalShow')}</span>
                  <ChevronDown size={13} className={`transition-transform ${showOriginal ? 'rotate-180' : ''}`} />
                </button>
              </div>
              {showOriginal && (
                <div className="animate-fade-in mt-1.5 rounded-xl border border-border/70 bg-muted/50 p-3 text-xs break-words whitespace-pre-wrap text-muted-foreground">
                  {action.selectedText}
                  <div className="mt-2 flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(action.selectedText).then(() => {
                          setOriginalCopied(true)
                          setTimeout(() => setOriginalCopied(false), 1500)
                        })
                      }}
                      className="flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-[11px] hover:bg-accent hover:text-foreground"
                    >
                      {originalCopied ? <Check size={12} className="text-primary" /> : <Copy size={12} />}
                      <span>{t('window.originalCopy')}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Screenshot Collapsible */}
          {action?.imageBase64 && (
            <div className="mb-2.5 flex w-full flex-col">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowScreenshot((v) => !v)}
                  className="flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <span>{showScreenshot ? t('window.screenshotHide') : t('window.screenshotShow')}</span>
                  <ChevronDown size={13} className={`transition-transform ${showScreenshot ? 'rotate-180' : ''}`} />
                </button>
              </div>
              {showScreenshot && (
                <div className="animate-fade-in mt-1.5 flex justify-center rounded-xl border border-border/70 bg-muted/40 p-2">
                  <img
                    src={`data:${action.imageMime || 'image/png'};base64,${action.imageBase64}`}
                    alt=""
                    className="max-h-40 w-auto max-w-full rounded-lg border border-border/70 object-contain shadow-xs"
                  />
                </div>
              )}
            </div>
          )}

          {/* Streaming / Result Body */}
          {isLoading && !streamText && !streamReasoning && (
            <div className="flex items-center gap-2.5 rounded-xl border border-border/60 bg-muted/30 px-3.5 py-3 text-xs text-muted-foreground">
              <Loader2 size={15} className="animate-spin text-primary" />
              <span>
                {webSearchEnabled && !isTranslate && !action?.imageBase64
                  ? t('window.searchingStreaming')
                  : t('window.thinkingStreaming')}
              </span>
            </div>
          )}

          {(streamText || streamReasoning) && (
            <MarkdownResult
              content={streamText}
              reasoning={streamReasoning}
              thinkingLabel={t('window.thinking')}
            />
          )}

          {/* Error Banner */}
          {errorMsg === 'NO_MODEL' && (
            <div className="mt-3 rounded-xl border border-border bg-muted/60 p-4 text-center">
              <p className="text-sm font-medium text-foreground">{t('window.noModelTitle')}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t('window.noModelDesc')}</p>
              <button
                type="button"
                onClick={() => void invoke('show_settings_window')}
                className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
              >
                <Settings size={13} />
                <span>{t('window.openSettings')}</span>
              </button>
            </div>
          )}

          {errorMsg && errorMsg !== 'NO_MODEL' && (
            <div className="mt-3 rounded-xl border border-error-border bg-error-subtle px-3.5 py-2.5 text-[13px] break-all text-error-subtle-foreground">
              {errorMsg}
            </div>
          )}

          {/* Follow-up Input (General Mode when finished) */}
          {!isTranslate && !isLoading && streamText && (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 shadow-xs transition-colors focus-within:border-primary/60">
              <input
                type="text"
                value={followUpInput}
                onChange={(e) => setFollowUpInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSendFollowUp()
                }}
                placeholder={t('window.followUpPlaceholder')}
                className="flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSendFollowUp}
                disabled={!followUpInput.trim()}
                className="flex size-6 cursor-pointer items-center justify-center rounded-lg bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Send size={12} />
              </button>
            </div>
          )}
        </div>

        {/* Copy Toast */}
        {toastMsg && (
          <div className="animate-fade-in pointer-events-none absolute bottom-12 left-1/2 z-40 -translate-x-1/2 rounded-full border border-border bg-popover px-3.5 py-1 text-xs font-medium text-foreground shadow-md">
            {toastMsg}
          </div>
        )}

        <WindowFooter
          loading={isLoading}
          content={streamText}
          onPause={handlePauseOrClose}
          onRegenerate={handleRegenerate}
          isWindowFocus={isWindowFocus}
          onCopiedToast={showToast}
          t={t}
        />
      </div>
    </div>
  )
}
