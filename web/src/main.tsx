import { render } from 'preact'
import { useEffect, useMemo, useState } from 'preact/hooks'
import '@fontsource/poppins/latin-400.css'
import '@fontsource/poppins/latin-ext-400.css'
import '@fontsource/poppins/latin-500.css'
import '@fontsource/poppins/latin-ext-500.css'
import '@fontsource/poppins/latin-600.css'
import '@fontsource/poppins/latin-ext-600.css'
import '@fontsource/poppins/latin-700.css'
import './style.css'
import { prefetch, useFile, usePrices } from './data'
import { Analysis, Profiles, Trend } from './pages/history'
import { ForecastPage } from './pages/forecast'
import { MyPrice, Overview, PricesPage, type PageProps } from './pages/prices'
import { WeatherPage } from './pages/weather'
import { historyInfo } from './prices'
import type { IconName } from './theme'
import { dmy, msToNextSlot, pad, pragueNow } from './time'
import { Chip, Icon, Info, num, Skeleton } from './ui'

const PAGES: { path: string; title: string; icon: IconName; sub: string; view: (p: PageProps) => preact.JSX.Element }[] = [
  { path: '/', title: 'Přehled', icon: 'dashboard', sub: 'Koncová cena, spot a počasí na jednom místě', view: Overview },
  { path: '/ceny', title: 'Aktuální ceny', icon: 'zap', sub: 'Spotové ceny OTE po 15 minutách', view: PricesPage },
  { path: '/moje-cena', title: 'Moje cena', icon: 'home', sub: 'Koncová cena podle tarifu Electree + ČEZ D25d', view: MyPrice },
  { path: '/vyvoj', title: 'Vývoj cen', icon: 'line', sub: 'Měsíční průměry spotu', view: Trend },
  { path: '/analyza', title: 'Analýza', icon: 'activity', sub: 'Vzorce, negativní ceny a trendy', view: Analysis },
  { path: '/profily', title: 'Profily a riziko', icon: 'shield', sub: 'Benchmark, kdy je spotřeba nejlevnější a volatilita', view: Profiles },
  { path: '/predikce', title: 'Predikce', icon: 'sparkles', sub: 'Dnes + 6 dní modelem s počasím a jeho přesnost', view: ForecastPage },
  { path: '/pocasi', title: 'Počasí', icon: 'cloud_sun', sub: 'Předpověď pro Kravaře a vliv na ceny', view: WeatherPage },
]

/** Čas, který se posune vždy se začátkem čtvrthodiny (+5 s), každých 5 minut a po návratu na kartu. */
function useNow() {
  const [now, set] = useState(() => pragueNow())
  useEffect(() => {
    const update = () => document.visibilityState === 'visible' && set(pragueNow())
    const timer = setTimeout(update, Math.min(msToNextSlot(now), 5 * 60_000))
    document.addEventListener('visibilitychange', update)
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', update) }
  }, [now])
  return now
}

function App() {
  const [path, setPath] = useState(location.pathname.replace(/\/$/, '') || '/')
  const now = useNow()
  const prices = usePrices(now)
  useEffect(() => {
    const back = () => setPath(location.pathname)
    addEventListener('popstate', back)
    const idle = setTimeout(prefetch, 600)
    return () => { removeEventListener('popstate', back); clearTimeout(idle) }
  }, [])
  const page = PAGES.find(p => p.path === path) ?? PAGES[0]
  useEffect(() => { document.title = `${page.title} · Spot Home` }, [page])

  const go = (e: MouseEvent, to: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return
    e.preventDefault()
    history.pushState(null, '', to)
    setPath(to)
    scrollTo(0, 0)
  }
  const View = page.view
  const daily = useFile('stats', Math.floor(now.ms / 300_000)).data?.daily
  const saved = useMemo(() => historyInfo((daily ?? []).map(x => x[0])), [daily])
  const today = prices.days.get(now.d)
  return (
    <div class="layout">
      <nav aria-label="Stránky">
        <div class="logo"><img src="/icon.svg" width="40" height="40" alt="" />
          <div><b>Spot Home</b><small>Ceny elektřiny OTE · Kravaře</small></div></div>
        {PAGES.map(p => (
          <a href={p.path} aria-current={p === page ? 'page' : undefined} onClick={e => go(e, p.path)}>
            <Icon name={p.icon} size={19} />{p.title}
          </a>
        ))}
      </nav>
      <main>
        <div class="page">
          <div><h1>{page.title}</h1><p>{page.sub}</p></div>
          <div class="chips">
            {saved && <Chip icon="history">Historie {num(saved.days)} dnů od {dmy(saved.since)}{saved.missing > 0 && ` · chybí ${saved.missing}`}</Chip>}
            <Chip icon="clock">Aktualizováno {pad(now.h)}:{pad(now.m)}</Chip>
          </div>
        </div>
        {prices.error && <Info tone="grid">Dnešní ceny se nepodařilo načíst: {prices.error}. Zkusím to znovu za 5 minut.</Info>}
        {today || !prices.loading ? <View now={now} days={prices.days} today={today} /> : <><Skeleton h={420} /><Skeleton /></>}
      </main>
    </div>
  )
}

render(<App />, document.getElementById('app')!)
