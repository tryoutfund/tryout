// /proof: every checkable claim on the site, checked live (src/server/proof.ts, the same as GET /v1/proof), with
// where to check each one yourself. Re-read every 30 seconds.
import type { Metadata } from 'next'
import { Heading, T } from '@/components/section'
import { getProof } from '@/server/proof'

export const revalidate = 30
export const metadata: Metadata = {
  title: 'Proof',
  description: 'Every claim on Tryout, checked live: the TRYOUT contract, the Pons launch record, where the fees go, the engine, the prices, the MCP server and the trades.',
  alternates: { canonical: '/proof' },
}

const link = (v: string) => {
  const m = v.match(/https?:\/\/\S+/)
  return m ? { href: m[0], rest: v.replace(m[0], '').trim() } : null
}

export default async function ProofPage() {
  const p = await getProof().catch(() => null)
  return (
    <>
      <section className="border-b border-ink grid-faint">
        <div className="wrap py-20 md:py-24">
          <Heading
            tag={<T n="proof">GET /v1/proof</T>}
            title="Don't trust."
            accent="Check."
            lede="Every claim on this site that can be checked, checked live on each visit: the contract, the Pons launch record, where the fees go, the engine, the prices, the MCP server and the trades. Each line says where to check it yourself."
          />
        </div>
      </section>
      <section className="border-b border-ink">
        <div className="wrap py-16">
          {p ? (
            <div className="border border-ink bg-white shadow-hard">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink px-5 py-4 font-mono text-[13px] md:px-6">
                <span className="uppercase tracking-[0.06em] text-muted">Live checks · {p.at.slice(0, 10)} · {p.at.slice(11, 19)} UTC</span>
                <span className={`border-2 border-ink px-2.5 py-1 font-[700] ${p.passed === p.total ? 'bg-green' : 'bg-yellow'}`}>{p.passed}/{p.total} pass</span>
              </div>
              <ol>
                {p.checks.map((c, i) => {
                  const l = link(c.verify)
                  return (
                    <li key={c.claim} className="grid gap-x-5 gap-y-2 border-b border-line px-5 py-5 last:border-b-0 md:grid-cols-[40px_minmax(0,1fr)_minmax(0,0.8fr)] md:px-6">
                      <span className={`flex h-8 w-8 items-center justify-center border-2 border-ink font-mono text-[15px] font-[700] ${c.ok ? 'bg-green' : 'bg-red text-white'}`} aria-label={c.ok ? 'passes' : 'fails'}>{c.ok ? '✓' : '✗'}</span>
                      <div className="min-w-0">
                        <h2 className="text-[19px] font-[600] tracking-[-0.02em]"><span className="mr-2 font-mono text-[13px] text-blue">0{i + 1}</span>{c.claim}</h2>
                        <p className="mt-1.5 break-words font-mono text-[12.5px] leading-[1.6] text-slate">{c.read}</p>
                      </div>
                      <p className="min-w-0 break-words font-mono text-[12.5px] leading-[1.6] text-slate md:text-right">
                        <span className="text-muted">Check it: </span>
                        {l ? <><a href={l.href} target="_blank" rel="noreferrer" className="text-blue hover:underline">{l.href.replace('https://', '').slice(0, 48)}{l.href.length > 56 ? '…' : ''} ↗</a>{l.rest ? ` ${l.rest}` : ''}</> : c.verify}
                      </p>
                    </li>
                  )
                })}
              </ol>
            </div>
          ) : (
            <p className="font-mono text-[14px] text-slate">The checks could not run right now. Try GET /v1/proof in a minute.</p>
          )}
          {p ? (
            <div className="mt-10 grid gap-4 md:grid-cols-3">
              {Object.entries(p.status).map(([k, v]) => (
                <div key={k} className="border border-ink bg-white p-5">
                  <div className="font-mono text-[12px] uppercase tracking-[0.06em] text-muted">{k}</div>
                  <p className="mt-2 text-[15px] leading-[1.5]">{v}</p>
                </div>
              ))}
            </div>
          ) : null}
          <p className="mt-8 font-mono text-[12.5px] text-muted">The same checks as JSON, for agents and scripts: <a href="/v1/proof" className="text-blue hover:underline">GET /v1/proof</a>.</p>
        </div>
      </section>
    </>
  )
}
