import { openUrl } from '@tauri-apps/plugin-opener'
import { Brain, Check, ChevronDown, Copy } from 'lucide-react'
import type { FC } from 'react'
import { useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

interface CodeBlockProps {
  language?: string
  code: string
}

const CodeBlock: FC<CodeBlockProps> = ({ language, code }) => {
  const [copied, setCopied] = useState(false)

  const handleCopy = () => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <div className="my-2 overflow-hidden rounded-md border border-border bg-muted/50">
      <div className="flex items-center justify-between border-b border-border/60 bg-muted/80 px-3 py-1 text-[11px] text-muted-foreground">
        <span className="font-mono uppercase">{language || 'text'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition-colors hover:bg-accent hover:text-foreground"
        >
          {copied ? <Check size={12} className="text-primary" /> : <Copy size={12} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="m-0 overflow-x-auto p-3 text-[12.5px] leading-relaxed">
        <code className="font-mono">{code}</code>
      </pre>
    </div>
  )
}

interface MarkdownResultProps {
  content: string
  reasoning?: string
  thinkingLabel: string
}

export const MarkdownResult: FC<MarkdownResultProps> = ({ content, reasoning, thinkingLabel }) => {
  const [showThinking, setShowThinking] = useState(false)

  return (
    <div className="flex w-full flex-col gap-2">
      {reasoning && reasoning.trim().length > 0 && (
        <div className="rounded-md border border-border bg-muted/40">
          <button
            type="button"
            onClick={() => setShowThinking((v) => !v)}
            className="flex w-full cursor-pointer items-center justify-between px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <span className="flex items-center gap-1.5">
              <Brain size={13} className="text-primary" />
              <span>{thinkingLabel}</span>
            </span>
            <ChevronDown size={13} className={`transition-transform ${showThinking ? 'rotate-180' : ''}`} />
          </button>
          {showThinking && (
            <div className="border-t border-border/60 px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
              {reasoning}
            </div>
          )}
        </div>
      )}

      {content && (
        <div className="cherry-markdown text-[13.5px] text-foreground">
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              a({ href, children, ...props }) {
                return (
                  <a
                    {...props}
                    href={href}
                    onClick={(e) => {
                      e.preventDefault()
                      if (href && /^https?:\/\//i.test(href)) {
                        void openUrl(href)
                      }
                    }}
                  >
                    {children}
                  </a>
                )
              },
              pre({ children }) {
                return <>{children}</>
              },
              code({ className, children, ...props }) {
                const match = /language-(\w+)/.exec(className || '')
                const raw = String(children).replace(/\n$/, '')
                const isBlock = Boolean(match) || raw.includes('\n')
                if (isBlock) {
                  return <CodeBlock language={match?.[1]} code={raw} />
                }
                return (
                  <code className={className} {...props}>
                    {children}
                  </code>
                )
              },
            }}
          >
            {content}
          </ReactMarkdown>
        </div>
      )}
    </div>
  )
}
