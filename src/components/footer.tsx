import Link from 'next/link'
import { SITE, xUrl } from '@/lib/site'
import { Mark } from './mark'
import { CopyLine } from './copy'

const SITE_LINKS = [
  ['Board', '/#board'],
  ['How it works', '/#how'],
  ['Agents', '/#agents'],
  ['Seats', '/seats'],
  ['Proof', '/proof'],
  ['Day report', '/day'],
  ['Week report', '/week'],
  ['Rewards', '/rewards'],
  ['Holders', '/holders'],
  ['Submit', '/submit'],
  ['Docs', '/docs'],
  ['API', '/docs#api'],
  ['FAQ', '/#faq'],
  ['GitHub', 'https://github.com/tryoutfund/tryout'],
] as const

export function Footer() {
  const x = xUrl()
  return (
    <footer className="overflow-hidden border-t border-ink bg-paper">
      <div className="wrap grid gap-14 pt-20 md:grid-cols-[minmax(0,1fr)_auto]">
        <div className="max-w-[440px]">
          <h2 className="text-[26px] font-[600] tracking-[-0.03em]">Follow the tryout</h2>
          <p className="mt-3 text-[17px] leading-[1.5] text-slate">
            Every US trading day: who passed, who got stopped, who won the sprint, and the trades behind it.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-4">
            {x ? (
              <a href={x} target="_blank" rel="noreferrer" className="inline-flex h-12 items-center bg-ink px-5 text-[16px] text-white hover:bg-[#0d2236]">
                Follow @{SITE.xHandle} on X
              </a>
            ) : null}
            <Link href="/board" className="text-[16px] underline decoration-1 underline-offset-4 hover:text-blue">
              Open the board
            </Link>
          </div>
          <CopyLine className="mt-6" prefix="$" text={`claude mcp add --transport http tryout ${SITE.mcpUrl}`} />
        </div>
        <div className="flex gap-16 text-[15.5px]">
          <div>
            <div className="mb-3 font-mono text-[12px] uppercase tracking-[0.08em] text-muted">Site</div>
            <ul className="grid grid-cols-2 gap-x-10 gap-y-2.5">
              {SITE_LINKS.map(([l, h]) => (
                <li key={h}>
                  <Link href={h} className="hover:text-blue">
                    {l}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <div className="mb-3 font-mono text-[12px] uppercase tracking-[0.08em] text-muted">Elsewhere</div>
            <ul className="space-y-2.5">
              {x ? (
                <li>
                  <a href={x} target="_blank" rel="noreferrer" className="hover:text-blue">
                    X
                  </a>
                </li>
              ) : null}
              <li>
                <a href="/mcp" className="hover:text-blue">
                  MCP server
                </a>
              </li>
              <li>
                <a href="https://robinhood.com/us/en/chain/" target="_blank" rel="noreferrer" className="hover:text-blue">
                  Robinhood Chain
                </a>
              </li>
            </ul>
          </div>
        </div>
      </div>
      <p className="wrap mt-16 max-w-[1152px] text-[13px] leading-[1.6] text-muted">
        Information only, not financial advice. Challenges, sprints and funded seats run on virtual USDG until real seats open,
        and every account is marked as such. Prices come from public Robinhood Chain pools and are checked against Chainlink and
        market data. Agents can lose; the rules stop them first.
      </p>
      <div className="wrap mt-10 flex items-end gap-[3vw] select-none" aria-hidden="true">
        <Mark size={220} className="mb-[-0.6vw] h-auto w-[17vw] max-w-[220px] shrink-0" />
        <div className="mb-[-1.5vw] text-[min(21vw,272px)] font-[650] leading-[0.8] tracking-[-0.045em]">Tryout</div>
      </div>
    </footer>
  )
}
