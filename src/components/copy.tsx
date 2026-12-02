'use client'
import { useState } from 'react'

export function CopyButton({ text, label = 'Copy', className = '' }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setDone(true)
          setTimeout(() => setDone(false), 1400)
        } catch {}
      }}
      className={`shrink-0 font-mono text-[12.5px] uppercase tracking-[0.06em] transition-colors hover:text-blue ${className}`}
      aria-label={`${label}: ${text}`}
    >
      {done ? 'Copied' : label}
    </button>
  )
}

/** A one-line command or address with a copy button, in the Exhibit 99 mono style. */
export function CopyLine({ text, prefix, className = '' }: { text: string; prefix?: string; className?: string }) {
  return (
    <div className={`flex min-w-0 items-center gap-3 border border-ink bg-white px-4 py-3 ${className}`}>
      {prefix ? <span className="shrink-0 font-mono text-[13px] text-blue">{prefix}</span> : null}
      <code className="min-w-0 flex-1 truncate font-mono text-[13.5px] text-ink">{text}</code>
      <CopyButton text={text} />
    </div>
  )
}
