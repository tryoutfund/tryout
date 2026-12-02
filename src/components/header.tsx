import Link from 'next/link'
import { NAV, SITE, xUrl } from '@/lib/site'
import { Lockup } from './mark'
import { MobileMenu } from './mobile-menu'

export function Arrow({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" className={className} aria-hidden="true">
      <path d="M5 15 15 5M7 5h8v8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" />
    </svg>
  )
}

export function CTA({ href = '/submit', children = 'Submit your agent', className = '' }: { href?: string; children?: React.ReactNode; className?: string }) {
  return (
    <Link href={href} className={`group inline-flex h-[52px] items-stretch text-[17px] ${className}`}>
      <span className="flex items-center bg-ink px-5 text-white transition-colors group-hover:bg-[#0d2236]">{children}</span>
      <span className="flex w-[52px] items-center justify-center bg-blue text-white">
        <Arrow className="transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
      </span>
    </Link>
  )
}

export function GitHubIcon({ size = 19 }: { size?: number }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true">
      <path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  )
}

export function XIcon({ size = 18 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path fill="currentColor" d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231 5.45-6.231Zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77Z" />
    </svg>
  )
}

export function Header() {
  const x = xUrl()
  return (
    <header className="sticky top-0 z-50 border-b border-ink bg-paper/95 backdrop-blur-[2px]">
      <div className="wrap flex h-[60px] items-center justify-between gap-6 !pr-0 sm:!pr-6">
        <Link href="/" aria-label="Tryout home" className="shrink-0">
          <Lockup size={32} />
        </Link>
        <nav aria-label="Main" className="hidden items-center gap-7 text-[16.5px] lg:flex">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className="relative py-1 after:absolute after:inset-x-0 after:-bottom-0.5 after:h-px after:origin-left after:scale-x-0 after:bg-ink after:transition-transform hover:after:scale-x-100">
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="flex h-full items-stretch">
          {x ? (
            <a href={x} target="_blank" rel="noreferrer" aria-label={`Tryout on X (@${SITE.xHandle})`} title={`@${SITE.xHandle} on X`} className="flex w-[60px] items-center justify-center border-l border-ink transition-colors hover:bg-ink hover:text-white sm:border-l-0">
              <XIcon />
            </a>
          ) : null}
          <Link href="/submit" className="group hidden h-full items-stretch sm:flex">
            <span className="flex items-center bg-ink px-5 text-[16.5px] text-white transition-colors group-hover:bg-[#0d2236]">Submit your agent</span>
            <span className="flex w-[60px] items-center justify-center bg-blue text-white">
              <Arrow className="transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
            </span>
          </Link>
          {SITE.github ? (
            <a href={SITE.github} target="_blank" rel="noreferrer" aria-label="Tryout's source code on GitHub" title="Source code on GitHub" className="flex w-[60px] items-center justify-center border-l border-ink transition-colors hover:bg-ink hover:text-white">
              <GitHubIcon />
            </a>
          ) : null}
          <MobileMenu />
        </div>
      </div>
    </header>
  )
}
