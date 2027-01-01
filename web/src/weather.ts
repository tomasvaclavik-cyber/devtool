import { useLoad } from './data'

/** Počasí jde z prohlížeče rovnou na Open-Meteo: žádný server a žádný sdílený limit požadavků. */
const URL_ = 'https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({
  latitude: '49.94', longitude: '18.0', timezone: 'Europe/Prague', forecast_days: '7',
  hourly: 'temperature_2m,cloud_cover,wind_speed_10m,precipitation_probability,weather_code,is_day',
})

interface Raw {
  hourly: {
    time: string[]
    temperature_2m: (number | null)[]
    cloud_cover: (number | null)[]
    wind_speed_10m: (number | null)[]
    precipitation_probability: (number | null)[]
    weather_code: (number | null)[]
    is_day: (number | null)[]
  }
}
export interface Block { hour: number; temp: number; rain: number; code: number; day: boolean }
export interface WeatherDay {
  d: string; temp: number; cloud: number; wind: number
  type: 'sunny' | 'windy' | 'cloudy' | 'mixed'; blocks: Map<number, Block>
}

const clean = (v: (number | null)[]) => v.filter((x): x is number => x != null)
const avg = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length

/** Srážky a bouřka kdekoli v bloku mají přednost, jinak stav uprostřed bloku. */
export const blockCode = (codes: number[]) => {
  const severe = codes.filter(c => c >= 51)
  return severe.length ? Math.max(...severe) : codes[Math.floor(codes.length / 2)]
}
export const weatherType = (cloud: number, windMs: number): WeatherDay['type'] =>
  cloud < 30 && windMs < 6 ? 'sunny' : windMs >= 8 ? 'windy' : cloud >= 70 ? 'cloudy' : 'mixed'

export function parseWeather({ hourly: h }: Raw): WeatherDay[] {
  const byDay = new Map<string, number[]>()
  h.time.forEach((t, i) => {
    const d = t.slice(0, 10)
    byDay.set(d, [...(byDay.get(d) ?? []), i])
  })
  return [...byDay].flatMap(([d, idx]) => {
    const pick = (key: Exclude<keyof Raw['hourly'], 'time'>, ids: number[]) =>
      clean(ids.map(i => h[key][i]))
    const temps = pick('temperature_2m', idx)
    if (!temps.length) return []
    const cloud = avg(pick('cloud_cover', idx))
    // Open-Meteo vrací vítr v km/h
    const wind = avg(pick('wind_speed_10m', idx)) / 3.6
    const blocks = new Map<number, Block>()
    for (let hour = 0; hour < 24; hour += 3) {
      const ids = idx.filter(i => Math.floor(+h.time[i].slice(11, 13) / 3) * 3 === hour)
      const t = pick('temperature_2m', ids)
      const codes = pick('weather_code', ids)
      if (!t.length || !codes.length) continue
      const light = pick('is_day', ids)
      blocks.set(hour, {
        hour, temp: avg(t), rain: Math.max(0, ...pick('precipitation_probability', ids)),
        code: blockCode(codes),
        day: light.length ? light[Math.floor(light.length / 2)] === 1 : hour >= 8 && hour < 18,
      })
    }
    return [{ d, temp: avg(temps), cloud, wind, type: weatherType(cloud, wind), blocks }]
  })
}

export function useWeather(tick: number) {
  const { data, error } = useLoad<Raw>('weather', URL_, 30 * 60_000, tick)
  return { days: data ? parseWeather(data) : undefined, error }
}
