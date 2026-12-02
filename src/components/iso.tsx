// Isometric drawing kit, in the spirit of the Exhibit 99 illustrations: ink outlines, white sides, colored tops.
// World axes: x to the lower right, y to the lower left, z up. All shapes are plain SVG (server-rendered).
import type { ReactNode } from 'react'

export const C = Math.cos(Math.PI / 6)
export const S = 0.5
export const INK = '#000F1D'
const SIDE_L = '#FFFFFF'
const SIDE_R = '#E8EDF2'

export type V3 = [number, number, number]
export const P = (x: number, y: number, z: number): [number, number] => [(x - y) * C, (x + y) * S - z]
const pts = (list: V3[]) => list.map(([x, y, z]) => P(x, y, z).map((n) => n.toFixed(2)).join(',')).join(' ')

type BoxProps = {
  x: number
  y: number
  z?: number
  w: number
  d: number
  h: number
  top?: string
  left?: string
  right?: string
  sw?: number
  children?: ReactNode
}

/** A box. `children` are drawn on its top face in local units (u along x, v along y). */
export function Box({ x, y, z = 0, w, d, h, top = '#fff', left = SIDE_L, right = SIDE_R, sw = 2, children }: BoxProps) {
  const t = z + h
  return (
    <g strokeLinejoin="round" stroke={INK} strokeWidth={sw}>
      <polygon points={pts([[x, y + d, t], [x + w, y + d, t], [x + w, y + d, z], [x, y + d, z]])} fill={left} />
      <polygon points={pts([[x + w, y, t], [x + w, y + d, t], [x + w, y + d, z], [x + w, y, z]])} fill={right} />
      <polygon points={pts([[x, y, t], [x + w, y, t], [x + w, y + d, t], [x, y + d, t]])} fill={top} />
      {children ? <Top x={x} y={y} z={t}>{children}</Top> : null}
    </g>
  )
}

/** Draws children on a horizontal plane at height z, origin at world (x, y). */
export function Top({ x, y, z, children }: { x: number; y: number; z: number; children: ReactNode }) {
  const [ox, oy] = P(x, y, z)
  return <g transform={`matrix(${C} ${S} ${-C} ${S} ${ox} ${oy})`}>{children}</g>
}

/** Draws children on the left (y = const) vertical face: u along +x, v downward. */
export function FaceL({ x, y, z, children }: { x: number; y: number; z: number; children: ReactNode }) {
  const [ox, oy] = P(x, y, z)
  return <g transform={`matrix(${C} ${S} 0 1 ${ox} ${oy})`}>{children}</g>
}

/** Draws children on the right (x = const) vertical face: u along −y (reads left to right), v downward. */
export function FaceR({ x, y, z, children }: { x: number; y: number; z: number; children: ReactNode }) {
  const [ox, oy] = P(x, y, z)
  return <g transform={`matrix(${C} ${-S} 0 1 ${ox} ${oy})`}>{children}</g>
}

const RX = Math.SQRT2 * C
const RY = Math.SQRT2 * S

/** A cylinder (puck). `band` paints a strip on its side between two heights from the top. */
export function Puck({
  cx,
  cy,
  z = 0,
  r,
  h,
  top = '#fff',
  side = '#fff',
  band,
  children,
}: {
  cx: number
  cy: number
  z?: number
  r: number
  h: number
  top?: string
  side?: string
  band?: { from: number; to: number; color: string }
  children?: ReactNode
}) {
  const [X, Yt] = P(cx, cy, z + h)
  const Yb = Yt + h
  const rx = r * RX
  const ry = r * RY
  const side_d = `M${X - rx} ${Yt} L${X - rx} ${Yb} A${rx} ${ry} 0 0 0 ${X + rx} ${Yb} L${X + rx} ${Yt} Z`
  const bandD = band
    ? `M${X - rx} ${Yt + band.from} A${rx} ${ry} 0 0 0 ${X + rx} ${Yt + band.from} L${X + rx} ${Yt + band.to} A${rx} ${ry} 0 0 1 ${X - rx} ${Yt + band.to} Z`
    : null
  return (
    <g stroke={INK} strokeWidth={2} strokeLinejoin="round">
      <path d={side_d} fill={side} />
      {bandD ? <path d={bandD} fill={band!.color} stroke="none" /> : null}
      {bandD ? <path d={side_d} fill="none" /> : null}
      <ellipse cx={X} cy={Yt} rx={rx} ry={ry} fill={top} />
      {children ? <Top x={cx} y={cy} z={z + h}>{children}</Top> : null}
    </g>
  )
}

/** A small agent: a cube with two eyes on its left face. */
export function Agent({ x, y, z = 0, s = 44, color, look = 0, sign }: { x: number; y: number; z?: number; s?: number; color: string; look?: number; sign?: string }) {
  return (
    <g>
      <Box x={x} y={y} z={z} w={s} d={s} h={s * 0.92} top={color} />
      <FaceL x={x} y={y + s} z={z + s * 0.92}>
        <circle cx={s * 0.34 + look} cy={s * 0.42} r={s * 0.07} fill={INK} />
        <circle cx={s * 0.62 + look} cy={s * 0.42} r={s * 0.07} fill={INK} />
      </FaceL>
      {sign ? (
        <FaceR x={x + s} y={y + s} z={z + s * 0.92}>
          <text x={s * 0.5} y={s * 0.62} textAnchor="middle" fontFamily="var(--font-geist-mono), monospace" fontWeight={700} fontSize={s * 0.42} fill={INK} stroke="none">
            {sign}
          </text>
        </FaceR>
      ) : null}
    </g>
  )
}

/** A thin sheet / ticket with a label printed on top. */
export function Ticket({
  x,
  y,
  z = 0,
  w = 120,
  d = 74,
  h = 7,
  color = '#fff',
  label,
  sub,
  lines = 3,
  labelColor = INK,
}: {
  x: number
  y: number
  z?: number
  w?: number
  d?: number
  h?: number
  color?: string
  label: string
  sub?: string
  lines?: number
  labelColor?: string
}) {
  return (
    <Box x={x} y={y} z={z} w={w} d={d} h={h} top={color}>
      <text x={10} y={22} fontFamily="var(--font-geist-mono), monospace" fontWeight={700} fontSize={17} fill={labelColor} stroke="none">
        {label}
      </text>
      {sub ? (
        <text x={10} y={38} fontFamily="var(--font-geist-mono), monospace" fontSize={10} fill={labelColor} stroke="none" opacity={0.8}>
          {sub}
        </text>
      ) : null}
      {Array.from({ length: lines }, (_, i) => (
        <line key={i} x1={10} x2={w - 16 - i * 14} y1={48 + i * 8} y2={48 + i * 8} stroke={INK} strokeWidth={1.2} opacity={0.55} />
      ))}
    </Box>
  )
}

/** Four-point sparkle, drawn flat on screen. */
export function Spark({ x, y, r = 10, fill = '#fff', delay = 0 }: { x: number; y: number; r?: number; fill?: string; delay?: number }) {
  const k = r * 0.28
  const d = `M${x} ${y - r} Q${x + k} ${y - k} ${x + r} ${y} Q${x + k} ${y + k} ${x} ${y + r} Q${x - k} ${y + k} ${x - r} ${y} Q${x - k} ${y - k} ${x} ${y - r}Z`
  return <path d={d} fill={fill} stroke={INK} strokeWidth={1.6} strokeLinejoin="round" className="twinkle" style={{ animationDelay: `${delay}s` }} />
}

/** A rounded tray (plate) like the ones under each Exhibit 99 step illustration. */
export function Plate({ x, y, w, d, h = 12, top = '#EEF2F6', inner }: { x: number; y: number; w: number; d: number; h?: number; top?: string; inner?: string }) {
  return (
    <g>
      <Box x={x} y={y} w={w} d={d} h={h} top={top} />
      {inner ? (
        <Top x={x} y={y} z={h}>
          <rect x={14} y={14} width={w - 28} height={d - 28} rx={10} fill={inner} stroke="none" />
        </Top>
      ) : null}
    </g>
  )
}

/** The Tryout stopwatch as an object: a puck with a dial, a crown and the yellow band on its side. */
export function Stopwatch({
  cx,
  cy,
  z = 0,
  r = 92,
  h = 64,
  lid = '#5B9BFF',
  hand = 40,
  handClass,
  sweep = 0,
}: {
  cx: number
  cy: number
  z?: number
  r?: number
  h?: number
  lid?: string
  hand?: number
  handClass?: string
  sweep?: number // seconds per turn; 0 = still
}) {
  const a = (hand * Math.PI) / 180
  const face = r * 0.74
  return (
    <g>
      <Box x={cx - (r + 46) * 0.7071 - 22} y={cy - (r + 46) * 0.7071 - 22} z={z + h * 0.16} w={44} d={44} h={h * 0.68} top={INK} />
      <Box x={cx - (r + 16) * 0.7071 - 13} y={cy - (r + 16) * 0.7071 - 13} z={z + h * 0.3} w={26} d={26} h={h * 0.4} />
      <Puck cx={cx} cy={cy} z={z} r={r} h={h} top={lid} band={{ from: h * 0.42, to: h * 0.8, color: '#FFD731' }}>
        <g transform="rotate(-45)">
        <circle cx={0} cy={0} r={face} fill="#fff" stroke={INK} strokeWidth={2} />
        {Array.from({ length: 12 }, (_, i) => {
          const t = (i * Math.PI) / 6
          const big = i % 3 === 0
          return (
            <line
              key={i}
              x1={Math.sin(t) * face * (big ? 0.72 : 0.8)}
              y1={-Math.cos(t) * face * (big ? 0.72 : 0.8)}
              x2={Math.sin(t) * face * 0.9}
              y2={-Math.cos(t) * face * 0.9}
              stroke={INK}
              strokeWidth={big ? 5 : 2.5}
              strokeLinecap="round"
            />
          )
        })}
        <path d={`M0 0 L0 ${-face * 0.9} A${face * 0.9} ${face * 0.9} 0 0 1 ${Math.sin(a) * face * 0.9} ${-Math.cos(a) * face * 0.9} Z`} fill="#FFD731" opacity={0.7} stroke="none" />
        <g className={handClass}>
          <line x1={0} y1={0} x2={Math.sin(a) * face * 0.82} y2={-Math.cos(a) * face * 0.82} stroke={INK} strokeWidth={8} strokeLinecap="round" />
          {sweep ? <animateTransform attributeName="transform" type="rotate" from="0 0 0" to="360 0 0" dur={`${sweep}s`} repeatCount="indefinite" /> : null}
        </g>
        <circle cx={0} cy={0} r={9} fill={INK} />
        </g>
      </Puck>
    </g>
  )
}
