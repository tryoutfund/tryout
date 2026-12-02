'use client'
// Four steps on the left; the matching illustration stays pinned on the right and swaps as each step scrolls past.
import { useEffect, useRef, useState, type ReactNode } from 'react'

export type Step = { title: string; body: string; eg: string; art: ReactNode }

export function EngineSteps({ steps }: { steps: Step[] }) {
  const [active, setActive] = useState(0)
  const refs = useRef<(HTMLDivElement | null)[]>([])
  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.i))
        }
      },
      { rootMargin: '-45% 0px -45% 0px' },
    )
    refs.current.forEach((r) => r && io.observe(r))
    return () => io.disconnect()
  }, [])
  return (
    <div className="mt-16 grid gap-10 md:grid-cols-[minmax(0,420px)_minmax(0,1fr)] md:gap-14">
      <div>
        {steps.map((s, i) => (
          <div
            key={s.title}
            ref={(el) => {
              refs.current[i] = el
            }}
            data-i={i}
            className={`border-t py-12 transition-colors duration-500 md:min-h-[46vh] ${i === 0 ? 'border-slate/70' : 'border-line'} ${active === i ? '' : 'md:text-ink/35'}`}
          >
            <div className="font-mono text-[13px] text-blue">{String(i + 1).padStart(2, '0')}</div>
            <h3 className="mt-2 text-[clamp(40px,5vw,58px)] display">{s.title}</h3>
            <p className={`mt-4 text-[19px] leading-[1.48] ${active === i ? 'text-slate' : 'md:text-ink/35'}`}>{s.body}</p>
            <p className="mt-4 font-mono text-[13px] leading-[1.6] text-muted">{s.eg}</p>
            <div className="mt-8 aspect-[4/3] border border-ink bg-white md:hidden">{s.art}</div>
          </div>
        ))}
      </div>
      <div className="relative hidden md:block">
        <div className="sticky top-[90px] aspect-[5/4] border border-ink bg-white">
          {steps.map((s, i) => (
            <div key={s.title} className={`absolute inset-0 p-6 transition-all duration-500 ${active === i ? 'opacity-100' : 'pointer-events-none translate-y-2 opacity-0'}`}>
              {s.art}
            </div>
          ))}
          <div className="absolute bottom-4 left-5 font-mono text-[12px] text-muted">
            STEP {String(active + 1).padStart(2, '0')} / {String(steps.length).padStart(2, '0')}
          </div>
        </div>
      </div>
    </div>
  )
}
