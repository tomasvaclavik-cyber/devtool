import { useMemo } from 'preact/hooks'
import { Chart, Tip } from '../chart'
import { useFile } from '../data'
import { C, type Tone } from '../theme'
import { addDays, dm, pad, weekday, WEEKDAYS, type Now } from '../time'
import { Card, Details, Icon, Info, Metric, Metrics, Note, num, Pill, Row, Skeleton, Status, Table } from '../ui'
import { useWeather, type WeatherDay } from '../weather'
import { weekDays, WeekReadout } from './forecast'
import type { PageProps } from './prices'

const Sun = ({ x, y, r }: { x: number; y: number; r: number }) => (
  <>
    <path stroke={C.solar} stroke-width="1.6" stroke-linecap="round"
      d={`M${x} ${y - r - 1.5}v-2.5M${x} ${y + r + 1.5}v2.5M${x - r - 1.5} ${y}h-2.5M${x + r + 1.5} ${y}h2.5`} />
    <circle cx={x} cy={y} r={r} fill={C.solar} />
  </>
)
const Moon = ({ x, y, r }: { x: number; y: number; r: number }) =>
  <path fill="#FCD34D" d={`M${x - r * 0.3} ${y - r}a${r} ${r} 0 1 0 ${r} ${r}a${r * 0.9} ${r * 0.9} 0 0 1 -${r} -${r}z`} />
const Cloud = ({ up }: { up?: boolean }) => (
  <path transform={up ? 'translate(0,-5)' : undefined} fill={up ? '#94A3B8' : '#CBD5E1'}
    d="M9 26h15a5 5 0 0 0 .4-10 7 7 0 0 0-13.3 1.6A4.3 4.3 0 0 0 9 26z" />
)

/** Ikona podle WMO kódu Open-Meteo. */
function WeatherIcon({ code, day }: { code: number; day: boolean }) {
  const small = day ? <Sun x={12} y={11} r={4.5} /> : <Moon x={13} y={11} r={5.5} />
  let body
  if (code === 0) body = day ? <Sun x={16} y={16} r={6} /> : <Moon x={18} y={16} r={7} />
  else if (code <= 2) body = <>{small}<Cloud /></>
  else if (code === 3) body = <Cloud />
  else if (code === 45 || code === 48) body = <path stroke="#94A3B8" stroke-width="2" stroke-linecap="round" d="M6 12h20M4 17h24M7 22h18" />
  else if (code >= 95) body = <><Cloud up /><path d="M17 21l-4 6h3l-1.5 4 5-6.5h-3l1.5-3.5z" fill="#FACC15" /></>
  else if ([71, 73, 75, 77, 85, 86].includes(code)) {
    body = <><Cloud up />{[[11, 25], [16, 28], [21, 25]].map(([x, y]) => <circle cx={x} cy={y} r="1.3" fill="#F1F5F9" />)}</>
  } else {
    body = <>{code >= 80 && small}<Cloud up /><path stroke="#60A5FA" stroke-width="1.7" stroke-linecap="round" d="M11 24l-1 3.5M16 24l-1 3.5M21 24l-1 3.5" /></>
  }
  return <svg width="34" height="34" viewBox="0 0 32 32" aria-hidden="true">{body}</svg>
}

const weatherTick = (now: Now) => Math.floor(now.ms / 1_800_000)
const Credit = () => <Note>Data o počasí: <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo.com</a></Note>

export function ThreeHourCard({ now }: { now: Now }) {
  const { days, error } = useWeather(weatherTick(now))
  const hours = Array.from({ length: 8 }, (_, i) => i * 3)
  return (
    <Card title="Počasí" sub="Předpověď po 3 hodinách na dnes a zítra · Kravaře" icon="cloud" tone="solar" top={C.solar}>
      {!days ? (error ? <Info>Počasí se nepodařilo načíst: {error}</Info> : <Skeleton h={260} />) : (
        <div class="scroll"><div class="w3">
          <div class="heads"><span />{hours.map(h => <span>{pad(h)}–{pad(h + 3)}</span>)}</div>
          {days.filter(x => x.d === now.d || x.d === addDays(now.d, 1)).map(x => {
            const today = x.d === now.d
            return (
              <div class={today ? 'day today' : 'day'}>
                <div class="name"><b>{today ? 'Dnes' : 'Zítra'}</b><span>{dm(x.d)}</span></div>
                {hours.map(h => {
                  const b = x.blocks.get(h)
                  const cls = !today ? '' : h + 3 <= now.h ? ' past' : h <= now.h ? ' cur' : ''
                  return (
                    <div class={`cell${cls}`}>
                      {b ? <><WeatherIcon code={b.code} day={b.day} /><b>{num(Math.round(b.temp) || 0)}°</b><span>{b.rain} %</span></>
                        : <><b>—°</b><span>— %</span></>}
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div></div>
      )}
      <Note>Teplota = průměr bloku, % = nejvyšší pravděpodobnost srážek v bloku.</Note><Credit />
    </Card>
  )
}

const TYPE: Record<WeatherDay['type'], { code: number; text: string; tone: Tone }> = {
  sunny: { code: 0, text: '↓ levnější', tone: 'battery' }, windy: { code: 3, text: '↓ levnější', tone: 'battery' },
  cloudy: { code: 3, text: '↑ dražší', tone: 'grid' }, mixed: { code: 2, text: '~ běžné', tone: 'solar' },
}

function WeekWeather({ days }: { days: WeatherDay[] }) {
  const charts = useMemo(() => {
    const names = days.map(x => `${WEEKDAYS[weekday(x.d)]} ${dm(x.d)}`)
    const one = (label: string, unit: string, color: string, digits: number, get: (x: WeatherDay) => number) => {
      const values = days.map(get)
      return {
        n: days.length, kind: 'line' as const, height: 190, unit, label, format: (v: number) => num(v, v % 1 ? 1 : 0),
        ticks: names.map((name, i) => ({ i, label: name })), series: [{ values, color, area: true, points: true }],
        tip: (i: number) => <Tip title={names[i]} rows={[[label, `${num(values[i], digits)} ${unit}`, color]]} />,
      }
    }
    return [one('Teplota', '°C', C.solar, 1, x => x.temp), one('Oblačnost', '%', C.accentInk, 0, x => x.cloud),
      one('Vítr', 'm/s', C.battery, 1, x => x.wind)]
  }, [days])
  return (
    <>
      <div class="w7">
        {days.map(x => (
          <div><small>{WEEKDAYS[weekday(x.d)]} {dm(x.d)}</small>
            {x.type === 'windy' ? <Icon name="wind" color={C.accentInk} size={34} /> : <WeatherIcon code={TYPE[x.type].code} day />}
            <b>{num(Math.round(x.temp) || 0)} °C</b><Pill tone={TYPE[x.type].tone}>{TYPE[x.type].text}</Pill></div>
        ))}
      </div>
      <Row three>{charts.map(c => <div><Note>{c.label} ({c.unit})</Note><Chart {...c} /></div>)}</Row>
    </>
  )
}

export function WeatherPage({ now, days }: PageProps) {
  const weather = useWeather(weatherTick(now))
  const evaluation = useFile('evaluation')
  const forecast = useFile('forecast').data
  const c = evaluation.data?.correlation
  return (
    <>
      <ThreeHourCard now={now} />
      <Card title="Předpověď na 7 dní" sub="Kravaře · průměr dne a odhad vlivu na ceny" icon="cloud_sun">
        {weather.days ? <WeekWeather days={weather.days} /> : weather.error ? <Info>{weather.error}</Info> : <Skeleton />}
      </Card>
      <Card title="Korelace počasí a cen elektřiny" sub="Posledních 30 dní" icon="activity" tone="home">
        {c ? (
          <>
            <Metrics>
              <Metric label="Teplota" value={num(c.temperature_correlation, 2, true)} note="+ = tepleji → dráž" />
              <Metric label="Oblačnost" value={num(c.cloud_cover_correlation, 2, true)} note="+ = víc mraků → dráž" />
              <Metric label="Sluneční záření" value={num(c.solar_radiation_correlation, 2, true)} note="− = víc slunce → levněji" />
              <Metric label="Rychlost větru" value={num(c.wind_speed_correlation, 2, true)} note="− = víc větru → levněji" />
            </Metrics>
            <Status kicker="Nejsilnější faktor" value={c.strongest_factor} note={`R² = ${num(c.r_squared, 3)}`} tone="home" />
            <Details title="Interpretace korelací">
              <Table heads={['Faktor', 'Obvyklý vztah', 'Důvod']} rows={[
                ['Sluneční záření', 'záporný', 'víc slunce = víc solárů = nižší ceny'],
                ['Rychlost větru', 'záporný', 'víc větru = víc větrné energie'],
                ['Oblačnost', 'kladný', 'zataženo = méně solárů = vyšší ceny'],
                ['Teplota', 'smíšený', 'extrémy = vyšší spotřeba = vyšší ceny'],
              ]} />
            </Details>
          </>
        ) : evaluation.data || evaluation.error ? <Info>Korelace teď nejsou k dispozici.</Info> : <Skeleton h={160} />}
      </Card>
      <Card title="Predikce cen s počasím" sub="Model z posledních 30 dní + předpověď počasí" icon="sparkles" tone="home">
        {forecast ? <><WeekReadout week={weekDays(now.d, days, forecast)} /><Note>Kč/MWh bez DPH. Graf a přesnost modelu jsou na stránce Predikce.</Note></>
          : <Skeleton h={260} />}
      </Card>
    </>
  )
}
