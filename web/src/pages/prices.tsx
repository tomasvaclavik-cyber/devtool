import { useMemo, useState } from 'preact/hooks'
import { Chart, PRICE_STOPS, SELL_STOPS, Tip } from '../chart'
import { useFile, useMonth } from '../data'
import {
  argMax, argMin, buyOf, currentIndex, DISTRIBUTION_NT, DISTRIBUTION_VT, ELECTREE_FEE, ENERGY_TAX,
  intervalText, isLow, levelIndex, LEVELS, mean, nextTariffChange, priceLevel, quantile, sellOf,
  SELL_FEE, slotName, slotsOf, SYSTEM_SERVICES, totalKwh, VAT, type Day, type Slot,
} from '../prices'
import { C, LEVEL_COLORS, type IconName, type Tone } from '../theme'
import { addDays, dm, dmy, weekday, WEEKDAYS, type Now } from '../time'
import {
  Card, Chip, Details, Icon, Info, kwh, Legend, Metric, Metrics, mwh, Note, num, Pill, Readout, Row,
  Skeleton, Status, Table, Tabs,
} from '../ui'
import { ThreeHourCard } from './weather'

export interface PageProps { now: Now; days: Map<string, Day>; today?: Day }

interface View { slots: Slot[]; now: number; current?: Slot; hasTomorrow: boolean; todayCount: number }

/** Čtvrthodiny dneška (a zítřka, když už je zveřejněný) + která právě běží. */
function useTwoDays({ now, days, today }: PageProps): View | null {
  const tomorrow = days.get(addDays(now.d, 1))
  return useMemo(() => {
    if (!today) return null
    const slots = [...slotsOf(today), ...(tomorrow ? slotsOf(tomorrow) : [])]
    const at = currentIndex(today, now)
    return { slots, now: at, current: slots[at], hasTomorrow: Boolean(tomorrow), todayCount: today.e.length }
  }, [today, tomorrow, now])
}

const hourTicks = (slots: Slot[], every: number) =>
  slots.flatMap((s, i) => (s.label.endsWith(':00') && s.hour % every === 0 ? [{ i, label: s.label }] : []))
const dayMarks = (slots: Slot[], today: string) =>
  slots.flatMap((s, i) => (s.i === 0
    ? [{ i, label: s.d === today ? 'dnes' : s.d === addDays(today, 1) ? 'zítra' : dm(s.d) }] : []))

function timeAxis(v: View, today: string) {
  return {
    n: v.slots.length, kind: 'step' as const, edgeTicks: true, now: v.now,
    ticks: hourTicks(v.slots, v.hasTomorrow ? 6 : 3),
    days: v.hasTomorrow ? dayMarks(v.slots, today) : undefined,
  }
}
const period = (v: View) => <Pill>{v.hasTomorrow ? 'Dnes a zítra' : 'Dnes'}</Pill>

function SpotChart({ v, today }: { v: View; today: string }) {
  const props = useMemo(() => {
    const spot = v.slots.map(s => s.czk / 1000)
    return {
      ...timeAxis(v, today), height: 280, unit: 'Kč/kWh', label: 'Spotová cena',
      format: (x: number) => num(x, 1),
      series: [{ values: spot, color: C.readout, stops: PRICE_STOPS, area: true }],
      tip: (i: number) => <Tip title={slotName(v.slots[i])} rows={[['Spot bez DPH', kwh(spot[i]), C.readout]]} />,
    }
  }, [v, today])
  return <Chart {...props} />
}

function BuySellChart({ v, today, height }: { v: View; today: string; height: number }) {
  const props = useMemo(() => {
    const buy = v.slots.map(buyOf)
    const sell = v.slots.map(sellOf)
    const low = v.slots.map(s => isLow(s.hour))
    return {
      ...timeAxis(v, today), height, unit: 'Kč/kWh', label: 'Nákup a prodej', shade: low,
      format: (x: number) => num(x, 1),
      series: [{ values: buy, color: C.readout }, { values: sell, color: C.battery }],
      tip: (i: number) => (
        <Tip title={`${slotName(v.slots[i])} · ${low[i] ? 'NT' : 'VT'}`} rows={[
          ['Nákup', kwh(buy[i]), C.readout], ['Prodej', kwh(sell[i]), C.battery],
        ]} />
      ),
    }
  }, [v, today, height])
  return (
    <>
      <Legend items={[['Nákup', C.readout], ['Prodej', C.battery], ['nízký tarif (NT)', '#3b82f666', true]]} />
      <Chart {...props} />
    </>
  )
}

const sellColor = (sell: number, all: number[]) =>
  sell < 0 ? C.grid : sell >= quantile(all, 0.7) ? C.battery : sell >= quantile(all, 0.3) ? C.solar : C.readout
const sellNote = (spot: number) => spot < SELL_FEE
  ? 'teď se prodávat nevyplatí – za dodávku do sítě se platí'
  : `spot ${num(spot, 2)} − poplatek ${num(SELL_FEE, 3)} Kč/kWh`
const Big = ({ value, color }: { value: number; color: string }) =>
  <strong style={{ background: color, boxShadow: `0 0 30px ${color}55` }}>{kwh(value)}</strong>

// ─── Přehled ─────────────────────────────────────────────────────────────────

function PriceFlow({ slot }: { slot: Slot }) {
  const low = isLow(slot.hour)
  const spot = slot.czk / 1000
  const energy = spot * VAT
  const distribution = low ? DISTRIBUTION_NT : DISTRIBUTION_VT
  const tariff = low ? C.battery : C.grid
  const node = (area: string, color: string, icon: IconName, value: number, label: string, sub: string) => (
    <div class="node" style={{ gridArea: area, '--c': color }}>
      <Icon name={icon} color={color} size={22} /><b>{num(value, 2)}</b><small>Kč/kWh</small>
      <span>{label}</span><small class="sub2">{sub}</small>
    </div>
  )
  const pipe = (area: string, cls: string, color: string, delay: number) => (
    <div class={`pipe ${cls}`} style={{ gridArea: area, '--c': color }}><i style={{ animationDelay: `${delay}s` }} /></div>
  )
  return (
    <div class="flow">
      {node('1/3', C.solar, 'zap', energy, 'Spot s DPH', `${num(spot, 2)} bez DPH`)}
      {pipe('2/3', 'v down', C.solar, 0)}
      {node('3/1', tariff, 'clock', distribution, `Distribuce ${low ? 'NT' : 'VT'}`, `do ${nextTariffChange(slot.hour)}`)}
      {pipe('3/2', 'hz right', tariff, 0.4)}
      <div class="hub">
        <Icon name="home" color={C.accentInk} size={22} /><b>{num(totalKwh(spot, low), 2)}</b>
        <span>Kč/kWh teď</span><em style={{ color: tariff }}>{low ? 'NÍZKÝ' : 'VYSOKÝ'} TARIF</em>
      </div>
      {pipe('3/4', 'hz left', C.home, 0.8)}
      {node('3/5', C.home, 'coins', ELECTREE_FEE + SYSTEM_SERVICES + ENERGY_TAX, 'Poplatky', 'vč. daně')}
      {pipe('4/3', 'v up', C.accentInk, 1.2)}
      {node('5/3', C.accentInk, 'pole', energy + distribution, 'Energie + síť', 'bez poplatků')}
    </div>
  )
}

function SellCard({ v, today }: { v: View; today: string }) {
  const { props, sells } = useMemo(() => {
    const sells = v.slots.map(sellOf)
    return {
      sells,
      props: {
        ...timeAxis(v, today), height: 240, unit: 'Kč/kWh', label: 'Výkupní cena',
        format: (x: number) => num(x, 1),
        series: [{ values: sells, color: C.battery, stops: SELL_STOPS, area: true }],
        tip: (i: number) => (
          <Tip title={slotName(v.slots[i])} rows={[
            ['Výkup', kwh(sells[i]), C.battery], ['Spot bez DPH', kwh(v.slots[i].czk / 1000)],
          ]} />
        ),
      },
    }
  }, [v, today])
  const best = argMax(sells)
  const worst = argMin(sells)
  return (
    <Card title="Prodej" sub="Výkup do sítě · spot bez DPH − 499 Kč/MWh Electree" icon="sun" tone="battery" aside={period(v)}>
      {v.current && (
        <div class="big"><div><p>Teď prodávám za</p>
          <Big value={sellOf(v.current)} color={sellColor(sellOf(v.current), sells)} />
          <p>{sellNote(v.current.czk / 1000)}</p></div></div>
      )}
      <Metrics>
        <Metric label="Nejvíc" value={kwh(sells[best])} note={slotName(v.slots[best])} />
        <Metric label="Nejméně" value={kwh(sells[worst])} note={slotName(v.slots[worst])} />
        <Metric label="Záporný výkup" value={`${sells.filter(x => x < 0).length} × 15 min`} note="za dodávku do sítě se platí" />
      </Metrics>
      <Chart {...props} />
    </Card>
  )
}

export function Overview(p: PageProps) {
  const v = useTwoDays(p)
  if (!v) return <Info>Dnešní ceny nejsou k dispozici.</Info>
  const buys = v.slots.map(buyOf)
  const sells = v.slots.map(sellOf)
  const bestBuy = argMin(buys)
  const bestSell = argMax(sells)
  const todayBuys = buys.slice(0, v.todayCount)
  const tomorrowBuys = buys.slice(v.todayCount)
  const cheap = argMin(todayBuys)
  const dear = argMax(todayBuys)
  return (
    <>
      <Row>
        <Card title="Složení ceny teď" sub="Spot, distribuce a poplatky · Electree + ČEZ D25d" icon="activity">
          {v.current ? (
            <>
              <PriceFlow slot={v.current} />
              <div class="chips"><Chip icon="clock">Interval {intervalText(v.current)}</Chip>
                <Chip icon="zap">Spot {mwh(v.current.czk)}</Chip></div>
            </>
          ) : <Info>Aktuální cena není k dispozici.</Info>}
        </Card>
        <Card title="Průběh cen" sub="Moje nákupní a prodejní cena v Kč/kWh" icon="line" aside={period(v)}>
          <BuySellChart v={v} today={p.now.d} height={300} />
          <Readout heads={['Teď', 'Nejvýhodněji']} rows={[
            { color: C.readout, label: 'Nákup', note: 's DPH a distribucí', a: v.current ? `${num(buyOf(v.current), 2)} Kč` : '—',
              b: `${num(buys[bestBuy], 2)} Kč`, bNote: slotName(v.slots[bestBuy]) },
            { color: C.battery, label: 'Prodej', note: 'spot − poplatek', a: v.current ? `${num(sellOf(v.current), 2)} Kč` : '—',
              b: `${num(sells[bestSell], 2)} Kč`, bNote: slotName(v.slots[bestSell]) },
          ]} />
          {!v.hasTomorrow && <Note>Ceny na zítřek OTE zveřejňuje kolem 13:00, doplní se samy.</Note>}
        </Card>
      </Row>
      <SellCard v={v} today={p.now.d} />
      <ThreeHourCard now={p.now} />
      <Card title="Dnešní souhrn" sub="Nákupní cena s DPH a distribucí" icon="calendar" tone="solar">
        <Metrics>
          <Metric label="Průměr dnes" value={kwh(mean(todayBuys))} />
          <Metric label="Nejlevněji" value={kwh(todayBuys[cheap])} note={v.slots[cheap].label} />
          <Metric label="Nejdráž" value={kwh(todayBuys[dear])} note={v.slots[dear].label} />
          <Metric label="Průměr zítra" value={v.hasTomorrow ? kwh(mean(tomorrowBuys)) : '—'}
            note={v.hasTomorrow ? undefined : 'bude kolem 13:00'} />
        </Metrics>
      </Card>
    </>
  )
}

// ─── Aktuální ceny a historie ────────────────────────────────────────────────

export function DayCard({ day, now, title = 'Spotová cena' }: { day: Day; now: Now; title?: string }) {
  const { slots, values, at, props } = useMemo(() => {
    const slots = slotsOf(day)
    const values = slots.map(s => s.czk)
    const at = currentIndex(day, now)
    return {
      slots, values, at,
      props: {
        n: slots.length, kind: 'step' as const, edgeTicks: true, now: at, height: 340,
        ticks: hourTicks(slots, 3), unit: 'Kč/MWh', label: `Spotová cena ${dmy(day.d)}`,
        format: (x: number) => num(x),
        series: [{ values, color: C.readout, stops: PRICE_STOPS, area: true }],
        tip: (i: number) => (
          <Tip title={slots[i].label} rows={[
            ['Kč/MWh', num(values[i]), C.readout], ['EUR/MWh', num(slots[i].eur, 2)],
            ['Hladina', LEVELS[levelIndex(values[i], values)]],
          ]} />
        ),
      },
    }
  }, [day, now])
  const lo = argMin(values)
  const hi = argMax(values)
  return (
    <>
      <Card title={title} sub={`${WEEKDAYS[weekday(day.d)]} ${dmy(day.d)} · 15min intervaly OTE`} icon="zap" tone="solar"
        aside={<Pill>1 EUR = {num(day.r, 3)} Kč</Pill>}>
        <Metrics>
          {at >= 0 && <Metric label="Aktuální cena" value={mwh(values[at])} note={intervalText(slots[at])} />}
          <Metric label="Minimum" value={mwh(values[lo])} note={slots[lo].label} />
          <Metric label="Maximum" value={mwh(values[hi])} note={slots[hi].label} />
          <Metric label="Průměr" value={mwh(mean(values))} />
          <Metric label="Rozpětí" value={mwh(values[hi] - values[lo])} note="max − min za den" />
        </Metrics>
        <Chart {...props} />
        <Legend items={LEVELS.map((l, i) => [l, LEVEL_COLORS[i]])} />
      </Card>
      <Details title="Tabulka dat">
        <Table heads={['Čas', 'Kč/MWh', 'EUR/MWh']} rows={slots.map(s => [s.label, num(s.czk, 2), num(s.eur, 2)])} />
      </Details>
    </>
  )
}

export function PricesPage({ now, days }: PageProps) {
  const [d, setD] = useState(now.d)
  const stats = useFile('stats').data
  const month = useMonth(d.slice(0, 7))
  const day = days.get(d) ?? month.data?.days.find(x => x.d === d)
  const first = stats?.daily[0]?.[0] ?? now.d
  const last = days.has(addDays(now.d, 1)) ? addDays(now.d, 1) : now.d
  const recent = useMemo(() => {
    const rows = stats?.daily.filter(r => r[0] <= now.d).slice(-30)
    if (!rows?.length) return null
    return {
      n: rows.length, kind: 'line' as const, height: 280, unit: 'Kč/MWh', label: 'Denní průměry',
      format: (x: number) => num(x), ticks: rows.map((r, i) => ({ i, label: dm(r[0]) })),
      series: [{ values: rows.map(r => r[3]), color: C.accent, points: true }],
      band: { lo: rows.map(r => r[1]), hi: rows.map(r => r[2]), color: C.accent },
      tip: (i: number) => (
        <Tip title={`${WEEKDAYS[weekday(rows[i][0])]} ${dmy(rows[i][0])}`} rows={[
          ['Průměr', mwh(rows[i][3]), C.accent], ['Min', mwh(rows[i][1])], ['Max', mwh(rows[i][2])],
        ]} />
      ),
    }
  }, [stats, now.d])
  const pick = (x: string) => x >= first && x <= last && setD(x)
  return (
    <>
      <div class="picker">
        <Tabs label="Den" value={d} onChange={setD}
          options={[[now.d, 'Dnes'], ...(last > now.d ? [[last, 'Zítra'] as [string, string]] : [])]} />
        <button type="button" aria-label="Předchozí den" disabled={d <= first} onClick={() => pick(addDays(d, -1))}>←</button>
        <input type="date" aria-label="Datum" value={d} min={first} max={last} onChange={e => pick(e.currentTarget.value)} />
        <button type="button" aria-label="Další den" disabled={d >= last} onClick={() => pick(addDays(d, 1))}>→</button>
      </div>
      {day ? <DayCard day={day} now={now} />
        : month.data || month.error ? <Info>Pro {dmy(d)} nejsou v historii ceny.</Info> : <Skeleton h={480} />}
      {recent && (
        <Card title="Vývoj průměrných cen" sub="Posledních 30 dní, pásmo = min–max dne" icon="line"><Chart {...recent} /></Card>
      )}
    </>
  )
}

// ─── Moje cena ───────────────────────────────────────────────────────────────

const PRICE_LEVEL_TONES: Record<string, Tone> = { nízká: 'battery', normální: 'solar', vysoká: 'grid' }

function WeekComparison({ current, days }: { current: Slot; days: Map<string, Day> }) {
  const total = buyOf(current)
  const low = isLow(current.hour)
  const past = [1, 2].map(weeks => {
    const d = addDays(current.d, -7 * weeks)
    const day = days.get(d)
    const slot = day && slotsOf(day).find(s => s.label === current.label.slice(0, 5))
    return { weeks, d, total: slot ? totalKwh(slot.czk / 1000, low) : null }
  })
  const level = priceLevel(total, past.flatMap(x => (x.total == null ? [] : [x.total])))
  return (
    <Card title="Srovnání s minulými týdny" sub="Stejný den v týdnu a stejná čtvrthodina" icon="history" tone="home"
      aside={level && <Pill tone={PRICE_LEVEL_TONES[level]}>cena {level}</Pill>}>
      <Metrics>
        {past.map(x => {
          const diff = x.total == null ? 0 : total - x.total
          return (
            <Metric label={`Před ${x.weeks === 1 ? 'týdnem' : '2 týdny'} (${WEEKDAYS[weekday(x.d)].toLowerCase()} ${dm(x.d)} ${current.label})`}
              value={x.total == null ? '—' : kwh(x.total)} good={diff < 0}
              delta={x.total == null ? undefined : `${diff > 0 ? '↑' : '↓'} ${num(diff, 2, true)} Kč/kWh (${num(diff / x.total * 100, 0, true)} %)`}
              note={x.total == null ? 'v historii chybí data' : undefined} />
          )
        })}
      </Metrics>
      {level && <Status kicker="Vůči minulým týdnům" value={level} note={`teď ${kwh(total)}`} tone={PRICE_LEVEL_TONES[level]} />}
      <Note>Koncová cena s DPH a distribucí; šipka = o kolik je cena teď vyšší/nižší. Starší ceny jsou přepočtené dnešním
        ceníkem, rozdíl je tedy jen ve spotu. Vysoká/nízká = o víc než 15 % nad/pod průměrem obou týdnů.</Note>
    </Card>
  )
}

export function MyPrice(p: PageProps) {
  const v = useTwoDays(p)
  if (!v) return <Info>Dnešní ceny nejsou k dispozici.</Info>
  const buys = v.slots.map(buyOf)
  const sells = v.slots.map(sellOf)
  const [b0, b1, s1] = [argMin(buys), argMax(buys), argMax(sells)]
  const c = v.current
  const spot = c && c.czk / 1000
  const low = c ? isLow(c.hour) : false
  const spotAvg = (a: number, b?: number) => mean(v.slots.slice(a, b).map(s => s.czk / 1000))
  return (
    <>
      <Card title="Nákup a prodej" sub="Koncová nákupní cena s DPH a distribucí · výkup do sítě" icon="coins" tone="readout" aside={period(v)}>
        {c && (
          <div class="big">
            <div><p>Nákup teď <Pill tone={low ? 'battery' : 'grid'}>{low ? 'NT' : 'VT'}</Pill> s DPH a distribucí</p>
              <Big value={buyOf(c)} color={LEVEL_COLORS[levelIndex(buyOf(c), buys)]} />
              <p>Min {num(buys[b0], 2)} · Max {kwh(buys[b1])}</p></div>
            <div><p>Prodej teď · výkup do sítě</p>
              <Big value={sellOf(c)} color={sellColor(sellOf(c), sells)} /><p>{sellNote(c.czk / 1000)}</p></div>
          </div>
        )}
        <Metrics>
          <Metric label="Nejlevnější nákup" value={kwh(buys[b0])} note={slotName(v.slots[b0])} />
          <Metric label="Nejdražší nákup" value={kwh(buys[b1])} note={slotName(v.slots[b1])} />
          <Metric label="Nejlepší prodej" value={kwh(sells[s1])} note={slotName(v.slots[s1])} />
          <Metric label="Záporný výkup" value={`${sells.filter(x => x < 0).length} × 15 min`} note="za dodávku do sítě se platí" />
        </Metrics>
        <BuySellChart v={v} today={p.now.d} height={320} />
      </Card>
      <Card title="Přehled cen" sub={`Ceny platí pro interval ${c ? intervalText(c) : '—'}`} icon="gauge" tone="solar">
        <Metrics>
          <Metric label="Spot" value={kwh(spot)} note="bez DPH" />
          <Metric label="Nízký tarif" value={spot == null ? '—' : kwh(totalKwh(spot, true))} />
          <Metric label="Vysoký tarif" value={spot == null ? '—' : kwh(totalKwh(spot, false))} />
          <Metric label="Průměr spotu dnes" value={kwh(spotAvg(0, v.todayCount))} />
          <Metric label="Průměr spotu zítra" value={v.hasTomorrow ? kwh(spotAvg(v.todayCount)) : '—'}
            note={v.hasTomorrow ? undefined : 'bude kolem 13:00'} />
        </Metrics>
        {c && <Status kicker={`${intervalText(c)} platí`} value={low ? 'Nízký tarif' : 'Vysoký tarif'}
          note={`${kwh(buyOf(c))} · změna v ${nextTariffChange(c.hour)}`} tone={low ? 'battery' : 'grid'} />}
      </Card>
      {c && <WeekComparison current={c} days={p.days} />}
      <Card title="Spot" sub="Spotová cena bez DPH v Kč/kWh" icon="zap" tone="solar" aside={period(v)}>
        <SpotChart v={v} today={p.now.d} />
      </Card>
      <Details title="Jak se cena počítá">
        <p><b>Celkem = spot × 1,21 (DPH) + poplatek Electree + distribuce + systémové služby + daň z elektřiny</b></p>
        <Table heads={['Složka', 'Kč/kWh']} rows={[
          ['Poplatek Electree (odběr ze spotu)', num(ELECTREE_FEE, 4)],
          ['Distribuce VT (D25d, ČEZ 2026)', num(DISTRIBUTION_VT, 5)],
          ['Distribuce NT (D25d, ČEZ 2026)', num(DISTRIBUTION_NT, 5)],
          ['Systémové služby', num(SYSTEM_SERVICES, 5)], ['Daň z elektřiny', num(ENERGY_TAX, 5)],
        ]} />
        <Note>Nízký tarif: 00:00–06:00 a 19:00–21:00, jinak vysoký. Prodej = spot bez DPH − 499 Kč/MWh Electree, distribuce se u něj neplatí.</Note>
      </Details>
      <Details title="Tabulka dat">
        <Table heads={['Čas', 'Tarif', 'Spot', 'Nákup', 'Prodej']} rows={v.slots.map((s, i) =>
          [slotName(s), isLow(s.hour) ? 'NT' : 'VT', num(s.czk / 1000, 2), num(buys[i], 2), num(sells[i], 2)])} />
      </Details>
    </>
  )
}
