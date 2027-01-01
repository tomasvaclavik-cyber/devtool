import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Chart, Tip } from '../chart'
import { useFile, type Evaluation, type Forecast } from '../data'
import { currentIndex, intervalText, isLow, mean, sellKwh, slotsOf, totalKwh, type Day } from '../prices'
import { C } from '../theme'
import { addDays, dm, pad, weekday, WEEKDAYS, type Now } from '../time'
import {
  Card, Details, Info, kwh, Legend, Metric, Metrics, mwh, Note, num, Pill, Readout, Row, Skeleton, Table,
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
const DAY_SLOTS = 8 // nejlevnější 2 hodiny

/** Vybraná čtvrthodina: den a pořadí v něm. */
export interface Pick { d: string; i: number }

/** Posun výběru o `by` čtvrthodin; přes půlnoc přejde do sousedního dne, na krajích týdne se zastaví. */
export function moveSlot(week: WeekDay[], at: Pick, by: number): Pick {
  let k = week.findIndex(w => w.d === at.d)
  let i = at.i + by
  while (i < 0 && k > 0) i += week[--k].values.length
  while (i >= week[k].values.length && k < week.length - 1) i -= week[k++].values.length
  return { d: week[k].d, i: Math.min(Math.max(i, 0), week[k].values.length - 1) }
}

/** Kolikátá nejlevnější je čtvrthodina ve svém dni. */
export const cheapRank = (values: number[], i: number) => values.filter(v => v < values[i]).length + 1

export function WeekReadout({ week, active, onPick }: {
  week: WeekDay[]; active?: string; onPick?: (d: string) => void
}) {
  return (
    <Readout heads={['Průměr dne', 'Nejlevnější 2 h']} rows={week.map(w => {
      const best = cheapestWindow(w.values)
      return {
        color: w.real ? C.solar : C.home, label: dayName(w.d), note: w.real ? 'OTE' : 'predikce',
        a: num(mean(w.values)), b: w.labels[best.start], bNote: num(best.avg),
        active: w.d === active, onClick: onPick && (() => onPick(w.d)),
      }
    })} />
  )
}

type Model = Evaluation['model']
/** Rozsah, do kterého v backtestu padlo 80 % skutečných cen. */
function rangeOf(w: WeekDay, v: number, model?: Model): [number, number] | null {
  const q = w.real ? undefined : model?.quantiles.find(x => x[0] === w.h) ?? model?.quantiles.at(-1)
  return q ? [v + q[1], v + q[2]] : null
}

/** Graf jednoho dne nebo celého týdne; `shown` musí mít stálou identitu, jinak se graf kreslí znovu. */
function ForecastChart({ shown, now, days, model, selected, onSelect }: {
  shown: WeekDay[]; now: Now; days: Map<string, Day>; model?: Model; selected: number; onSelect: (i: number) => void
}) {
  const nowAt = useMemo(() => {
    const today = days.get(now.d)
    return today && shown[0]?.d === now.d ? currentIndex(today, now) : undefined
  }, [shown, now, days])
  const props = useMemo(() => {
    const single = shown.length === 1
    const flat = shown.flatMap(w => w.values.map((v, i) => ({ w, v, label: w.labels[i], range: rangeOf(w, v, model) })))
    let at = 0
    const marks = shown.map(w => { const i = at; at += w.values.length; return { i, label: dayName(w.d) } })
    const best = single ? cheapestWindow(shown[0].values, DAY_SLOTS).start : 0
    return {
      n: flat.length, kind: 'step' as const, edgeTicks: true, height: 360, unit: 'Kč/MWh',
      label: single ? `Ceny ${dayName(shown[0].d)}` : 'Predikce na 7 dní', format: (x: number) => num(x),
      ticks: single ? flat.flatMap((f, i) => (+f.label.slice(0, 2) % 3 === 0 && f.label.slice(2) === ':00' ? [{ i, label: f.label }] : [])) : [],
      days: marks,
      shade: single ? flat.map((_, i) => i >= best && i < best + DAY_SLOTS) : undefined,
      band: flat.some(f => f.range) ? {
        lo: flat.map(f => f.range?.[0] ?? null), hi: flat.map(f => f.range?.[1] ?? null), color: C.home,
      } : undefined,
      series: [
        { values: flat.map(f => (f.w.real ? f.v : null)), color: C.solar },
        { values: flat.map(f => (f.w.real ? null : f.v)), color: C.home, dash: single ? undefined : '5 3' },
      ],
      tip: (i: number) => (
        <Tip title={`${dayName(flat[i].w.d)} ${flat[i].label}`} rows={[
          [flat[i].w.real ? 'OTE' : 'Predikce', mwh(flat[i].v), flat[i].w.real ? C.solar : C.home],
          ...(flat[i].range ? [['Rozsah 80 %', `${num(flat[i].range[0])} až ${num(flat[i].range[1])}`] as [string, string]] : []),
        ]} />
      ),
    }
  }, [shown, model])
  return <Chart {...props} now={nowAt} selected={selected} onSelect={onSelect} />
}

function DayNav({ week, view, onView }: { week: WeekDay[]; view: string | null; onView: (d: string | null) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const options = [null, ...week.map(w => w.d)]
  const at = options.indexOf(view)
  // Na mobilu se pás dnů posouvá; vybraný den drž uprostřed (bez posunu stránky)
  useLayoutEffect(() => {
    const el = box.current!
    const on = el.querySelector<HTMLElement>('[aria-pressed=true]')
    if (on) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2
  }, [view])
  return (
    <div class="daynav">
      <button type="button" aria-label="Předchozí den" disabled={at <= 0} onClick={() => onView(options[at - 1])}>‹</button>
      <div class="tabs" role="group" aria-label="Zobrazené dny" ref={box}>
        <button type="button" aria-pressed={view === null} onClick={() => onView(null)}>7 dní</button>
        {week.map(w => (
          <button type="button" aria-pressed={w.d === view} onClick={() => onView(w.d)}>
            <i style={{ background: w.real ? C.solar : C.home }} />{dayName(w.d)}
          </button>
        ))}
      </div>
      <button type="button" aria-label="Další den" disabled={at >= options.length - 1} onClick={() => onView(options[at + 1])}>›</button>
    </div>
  )
}

function DayTable({ day, model }: { day: WeekDay; model?: Model }) {
  return useMemo(() => (
    <Details title={`Všechny 15minutové intervaly · ${dayName(day.d)}`}>
      <Table heads={['Interval', 'Spot Kč/MWh', ...(day.real ? [] : ['Rozsah 80 %']), 'Nákup Kč/kWh', 'Prodej Kč/kWh']}
        rows={day.values.map((v, i) => {
          const hour = +day.labels[i].slice(0, 2)
          const range = rangeOf(day, v, model)
          return [intervalText({ hour, label: day.labels[i] }), num(v),
            ...(day.real ? [] : [range ? `${num(range[0])} až ${num(range[1])}` : '—']),
            num(totalKwh(v / 1000, isLow(hour)), 2), num(sellKwh(v / 1000), 2)]
        })} />
    </Details>
  ), [day, model])
}

/** Listování predikcí: pás dnů, graf a posun po 15 minutách. */
function Explorer({ week, now, days, model }: {
  week: WeekDay[]; now: Now; days: Map<string, Day>; model?: Model
}) {
  const [view, setView] = useState<string | null>(null) // null = celý týden
  const [picked, setPicked] = useState<Pick | null>(null) // null = drží se aktuální čtvrthodiny
  const open = week.find(w => w.d === view)
  const shown = useMemo(() => (open ? [open] : week), [open, week])
  const today = days.get(now.d)
  const at: Pick = picked && week.some(w => w.d === picked.d && picked.i < w.values.length) ? picked
    : { d: week[0].d, i: today && week[0].d === now.d ? Math.max(0, currentIndex(today, now)) : 0 }
  const day = week.find(w => w.d === at.d)!
  const before = open ? 0 : week.slice(0, week.indexOf(day)).reduce((n, w) => n + w.values.length, 0)
  const size = shown.reduce((n, w) => n + w.values.length, 0)

  const go = (to: Pick) => { setPicked(to); if (open) setView(to.d) }
  const select = useCallback((i: number) => setPicked(moveSlot(shown, { d: shown[0].d, i: 0 }, i)), [shown])
  const show = (d: string | null) => {
    setView(d)
    const w = week.find(x => x.d === d)
    if (w) setPicked({ d: w.d, i: Math.min(at.i, w.values.length - 1) }) // stejná hodina v jiném dni
  }

  const value = day.values[at.i]
  const hour = +day.labels[at.i].slice(0, 2)
  const interval = intervalText({ hour, label: day.labels[at.i] })
  const range = rangeOf(day, value, model)
  const first = at.d === week[0].d && at.i === 0
  const last = day === week.at(-1) && at.i === day.values.length - 1
  return (
    <>
      <DayNav week={week} view={open ? open.d : null} onView={show} />
      <Legend items={[
        ...(shown.some(w => w.real) ? [['Ceny OTE', C.solar] as [string, string]] : []),
        ...(shown.some(w => !w.real) ? [['Predikce', C.home] as [string, string]] : []),
        ...(open ? [['nejlevnější 2 h', `${C.accent}66`, true] as [string, string, boolean]] : []),
      ]} />
      <ForecastChart shown={shown} now={now} days={days} model={model} selected={before + at.i} onSelect={select} />
      <div class="scrub">
        <button type="button" aria-label="O 15 minut zpět" disabled={first} onClick={() => go(moveSlot(week, at, -1))}>‹</button>
        <div>
          <div><b aria-live="polite">{dayName(day.d)} {interval}</b>
            {picked && <button type="button" onClick={() => { setPicked(null); if (open) setView(week[0].d) }}>Teď</button>}</div>
          <input type="range" min={0} max={size - 1} value={before + at.i} aria-label="Čtvrthodina"
            aria-valuetext={`${dayName(day.d)} ${interval}, ${mwh(value)}`}
            onInput={e => select(+e.currentTarget.value)} />
        </div>
        <button type="button" aria-label="O 15 minut dál" disabled={last} onClick={() => go(moveSlot(week, at, 1))}>›</button>
      </div>
      <Metrics>
        <Metric label={day.real ? 'Spot OTE' : 'Predikce spotu'} value={mwh(value)}
          note={day.real ? 'zveřejněná cena bez DPH' : range ? `80 %: ${num(range[0])} až ${num(range[1])}` : 'bez DPH'} />
        <Metric label="Můj nákup" value={kwh(totalKwh(value / 1000, isLow(hour)))} note={`${isLow(hour) ? 'NT' : 'VT'} · s DPH a distribucí`} />
        <Metric label="Můj prodej" value={kwh(sellKwh(value / 1000))} note="výkup do sítě" />
        <Metric label="Pořadí ve dni" value={`${cheapRank(day.values, at.i)}. z ${day.values.length}`} note="1. = nejlevnější" />
      </Metrics>
      <WeekReadout week={week} active={open?.d} onPick={show} />
      {open && <DayTable day={open} model={model} />}
    </>
  )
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
            {week.length > 0 && <Explorer week={week} now={now} days={days} model={model} />}
            <Note>Den vyber nahoře nebo v tabulce, čtvrthodinu klepnutím či tažením v grafu, posuvníkem nebo šipkami. Ceny v grafu
              jsou v Kč/MWh bez DPH. Žlutá = zveřejněné ceny OTE, fialová = predikce; fialové pásmo = rozsah, do kterého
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
