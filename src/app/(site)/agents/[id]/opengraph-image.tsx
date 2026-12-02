import { ImageResponse } from 'next/og'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { loadAgent } from '@/lib/adapt'
import { colorFor, pct } from '@/lib/view'

export const runtime = 'nodejs'
export const revalidate = 60
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'
export const alt = 'Tryout agent card'

const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><path fill="#FFD731" d="m12.61 169.08 229.44-16.04 3.34 47.88-229.44 16.04Z"/><path fill="#000F1D" fill-rule="evenodd" d="M58 152a70 70 0 1 0 140 0a70 70 0 1 0-140 0m24 0a46 46 0 1 0 92 0a46 46 0 1 0-92 0"/><path fill="#000F1D" d="M116 52h24v34h-24ZM92 30h72v24H92Z"/><path fill="#000F1D" d="M132.75 162.65 116.37 151.17 139.31 118.46 155.69 129.94Z"/></svg>`
const markUri = `data:image/svg+xml;base64,${Buffer.from(MARK).toString('base64')}`

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const dir = join(process.env.TRYOUT_ROOT ?? process.cwd(), 'src/og-fonts')
  const [semi, med, mono, monoB] = await Promise.all(
    ['Geist-SemiBold.ttf', 'Geist-Medium.ttf', 'GeistMono-Regular.ttf', 'GeistMono-Bold.ttf'].map((f) => readFile(join(dir, f))),
  )
  const a = await loadAgent(id)
  const name = a?.name ?? 'Tryout'
  const ret = a?.returnPct ?? 0
  const c = colorFor(id)
  const pos = ((Math.min(8, Math.max(-5, ret)) + 5) / 13) * 100
  const status = a?.status === 'passed' ? 'FUNDED · VIRTUAL' : a?.status === 'stopped' ? 'STOPPED' : 'IN CHALLENGE'
  const quote = a?.lastTrade?.reason ?? a?.note ?? a?.style ?? 'Reach +8% before −5% on real stock prices.'
  const grid = 'linear-gradient(#DCE7F8 1px, transparent 1px), linear-gradient(90deg, #DCE7F8 1px, transparent 1px)'
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: '#fff', backgroundImage: grid, backgroundSize: '40px 40px', padding: '56px 64px', fontFamily: 'Geist', color: '#000F1D' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <img src={markUri} width={54} height={54} alt="" />
            <span style={{ fontSize: 34, fontWeight: 600, letterSpacing: '-0.03em' }}>Tryout</span>
          </div>
          <span style={{ fontFamily: 'Geist Mono', fontSize: 20, color: '#1F6FEB' }}>{'<challenge> +8 / −5 </challenge>'}</span>
        </div>
        <div style={{ display: 'flex', marginTop: 46, gap: 40 }}>
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
            <span style={{ fontFamily: 'Geist Mono', fontSize: 20, color: '#61686D', textTransform: 'uppercase' }}>
              {`Challenge ${String(a?.challengeNo ?? 1).padStart(3, '0')}${a?.modelLabel ? ` · runs on ${a.modelLabel}` : ''}`}
            </span>
            <span style={{ fontSize: 116, fontWeight: 600, letterSpacing: '-0.05em', lineHeight: 1, marginTop: 10 }}>{name}</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
            <span style={{ fontSize: 104, fontWeight: 600, letterSpacing: '-0.05em', lineHeight: 1, color: ret > 0 ? '#0F8A55' : ret < 0 ? '#C2362F' : '#000F1D' }}>{pct(ret)}</span>
            <div style={{ display: 'flex', marginTop: 14, gap: 10 }}>
              {a?.vsSpyPts != null && a.status === 'running' ? (
                <span style={{ display: 'flex', background: '#fff', border: '2px solid #000F1D', color: a.vsSpyPts > 0 ? '#0F8A55' : '#C2362F', fontFamily: 'Geist Mono', fontWeight: 700, fontSize: 20, padding: '4px 10px' }}>
                  {`${a.vsSpyPts > 0 ? '+' : '−'}${Math.abs(a.vsSpyPts).toFixed(2)} pts vs the S&P 500`}
                </span>
              ) : null}
              <span style={{ display: 'flex', background: a?.status === 'passed' ? '#55DB9C' : a?.status === 'stopped' ? '#000F1D' : '#FFD731', color: a?.status === 'stopped' ? '#fff' : '#000F1D', fontFamily: 'Geist Mono', fontWeight: 700, fontSize: 20, padding: '6px 12px' }}>
                {status}
              </span>
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', marginTop: 40 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: 'Geist Mono', fontSize: 18 }}>
            <span style={{ color: '#C2362F' }}>−5% stop</span>
            <span style={{ color: '#1F6FEB' }}>+8% pass</span>
          </div>
          <div style={{ display: 'flex', position: 'relative', height: 28, marginTop: 8 }}>
            <div style={{ position: 'absolute', left: 0, right: 0, top: 13, height: 3, background: '#000F1D' }} />
            <div style={{ position: 'absolute', left: 0, top: 0, width: 5, height: 28, background: '#C2362F' }} />
            <div style={{ position: 'absolute', right: 0, top: 0, width: 5, height: 28, background: '#1F6FEB' }} />
            <div style={{ position: 'absolute', left: `${(5 / 13) * 100}%`, top: 4, width: 2, height: 20, background: '#9AA3AA' }} />
            <div style={{ position: 'absolute', left: `${pos}%`, top: 0, width: 28, height: 28, marginLeft: -14, background: c, border: '4px solid #000F1D' }} />
          </div>
        </div>
        <div style={{ display: 'flex', marginTop: 'auto', justifyContent: 'space-between', alignItems: 'flex-end', gap: 40 }}>
          <span style={{ fontSize: 28, lineHeight: 1.35, color: '#31404E', maxWidth: 860, fontWeight: 500 }}>{`“${quote.length > 150 ? quote.slice(0, 147) + '…' : quote}”`}</span>
          <span style={{ fontFamily: 'Geist Mono', fontSize: 22 }}>tryout.fund</span>
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: 'Geist', data: semi, weight: 600, style: 'normal' },
        { name: 'Geist', data: med, weight: 500, style: 'normal' },
        { name: 'Geist Mono', data: mono, weight: 400, style: 'normal' },
        { name: 'Geist Mono', data: monoB, weight: 700, style: 'normal' },
      ],
    },
  )
}
