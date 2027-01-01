# OTE

[![CI](https://github.com/tomasvaclavik-cyber/devtool/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/tomasvaclavik-cyber/devtool/actions/workflows/ci.yml)
[![Daily OTE Save](https://github.com/tomasvaclavik-cyber/devtool/actions/workflows/daily-save.yml/badge.svg?branch=main)](https://github.com/tomasvaclavik-cyber/devtool/actions/workflows/daily-save.yml)

CLI nástroj pro zobrazení spotových cen elektřiny z OTE (Operátor trhu s elektřinou) v CZK.

**Live aplikace:** https://devtool-vtyzdpecqcq2w9pepbbsuu.streamlit.app/

## Instalace

```bash
git clone https://github.com/tomasvaclavik-cyber/devtool.git
cd devtool
python -m venv .venv
source .venv/bin/activate
pip install -e .
```

Pro webový dashboard:
```bash
pip install -e ".[dashboard]"
```

## Použití

### Aktuální ceny

```bash
ote spot              # aktuální spotová cena
ote spot --all        # všechny 15min intervaly
ote spot -d 2026-01-21  # data pro konkrétní den
```

### Ukládání do databáze

```bash
ote save              # uloží dnešní data do SQLite
ote save -d 2026-01-21  # uloží konkrétní den
ote update            # dnešek, zítřek a chybějící dny za posledních 14 dní
```

### Historie

```bash
ote history           # přehled všech uložených dnů
ote history -d 2026-01-22  # detail konkrétního dne
```

### Web Dashboard

```bash
ote dashboard         # spustí na http://localhost:8501
ote dashboard -p 8080 # vlastní port
```

## Funkce dashboardu

### Aktuální ceny
- Interaktivní grafy cen během dne
- Přepínání mezi živými daty (API) a historií (databáze)
- Statistiky (min, max, průměr)
- Porovnání posledních dnů

### Moje cena
- Koncová cena podle mého tarifu (Electree spot + distribuce ČEZ D25d 2026), převzato z Home Assistantu
- Aktuální spot, cena v nízkém a vysokém tarifu, průměr spotu dnes / zítra
- Grafy: spot během dne, spot zítra, celková cena podle tarifu (NT 0–6 a 19–21 h)
- Výpočet v `src/ote/tariff.py`

### Vývoj cen
- Průměrné ceny po měsících s výběrem roku
- Průměr roku, nejlevnější a nejdražší měsíc, počet dní s daty, negativní intervaly
- Sloupcový graf měsíc × průměrná cena s porovnáním vs minulý rok (LY) a čárou průměru roku

### Analýza cenových vzorců
- Aktuální cenová hladina s klasifikací (levná/normální/drahá)
- Průměrné ceny podle hodiny
- Nejlevnější a nejdražší hodiny
- Týdenní heatmapa cen
- Analýza negativních cen
- Cenové trendy a klouzavé průměry

### Predikce cen
- **Zítřejší ceny (D+1)** - day-ahead ceny publikované OTE
- **Prognóza D+2 až D+7** - statistická predikce na základě historických dat
- Hodinové vzorce a percentilové odhady

### Spotřebitelské profily a riziko
- Aktuální cenový benchmark
- Porovnání spotřebitelských profilů
- Analýza volatility a rizika
- Detekce cenových špiček
- Predikce špiček pro následující den

### Počasí a ceny
- Předpověď počasí (Kravaře u Opavy)
- Korelace počasí a cen elektřiny (teplota, oblačnost, vítr, sluneční záření)
- Predikce cen s vlivem počasí

## Web (Vercel)

Složka [`web/`](web) je rychlá webová verze dashboardu (Vite + Preact + TypeScript, vlastní SVG grafy). Nic nepočítá:
GitHub Action připraví příkazem `ote export` hotová data včetně predikce do [`web-data/`](web-data) a web je jen stáhne.

- `web/api/data.ts` – čte `web-data/*.json` z větve `data` na GitHubu a drží je v CDN 5 minut (nová data = žádné nové nasazení)
- `web/api/live.ts` – dnešní a zítřejší ceny přímo z OTE, když v datech ještě chybí
- `web/api/refresh.ts` – volitelné: Vercel Cron po zveřejnění zítřka spustí přepočet na GitHubu
  (proměnné `CRON_SECRET` a `GITHUB_DISPATCH_TOKEN`)

```bash
ote export --out web-data        # připraví data
cd web && npm install && npm run dev
npm test && npm run build
```

Nasazení z kořene repozitáře (projekt má Root Directory `web`): `vercel deploy --prod`

## Automatické stahování dat

GitHub Action běží několikrát denně: `ote update` stáhne dnešek, zítřek a chybějící dny do [`data/prices.db`](data/prices.db), `ote export` z nich připraví data pro web. Beze změny nic necommituje.

## Zdroje dat

- **OTE** (ote-cr.cz) - spotové ceny elektřiny (15min intervaly)
- **ČNB** (cnb.cz) - kurz EUR/CZK

