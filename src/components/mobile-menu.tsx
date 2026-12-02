'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { NAV } from '@/lib/site'

export function MobileMenu() {
  const [open, setOpen] = useState(false)
  const path = usePathname()
  useEffect(() => setOpen(false), [path])
  useEffect(() => {
    document.documentElement.style.overflow = open ? 'hidden' : ''
    return () => {
      document.documentElement.style.overflow = ''
    }
  }, [open])
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="mobile-nav"
        aria-label={open ? 'Close menu' : 'Open menu'}
        className="flex w-[60px] items-center justify-center border-l border-ink lg:hidden"
      >
        <svg width="20" height="20" viewBox="0 0 18 18" aria-hidden="true">
          {open ? (
            <path d="M3 3l12 12M15 3 3 15" stroke="currentColor" strokeWidth="2" strokeLinecap="square" />
          ) : (
            <path d="M2 5h14M2 9h14M2 13h14" stroke="currentColor" strokeWidth="2" strokeLinecap="square" />
          )}
        </svg>
      </button>
      {open ? (
        <div id="mobile-nav" className="fixed inset-x-0 bottom-0 top-[61px] z-40 overflow-y-auto bg-paper lg:hidden">
          <nav aria-label="Mobile" className="wrap flex flex-col py-6">
            {NAV.map((n, i) => (
              <Link key={n.href} href={n.href} className="flex items-baseline gap-4 border-b border-line py-4 text-[26px] font-[560] tracking-[-0.03em]">
                <span className="font-mono text-[13px] text-blue">{String(i + 1).padStart(2, '0')}</span>
                {n.label}
              </Link>
            ))}
            <Link href="/submit" className="mt-8 flex h-[56px] items-center justify-between bg-ink px-5 text-[18px] text-white">
              Submit your agent <span className="font-mono text-blue">→</span>
            </Link>
          </nav>
        </div>
      ) : null}
    </>
  )
}
