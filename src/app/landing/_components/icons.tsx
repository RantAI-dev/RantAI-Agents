import type { Mark } from "./brand-paths"

/**
 * The page's line icons, drawn on a 24 px grid with a 1.75 stroke
 * (`svg.ic` in landing.css sets size, stroke and caps). Decorative: the text
 * next to each icon carries the meaning.
 */
const PATHS = {
  headset: (
    <>
      <path d="M4 14v-2a8 8 0 0 1 16 0v2" />
      <rect x="3" y="13" width="4" height="7" rx="1.5" />
      <rect x="17" y="13" width="4" height="7" rx="1.5" />
    </>
  ),
  code: <path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14" />,
  chart: <path d="M5 20v-7M11 20V5M17 20v-10M3 20h18" />,
  pulse: <path d="M3 12h4l2-5 4 10 2-5h6" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  ext: <path d="M7 17 17 7M8 7h9v9" />,
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  box: (
    <>
      <path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3z" />
      <path d="M4 7.5 12 12l8-4.5M12 12v9" />
    </>
  ),
  file: (
    <>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z" />
      <path d="M14 3v5h5" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  book: (
    <>
      <path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5z" />
      <path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19" />
    </>
  ),
  inbox: (
    <>
      <path d="M3 13h5l1.5 3h5L16 13h5" />
      <path d="M5.5 5h13l2.5 8v6H3v-6z" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.2-4.2" />
    </>
  ),
  hand: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 9h6M19 6l3 3-3 3" />
    </>
  ),
  shield: <path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6l-7-3z" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="12" height="12" rx="2.5" />
      <path d="M15.5 8.5V6a2.5 2.5 0 0 0-2.5-2.5H6A2.5 2.5 0 0 0 3.5 6v7A2.5 2.5 0 0 0 6 15.5h2.5" />
    </>
  ),
  note: (
    <>
      <path d="M5 4.5h14v15H5z" />
      <path d="M8.5 9h7M8.5 12.5h7M8.5 16h4" />
    </>
  ),
} as const

export type IconName = keyof typeof PATHS

export function Icon({ name, className, style }: { name: IconName; className?: string; style?: React.CSSProperties }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className ? `ic ${className}` : "ic"} style={style}>
      {PATHS[name]}
    </svg>
  )
}

/** A Simple Icons mark (CC0-1.0) in the current colour, or `color` when given. */
export function Brand({ mark, className, style }: { mark: Mark; className?: string; style?: React.CSSProperties }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className ? `si ${className}` : "si"} style={style}>
      <path d={mark.path} />
    </svg>
  )
}

/** WhatsApp's double tick, as the app draws it on a read message. */
export function DoubleTick({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 11" aria-hidden="true" focusable="false" className={className}>
      <path
        fill="currentColor"
        d="M11.07.65 10.4.2a.4.4 0 0 0-.56.11L4.47 8.3 1.7 5.6a.4.4 0 0 0-.57 0l-.53.53a.4.4 0 0 0 0 .57l3.5 3.42c.2.2.5.17.66-.05L11.17 1.2a.4.4 0 0 0-.1-.56zm4.1 0-.66-.45a.4.4 0 0 0-.56.11L8.57 8.3l-.6-.59-.98 1.37 1.2 1.17c.2.2.5.17.66-.05l6.43-8.98a.4.4 0 0 0-.1-.56z"
      />
    </svg>
  )
}
