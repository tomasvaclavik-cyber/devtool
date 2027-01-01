/** Datum = text „RRRR-MM-DD", čas = pražský; žádný výpočet nezávisí na zóně prohlížeče. */
export interface Now { d: string; h: number; m: number; s: number; ms: number }

const parts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Prague', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
})

export function pragueNow(at: number = Date.now()): Now {
  const p = Object.fromEntries(parts.formatToParts(at).map(x => [x.type, x.value]))
  return { d: `${p.year}-${p.month}-${p.day}`, h: +p.hour, m: +p.minute, s: +p.second, ms: at }
}

const noon = (d: string) => Date.parse(`${d}T12:00:00Z`)
export const addDays = (d: string, n: number) =>
  new Date(noon(d) + n * 86_400_000).toISOString().slice(0, 10)
export const daysBetween = (a: string, b: string) => Math.round((noon(b) - noon(a)) / 86_400_000)
/** 0 = pondělí */
export const weekday = (d: string) => (new Date(noon(d)).getUTCDay() + 6) % 7
export const WEEKDAYS = ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne']
export const MONTHS = ['Leden', 'Únor', 'Březen', 'Duben', 'Květen', 'Červen',
  'Červenec', 'Srpen', 'Září', 'Říjen', 'Listopad', 'Prosinec']
export const pad = (n: number) => String(n).padStart(2, '0')
export const dm = (d: string) => `${d.slice(8)}.${d.slice(5, 7)}.`
export const dmy = (d: string) => `${+d.slice(8)}. ${+d.slice(5, 7)}. ${d.slice(0, 4)}`

/** Začátek nejbližší čtvrthodiny + 5 s, v ms od teď. */
export function msToNextSlot(now: Now): number {
  const into = (now.m % 15) * 60_000 + now.s * 1000 + (now.ms % 1000)
  const wait = 5000 - into
  return wait > 0 ? wait : wait + 15 * 60_000
}
