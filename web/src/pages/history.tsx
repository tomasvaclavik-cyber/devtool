import { useMemo, useState } from 'preact/hooks'
import { Chart, Tip } from '../chart'
import { useFile, type Stats } from '../data'
import { benchmark, currentIndex, intervalText, levelIndex, LEVELS, slotsOf } from '../prices'
import { C, LEVEL_COLORS, LEVEL_TONES, type Tone } from '../theme'
import { dm, dmy, MONTHS, pad, WEEKDAYS } from '../time'
import {
  Card, Details, Info, Legend, Metric, Metrics, mwh, Note, num, Pill, Ranks, Row, Skeleton, Status, Table, Tabs,
} from '../ui'
import type { PageProps } from './prices'

const HOURS = Array.from({ length: 24 }, (_, h) => h)
const hourTicks = HOURS.map(h => ({ i: h, label: String(h) }))

function useStats(): { stats?: Stats; fallback: preact.JSX.Element } {
  const { data, error } = useFile('stats')
  return {
    stats: data,
    fallback: error ? <Info tone="grid">Statistiky se nepodařilo načíst: {error}</Info> : <><Skeleton h={160} /><Skeleton h={400} /></>,
  }
}

// ─── Vývoj cen ───────────────────────────────────────────────────────────────

export function Trend() {
  const { stats, fallback } = useStats()
  const years = stats ? Object.keys(stats.monthly).map(Number).sort((a, b) => b - a) : []
  const [picked, setYear] = useState<number>()
  const year = picked ?? years[0]
  const view = useMemo(() => {
    const rows = stats?.monthly[year]
    if (!rows?.length) return null
    const before = stats!.monthly[year - 1] ?? []
    const avg = rows.reduce((s, m) => s + m.avg_price * m.intervals, 0) / rows.reduce((s, m) => s + m.intervals, 0)
    const at = (list: typeof rows, m: number) => list.find(x => x.month === m + 1)
    return {
      rows, before, avg,
      chart: {
        n: 12, kind: 'line' as const, height: 360, unit: 'Kč/MWh', label: `Měsíční průměry ${year}`,
        format: (x: number) => num(x), ticks: MONTHS.map((m, i) => ({ i, label: m.slice(0, 3) })),
        series: [
          { values: MONTHS.map((_, m) => at(before, m)?.avg_price ?? null), color: C.gray, dash: '5 4', points: true },
          { values: MONTHS.map((_, m) => at(rows, m)?.avg_price ?? null), color: C.accent, points: true, labels: (v: number) => num(v) },
        ],
        rule: { value: avg, color: C.readout },
        tip: (m: number) => {
          const [a, b] = [at(rows, m), at(before, m)]
          return <Tip title={MONTHS[m]} rows={[
            [String(year), a ? mwh(a.avg_price) : '—', C.accent], [String(year - 1), b ? mwh(b.avg_price) : '—', C.gray],
            ...(a && b ? [['Změna', `${num((a.avg_price / b.avg_price - 1) * 100, 1, true)} %`] as [string, string]] : []),
            ...(a ? [['Dnů s daty', String(a.days)] as [string, string]] : []),
          ]} />
        },
      },
    }
  }, [stats, year])
  if (!stats) return fallback
  if (!view) return <Info>V databázi nejsou žádná data.</Info>
  const { rows, before, avg } = view
  const cheap = rows.reduce((a, b) => (b.avg_price < a.avg_price ? b : a))
  const dear = rows.reduce((a, b) => (b.avg_price > a.avg_price ? b : a))
  return (
    <>
      <div><Tabs label="Rok" value={year} onChange={setYear} options={years.map(y => [y, String(y)])} /></div>
      <Card title={`Rok ${year}`} icon="calendar" tone="solar" sub={rows.length < 12
        ? `Data pokrývají ${MONTHS[rows[0].month - 1].toLowerCase()} – ${MONTHS[rows.at(-1)!.month - 1].toLowerCase()}; průměr je jen z těchto měsíců`
        : 'Celý rok'}>
        <Metrics>
          <Metric label="Průměr roku" value={mwh(avg)} note={`${num(avg / 1000, 2)} Kč/kWh bez DPH`} />
          <Metric label="Nejlevnější měsíc" value={MONTHS[cheap.month - 1]} note={mwh(cheap.avg_price)} />
          <Metric label="Nejdražší měsíc" value={MONTHS[dear.month - 1]} note={mwh(dear.avg_price)} />
          <Metric label="Dnů s daty" value={rows.reduce((s, m) => s + m.days, 0)} note={`${rows.length} z 12 měsíců`} />
          <Metric label="Záporné čtvrthodiny" value={num(rows.reduce((s, m) => s + m.negative_count, 0))} />
        </Metrics>
      </Card>
      <Card title="Průměrná cena podle měsíců" sub={`${year} vs ${year - 1}`} icon="line">
        <Legend items={[[String(year), C.accent], ...(before.length ? [[String(year - 1), C.gray] as [string, string]] : []), [`průměr ${year}`, C.readout]]} />
        <Chart {...view.chart} />
        {!before.length && <Note>Pro rok {year - 1} nejsou v databázi data, srovnání zatím není k dispozici.</Note>}
      </Card>
      <Details title="Tabulka po měsících">
        <Table heads={['Měsíc', 'Průměr Kč/MWh', 'Kč/kWh', 'Min', 'Max', 'Dnů', 'Záporné', String(year - 1), 'Změna']} rows={rows.map(m => {
          const b = before.find(x => x.month === m.month)
          return [MONTHS[m.month - 1], num(m.avg_price), num(m.avg_price / 1000, 2), num(m.min_price), num(m.max_price),
            String(m.days), String(m.negative_count), num(b?.avg_price), b ? `${num((m.avg_price / b.avg_price - 1) * 100, 1, true)} %` : '—']
        })} />
      </Details>
    </>
  )
}

// ─── Analýza ─────────────────────────────────────────────────────────────────

const mix = (a: string, b: string, t: number) => `color-mix(in srgb, ${b} ${Math.round(t * 100)}%, ${a})`
function heatColor(t: number): string {
  const pos = Math.min(0.9999, Math.max(0, t)) * (LEVEL_COLORS.length - 1)
  const i = Math.floor(pos)
  return mix(LEVEL_COLORS[i], LEVEL_COLORS[i + 1], pos - i)
}

function Heatmap({ cells }: { cells: Stats['heatmap'] }) {
  const values = cells.map(c => c[2])
  const [lo, hi] = [Math.min(...values), Math.max(...values)]
  const at = new Map(cells.map(([d, h, v]) => [`${d}${h}`, v]))
  return (
    <>
      <div class="scroll"><div class="heat">
        {WEEKDAYS.map(d => <><span>{d}</span>{HOURS.map(h => {
          const v = at.get(`${d}${h}`)
          return v == null ? <i /> : <i title={`${d} ${h}:00 – ${mwh(v)}`} style={{ background: heatColor((v - lo) / (hi - lo)) }} />
        })}</>)}
        <span />{HOURS.map(h => <span>{h}</span>)}
      </div></div>
      <Note>Zelená {mwh(lo)} → červená {mwh(hi)}.</Note>
    </>
  )
}

export function Analysis({ now, days, today }: PageProps) {
  const { stats: s, fallback } = useStats()
  const charts = useMemo(() => {
    if (!s) return null
    const ma = s.ma
    const weekly = ma.flatMap((r, i) => ((ma.length - 1 - i) % 7 === 0 ? [{ i, label: dm(r[0]) }] : []))
    return {
      hours: {
        n: 24, kind: 'line' as const, height: 250, unit: 'Kč/MWh', label: 'Průměr podle hodiny', format: (x: number) => num(x), ticks: hourTicks,
        series: [{ values: HOURS.map(h => s.patterns.find(p => p.hour === h)?.avg_price ?? null), color: C.accent, points: true }],
        band: { lo: HOURS.map(h => s.patterns.find(p => p.hour === h)?.min_price ?? null), hi: HOURS.map(h => s.patterns.find(p => p.hour === h)?.max_price ?? null), color: C.accent },
        tip: (h: number) => { const p = s.patterns.find(x => x.hour === h); return <Tip title={`${pad(h)}:00`} rows={p ? [['Průměr', mwh(p.avg_price), C.accent], ['Min', mwh(p.min_price)], ['Max', mwh(p.max_price)]] : []} /> },
      },
      negative: {
        n: 24, kind: 'line' as const, height: 190, unit: 'počet', label: 'Záporné ceny podle hodiny', format: (x: number) => num(x, x % 1 ? 1 : 0), ticks: hourTicks,
        series: [{ values: s.negative.hours, color: C.battery, area: true, points: true }],
        tip: (h: number) => <Tip title={`${pad(h)}:00`} rows={[['Výskytů', num(s.negative.hours[h]), C.battery]]} />,
      },
      histogram: {
        n: s.distribution.bins.length, kind: 'bar' as const, height: 230, unit: 'počet', label: 'Rozložení cen', format: (x: number) => num(x),
        ticks: s.distribution.bins.map((b, i) => ({ i, label: b })), series: [{ values: s.distribution.counts, color: C.home }],
        tip: (i: number) => <Tip title={`${s.distribution.bins[i]} Kč/MWh`} rows={[['Čtvrthodin', num(s.distribution.counts[i]), C.home]]} />,
      },
      averages: {
        n: ma.length, kind: 'line' as const, height: 280, unit: 'Kč/MWh', label: 'Klouzavé průměry', format: (x: number) => num(x), ticks: weekly,
        series: [
          { values: ma.map(r => r[1]), color: C.gray, width: 1.2, glow: false },
          { values: ma.map(r => r[2]), color: C.accent }, { values: ma.map(r => r[3]), color: C.solar },
        ],
        tip: (i: number) => <Tip title={dmy(ma[i][0])} rows={[['Denní průměr', mwh(ma[i][1]), C.gray], ['7denní', mwh(ma[i][2]), C.accent], ['30denní', mwh(ma[i][3]), C.solar]]} />,
      },
    }
  }, [s])
  if (!s || !charts) return fallback
  const at = today ? currentIndex(today, now) : -1
  const current = today && at >= 0 ? slotsOf(today)[at] : undefined
  const sample = [...days.values()].filter(d => d.d <= now.d).slice(-31).flatMap(d => d.e.map(e => e * d.r))
  const level = current && sample.length > 10 ? levelIndex(current.czk, sample) : -1
  const change = s.trend.change_percent
  return (
    <>
      <Row wide>
        <Card title="Cenová hladina" sub="Aktuální spot vůči posledním 30 dnům" icon="gauge" tone="solar">
          {current && level >= 0 ? <><Metric label="Aktuální cena" value={mwh(current.czk)} />
            <Status kicker="Hladina" value={LEVELS[level]} note={`interval ${intervalText(current)}`} tone={LEVEL_TONES[level]} /></>
            : <Info>Aktuální cena není k dispozici.</Info>}
        </Card>
        <Card title="Průměrné ceny podle hodiny" sub="Posledních 30 dní, pásmo = min–max" icon="activity"><Chart {...charts.hours} /></Card>
      </Row>
      <Row>
        {([['Nejlevnější hodiny', 'down', 'battery', s.best], ['Nejdražší hodiny', 'up', 'grid', s.worst]] as const).map(([title, icon, tone, list]) => (
          <Card title={title} sub="Průměr za 30 dní" icon={icon} tone={tone}>
            <Ranks tone={tone} items={list.map(([h, p]) => [`${pad(h)}:00`, mwh(p)])} /></Card>
        ))}
      </Row>
      {s.heatmap.length > 0 && <Card title="Hodina × den v týdnu" sub="Průměrná cena za 60 dní" icon="table" tone="readout"><Heatmap cells={s.heatmap} /></Card>}
      <Card title="Negativní ceny" sub="Hodiny se zápornou cenou" icon="down" tone="battery">
        <Metrics>
          <Metric label="Negativní hodiny (30 dní)" value={s.negative.count30} />
          <Metric label="Negativní hodiny (7 dní)" value={s.negative.count7} />
          <Metric label="Nejnižší cena" value={s.negative.min30 == null ? '—' : mwh(s.negative.min30)} />
        </Metrics>
        {s.negative.risky.length > 0 && <Status kicker="Zítra" value="Riziko negativních cen" note={`kolem ${s.negative.risky.map(h => `${h}:00`).join(', ')}`} />}
        {s.negative.count30 > 0 && <><Note>Typické hodiny s negativními cenami</Note><Chart {...charts.negative} />
          <Details title="Historie negativních cen (30 dní)">
            <Table heads={['Datum', 'Hodina', 'Kč/MWh']} rows={s.negative.list.map(([d, h, p]) => [dmy(d), `${pad(h)}:00`, num(p)])} /></Details></>}
      </Card>
      <Card title="Cenové trendy" sub="Rozložení cen a klouzavé průměry" icon="line" tone="home">
        <Metrics>
          <Metric label="Medián (30 dní)" value={mwh(s.distribution.percentiles.p50)} />
          <Metric label="Trend" value={s.trend.direction} delta={change == null ? undefined : `${num(change, 1, true)} %`} good={(change ?? 0) < 0} />
          <Metric label="90. percentil" value={mwh(s.distribution.percentiles.p90)} />
        </Metrics>
        <Note>Rozložení cen – počet čtvrthodin za 30 dní</Note><Chart {...charts.histogram} />
        {s.ma.length > 0 && <><Legend items={[['Denní průměr', C.gray], ['7denní průměr', C.accent], ['30denní průměr', C.solar]]} /><Chart {...charts.averages} /></>}
      </Card>
    </>
  )
}

// ─── Profily a riziko ────────────────────────────────────────────────────────

export function Profiles({ now, days, today }: PageProps) {
  const { stats: s, fallback } = useStats()
  const peaks = useMemo(() => s && {
    n: 24, kind: 'line' as const, height: 220, unit: '%', label: 'Pravděpodobnost špičky', format: (x: number) => num(x), ticks: hourTicks,
    series: [{ values: s.peakProbability.map(p => p * 100), color: C.readout, area: true, points: true }],
    tip: (h: number) => <Tip title={`${pad(h)}:00`} rows={[['Pravděpodobnost', `${num(s.peakProbability[h] * 100, 1)} %`, C.readout]]} />,
  }, [s])
  if (!s || !peaks) return fallback
  const at = today ? currentIndex(today, now) : -1
  const current = today && at >= 0 ? slotsOf(today)[at] : undefined
  const bm = current ? benchmark(current.czk, days, now.d) : null
  const versus = (label: string, v: number | null) => v != null &&
    <Metric label={label} value={`${num(v, 1, true)} %`} delta={v > 0 ? '↑ dráž' : '↓ levněji'} good={v < 0} />
  const best = s.profiles[0]
  const top = Math.max(...s.profiles.map(p => p.avg_total_kwh), best?.flat_total_kwh ?? 0)
  const v = s.volatility
  const risk: Record<string, Tone> = { nízké: 'battery', střední: 'solar', vysoké: 'grid' }
  return (
    <>
      <Card title="Aktuální cenový benchmark" sub="Spot teď vs. průměry 7 a 30 dní" icon="gauge" tone="solar">
        {bm && current ? (
          <>
            <Metrics>
              <Metric label="Aktuální cena" value={mwh(current.czk)} /><Metric label="Průměr 7 dní" value={mwh(bm.avg7)} />
              <Metric label="Průměr 30 dní" value={mwh(bm.avg30)} />
              {versus('Vs. průměr včera', bm.vsYesterday)}{versus('Vs. průměr před týdnem', bm.vsLastWeek)}
            </Metrics>
            <Status kicker="Hladina" value={LEVELS[bm.level]} note={`${bm.percentile}. percentil za 30 dní`} tone={LEVEL_TONES[bm.level]} />
          </>
        ) : <Info>Aktuální cena není k dispozici.</Info>}
      </Card>
      {best && (
        <Card title="Kdy je spotřeba nejlevnější" sub="Průměr za 30 dní podle mého tarifu (Electree + ČEZ D25d)" icon="home" tone="home"
          aside={<Pill tone="battery">nejlevněji: {best.name}</Pill>}>
          <Status kicker="Nejlevnější je spotřeba" value={best.description}
            note={`${num(best.avg_total_kwh, 2)} Kč/kWh – o ${num(best.savings_total_pct)} % méně než při rovnoměrné spotřebě (${num(best.flat_total_kwh, 2)} Kč/kWh)`} />
          <div class="bars">
            {s.profiles.map(p => {
              const color = p.savings_total_pct > 0 ? C.battery : C.grid
              const w = `${Math.max(0, p.avg_total_kwh) / top * 100}%`
              return <div><span>{p.description}</span><div class="track">
                <i style={{ width: w, background: `${color}59`, borderColor: color }} /><b style={{ left: w }}>{num(p.avg_total_kwh, 2)}</b>
                <u style={{ left: `${p.flat_total_kwh / top * 100}%` }} /></div></div>
            })}
          </div>
          <Note>Koncová cena v Kč/kWh s DPH, poplatky a distribucí podle NT/VT. Oranžová čára = rovnoměrná spotřeba celý den ({num(best.flat_total_kwh, 2)}).
            Samotný spot bez DPH byl v průměru {num(best.flat_avg_czk / 1000, 2)} Kč/kWh.</Note>
          <Details title="Tabulka">
            <Table heads={['Kdy', 'Koncová cena', 'Proti rovnoměrné', 'Spot bez DPH', 'Spot proti průměru', 'Nejlevnější den']} rows={s.profiles.map(p => [
              p.description, num(p.avg_total_kwh, 2), `${num(-p.savings_total_pct, 1, true)} %`, num(p.avg_price_czk / 1000, 2), `${num(-p.savings_vs_flat_pct, 1, true)} %`, p.best_day])} />
          </Details>
        </Card>
      )}
      {v.volatility_trend !== 'nedostatek dat' && (
        <Card title="Volatilita a riziko" sub="Jak moc ceny kolísají" icon="activity" tone="grid">
          <Metrics>
            <Metric label="Denní volatilita" value={mwh(v.daily_volatility)} note="odchylka denních průměrů" />
            <Metric label="Volatilita během dne" value={mwh(v.intraday_volatility)} />
            <Metric label="Průměrné denní rozpětí" value={mwh(v.avg_daily_swing)} /><Metric label="Největší denní rozpětí" value={mwh(v.max_daily_swing)} />
            <Metric label="Trend volatility" value={v.volatility_trend} />
            <Metric label="VaR 95 %" value={mwh(v.var_95)} note="95 % cen je níž" /><Metric label="VaR 99 %" value={mwh(v.var_99)} note="99 % cen je níž" />
          </Metrics>
        </Card>
      )}
      <Card title="Cenové špičky" sub="Intervaly nad 90. percentilem" icon="up" tone="readout">
        {s.peaks.total_peaks_30d > 0 ? (
          <>
            <Metrics>
              <Metric label="Hranice špičky (P90)" value={mwh(s.peaks.threshold_p90)} /><Metric label="Špičky za 30 dní" value={s.peaks.total_peaks_30d} />
              <Metric label="Nejrizikovější hodiny" value={s.peaks.most_risky_hours.slice(0, 3).map(h => `${h}:00`).join(', ')} />
            </Metrics>
            <Note>Pravděpodobnost cenové špičky podle hodiny (%)</Note><Chart {...peaks} />
            {s.peaksTomorrow.length ? <Details title="Odhad špiček pro zítřek">
              <Table heads={['Hodina', 'Pravděpodobnost', 'Očekávaná cena', 'Riziko']} rows={[...s.peaksTomorrow].sort((a, b) => b.probability - a.probability)
                .map(p => [`${pad(p.hour)}:00`, `${num(p.probability * 100, 1)} %`, mwh(p.expected_price), <Pill tone={risk[p.risk_level] ?? 'muted'}>{p.risk_level}</Pill>])} /></Details>
              : <Status kicker="Zítra" value="Bez výrazných špiček" note="žádná hodina nemá pravděpodobnost ≥ 20 %" />}
          </>
        ) : <Info>Za posledních 30 dní žádné cenové špičky.</Info>}
      </Card>
    </>
  )
}
