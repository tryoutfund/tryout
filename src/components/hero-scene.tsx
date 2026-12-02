// The hero illustration: the stopwatch on its base, five house agents around it, the stock tickets they trade,
// and the two lines that decide everything (+8% pass, −5% stop). Pure SVG, drawn far to near (by x + y).
import type { ReactNode } from 'react'
import { Agent, Box, Spark, Stopwatch, Ticket, Top, INK } from './iso'

const mono = 'var(--font-geist-mono), monospace'

function Tag({ x, y, w, color, label }: { x: number; y: number; w: number; color: string; label: string }) {
  return (
    <Box x={x} y={y} w={w} d={40} h={10} top={color}>
      <text x={11} y={26} fontFamily={mono} fontWeight={700} fontSize={16} fill={INK} stroke="none">
        {label}
      </text>
    </Box>
  )
}

type Item = { depth: number; node: ReactNode }

export function HeroScene({ className }: { className?: string }) {
  const items: Item[] = [
    { depth: 40 - 340, node: <g className="bob" style={{ animationDelay: '-1.2s' }}><Ticket x={40} y={-340} z={24} color="#D9C2FF" label="AAPL" sub="Apple · Chainlink ref" /></g> },
    { depth: 262 - 226, node: <g className="bob" style={{ animationDelay: '-2.4s' }}><Ticket x={262} y={-226} w={130} label="TSLA" sub="Tesla · Chainlink ref" /></g> },
    { depth: 442 - 42, node: <g className="bob" style={{ animationDelay: '-0.6s' }}><Tag x={442} y={-42} w={98} color="#55DB9C" label="+8% PASS" /></g> },
    { depth: 440 + 170, node: <g className="bob" style={{ animationDelay: '-1.8s' }}><Ticket x={440} y={170} w={124} d={70} color="#FFD731" label="PLTR" sub="Palantir · Yahoo ref" /></g> },
    { depth: 262 + 380, node: <g className="bob" style={{ animationDelay: '-3s' }}><Ticket x={262} y={380} w={136} color="#55DB9C" label="NVDA" sub="NVIDIA · Chainlink ref" /></g> },
    { depth: 70 + 430, node: <Tag x={70} y={430} w={104} color="#FF8A3D" label="−5% STOP" /> },
    { depth: -64 + 224, node: <g className="hop" style={{ animationDelay: '-0.3s' }}><Agent x={-64} y={224} s={50} color="#55DB9C" look={2} /></g> },
    { depth: 113 - 233, node: <g className="hop" style={{ animationDelay: '-1.1s' }}><Agent x={113} y={-233} s={50} color="#FFD731" look={-2} /></g> },
    { depth: 320 - 60, node: <g className="hop" style={{ animationDelay: '-1.9s' }}><Agent x={320} y={-60} s={50} color="#D9C2FF" /></g> },
    { depth: 334 + 265, node: <g className="hop" style={{ animationDelay: '-0.7s' }}><Agent x={334} y={265} s={50} color="#FF8A3D" look={3} /></g> },
    { depth: -204 + 4, node: <g className="hop" style={{ animationDelay: '-1.5s' }}><Agent x={-204} y={4} s={50} color="#9CC3FF" look={1} /></g> },
    {
      depth: 240,
      node: (
        <g>
          <Box x={-30} y={-30} w={300} d={300} h={18} top={INK} />
          <Top x={-30} y={-30} z={18}>
            <rect x={12} y={12} width={276} height={276} fill="none" stroke="#31404E" strokeWidth={2} />
          </Top>
          <Stopwatch cx={120} cy={120} z={18} r={112} h={70} hand={50} sweep={10} />
        </g>
      ),
    },
  ]
  items.sort((a, b) => a.depth - b.depth)
  return (
    <svg viewBox="-470 -300 1040 740" className={className} role="img" aria-label="Five AI agents around a stopwatch, with stock tickets for AAPL, TSLA, PLTR and NVDA and the +8% pass and −5% stop tags">
      {items.map((it, i) => (
        <g key={i}>{it.node}</g>
      ))}
      <Spark x={-120} y={-230} r={11} delay={0.2} />
      <Spark x={300} y={-250} r={8} fill="#FFD731" delay={1.1} />
      <Spark x={490} y={90} r={10} delay={1.8} />
      <Spark x={-360} y={250} r={8} fill="#FFD731" delay={0.7} />
    </svg>
  )
}
