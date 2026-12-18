import anthropicSvg from '@lobehub/icons-static-svg/icons/anthropic.svg?raw'
import deepseekIcon from '@lobehub/icons-static-svg/icons/deepseek-color.svg'
import geminiIcon from '@lobehub/icons-static-svg/icons/gemini-color.svg'
import ollamaSvg from '@lobehub/icons-static-svg/icons/ollama.svg?raw'
import openaiSvg from '@lobehub/icons-static-svg/icons/openai.svg?raw'
import openrouterSvg from '@lobehub/icons-static-svg/icons/openrouter.svg?raw'
import siliconcloudIcon from '@lobehub/icons-static-svg/icons/siliconcloud-color.svg'
import { Bot } from 'lucide-react'
import type { FC } from 'react'
import type { ProviderConfig } from '@/types/config'

interface ProviderIconProps {
  provider: ProviderConfig
  size?: 'sm' | 'lg'
}

const MONO_ICONS: Record<string, { svg: string; className: string }> = {
  openai: { svg: openaiSvg, className: 'text-foreground' },
  anthropic: { svg: anthropicSvg, className: 'text-[#D97757]' },
  openrouter: { svg: openrouterSvg, className: 'text-foreground' },
  ollama: { svg: ollamaSvg, className: 'text-foreground' },
}

const COLOR_ICONS: Record<string, string> = {
  gemini: geminiIcon,
  deepseek: deepseekIcon,
  siliconflow: siliconcloudIcon,
}

export const ProviderIcon: FC<ProviderIconProps> = ({ provider, size = 'sm' }) => {
  const containerClass =
    size === 'lg' ? 'size-9 rounded-[10px] p-1.5' : 'size-6 rounded-[6px] p-1'

  const mono = MONO_ICONS[provider.id]
  if (mono) {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex shrink-0 items-center justify-center bg-muted/70 [&>svg]:size-full ${containerClass} ${mono.className}`}
        dangerouslySetInnerHTML={{ __html: mono.svg }}
      />
    )
  }

  const colorSrc = COLOR_ICONS[provider.id]
  if (colorSrc) {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex shrink-0 items-center justify-center bg-muted/70 ${containerClass}`}
      >
        <img src={colorSrc} alt="" className="size-full object-contain" draggable={false} />
      </span>
    )
  }

  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center bg-primary/10 text-primary ${containerClass}`}
    >
      <Bot size={size === 'lg' ? 18 : 14} strokeWidth={1.75} />
    </span>
  )
}
