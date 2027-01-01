import { useMemo } from 'preact/hooks'
import { Chart, Tip } from '../chart'
import { useFile, type Evaluation, type Forecast } from '../data'
import { currentIndex, mean, slotsOf, type Day } from '../prices'
import { C } from '../theme'
import { addDays, dm, pad, weekday, WEEKDAYS, type Now } from '../time'
import {
  Card, Details, Info, Legend, Metric, Metrics, mwh, Note, num, Pill, Readout, Row, Skeleton,
} from '../ui'
import { DayCard, type PageProps } from './prices'

export interface WeekDay { d: string; real: boolean; h: number; values: number[]; labels: string[] }

/** Dnes + 6 dní: kde už OTE ceny zveřejnilo, platí skutečnost, jinak predikce. */
export function weekDays(today: string, days: Map<string, Day>, forecast?: Forecast): WeekDay[] {
  const out: WeekDay[] = []
  for (let k = 0; k < 7; k++) {
    const d = addDays(today, k)
    const actual = days.get(d)
    const predicted = forecast?.days.find(x => x.d === d)
    if (actual) {
      const slots = slotsOf(actual)
      out.push({ d, real: true, h: 0, values: slots.map(s => s.czk), labels: slots.map(s => s.label) })
    } else if (predicted) {
      out.push({
        d, real: false, h: predicted.h, values: predicted.p,
        labels: predicted.p.map((_, i) => `${pad(Math.floor(i / 4))}:${pad(i % 4 * 15)}`),
      })
    }
  }
  return out
}

/** Začátek nejlevnějšího dvouhodinového okna a jeho průměr. */
export function cheapestWindow(values: number[], size = 8): { start: number; avg: number } {
  let best = { start: 0, avg: Infinity }
  for (let i = 0; i + size <= values.length; i++) {
    const avg = mean(values.slice(i, i + size))
    if (avg < best.avg) best = { start: i, avg }
  }
  return best
}

const dayName = (d: string) => `${WEEKDAYS[weekday(d)]} ${dm(d)}`

export function WeekReadout({ week }: { week: WeekDay[] }) {
  return (
    <Readout heads={['Průměr dne', 'Nejlevnější 2 h']} rows={week.map(w => {
      const best = cheapestWindow(w.values)
      return {
        color: w.real ? C.solar : C.home, label: dayName(w.d), note: w.real ? 'OTE' : 'predikce',
        a: num(mean(w.values)), b: w.labels[best.start], bNote: num(best.avg),
      }
    })} />
  )
}

function WeekChart({ week, now, days, model }: {
  week: WeekDay[]; now: Now; days: Map<string, Day>; model?: Evaluation['model']
}) {
  const props = useMemo(() => {
    const flat = week.flatMap(w => w.values.map((v, i) => ({ w, v, label: w.labels[i] })))
    let at = 0
    const marks = week.map(w => { const i = at; at += w.values.length; return { i, label: dayName(w.d) } })
    const q = (h: number) => model?.quantiles.find(x => x[0] === h) ?? model?.quantiles.at(-1)
    const band = !model ? undefined : {
      lo: flat.map(f => (f.w.real ? null : f.v + q(f.w.h)![1])),
      hi: flat.map(f => (f.w.real ? null : f.v + q(f.w.h)![2])), color: C.home,
    }
    const today = days.get(now.d)
    return {
      n: flat.length, kind: 'step' as const, edgeTicks: true, height: 360, unit: 'Kč/MWh',
      label: 'Predikce na 7 dní', format: (x: number) => num(x), ticks: [], days: marks, band,
      now: today && week[0]?.d === now.d ? currentIndex(today, now) : undefined,
      series: [
        { values: flat.map(f => (f.w.real ? f.v : null)), color: C.solar },
        { values: flat.map(f => (f.w.real ? null : f.v)), color: C.home, dash: '5 3' },
      ],
      tip: (i: number) => (
        <Tip title={`${dayName(flat[i].w.d)} ${flat[i].label}`} rows={[
          [flat[i].w.real ? 'OTE' : 'Predikce', mwh(flat[i].v), flat[i].w.real ? C.solar : C.home],
          ...(band?.lo[i] != null ? [['Rozsah 80 %', `${num(band.lo[i])} až ${num(band.hi[i])}`] as [string, string]] : []),
        ]} />
      ),
    }
  }, [week, now, days, model])
  return <Chart {...props} />
}

function Accuracy({ model }: { model: NonNullable<Evaluation['model']> }) {
  const { horizon, run } = useMemo(() => {
    const names = model.horizon.map(([h]) => `${h} ${h === 1 ? 'den' : h < 5 ? 'dny' : 'dní'}`)
    const { start, actual, predicted } = model.lastRun
    const days = Math.round(actual.length / 96)
    return {
      horizon: {
        n: names.length, kind: 'line' as const, height: 240, unit: 'Kč/MWh', label: 'Chyba podle horizontu',
        format: (x: number) => num(x), ticks: names.map((label, i) => ({ i, label })),
        series: [
          { values: model.horizon.map(x => x[2]), color: C.gray, points: true },
          { values: model.horizon.map(x => x[1]), color: C.home, points: true },
        ],
        tip: (i: number) => <Tip title={names[i]} rows={[
          ['Model', mwh(model.horizon[i][1]), C.home], ['Průměr 30 dní', mwh(model.horizon[i][2]), C.gray]]} />,
      },
      run: {
        n: actual.length, kind: 'step' as const, edgeTicks: true, height: 240, unit: 'Kč/MWh', label: 'Poslední backtest',
        format: (x: number) => num(x),
        ticks: Array.from({ length: days }, (_, k) => ({ i: k * 96, label: dm(addDays(start, k)) })),
        series: [
          { values: actual, color: C.solar, glow: false, width: 1.8 },
          { values: predicted, color: C.home, dash: '5 3', glow: false, width: 1.8 },
        ],
        tip: (i: number) => <Tip title={`${dm(addDays(start, Math.floor(i / 96)))} ${pad(Math.floor(i % 96 / 4))}:${pad(i % 4 * 15)}`}
          rows={[['Skutečnost', mwh(actual[i]), C.solar], ['Predikce', mwh(predicted[i]), C.home]]} />,
      },
    }
  }, [model])
  return (
    <>
      <Metrics>
        <Metric label="Chyba modelu (MAE)" value={mwh(model.mae)} note="průměrná chyba čtvrthodiny" />
        <Metric label="Průměr 30 dní (MAE)" value={mwh(model.baselineMae)} note="srovnávací odhad" />
        <Metric label="Zlepšení" value={`${num((1 - model.mae / model.baselineMae) * 100, 0, true)} %`} note="proti průměru" />
        <Metric label="Chyba denního průměru" value={mwh(model.dailyMae)}
          note={`bias ${num(model.bias, 0, true)}: model ${model.bias > 0 ? 'podstřeluje' : 'nadstřeluje'}`} />
      </Metrics>
      <Row>
        <div><Legend items={[['Model s počasím', C.home], ['Průměr 30 dní', C.gray]]} /><Chart {...horizon} /></div>
        <div><Legend items={[['Skutečnost', C.solar], [`Predikce z ${dm(addDays(model.lastRun.start, -1))}`, C.home]]} /><Chart {...run} /></div>
      </Row>
    </>
  )
}

export function ForecastPage({ now, days }: PageProps) {
  const forecast = useFile('forecast')
  const evaluation = useFile('evaluation')
  const week = useMemo(() => weekDays(now.d, days, forecast.data), [now.d, days.size, forecast.data])
  const model = evaluation.data?.model
  const known = week.filter(w => w.real).at(-1)?.d
  const predicted = week.filter(w => !w.real).length
  const made = forecast.data?.generated
  const stale = made && now.ms - Date.parse(made) > 36 * 3_600_000
  const tomorrow = days.get(addDays(now.d, 1))
  return (
    <>
      <Card title="Predikce na 7 dní" sub="Dnes + 6 dní · skutečnost OTE, dál model s počasím" icon="sparkles" tone="home">
        {!forecast.data ? (forecast.error ? <Info tone="grid">Predikci se nepodařilo načíst: {forecast.error}</Info> : <Skeleton h={420} />) : (
          <>
            <div class="chips">
              {known && <Pill tone="solar">OTE známé do {dayName(known)}</Pill>}
              <Pill tone="home">predikce {predicted} {predicted === 1 ? 'den' : predicted < 5 && predicted ? 'dny' : 'dní'}</Pill>
              {model && <Pill>průměrná chyba ± {mwh(model.mae)}</Pill>}
              {known && forecast.data.lastKnown < known && <Pill tone="readout">počítáno bez cen na {dm(known)}, přepočet se připravuje</Pill>}
              {made && <Pill tone={stale ? 'grid' : 'muted'}>spočítáno {dm(made.slice(0, 10))} {made.slice(11, 16)}</Pill>}
            </div>
            <WeekChart week={week} now={now} days={days} model={model} />
            <WeekReadout week={week} />
            <Note>Ceny v Kč/MWh bez DPH. Žlutá = zveřejněné ceny OTE, fialová čárkovaná = predikce; fialové pásmo = rozsah, do kterého
              v backtestu padlo 80 % skutečných cen. „Nejlevnější 2 h“ = začátek nejlevnějšího dvouhodinového okna a jeho průměr.</Note>
          </>
        )}
      </Card>
      <Card title="Přesnost modelu" sub="Backtest: posledních 14 výchozích dnů, predikce na 1–6 dní, počasí z tehdejší předpovědi" icon="gauge">
        {model ? <Accuracy model={model} /> : evaluation.error || evaluation.data
          ? <Info>Vyhodnocení modelu teď není k dispozici.</Info> : <Skeleton />}
      </Card>
      <Details title="Jak model funguje">
        <ul>
          <li><b>Model:</b> gradient boosting (scikit-learn, ztráta MAE), trénuje se znovu při každém výpočtu z <b>posledních 30 dní</b> po 15 minutách; starší dny mají menší váhu (poločas 20 dní).</li>
          <li><b>Vstupy:</b> čtvrthodina dne, den v týdnu, český svátek a předpověď počasí zprůměrovaná přes 8 bodů v ČR a Německu – slunce, vítr ve 100 m (zvlášť sever Německa), teplota, oblačnost. Zdroj Open-Meteo.</li>
          <li><b>Cenová hladina:</b> model předpovídá odchylku od průměru posledních 14 dní, hladina se přepočte cenou plynu TTF (závěr nejméně 2 dny starý). Když se plyn stáhnout nepodaří, model jede bez něj.</li>
          <li><b>Vyhodnocení:</b> pro každý výchozí den se model natrénuje jen na tehdy známých datech a počasí se vezme z tehdejší předpovědi. Pásmo nejistoty = 10.–90. percentil chyb pro daný horizont.</li>
          <li><b>Kde běží:</b> několikrát denně v GitHub Action; web jen stahuje hotový výsledek.</li>
        </ul>
      </Details>
      {tomorrow ? <DayCard day={tomorrow} now={now} title="Zítřejší ceny (D+1)" />
        : <Info>Zítřejší ceny zatím nejsou zveřejněné (OTE je vydává kolem 13:00).</Info>}
    </>
  )
}
