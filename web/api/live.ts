/**
 * Živé ceny OTE na dnešek a zítřek (`?d=RRRR-MM-DD` = dnešní datum v Praze).
 * Web ho volá, jen když v předpočítaných datech některý den chybí.
 */
const OTE = 'https://www.ote-cr.cz/pw-data/chart-data/01'
const CNB = 'https://www.cnb.cz/en/financial-markets/foreign-exchange-market/'
  + 'central-bank-exchange-rate-fixing/central-bank-exchange-rate-fixing/daily.txt'

interface OteLine { title?: string; point?: { x: string | number; y: number }[] }
interface Day { d: string; r: number; e: number[] }

export function parseRate(text: string): number {
  const line = text.split('\n').find(l => l.includes('|EUR|'))
  const rate = Number(line?.split('|')[4])
  if (!(rate > 0)) throw new Error('Kurz EUR nebyl v odpovědi ČNB')
  return rate
}

/** Ceny v EUR/MWh po čtvrthodinách; prázdné pole = den ještě není zveřejněný. */
export function parsePrices(body: { data?: { dataLine?: OteLine[] } }): number[] {
  const line = body.data?.dataLine?.find(l => {
    const title = (l.title ?? '').toLowerCase()
    return title.includes('price') && title.includes('15min')
  })
  return [...(line?.point ?? [])]
    .sort((a, b) => Number(a.x) - Number(b.x))
    .map(p => Number(p.y))
}

export function addDay(d: string, n = 1): string {
  return new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
}

async function get(url: string): Promise<Response> {
  const response = await fetch(url, { signal: AbortSignal.timeout(12_000) })
  if (!response.ok) throw new Error(`${new URL(url).hostname} vrátil ${response.status}`)
  return response
}

export const pragueToday = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague' }).format(new Date())

export const fetchDay = async (d: string) =>
  parsePrices(await (await get(`${OTE}?report_date=${d}&language=en`)).json())

export async function GET(request: Request): Promise<Response> {
  const today = pragueToday()
  const d = new URL(request.url).searchParams.get('d')
  if (d !== today) return Response.json({ error: 'Jen dnešní datum' }, { status: 400 })
  const tomorrow = addDay(today)
  try {
    const [rate, now, next] = await Promise.all([
      get(CNB).then(r => r.text()).then(parseRate),
      fetchDay(today),
      fetchDay(tomorrow).catch(() => [] as number[]),
    ])
    const days: Day[] = [{ d: today, r: rate, e: now }, { d: tomorrow, r: rate, e: next }]
      .filter(day => day.e.length >= 92)
    // Dokud zítřek chybí, kontroluje se každou minutu; kompletní den už se nemění
    const ttl = days.length === 2 ? 3600 : 60
    return Response.json({ days }, {
      headers: {
        'Cache-Control': 'public, max-age=30',
        'Vercel-CDN-Cache-Control': `max-age=${ttl}, stale-if-error=86400`,
      },
    })
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : 'Chyba' }, { status: 502 })
  }
}
