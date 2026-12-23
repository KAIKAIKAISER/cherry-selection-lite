export interface QqIconProps {
  size?: number
  className?: string
}

export function QqLongshotIcon({ size = 16, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect x="3" y="1.75" width="10" height="12.5" rx="1.5" stroke="currentColor" strokeWidth="1.4" />
      <path d="M5.5 5h5M5.5 7.5h5" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
      <path
        d="M8 9.25v3.25m0 0-1.6-1.5m1.6 1.5 1.6-1.5"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function QqRectIcon({ size = 16, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect x="2" y="3" width="12" height="10" rx="1.4" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

export function QqEllipseIcon({ size = 16, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <ellipse cx="8" cy="8" rx="6.25" ry="4.5" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

export function QqArrowIcon({ size = 16, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M2.6 13.4a.65.65 0 0 1-.1-.85l6.1-7.45L6.55 3.65a.35.35 0 0 1 .2-.63l6.6-.77a.35.35 0 0 1 .39.39l-.77 6.6a.35.35 0 0 1-.63.2l-1.45-2.05-7.45 6.1a.65.65 0 0 1-.84-.09Z"
        fill="currentColor"
      />
    </svg>
  )
}

export function QqBrushIcon({ size = 16, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M11.65 2.15a1.5 1.5 0 0 1 2.12 2.12L6.9 11.14l-2.65.53.53-2.65 6.87-6.87Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path d="M9.8 4 12 6.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path
        d="M2.25 13.75c1.1 0 1.9-.35 2.35-1.15"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function QqHighlighterIcon({ size = 16, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M10.1 2.25 13.75 5.9 7.6 12.05H4.25V8.7l5.85-6.45Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
      <path d="M8.5 3.9 12.1 7.5" stroke="currentColor" strokeWidth="1.25" />
      <path d="M2.25 13.75h9.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

export function QqMosaicIcon({ size = 16, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect x="2" y="2" width="3.5" height="3.5" rx="0.4" fill="currentColor" />
      <rect x="6.25" y="2" width="3.5" height="3.5" rx="0.4" fill="currentColor" opacity="0.32" />
      <rect x="10.5" y="2" width="3.5" height="3.5" rx="0.4" fill="currentColor" />
      <rect x="2" y="6.25" width="3.5" height="3.5" rx="0.4" fill="currentColor" opacity="0.32" />
      <rect x="6.25" y="6.25" width="3.5" height="3.5" rx="0.4" fill="currentColor" />
      <rect x="10.5" y="6.25" width="3.5" height="3.5" rx="0.4" fill="currentColor" opacity="0.32" />
      <rect x="2" y="10.5" width="3.5" height="3.5" rx="0.4" fill="currentColor" />
      <rect x="6.25" y="10.5" width="3.5" height="3.5" rx="0.4" fill="currentColor" opacity="0.32" />
      <rect x="10.5" y="10.5" width="3.5" height="3.5" rx="0.4" fill="currentColor" />
    </svg>
  )
}

export function QqBlurIcon({ size = 16, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M8 2.1C8 2.1 3.6 7.05 3.6 10a4.4 4.4 0 1 0 8.8 0C12.4 7.05 8 2.1 8 2.1Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="M8 4.4v7.9a2.5 2.5 0 0 0 2.5-2.5c0-1.65-1.55-3.9-2.5-5.4Z"
        fill="currentColor"
        opacity="0.32"
      />
    </svg>
  )
}

export function QqTextIcon({ size = 16, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M4.1 12.2 7.45 3.2h1.1l3.35 9M5.25 9.35h5.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M2.75 13.75h10.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity="0.55" />
    </svg>
  )
}

export function QqStepIcon({ size = 16, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.45" />
      <path
        d="M6.85 6.15 8.2 5.1v5.8m-1.35 0h2.7"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function QqUndoIcon({ size = 16, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M5.75 4.25 2.75 7.25l3 3"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M3.25 7.25h6.25a3.5 3.5 0 0 1 0 7H7.25"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function QqRedoIcon({ size = 16, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M10.25 4.25 13.25 7.25l-3 3"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M12.75 7.25H6.5a3.5 3.5 0 0 0 0 7h2.25"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function QqSaveIcon({ size = 16, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M3 2.25h8.2L13.75 4.8v8.45a.75.75 0 0 1-.75.75H3a.75.75 0 0 1-.75-.75V3A.75.75 0 0 1 3 2.25Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path d="M5 2.25v3.5h5.25v-3.5" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
      <rect x="4.75" y="9" width="6.5" height="4.75" rx="0.5" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  )
}

export function QqCloseIcon({ size = 16, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M4 4l8 8M12 4l-8 8"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function QqCheckIcon({ size = 16, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M2.75 8.5 6.3 12.05 13.4 4.25"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
