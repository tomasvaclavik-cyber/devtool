import type { ComponentChildren } from 'preact'
import { memo } from 'preact/compat'
import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks'
import { C } from './theme'

export type Stops = [string, number][]
// Barvy čáry odspodu nahoru: levná zelená → drahá červená, u výkupu obráceně
export const PRICE_STOPS: Stops = [[C.battery, 0], [C.solar, 0.45], [C.readout, 0.7], [C.grid, 1]]
export const SELL_STOPS: Stops = [[C.grid, 0], [C.readout, 0.3], [C.solar, 0.55], [C.battery, 1]]

export interface Series {
  values: (number | null)[]
  color: string
  stops?: Stops // barva podle výšky místo jedné barvy
  area?: boolean
  dash?: string
  points?: boolean
  labels?: (v: number) => string
  width?: number
  glow?: boolean
}
export interface ChartProps {
  n: number
  series: Series[]
  kind?: 'step' | 'line' | 'bar'
  height?: number
  unit: string
  format: (v: number) => string
  ticks: { i: number; label: string }[] // popisky osy X
  edgeTicks?: boolean // popisek na začátku intervalu (časové osy), jinak uprostřed
  days?: { i: number; label: string }[] // začátky dnů
  now?: number // pořadí čtvrthodiny „teď"
  shade?: boolean[] // podbarvení (nízký tarif)
  band?: { lo: (number | null)[]; hi: (number | null)[]; color: string }
  rule?: { value: number; color: string }
  zero?: boolean // osa Y vždy od nuly
  tip: (i: number) => ComponentChildren
  label: string // popis pro čtečky
  selected?: number // vybraný interval – kurzor zůstává i bez myši
  onSelect?: (i: number) => void // kliknutí nebo tažení vybírá interval
}

const M = { top: 20, right: 8, bottom: 24, left: 50 }

/** Hezké hodnoty osy Y. */
export function niceTicks(lo: number, hi: number, count = 5): number[] {
  const span = hi - lo || Math.abs(hi) || 1
  const raw = span / count
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(s => s >= raw) ?? mag * 10
  const from = Math.floor(lo / step)
  const to = Math.ceil(hi / step)
  return Array.from({ length: to - from + 1 }, (_, i) => +((from + i) * step).toPrecision(12))
}

const r = (v: number) => Math.round(v * 10) / 10

type Point = [number, number]
/** Hladká křivka bez přestřelení (monotónní kubika). */
function smooth(p: Point[]): string {
  if (p.length < 3) return p.map(([x, y], i) => `${i ? 'L' : 'M'}${r(x)},${r(y)}`).join('')
  const d = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0]))
  const m = p.map((_, i) => {
    if (i === 0) return d[0]
    if (i === p.length - 1) return d[i - 1]
    return d[i - 1] * d[i] <= 0 ? 0 : 2 * d[i - 1] * d[i] / (d[i - 1] + d[i])
  })
  let out = `M${r(p[0][0])},${r(p[0][1])}`
  for (let i = 1; i < p.length; i++) {
    const w = (p[i][0] - p[i - 1][0]) / 3
    out += `C${r(p[i - 1][0] + w)},${r(p[i - 1][1] + m[i - 1] * w)},`
      + `${r(p[i][0] - w)},${r(p[i][1] - m[i] * w)},${r(p[i][0])},${r(p[i][1])}`
  }
  return out
}

/** Souvislé úseky bez chybějících hodnot. */
function runs(values: (number | null)[]): [number, number][] {
  const out: [number, number][] = []
  let start = -1
  for (let i = 0; i <= values.length; i++) {
    const ok = i < values.length && values[i] != null
    if (ok && start < 0) start = i
    if (!ok && start >= 0) { out.push([start, i]); start = -1 }
  }
  return out
}

interface Scale { x: (i: number) => number; y: (v: number) => number; bw: number; w: number; h: number }

function linePath(values: (number | null)[], s: Scale, step: boolean): string {
  return runs(values).map(([a, b]) => {
    if (!step) {
      const pts: Point[] = []
      for (let i = a; i < b; i++) pts.push([s.x(i) + s.bw / 2, s.y(values[i]!)])
      return smooth(pts)
    }
    let d = `M${r(s.x(a))},${r(s.y(values[a]!))}`
    for (let i = a; i < b; i++) d += `V${r(s.y(values[i]!))}H${r(s.x(i + 1))}`
    return d
  }).join('')
}

function areaPath(values: (number | null)[], s: Scale, step: boolean, base: number): string {
  return runs(values).map(([a, b]) => {
    const part = values.map((v, i) => (i >= a && i < b ? v : null))
    const from = step ? s.x(a) : s.x(a) + s.bw / 2
    const to = step ? s.x(b) : s.x(b - 1) + s.bw / 2
    return `${linePath(part, s, step)}L${r(to)},${r(base)}L${r(from)},${r(base)}Z`
  }).join('')
}

function bandPath(lo: (number | null)[], hi: (number | null)[], s: Scale, step: boolean): string {
  return runs(hi).map(([a, b]) => {
    const top: string[] = []
    const bottom: string[] = []
    for (let i = a; i < b; i++) {
      const [x0, x1] = step ? [s.x(i), s.x(i + 1)] : [s.x(i) + s.bw / 2, s.x(i) + s.bw / 2]
      top.push(`${r(x0)},${r(s.y(hi[i]!))}`, `${r(x1)},${r(s.y(hi[i]!))}`)
      bottom.push(`${r(x0)},${r(s.y(lo[i]!))}`, `${r(x1)},${r(s.y(lo[i]!))}`)
    }
    return `M${top.join('L')}L${bottom.reverse().join('L')}Z`
  }).join('')
}

/** Nehybná část grafu – při pohybu myši se nepřekresluje. */
const Plot = memo(function Plot({ p, s, yTicks, id }: {
  p: ChartProps; s: Scale; yTicks: number[]; id: string
}) {
  const step = p.kind === 'step'
  const bottom = M.top + s.h
  const baseY = s.y(Math.max(yTicks[0], Math.min(0, yTicks[yTicks.length - 1])))
  // Na úzkém displeji se popisky osy X prořídí, aby se nepřekrývaly
  const widest = Math.max(1, ...p.ticks.map(t => t.label.length)) * 6.6 + 10
  const gap = p.ticks.length > 1 ? (s.x(p.ticks[1].i) - s.x(p.ticks[0].i)) : widest
  const every = Math.max(1, Math.ceil(widest / gap))
  // Popisek dne se do úzkého sloupce nevejde celý → jen první slovo („Pá 01.01." → „Pá")
  const dayGap = p.days && p.days.length > 1 ? s.x(p.days[1].i) - s.x(p.days[0].i) : s.w
  const dayText = (label: string) => (label.length * 6.2 + 6 > dayGap ? label.split(' ')[0] : label)
  return (
    <g>
      <defs>
        {p.series.map((line, k) => {
          const v = line.values.filter((x): x is number => x != null)
          if (!v.length) return null
          const stops = line.stops ?? [[line.color, 0], [line.color, 1]] as Stops
          return (
            <>
              <linearGradient id={`${id}l${k}`} gradientUnits="userSpaceOnUse" x1="0" x2="0"
                y1={s.y(Math.min(...v))} y2={s.y(Math.max(...v)) - 0.01}>
                {stops.map(([c, o]) => <stop offset={o} stop-color={c} />)}
              </linearGradient>
              <linearGradient id={`${id}a${k}`} gradientUnits="userSpaceOnUse" x1="0" x2="0"
                y1={baseY} y2={s.y(Math.max(...v)) - 0.01}>
                <stop offset="0" stop-color={line.color} stop-opacity="0" />
                <stop offset="1" stop-color={line.color} stop-opacity="0.33" />
              </linearGradient>
            </>
          )
        })}
      </defs>
      {p.shade && runs(p.shade.map(v => (v ? 1 : null))).map(([a, b]) => (
        <rect x={s.x(a)} width={s.x(b) - s.x(a)} y={M.top} height={s.h} fill={C.accent} opacity="0.11" />
      ))}
      {yTicks.map(t => (
        <>
          <line x1={M.left} x2={M.left + s.w} y1={s.y(t)} y2={s.y(t)} stroke={C.border} />
          <text x={M.left - 8} y={s.y(t) + 4} text-anchor="end">{p.format(t)}</text>
        </>
      ))}
      {yTicks[0] < 0 && (
        <line x1={M.left} x2={M.left + s.w} y1={s.y(0)} y2={s.y(0)} stroke={C.muted} opacity="0.6" />
      )}
      {p.ticks.filter((_, k) => k % every === 0).map(t => {
        const x = s.x(t.i) + (p.edgeTicks ? 0 : s.bw / 2)
        return (
          <>
            {p.edgeTicks && <line x1={x} x2={x} y1={M.top} y2={bottom} stroke={C.border} opacity="0.7" />}
            <text x={x} y={bottom + 16} text-anchor={p.edgeTicks && t.i === 0 ? 'start' : 'middle'}>{t.label}</text>
          </>
        )
      })}
      {p.days?.map((day, k) => (
        <>
          {k > 0 && <line x1={s.x(day.i)} x2={s.x(day.i)} y1={4} y2={bottom} stroke="#334155" />}
          <text x={s.x(day.i) + 5} y={12}>{dayText(day.label)}</text>
        </>
      ))}
      {p.band && <path d={bandPath(p.band.lo, p.band.hi, s, step)} fill={p.band.color} opacity="0.15" />}
      {p.kind === 'bar'
        ? p.series[0].values.map((v, i) => v != null && (
          <rect x={s.x(i) + s.bw * 0.12} width={s.bw * 0.76} y={Math.min(s.y(v), baseY)}
            height={Math.abs(baseY - s.y(v))} rx="4" fill={p.series[0].color} fill-opacity="0.4"
            stroke={p.series[0].color} stroke-width="1.5" />
        ))
        : p.series.map((line, k) => {
          const d = linePath(line.values, s, step)
          const stroke = line.stops ? `url(#${id}l${k})` : line.color
          return (
            <g fill="none" stroke-linecap="round" stroke-linejoin="round">
              {line.area && <path d={areaPath(line.values, s, step, baseY)} stroke="none"
                fill={line.stops ? `url(#${id}l${k})` : `url(#${id}a${k})`}
                opacity={line.stops ? 0.16 : 1} />}
              {line.glow !== false && <path d={d} stroke={stroke} stroke-width="7" opacity="0.17" />}
              <path d={d} stroke={stroke} stroke-width={line.width ?? 2.2} stroke-dasharray={line.dash} />
              {line.points && line.values.map((v, i) => v != null && (
                <circle cx={s.x(i) + s.bw / 2} cy={s.y(v)} r="3.2" fill={line.color} />
              ))}
              {line.labels && s.bw > 34 && line.values.map((v, i) => v != null && (
                <text class="val" x={s.x(i) + s.bw / 2} y={s.y(v) - 12} text-anchor="middle">{line.labels!(v)}</text>
              ))}
            </g>
          )
        })}
      {p.rule && <line x1={M.left} x2={M.left + s.w} y1={s.y(p.rule.value)} y2={s.y(p.rule.value)}
        stroke={p.rule.color} stroke-width="1.6" stroke-dasharray="6 4" />}
      {p.now != null && p.now >= 0 && (
        <line x1={s.x(p.now) + s.bw / 2} x2={s.x(p.now) + s.bw / 2} y1={M.top} y2={bottom}
          stroke="#cbd5e1" stroke-width="1.5" stroke-dasharray="4 4" />
      )}
    </g>
  )
})

const same = (a: object, b: object) => {
  const keys = Object.keys(a) as (keyof typeof a)[]
  return keys.length === Object.keys(b).length && keys.every(k => a[k] === b[k])
}

export function Chart({ selected, onSelect, ...rest }: ChartProps) {
  // Posun výběru nesmí překreslit celý graf, proto se drží poslední shodné vlastnosti
  const kept = useRef<Omit<ChartProps, 'selected' | 'onSelect'>>(rest)
  if (!same(kept.current, rest)) kept.current = rest
  const p = kept.current
  const box = useRef<HTMLDivElement>(null)
  const id = 'c' + useId().replace(/\W/g, '')
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState<number | null>(null)
  const height = p.height ?? 300

  useEffect(() => {
    const el = box.current!
    setWidth(el.clientWidth)
    const observer = new ResizeObserver(() => setWidth(el.clientWidth))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const { s, yTicks } = useMemo(() => {
    const all = [...p.series.flatMap(x => x.values), ...(p.band?.lo ?? []), ...(p.band?.hi ?? []),
      p.rule?.value ?? null].filter((v): v is number => v != null)
    let lo = all.length ? Math.min(...all) : 0
    let hi = all.length ? Math.max(...all) : 1
    if (p.zero !== false) { lo = Math.min(0, lo); hi = Math.max(0, hi) }
    const yTicks = niceTicks(lo, hi, height < 200 ? 3 : 5)
    const w = Math.max(10, width - M.left - M.right)
    const h = height - M.top - M.bottom
    const bw = w / p.n
    const y0 = yTicks[0]
    const y1 = yTicks[yTicks.length - 1]
    return {
      yTicks,
      s: { w, h, bw, x: (i: number) => M.left + i * bw, y: (v: number) => M.top + h * (1 - (v - y0) / (y1 - y0)) },
    }
  }, [p, width, height])

  const slotAt = (e: MouseEvent) => {
    const i = Math.floor((e.clientX - box.current!.getBoundingClientRect().left - M.left) / s.bw)
    return i >= 0 && i < p.n ? i : null
  }
  const move = (e: PointerEvent) => {
    const i = slotAt(e)
    setHover(i)
    if (i != null && e.type === 'pointermove' && e.buttons & 1) onSelect?.(i)
  }
  const click = (e: MouseEvent) => { const i = slotAt(e); if (i != null) onSelect?.(i) }
  const left = hover == null ? 0 : s.x(hover) + s.bw / 2
  const cursor = (i: number, strong: boolean) => {
    const x = s.x(i) + s.bw / 2
    return (
      <g>
        <line x1={x} x2={x} y1={M.top} y2={M.top + s.h} stroke={strong ? C.ink : C.accentInk}
          stroke-width={strong ? 1.5 : 1} opacity={strong ? 0.85 : 0.55} />
        {p.series.map(line => line.values[i] != null && (
          <circle cx={x} cy={s.y(line.values[i]!)} r={strong ? 5.5 : 4.5} fill={line.color}
            stroke={strong ? C.ink : C.surface} stroke-width="2" />
        ))}
      </g>
    )
  }
  return (
    <div class={onSelect ? 'chart pick' : 'chart'} ref={box} style={{ height }} onClick={click} onPointerMove={move} onPointerDown={move}
      onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={`${p.label} (${p.unit})`}>
          <Plot p={p} s={s} yTicks={yTicks} id={id} />
          {selected != null && selected >= 0 && selected < p.n && cursor(selected, true)}
          {hover != null && hover !== selected && p.kind !== 'bar' && cursor(hover, false)}
        </svg>
      )}
      {hover != null && (
        <div class="tip" style={left > width / 2 ? { right: width - left + 12 } : { left: left + 12 }}>
          {p.tip(hover)}
        </div>
      )}
    </div>
  )
}

/** Řádek v bublině grafu. */
export const Tip = ({ title, rows }: { title: string; rows: [string, string, string?][] }) => (
  <>
    <b>{title}</b>
    {rows.map(([name, value, color]) => (
      <span>{color && <i style={{ background: color }} />}{name}<em>{value}</em></span>
    ))}
  </>
)
