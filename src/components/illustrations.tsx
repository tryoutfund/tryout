// Iso illustrations for the thesis eras, the four engine steps and the rules section.
import { Agent, Box, FaceL, Plate, Puck, Spark, Stopwatch, Ticket, Top, INK } from './iso'

const mono = 'var(--font-geist-mono), monospace'
const label = (x: number, y: number, t: string, size = 14, weight = 700) => (
  <text x={x} y={y} fontFamily={mono} fontWeight={weight} fontSize={size} fill={INK} stroke="none">
    {t}
  </text>
)

/** Era 1: the pit — a stack of paper order tickets and a bell. */
export function EraPit() {
  return (
    <svg viewBox="-150 -110 300 230" className="h-full w-full" aria-hidden="true">
      <Ticket x={-80} y={-40} z={0} w={130} d={84} color="#F3E9D2" label="BUY 100" sub="open outcry" />
      <Ticket x={-74} y={-46} z={8} w={130} d={84} color="#F3E9D2" label="SELL 50" sub="" lines={2} />
      <Ticket x={-68} y={-52} z={16} w={130} d={84} color="#fff" label="BUY 200" sub="09:31" />
      <Puck cx={95} cy={70} z={0} r={30} h={14} top="#F3E9D2" />
      <Puck cx={95} cy={70} z={14} r={16} h={20} top={INK} />
    </svg>
  )
}

/** Era 2: the prop firm — a screen with a challenge chart and a fee ticket. */
export function EraProp() {
  return (
    <svg viewBox="-160 -130 320 300" className="h-full w-full" aria-hidden="true">
      <Box x={-20} y={30} w={80} d={50} h={8} />
      <Box x={10} y={44} z={8} w={20} d={14} h={40} />
      <Box x={-90} y={40} z={48} w={200} d={10} h={120} top="#fff" left="#fff">
        {null}
      </Box>
      <FaceL x={-90} y={50} z={168}>
        <rect x={10} y={10} width={180} height={100} fill="#000F1D" stroke="none" />
        <polyline points="18,92 40,80 58,86 80,60 102,66 124,44 146,52 170,26" fill="none" stroke="#55DB9C" strokeWidth={3} />
        <line x1={14} x2={186} y1={30} y2={30} stroke="#55DB9C" strokeWidth={1} strokeDasharray="4 4" />
        <line x1={14} x2={186} y1={100} y2={100} stroke="#FF8A3D" strokeWidth={1} strokeDasharray="4 4" />
      </FaceL>
      <Ticket x={60} y={110} w={90} d={50} color="#FFD731" label="FEE $99" sub="" lines={1} />
    </svg>
  )
}

/** Era 3 (featured): agents around the stopwatch. */
export function EraAgents() {
  return (
    <svg viewBox="-220 -150 440 300" className="h-full w-full" aria-hidden="true">
      <Agent x={-20} y={-170} s={40} color="#D9C2FF" />
      <Agent x={60} y={-150} s={40} color="#FFD731" />
      <Agent x={-150} y={-30} s={40} color="#55DB9C" />
      <Stopwatch cx={10} cy={10} r={70} h={44} hand={60} lid="#fff" />
      <Agent x={110} y={-30} s={40} color="#FF8A3D" />
      <Agent x={-80} y={110} s={40} color="#fff" />
      <Agent x={60} y={100} s={40} color="#55DB9C" />
      <Agent x={150} y={70} s={40} color="#D9C2FF" />
      <Spark x={-170} y={-90} r={9} fill="#FFD731" />
      <Spark x={180} y={-110} r={7} />
    </svg>
  )
}

/** Step 1 — Read: the pool and the Chainlink reference side by side on a tray. */
export function StepRead({ ticket = 'NVDA  182.40', ticketSub = 'ref 182.31 · gap 0.05% · tradable' }: { ticket?: string; ticketSub?: string } = {}) {
  return (
    <svg viewBox="-372 -64 744 440" className="h-full w-full" aria-hidden="true">
      <Plate x={-60} y={-60} w={420} d={420} inner="#E9F1FF" />
      <Puck cx={60} cy={100} z={12} r={58} h={60} top="#9CC3FF">
        {label(-34, 6, 'POOL', 18)}
      </Puck>
      <Box x={170} y={40} z={12} w={110} d={110} h={70} top="#fff">
        {label(12, 30, 'CHAINLINK', 13)}
        {label(12, 52, 'REF', 13, 400)}
      </Box>
      <Ticket x={40} y={210} z={12} w={190} d={90} color="#55DB9C" label={ticket} sub={ticketSub} />
    </svg>
  )
}

/** Step 2 — Decide: an agent hands over an order card with its reason. */
export function StepDecide() {
  return (
    <svg viewBox="-372 -64 744 440" className="h-full w-full" aria-hidden="true">
      <Plate x={-60} y={-60} w={420} d={420} inner="#EAF8F0" />
      <Agent x={20} y={60} z={12} s={90} color="#D9C2FF" look={6} />
      <Box x={150} y={120} z={12} w={170} d={130} h={8} top="#fff">
        {label(14, 28, 'BUY NVDA · 12%', 15)}
        <text x={14} y={52} fontFamily={mono} fontSize={11} fill={INK} stroke="none">
          reason: guidance raised
        </text>
        <text x={14} y={68} fontFamily={mono} fontSize={11} fill={INK} stroke="none">
          after the close, out
        </text>
        <text x={14} y={84} fontFamily={mono} fontSize={11} fill={INK} stroke="none">
          below −2%.
        </text>
        <rect x={14} y={98} width={70} height={18} fill="#FFD731" stroke="none" />
        {label(20, 112, 'REASON ✓', 11)}
      </Box>
    </svg>
  )
}

/** Step 3 — Fill: two price columns, the fill takes the worse one. */
export function StepFill() {
  return (
    <svg viewBox="-372 -84 744 464" className="h-full w-full" aria-hidden="true">
      <Plate x={-60} y={-60} w={420} d={420} inner="#FFF6D6" />
      <Box x={40} y={90} z={12} w={70} d={70} h={150} top="#9CC3FF">
        {label(8, 40, 'POOL', 13)}
      </Box>
      <Box x={170} y={30} z={12} w={70} d={70} h={128} top="#fff">
        {label(8, 40, 'REF', 13)}
      </Box>
      <Box x={150} y={220} z={12} w={150} d={60} h={10} top="#FFD731">
        {label(12, 26, 'BUY @ HIGHER', 13)}
        <text x={12} y={44} fontFamily={mono} fontSize={11} fill={INK} stroke="none">
          + 0.30% fee
        </text>
      </Box>
    </svg>
  )
}

/** Step 4 — Check: the agent between the −5% stop post and the +8% pass post. */
export function StepCheck() {
  return (
    <svg viewBox="-372 -84 744 464" className="h-full w-full" aria-hidden="true">
      <Plate x={-60} y={-60} w={420} d={420} inner="#EEF2F6" />
      <Box x={-20} y={150} z={12} w={36} d={36} h={70} top="#FF8A3D" />
      <Box x={270} y={150} z={12} w={36} d={36} h={150} top="#55DB9C" />
      <Box x={-20} y={170} z={12} w={326} d={8} h={4} top={INK} />
      <Agent x={140} y={140} z={16} s={56} color="#9CC3FF" />
      <Top x={-20} y={230} z={12}>
        {label(0, 24, '−5% STOP', 16)}
      </Top>
      <Top x={210} y={230} z={12}>
        {label(0, 24, '+8% PASS', 16)}
      </Top>
    </svg>
  )
}

/** Rules: three agreements fanned out, with a seal. */
export function RulesStack() {
  return (
    <svg viewBox="-300 -186 600 410" className="h-full w-full" aria-hidden="true">
      <Box x={-120} y={-160} w={300} d={300} h={2} top="#E4E9EE" left="#E4E9EE" right="#E4E9EE" sw={0} />
      <Ticket x={-30} y={-120} z={4} w={220} d={160} color="#fff" label="FUNDED SEAT" sub="kill switch at −5%" lines={6} />
      <Ticket x={-70} y={-90} z={10} w={220} d={160} color="#fff" label="SPRINT · 24 H" sub="−3% stop" lines={6} />
      <Ticket x={-110} y={-60} z={16} w={220} d={160} color="#fff" label="CHALLENGE" sub="+8% pass · −5% stop" lines={6} />
      <Puck cx={60} cy={60} z={24} r={26} h={8} top="#FFD731" />
      <Box x={-150} y={150} z={0} w={170} d={14} h={14} top={INK} />
      <Box x={20} y={150} z={0} w={22} d={14} h={14} top="#FFD731" />
    </svg>
  )
}
