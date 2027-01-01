import { addDays, daysBetween, dm, pad, type Now } from './time'

/** d = datum, r = kurz EUR/CZK, e = EUR/MWh po čtvrthodinách (92/96/100) */
export interface Day { d: string; r: number; e: number[] }

export interface Slot {
  d: string
  i: number // pořadí v rámci dne
  hour: number
  label: string // HH:MM, opakovaná podzimní hodina „(zimní)"
  eur: number
  czk: number
}

/** Hodina a minuta i-té čtvrthodiny dne o `n` intervalech (jaro 92, podzim 100). */
export function slotClock(i: number, n: number): { hour: number; minute: number; winter: boolean } {
  let q = i
  let winter = false
  if (n === 92 && i >= 8) q = i + 4
  if (n === 100 && i >= 12) {
    q = i - 4
    winter = i < 16
  }
  return { hour: Math.floor(q / 4), minute: (q % 4) * 15, winter }
}

export function slotsOf(day: Day): Slot[] {
  return day.e.map((eur, i) => {
    const { hour, minute, winter } = slotClock(i, day.e.length)
    return {
      d: day.d, i, hour, eur, czk: eur * day.r,
      label: `${pad(hour)}:${pad(minute)}${winter ? ' (zimní)' : ''}`,
    }
  })
}

/** Začátek dne v Praze jako čas UTC v ms. */
function dayStart(d: string): number {
  const utc = Date.parse(`${d}T00:00:00Z`)
  for (const offset of [1, 2]) {
    const at = utc - offset * 3_600_000
    const hour = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Europe/Prague', dateStyle: 'short', timeStyle: 'short',
    }).format(at)
    if (hour === `${d} 00:00`) return at
  }
  return utc
}

/** Pořadí právě běžící čtvrthodiny, nebo −1. */
export function currentIndex(day: Day, now: Now): number {
  if (day.d !== now.d) return -1
  const n = day.e.length
  // 92/100: podle uplynulého času (opakovaná hodina); jinak podle hodin na zdi
  const i = n === 96 ? now.h * 4 + Math.floor(now.m / 15)
    : Math.floor((now.ms - dayStart(day.d)) / 900_000)
  return i >= 0 && i < n ? i : -1
}

export const intervalText = (s: Pick<Slot, 'hour' | 'label'>) => {
  const end = (s.hour * 60 + Number(s.label.slice(3, 5)) + 15) % 1440
  return `${s.label.slice(0, 5)}–${pad(Math.floor(end / 60))}:${pad(end % 60)}`
}
export const slotName = (s: Slot) => `${dm(s.d)} ${s.label}`

// ─── Tarif (stejné hodnoty jako src/ote/tariff.py a Home Assistant) ───
export const VAT = 1.21
export const ELECTREE_FEE = 0.3509
export const DISTRIBUTION_VT = 2.72546
export const DISTRIBUTION_NT = 0.14097
export const SYSTEM_SERVICES = 0.19873
export const ENERGY_TAX = 0.03424
export const SELL_FEE = 0.499
const LOW_HOURS = [[0, 6], [19, 21]] as const

export const isLow = (hour: number) => LOW_HOURS.some(([a, b]) => hour >= a && hour < b)
export const totalKwh = (spot: number, low: boolean) =>
  spot * VAT + ELECTREE_FEE + (low ? DISTRIBUTION_NT : DISTRIBUTION_VT) + SYSTEM_SERVICES + ENERGY_TAX
export const sellKwh = (spot: number) => spot - SELL_FEE
export const buyOf = (s: Slot) => totalKwh(s.czk / 1000, isLow(s.hour))
export const sellOf = (s: Slot) => sellKwh(s.czk / 1000)

export function nextTariffChange(hour: number): string {
  for (let k = 1; k <= 24; k++) {
    if (isLow((hour + k) % 24) !== isLow(hour)) return `${pad((hour + k) % 24)}:00`
  }
  return '—'
}

export type PriceLevel = 'nízká' | 'normální' | 'vysoká'
export function priceLevel(current: number, references: number[]): PriceLevel | null {
  if (!references.length) return null
  const avg = mean(references)
  return current > avg * 1.15 ? 'vysoká' : current < avg * 0.85 ? 'nízká' : 'normální'
}

// ─── Statistika ───
export const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length
/** Lineární interpolace jako pandas. */
export function quantile(values: number[], q: number): number {
  const s = [...values].sort((a, b) => a - b)
  const pos = (s.length - 1) * q
  const lo = Math.floor(pos)
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (pos - lo)
}
export const argMin = (v: number[]) => v.reduce((b, x, i) => (x < v[b] ? i : b), 0)
export const argMax = (v: number[]) => v.reduce((b, x, i) => (x > v[b] ? i : b), 0)

export const LEVELS = ['velmi levná', 'levná', 'normální', 'drahá', 'velmi drahá'] as const
export function levelIndex(value: number, sample: number[]): number {
  const limits = [0.1, 0.3, 0.7, 0.9].map(q => quantile(sample, q))
  const i = limits.findIndex(l => value <= l)
  return i < 0 ? 4 : i
}

export interface Benchmark {
  avg7: number; avg30: number; percentile: number
  vsYesterday: number | null; vsLastWeek: number | null; level: number
}
/** Spot teď proti posledním 30 dnům (bez zítřka). */
export function benchmark(current: number, days: Map<string, Day>, today: string): Benchmark | null {
  const window: { d: string; czk: number[] }[] = []
  for (let k = 30; k >= 0; k--) {
    const day = days.get(addDays(today, -k))
    if (day) window.push({ d: day.d, czk: day.e.map(e => e * day.r) })
  }
  const all = window.flatMap(w => w.czk)
  if (all.length < 10) return null
  const average = (d: string) => {
    const w = window.find(x => x.d === d)
    return w ? mean(w.czk) : null
  }
  const versus = (ref: number | null) => (ref ? (current - ref) / ref * 100 : null)
  const percentile = Math.floor(all.filter(p => p < current).length / all.length * 100)
  const daily = window.map(w => mean(w.czk))
  return {
    avg7: mean(daily.slice(-7)), avg30: mean(daily), percentile,
    vsYesterday: versus(average(addDays(today, -1))),
    vsLastWeek: versus(average(addDays(today, -7))),
    level: [10, 30, 70, 90].findIndex(l => percentile <= l) < 0 ? 4
      : [10, 30, 70, 90].findIndex(l => percentile <= l),
  }
}

/** Rozsah uložené historie: počet dnů s cenami, první den a kolik dnů uvnitř chybí. */
export function historyInfo(dates: string[]): { days: number; since: string; missing: number } | null {
  if (!dates.length) return null
  const [first, last] = [dates[0], dates[dates.length - 1]]
  return { days: dates.length, since: first, missing: daysBetween(first, last) + 1 - dates.length }
}
