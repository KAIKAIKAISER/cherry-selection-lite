import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { openUrl } from '@tauri-apps/plugin-opener'
import type { FC } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { SelectionToolbarView } from '@/components/SelectionToolbarView'
import { useConfig } from '@/hooks/useConfig'
import { createTranslator, getActionDisplayName } from '@/i18n'
import type { ActionTriggerPayload, SelectionActionItem, ToolbarShowPayload } from '@/types/config'

const SEARCH_ENGINES: Record<string, string> = {
  google: 'https://www.google.com/search?q=',
  bing: 'https://www.bing.com/search?q=',
  baidu: 'https://www.baidu.com/s?wd=',
  duckduckgo: 'https://duckduckgo.com/?q=',
}

export const ToolbarApp: FC = () => {
  const { config } = useConfig()
  const [selectedText, setSelectedText] = useState('')
  const [programName, setProgramName] = useState('')
  const [copyIconStatus, setCopyIconStatus] = useState<'normal' | 'success' | 'fail'>('normal')
  const [copyIconAnimation, setCopyIconAnimation] = useState<'none' | 'enter' | 'exit'>('none')
  const containerRef = useRef<HTMLDivElement>(null)
  const copyTimerRef = useRef<number | null>(null)

  const t = createTranslator(config?.general.language ?? 'zh-CN')

  useEffect(() => {
    const applyPayload = (payload: ToolbarShowPayload) => {
      setSelectedText(payload.text)
      setProgramName(payload.programName)
      setCopyIconStatus('normal')
      setCopyIconAnimation('none')
    }

    void invoke<ToolbarShowPayload | null>('get_pending_toolbar').then((pending) => {
      if (pending) applyPayload(pending)
    })

    const unlistenPromise = listen<ToolbarShowPayload>('selection:toolbar-show', (event) => {
      applyPayload(event.payload)
    })
    return () => {
      void unlistenPromise.then((unlisten) => unlisten())
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const reportSize = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        void invoke('resize_toolbar', {
          width: Math.ceil(rect.width) + 8,
          height: Math.ceil(rect.height) + 8,
        })
      }
    }
    reportSize()
    const observer = new ResizeObserver(reportSize)
    observer.observe(el)
    return () => observer.disconnect()
  }, [config])

  const handleStartDrag = useCallback(() => {
    void getCurrentWindow().startDragging()
  }, [])

  const handleAction = useCallback(
    async (action: SelectionActionItem) => {
      let text = selectedText
      let prog = programName
      if (!text.trim()) {
        const pending = await invoke<ToolbarShowPayload | null>('get_pending_toolbar').catch(() => null)
        if (pending?.text) {
          text = pending.text
          prog = pending.programName || prog
          setSelectedText(text)
          setProgramName(prog)
        }
      }
      if (!text.trim()) return

      if (action.isBuiltIn && action.id === 'copy') {
        try {
          await invoke('copy_to_clipboard', { text })
          setCopyIconStatus('success')
          setCopyIconAnimation('enter')
        } catch {
          setCopyIconStatus('fail')
          setCopyIconAnimation('enter')
        }
        if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = window.setTimeout(() => {
          setCopyIconAnimation('exit')
          window.setTimeout(() => {
            setCopyIconStatus('normal')
            setCopyIconAnimation('none')
            void invoke('hide_toolbar')
          }, 220)
        }, 650)
        return
      }

      if (action.isBuiltIn && action.id === 'search') {
        try {
          const base = SEARCH_ENGINES[action.searchEngine || 'bing'] ?? SEARCH_ENGINES.bing
          await openUrl(`${base}${encodeURIComponent(text.trim())}`)
        } catch (err) {
          console.error('Failed to open search URL:', err)
        }
        await invoke('hide_toolbar')
        return
      }

      const payload: ActionTriggerPayload = {
        sessionId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        actionId: action.id,
        actionName: getActionDisplayName(action, t),
        isBuiltIn: action.isBuiltIn,
        icon: action.icon,
        prompt: action.prompt,
        selectedText: text,
        programName: prog,
        modelProviderId: action.model?.providerId,
        modelId: action.model?.modelId,
      }

      try {
        await invoke('open_action_window', { payload })
      } catch (err) {
        console.error('Failed to open action window:', err)
      }
    },
    [programName, selectedText, t]
  )

  if (!config) return null

  return (
    <div className="flex h-screen w-screen items-start justify-start overflow-hidden bg-transparent">
      <SelectionToolbarView
        containerRef={containerRef}
        actionItems={config.selection.actionItems}
        isCompact={config.selection.compact}
        handleAction={handleAction}
        copyIconStatus={copyIconStatus}
        copyIconAnimation={copyIconAnimation}
        t={t}
        draggable
        onStartDrag={handleStartDrag}
      />
    </div>
  )
}
