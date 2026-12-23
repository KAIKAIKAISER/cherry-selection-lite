export interface QqIconProps {
  size?: number
  className?: string
}

export function QqLongshotIcon({ size = 20, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M7 18.5H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v11.5a2 2 0 0 1-2 2h-1"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M8 7.25h8M8 10.75h5.5"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <path
        d="M12 13.5v7.25m0 0-3.25-3.1M12 20.75l3.25-3.1"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function QqRectIcon({ size = 20, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="3"
        y="4.5"
        width="18"
        height="15"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.9"
      />
    </svg>
  )
}

export function QqEllipseIcon({ size = 20, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <ellipse
        cx="12"
        cy="12"
        rx="9"
        ry="6.5"
        stroke="currentColor"
        strokeWidth="1.9"
      />
    </svg>
  )
}

export function QqArrowIcon({ size = 20, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M4.2 19.8a.95.95 0 0 1-.15-1.25l8.8-10.65-2.8-2.05a.5.5 0 0 1 .28-.9l9.5-1.15a.5.5 0 0 1 .56.56l-1.15 9.5a.5.5 0 0 1-.9.28l-2.05-2.8-10.65 8.8a.95.95 0 0 1-1.44-.34Z"
        fill="currentColor"
      />
    </svg>
  )
}

export function QqBrushIcon({ size = 20, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M16.8 3.6a2.1 2.1 0 0 1 3 3L9.4 17l-4.1.9.9-4.1L16.8 3.6Z"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <path
        d="M14.2 6.2 17.2 9.2"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M3.5 20.5c2.2 0 3.3-.6 4.2-1.8"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function QqHighlighterIcon({ size = 20, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="m15 3.75 5.25 5.25-8.9 8.9H6.1v-5.25L15 3.75Z"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <path d="m12.75 6 5.25 5.25" stroke="currentColor" strokeWidth="1.8" />
      <path
        d="M3.5 20.5h15"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function QqMosaicIcon({ size = 20, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect x="3" y="3" width="5" height="5" rx="0.8" fill="currentColor" />
      <rect x="9.5" y="3" width="5" height="5" rx="0.8" fill="currentColor" opacity="0.26" />
      <rect x="16" y="3" width="5" height="5" rx="0.8" fill="currentColor" />
      <rect x="3" y="9.5" width="5" height="5" rx="0.8" fill="currentColor" opacity="0.26" />
      <rect x="9.5" y="9.5" width="5" height="5" rx="0.8" fill="currentColor" />
      <rect x="16" y="9.5" width="5" height="5" rx="0.8" fill="currentColor" opacity="0.26" />
      <rect x="3" y="16" width="5" height="5" rx="0.8" fill="currentColor" />
      <rect x="9.5" y="16" width="5" height="5" rx="0.8" fill="currentColor" opacity="0.26" />
      <rect x="16" y="16" width="5" height="5" rx="0.8" fill="currentColor" />
    </svg>
  )
}

export function QqBlurIcon({ size = 20, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M12 3.2C12 3.2 5.5 10.6 5.5 15a6.5 6.5 0 1 0 13 0C18.5 10.6 12 3.2 12 3.2Z"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <path
        d="M12 6.8v11.7a3.8 3.8 0 0 0 3.8-3.8c0-2.5-2.3-5.7-3.8-7.9Z"
        fill="currentColor"
        opacity="0.3"
      />
    </svg>
  )
}

export function QqTextIcon({ size = 20, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M5 6.5V4.75h14V6.5M12 5v14.25M8.75 19.25h6.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function QqStepIcon({ size = 20, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="8.75" stroke="currentColor" strokeWidth="1.9" />
      <path
        d="M10.4 9.2 12.4 7.7v8.6m-2 0h4"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function QqUndoIcon({ size = 20, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M8.75 6.5 4.25 11l4.5 4.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M5 11h9a5 5 0 0 1 0 10h-3"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function QqRedoIcon({ size = 20, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M15.25 6.5 19.75 11l-4.5 4.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M19 11h-9a5 5 0 0 0 0 10h3"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function QqSaveIcon({ size = 20, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M4.5 3.5h11.9L20 7.1v12.4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <path
        d="M7.5 3.5v5.25h7.5V3.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <rect
        x="7"
        y="13.5"
        width="10"
        height="7"
        rx="0.8"
        stroke="currentColor"
        strokeWidth="1.75"
      />
    </svg>
  )
}

export function QqCloseIcon({ size = 20, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M5.5 5.5l13 13M18.5 5.5l-13 13"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function QqCheckIcon({ size = 20, className }: QqIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M4.5 12.75 9.6 17.85 19.5 6.75"
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
