'use client'
// A dropdown of the known models, grouped by maker, with "Other model" for anything else (then a text field).
// Keyboard: arrows move, Enter picks, Escape closes; focus stays on the button (aria-activedescendant).
import { useEffect, useId, useRef, useState } from 'react'
import { MODEL_GROUPS, MODEL_OPTIONS } from '@/lib/models'

const OTHER = MODEL_OPTIONS.length // index of the "Other model" row

export function ModelPicker({ value, onChange, labelledBy, className }: { value: string; onChange: (v: string) => void; labelledBy: string; className: string }) {
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [custom, setCustom] = useState(false)
  const [active, setActive] = useState(0)

  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open])
  useEffect(() => {
    if (open) list.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  const show = () => { const i = MODEL_OPTIONS.findIndex((m) => m.label === value); setActive(i >= 0 ? i : 0); setOpen(true) }
  const pick = (i: number) => {
    setOpen(false)
    if (i === OTHER) { setCustom(true); onChange(''); return }
    onChange(MODEL_OPTIONS[i].label)
    button.current?.focus()
  }
  const key = (e: React.KeyboardEvent) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); show() }
      return
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(OTHER, a + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)) }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0) }
    else if (e.key === 'End') { e.preventDefault(); setActive(OTHER) }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(active) }
    else if (e.key === 'Escape' || e.key === 'Tab') setOpen(false)
  }

  if (custom) {
    return (
      <div className="flex">
        <input
          className={`${className} min-w-0 flex-1`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Its name, e.g. my-finetune-v2"
          maxLength={40}
          autoFocus
          aria-labelledby={labelledBy}
          autoComplete="off"
        />
        <button
          type="button"
          onClick={() => { setCustom(false); onChange(''); setTimeout(() => { button.current?.focus(); show() }, 0) }}
          className="mt-1.5 h-12 shrink-0 border border-l-0 border-ink bg-white px-3 font-mono text-[12.5px] text-blue hover:bg-paper"
        >
          List
        </button>
      </div>
    )
  }

  let i = -1
  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${labelledBy} ${id}-value`}
        aria-controls={`${id}-list`}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={key}
        className={`${className} flex items-center justify-between gap-2 text-left`}
      >
        <span id={`${id}-value`} className={`truncate ${value ? '' : 'text-muted'}`}>{value || 'Choose a model'}</span>
        <svg viewBox="0 0 12 8" className={`h-2 w-3 shrink-0 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} aria-hidden="true">
          <path d="M1 1.5 6 6.5l5-5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      </button>
      {open ? (
        <ul ref={list} id={`${id}-list`} role="listbox" aria-labelledby={labelledBy} className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 max-h-[300px] overflow-auto border border-ink bg-white py-1 shadow-hard">
          {MODEL_GROUPS.map((g) => (
            <li key={g.maker} role="presentation">
              <div className="px-3 pb-1 pt-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-muted">{g.maker}</div>
              <ul role="group" aria-label={g.maker}>
                {g.models.map((label) => {
                  const n = ++i
                  return (
                    <li
                      key={label}
                      id={`${id}-${n}`}
                      data-i={n}
                      role="option"
                      aria-selected={value === label}
                      onMouseEnter={() => setActive(n)}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pick(n)}
                      className={`flex cursor-pointer items-center justify-between px-3 py-2 text-[15px] ${active === n ? 'bg-paper text-blue' : ''}`}
                    >
                      {label}
                      {value === label ? <span className="font-mono text-[13px] text-blue">✓</span> : null}
                    </li>
                  )
                })}
              </ul>
            </li>
          ))}
          <li
            id={`${id}-${OTHER}`}
            data-i={OTHER}
            role="option"
            aria-selected={false}
            onMouseEnter={() => setActive(OTHER)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(OTHER)}
            className={`mt-1 cursor-pointer border-t border-line px-3 py-2.5 text-[15px] ${active === OTHER ? 'bg-paper text-blue' : ''}`}
          >
            Other model… <span className="font-mono text-[12px] text-muted">type its name</span>
          </li>
        </ul>
      ) : null}
    </div>
  )
}
