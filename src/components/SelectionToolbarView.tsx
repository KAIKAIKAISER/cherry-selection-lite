import { ClipboardCheck, ClipboardCopy, ClipboardX } from 'lucide-react'
import type { FC, MouseEvent, PointerEvent, Ref } from 'react'
import { memo, useRef } from 'react'
import AppLogo from '@/assets/logo.png'
import { SelectionActionIcon } from '@/components/SelectionActionIcon'
import type { TranslationKey } from '@/i18n'
import { getActionDisplayName } from '@/i18n'
import type { SelectionActionItem } from '@/types/config'

const COPY_ICON_CLASS_NAME = 'absolute inset-0 size-4 transition-[color,opacity,transform] duration-300'

interface SelectionToolbarViewProps {
  actionItems: SelectionActionItem[]
  isCompact: boolean
  handleAction: (action: SelectionActionItem) => void
  copyIconStatus: 'normal' | 'success' | 'fail'
  copyIconAnimation: 'none' | 'enter' | 'exit'
  t: (key: TranslationKey) => string
  draggable?: boolean
  onStartDrag?: () => void
  containerRef?: Ref<HTMLDivElement>
}

export const SelectionToolbarView: FC<SelectionToolbarViewProps> = memo(
  ({
    actionItems,
    isCompact,
    handleAction,
    copyIconStatus,
    copyIconAnimation,
    t,
    draggable = false,
    onStartDrag,
    containerRef,
  }) => {
    const enabledItems = actionItems.filter((a) => a.enabled)
    const pressedActionIdRef = useRef<string | null>(null)

    const renderCopyIcon = () => {
      const shouldShowStatus = copyIconStatus !== 'normal'
      return (
        <>
          <ClipboardCopy
            className={`${COPY_ICON_CLASS_NAME} ${
              copyIconAnimation === 'enter' && shouldShowStatus
                ? 'scale-0 opacity-0'
                : 'scale-100 opacity-100'
            }`}
          />
          {copyIconStatus === 'success' && (
            <ClipboardCheck
              className={`text-primary ${COPY_ICON_CLASS_NAME} ${
                copyIconAnimation === 'enter' ? 'scale-100 opacity-100' : 'scale-0 opacity-0'
              }`}
            />
          )}
          {copyIconStatus === 'fail' && (
            <ClipboardX
              className={`text-error ${COPY_ICON_CLASS_NAME} ${
                copyIconAnimation === 'enter' ? 'scale-100 opacity-100' : 'scale-0 opacity-0'
              }`}
            />
          )}
        </>
      )
    }

    const handleLogoMouseDown = (e: MouseEvent<HTMLDivElement>) => {
      if (draggable && e.button === 0) {
        onStartDrag?.()
      }
    }

    const handleButtonPointerDown = (e: PointerEvent<HTMLButtonElement>, actionId: string) => {
      if (e.button !== 0) return
      e.preventDefault()
      pressedActionIdRef.current = actionId
    }

    const handleButtonPointerUp = (e: PointerEvent<HTMLButtonElement>, action: SelectionActionItem) => {
      if (e.button !== 0) return
      if (pressedActionIdRef.current === action.id) {
        pressedActionIdRef.current = null
        handleAction(action)
      }
    }

    return (
      <div
        ref={containerRef}
        data-ui="selection.toolbar"
        className="m-[2px_3px_5px_3px] box-border inline-flex h-9 flex-row items-stretch overflow-hidden rounded-[10px] border-0 bg-card p-0 select-none shadow-[var(--selection-toolbar-shadow)] [--selection-toolbar-border:rgb(0_0_0_/_0.08)] [--selection-toolbar-shadow:0_2px_3px_rgb(50_50_50_/_0.1)] dark:[--selection-toolbar-border:rgb(255_255_255_/_0.2)] dark:[--selection-toolbar-shadow:0_2px_3px_rgb(50_50_50_/_0.3)]"
      >
        <div
          onMouseDown={handleLogoMouseDown}
          className={`m-0 flex items-center justify-center rounded-l-[10px] border-y-[0.5px] border-l-[0.5px] border-r-0 border-solid border-[var(--selection-toolbar-border)] bg-transparent pr-[6px] pl-[8px] ${
            draggable ? 'cursor-grab active:cursor-grabbing' : ''
          }`}
        >
          <img src={AppLogo} className="size-[22px] rounded-full object-cover" draggable={false} alt="" />
        </div>

        <div className="flex flex-row items-center justify-center rounded-r-[10px] border-y-[0.5px] border-r-[0.5px] border-l-0 border-solid border-[var(--selection-toolbar-border)] bg-transparent">
          {enabledItems.map((action) => {
            const displayName = getActionDisplayName(action, t)
            return (
              <button
                type="button"
                key={action.id}
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onPointerDown={(e) => handleButtonPointerDown(e, action.id)}
                onPointerUp={(e) => handleButtonPointerUp(e, action)}
                onPointerLeave={() => {
                  if (pressedActionIdRef.current === action.id) {
                    pressedActionIdRef.current = null
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    handleAction(action)
                  }
                }}
                title={isCompact ? displayName : undefined}
                aria-label={displayName}
                className="group m-0 flex h-full cursor-pointer flex-row items-center justify-center gap-1 rounded-none border-0 bg-transparent px-2 py-0 shadow-none transition-colors duration-100 hover:bg-accent last:rounded-r-[10px] last:py-0 last:pr-3 last:pl-2"
              >
                <span className="relative flex size-4 items-center justify-center bg-transparent [&_svg]:text-card-foreground group-hover:[&_svg]:text-primary">
                  {action.isBuiltIn && action.id === 'copy' ? (
                    renderCopyIcon()
                  ) : (
                    <SelectionActionIcon
                      name={action.icon}
                      size={16}
                      className="size-4 transition-colors duration-100"
                    />
                  )}
                </span>
                {!isCompact && (
                  <span className="m-0 max-w-[120px] truncate text-[13px] leading-none font-normal text-card-foreground">
                    {displayName}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>
    )
  }
)
