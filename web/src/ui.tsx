import type { ComponentChildren, JSX } from 'preact'
import { C, ICONS, TONES, type IconName, type Tone } from './theme'

const nf = new Map<string, Intl.NumberFormat>()
/** Číslo česky: `num(1234.5, 1)` → „1 234,5"; `plus` přidá znaménko. */
export function num(v: number | null | undefined, digits = 0, plus = false): string {
  if (v == null || Number.isNaN(v)) return '—'
  const key = `${digits}${plus}`
  let f = nf.get(key)
  if (!f) {
    f = new Intl.NumberFormat('cs-CZ', {
      minimumFractionDigits: digits, maximumFractionDigits: digits,
      signDisplay: plus ? 'exceptZero' : 'negative',
    })
    nf.set(key, f)
  }
  return f.format(v).replace('-', '−')
}
export const kwh = (v: number | null | undefined) => `${num(v, 2)} Kč/kWh`
export const mwh = (v: number | null | undefined) => `${num(v)} Kč/MWh`

export const Icon = ({ name, color = C.muted, size = 20 }: { name: IconName; color?: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
    dangerouslySetInnerHTML={{ __html: ICONS[name] }} />
)

export const Pill = ({ tone = 'muted', children }: { tone?: Tone; children: ComponentChildren }) => (
  <span class="pill" style={{ color: TONES[tone], background: `${TONES[tone]}24` }}>{children}</span>
)
export const Chip = ({ icon, children }: { icon?: IconName; children: ComponentChildren }) => (
  <span class="chip">{icon && <Icon name={icon} size={15} />}{children}</span>
)

export function Card({ title, sub, icon, tone = 'accent', aside, top, children }: {
  title: string; sub?: string; icon: IconName; tone?: Tone; aside?: ComponentChildren
  top?: string; children: ComponentChildren
}) {
  return (
    <section class="card" style={top ? { borderTop: `3px solid ${top}` } : undefined}>
      <header>
        <div class="badge" style={{ background: `${TONES[tone]}1f`, boxShadow: `0 0 18px ${TONES[tone]}22 inset` }}>
          <Icon name={icon} color={TONES[tone]} />
        </div>
        <div><h2>{title}</h2>{sub && <p>{sub}</p>}</div>
        {aside && <div class="aside">{aside}</div>}
      </header>
      {children}
    </section>
  )
}

export function Metric({ label, value, note, delta, good }: {
  label: string; value: ComponentChildren; note?: string; delta?: string; good?: boolean
}) {
  return (
    <div class="metric">
      <small>{label}</small><b>{value}</b>
      {delta && <span style={{ color: good ? C.batteryInk : C.gridInk }}>{delta}</span>}
      {note && <span>{note}</span>}
    </div>
  )
}
export const Metrics = ({ children }: { children: ComponentChildren }) => <div class="metrics">{children}</div>
export const Row = ({ children, wide, three }: { children: ComponentChildren; wide?: boolean; three?: boolean }) =>
  <div class={wide ? 'row wide' : three ? 'row three' : 'row'}>{children}</div>
export const Note = ({ children }: { children: ComponentChildren }) => <p class="note">{children}</p>
export const Info = ({ tone = 'muted', children }: { tone?: Tone; children: ComponentChildren }) => (
  <div class="info" style={{ borderColor: `${TONES[tone]}59` }} role="status">{children}</div>
)
export const Skeleton = ({ h = 300 }: { h?: number }) => <div class="skeleton" style={{ height: h }} aria-hidden="true" />

export function Status({ kicker, value, note, tone = 'battery' }: {
  kicker: string; value: string; note?: string; tone?: Tone
}) {
  const c = TONES[tone]
  return (
    <div class="status" style={{ background: `linear-gradient(135deg,${c}26,${C.raised} 60%)`, borderColor: `${c}59` }}>
      <small style={{ color: c }}>{kicker}</small><b>{value}</b>{note && <span>{note}</span>}
    </div>
  )
}

export function Ranks({ items, tone }: { items: [string, string][]; tone: Tone }) {
  return (
    <ol class="ranks">
      {items.map(([label, value], i) => (
        <li><i>{i + 1}</i>{label}<b style={{ color: TONES[tone] }}>{value}</b></li>
      ))}
    </ol>
  )
}

export interface ReadoutRow {
  color: string; label: string; note?: string; a: string; aNote?: string; b: string; bNote?: string
  onClick?: () => void; active?: boolean
}
export function Readout({ rows, heads }: { rows: ReadoutRow[]; heads: [string, string] }) {
  return (
    <div class="readout">
      <div class="head"><span /><span>{heads[0]}</span><span>{heads[1]}</span></div>
      {rows.map(r => (
        <div class={r.active ? 'active' : undefined}>
          <span><i style={{ background: r.color }} />{r.onClick
            ? <button type="button" onClick={r.onClick}>{r.label}</button> : r.label}{r.note && <em>{r.note}</em>}</span>
          <span><b>{r.a}</b>{r.aNote && <small>{r.aNote}</small>}</span>
          <span><b>{r.b}</b>{r.bNote && <small>{r.bNote}</small>}</span>
        </div>
      ))}
    </div>
  )
}

export const Legend = ({ items }: { items: [string, string, boolean?][] }) => (
  <div class="legend">
    {items.map(([name, color, block]) => (
      <span><i style={{ background: color, height: block ? 12 : 4 }} />{name}</span>
    ))}
  </div>
)

export const Details = ({ title, children }: { title: string; children: ComponentChildren }) => (
  <details><summary>{title}</summary><div>{children}</div></details>
)

export function Table({ heads, rows }: { heads: string[]; rows: (string | JSX.Element)[][] }) {
  return (
    <div class="table">
      <table>
        <thead><tr>{heads.map(h => <th>{h}</th>)}</tr></thead>
        <tbody>{rows.map(r => <tr>{r.map(c => <td>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

export function Tabs<T extends string | number>({ options, value, onChange, label }: {
  options: [T, string][]; value: T; onChange: (v: T) => void; label: string
}) {
  return (
    <div class="tabs" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  )
}
