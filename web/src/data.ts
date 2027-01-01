import { useEffect, useState } from 'preact/hooks'
import type { Day } from './prices'
import { addDays, type Now } from './time'

export interface Stats {
  generated: string
  asOf: string
  daily: [string, number, number, number][]
  monthly: Record<string, {
    month: number; days: number; intervals: number; avg_price: number
    min_price: number; max_price: number; negative_count: number
  }[]>
  patterns: { hour: number; avg_price: number; min_price: number; max_price: number }[]
  best: [number, number][]
  worst: [number, number][]
  heatmap: [string, number, number][]
  negative: {
    count7: number; count30: number; min30: number | null; hours: number[]; risky: number[]
    list: [string, number, number][]
  }
  distribution: { bins: string[]; counts: number[]; percentiles: Record<string, number> }
  trend: { direction: string; change_percent: number | null }
  ma: [string, number, number | null, number | null][]
  profiles: {
    name: string; description: string; avg_price_czk: number; savings_vs_flat_pct: number
    best_day: string; avg_total_kwh: number; flat_total_kwh: number; savings_total_pct: number
    flat_avg_czk: number
  }[]
  volatility: {
    daily_volatility: number; intraday_volatility: number; max_daily_swing: number
    avg_daily_swing: number; var_95: number; var_99: number; volatility_trend: string
  }
  peaks: { threshold_p90: number; total_peaks_30d: number; most_risky_hours: number[] }
  peakProbability: number[]
  peaksTomorrow: { hour: number; probability: number; expected_price: number; risk_level: string }[]
}
export interface Forecast {
  generated: string; lastKnown: string; days: { d: string; h: number; p: number[] }[]
}
export interface Evaluation {
  generated: string
  key: string
  model: null | {
    origins: number; mae: number; baselineMae: number; bias: number; dailyMae: number
    horizon: [number, number, number][]; quantiles: [number, number, number][]
    lastRun: { start: string; actual: number[]; predicted: number[] }
  }
  correlation: null | {
    temperature_correlation: number; cloud_cover_correlation: number
    solar_radiation_correlation: number; wind_speed_correlation: number
    strongest_factor: string; r_squared: number
  }
}
interface Files {
  recent: { generated: string; days: Day[] }
  stats: Stats
  forecast: Forecast
  evaluation: Evaluation
}

// ─── Mezipaměť: v paměti i v prohlížeči, takže opakované otevření kreslí hned ───
interface Entry<T> { value: T; at: number }
const memory = new Map<string, Entry<unknown>>()
const pending = new Map<string, Promise<unknown>>()
const PREFIX = 'ote1:'

function read<T>(key: string): Entry<T> | undefined {
  if (!memory.has(key)) {
    try {
      const raw = localStorage.getItem(PREFIX + key)
      if (raw) memory.set(key, JSON.parse(raw))
    } catch { /* poškozená nebo zakázaná mezipaměť se ignoruje */ }
  }
  return memory.get(key) as Entry<T> | undefined
}

export async function load<T>(key: string, url: string, maxAge: number): Promise<T> {
  const hit = read<T>(key)
  if (hit && Date.now() - hit.at < maxAge) return hit.value
  let job = pending.get(key) as Promise<T> | undefined
  if (!job) {
    job = fetch(url).then(async r => {
      if (!r.ok) throw new Error(`server vrátil ${r.status}`)
      const value = await r.json() as T
      const entry = { value, at: Date.now() }
      memory.set(key, entry)
      try { localStorage.setItem(PREFIX + key, JSON.stringify(entry)) } catch { /* plné úložiště */ }
      return value
    }).finally(() => pending.delete(key))
    pending.set(key, job)
  }
  return job
}

export interface Loaded<T> { data?: T; error?: string }

/** Nejdřív poslední známá hodnota, na pozadí nová. `tick` vynutí kontrolu stáří. */
export function useLoad<T>(key: string, url: string, maxAge: number, tick = 0): Loaded<T> {
  const [state, set] = useState<Loaded<T>>(() => ({ data: read<T>(key)?.value }))
  useEffect(() => {
    let alive = true
    set({ data: read<T>(key)?.value })
    load<T>(key, url, maxAge).then(
      data => alive && set(old => (old.data === data ? old : { data })),
      (e: Error) => alive && set({ data: read<T>(key)?.value, error: e.message }),
    )
    return () => { alive = false }
  }, [key, url, maxAge, tick])
  return state
}

const fileUrl = (f: string) => `/api/data?f=${f}`
const FIVE_MIN = 5 * 60_000

export const useFile = <K extends keyof Files>(name: K, tick = 0) =>
  useLoad<Files[K]>(name, fileUrl(name), FIVE_MIN, tick)
export const useMonth = (month: string) =>
  useLoad<{ days: Day[] }>(`history/${month}`, fileUrl(`history/${month}`), FIVE_MIN)

/** Ostatní soubory dopředu, aby přepnutí stránky nečekalo na síť. */
export function prefetch(): void {
  for (const f of ['stats', 'forecast', 'evaluation']) {
    load(f, fileUrl(f), FIVE_MIN).catch(() => {})
  }
}

export interface Prices { days: Map<string, Day>; loading: boolean; error?: string }

/** Ceny z exportu + živé OTE, když chybí dnešek nebo (odpoledne) zítřek. */
export function usePrices(now: Now): Prices {
  const tick = Math.floor(now.ms / FIVE_MIN)
  const recent = useFile('recent', tick)
  const [live, setLive] = useState<{ days: Day[]; error?: string }>({ days: [] })
  const [asked, setAsked] = useState(false)

  const days = new Map<string, Day>()
  for (const day of live.days) days.set(day.d, day)
  for (const day of recent.data?.days ?? []) days.set(day.d, day)

  const ready = Boolean(recent.data || recent.error)
  // OTE zveřejňuje zítřek kolem 13:00
  const missing = ready && (!days.has(now.d) || (now.h >= 12 && !days.has(addDays(now.d, 1))))
  useEffect(() => {
    if (!missing) return
    let alive = true
    fetch(`/api/live?d=${now.d}`).then(async r => {
      const body = await r.json()
      if (!r.ok) throw new Error(body.error ?? `server vrátil ${r.status}`)
      if (alive) setLive({ days: body.days })
    }).catch((e: Error) => alive && setLive(old => ({ ...old, error: e.message })))
      .finally(() => alive && setAsked(true))
    return () => { alive = false }
  }, [missing, now.d, tick])

  return {
    days, loading: !days.has(now.d) && (!ready || (missing && !asked)),
    error: days.has(now.d) ? undefined : live.error ?? recent.error,
  }
}
