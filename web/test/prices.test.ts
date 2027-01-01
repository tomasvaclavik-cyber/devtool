import { describe, expect, it } from 'vitest'
import { FILE_PATTERN, GET as data } from '../api/data'
import { GET as live, addDay, parsePrices, parseRate } from '../api/live'
import { GET as refresh } from '../api/refresh'
import { niceTicks } from '../src/chart'
import { cheapestWindow, cheapRank, moveSlot, weekDays } from '../src/pages/forecast'
import { benchmark, currentIndex, historyInfo, intervalText, isLow, nextTariffChange, priceLevel, quantile, sellKwh, slotsOf, totalKwh, type Day } from '../src/prices'
import { addDays, msToNextSlot, pragueNow, weekday } from '../src/time'
import { blockCode, weatherType } from '../src/weather'

const day = (d: string, n: number, v = 100): Day => ({ d, r: 25, e: Array(n).fill(v) })
const now = (iso: string) => pragueNow(Date.parse(iso))

describe('čas', () => {
  it('pražský čas nezávisí na zóně prohlížeče', () => {
    expect(now('2026-12-31T23:30:00Z')).toMatchObject({ d: '2027-01-01', h: 0, m: 30 })
    expect(now('2026-07-01T10:00:00Z')).toMatchObject({ h: 12 })
  })
  it('datumy přes měsíc a změnu času', () => {
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30')
    expect(addDay('2026-12-31')).toBe('2027-01-01')
    expect(weekday('2027-01-01')).toBe(4)
  })
  it('obnova 5 s po začátku čtvrthodiny', () => {
    expect(msToNextSlot(now('2027-01-01T10:14:58Z'))).toBe(7000)
    expect(msToNextSlot(now('2027-01-01T10:15:05Z'))).toBe(900_000)
  })
})

describe('čtvrthodiny', () => {
  it('běžný den', () => {
    const d = day('2027-01-01', 96)
    expect(slotsOf(d)[95].label).toBe('23:45')
    expect(currentIndex(d, now('2027-01-01T19:36:00Z'))).toBe(82)
    expect(intervalText(slotsOf(d)[95])).toBe('23:45–00:00')
    expect(currentIndex(d, now('2027-01-02T19:36:00Z'))).toBe(-1)
  })
  it('jarní den: po 01:45 následuje 03:00', () => {
    const d = day('2026-03-29', 92)
    expect(slotsOf(d)[7].label).toBe('01:45')
    expect(slotsOf(d)[8].label).toBe('03:00')
    expect(slotsOf(d)[91].label).toBe('23:45')
    expect(slotsOf(d)[currentIndex(d, now('2026-03-29T01:05:00Z'))].label).toBe('03:00')
  })
  it('podzimní den: hodina 02 dvakrát', () => {
    const d = day('2026-10-25', 100)
    const labels = slotsOf(d).map(s => s.label)
    expect(labels.slice(8, 17)).toEqual(['02:00', '02:15', '02:30', '02:45',
      '02:00 (zimní)', '02:15 (zimní)', '02:30 (zimní)', '02:45 (zimní)', '03:00'])
    expect(labels[99]).toBe('23:45')
    expect(labels[currentIndex(d, now('2026-10-25T00:05:00Z'))]).toBe('02:00')
    expect(labels[currentIndex(d, now('2026-10-25T01:05:00Z'))]).toBe('02:00 (zimní)')
    // v databázi je jen první výskyt hodiny → 96 čtvrthodin podle hodin na zdi
    expect(currentIndex(day('2026-10-25', 96), now('2026-10-25T12:00:00Z'))).toBe(52)
  })
})

describe('tarif (shodné hodnoty jako tests/test_tariff.py)', () => {
  it('ceny a hodiny', () => {
    expect(totalKwh(1, true)).toBeCloseTo(1.93484, 5)
    expect(totalKwh(1, false)).toBeCloseTo(4.51933, 5)
    expect(sellKwh(1)).toBeCloseTo(0.501, 5)
    expect([0, 5, 6, 18, 19, 20, 21].map(isLow)).toEqual([true, true, false, false, true, true, false])
    expect([nextTariffChange(20), nextTariffChange(22)]).toEqual(['21:00', '00:00'])
    expect([priceLevel(2, [1, 1]), priceLevel(1, [1]), priceLevel(0.5, [1]), priceLevel(1, [])])
      .toEqual(['vysoká', 'normální', 'nízká', null])
  })
})

describe('statistika', () => {
  it('kvantil, okno, osa', () => {
    expect(quantile([4, 1, 3, 2], 0.5)).toBe(2.5)
    expect(cheapestWindow([5, 5, 1, 1, 9], 2)).toEqual({ start: 2, avg: 1 })
    expect(niceTicks(-120, 480)).toEqual([-200, 0, 200, 400, 600])
  })
  it('benchmark nebere zítřek jako včerejšek', () => {
    const days = new Map(['2026-12-31', '2027-01-01', '2027-01-02'].map((d, i) => [d, day(d, 96, (i + 1) * 100)]))
    const b = benchmark(5000, days, '2027-01-01')!
    expect(b.vsYesterday).toBeCloseTo(100)
    expect(b.vsLastWeek).toBeNull()
  })
  it('týden: skutečnost má přednost před predikcí', () => {
    const p = { generated: '', lastKnown: '2027-01-01', days: ['2027-01-02', '2027-01-03'].map((d, i) => ({ d, h: i + 1, p: Array(96).fill(7) })) }
    const week = weekDays('2027-01-01', new Map([['2027-01-01', day('2027-01-01', 96)], ['2027-01-02', day('2027-01-02', 96)]]), p)
    expect(week.map(w => [w.d, w.real])).toEqual([['2027-01-01', true], ['2027-01-02', true], ['2027-01-03', false]])
  })
  it('listování po čtvrthodinách přechází přes půlnoc a zastaví se na kraji', () => {
    const week = [96, 92, 96].map((n, k) => ({ d: `2027-03-2${7 + k}`, real: false, h: k, values: Array(n).fill(0), labels: [] }))
    expect(moveSlot(week, { d: '2027-03-27', i: 95 }, 1)).toEqual({ d: '2027-03-28', i: 0 })
    expect(moveSlot(week, { d: '2027-03-28', i: 0 }, -1)).toEqual({ d: '2027-03-27', i: 95 })
    expect(moveSlot(week, { d: '2027-03-27', i: 0 }, 96 + 92 + 5)).toEqual({ d: '2027-03-29', i: 5 })
    expect(moveSlot(week, { d: '2027-03-27', i: 0 }, -1)).toEqual({ d: '2027-03-27', i: 0 })
    expect(moveSlot(week, { d: '2027-03-29', i: 95 }, 1)).toEqual({ d: '2027-03-29', i: 95 })
    expect([cheapRank([3, 1, 2], 0), cheapRank([1, 1, 2], 1)]).toEqual([3, 1])
  })
  it('rozsah historie počítá i chybějící dny', () => {
    expect(historyInfo([])).toBeNull()
    expect(historyInfo(['2026-12-30', '2026-12-31', '2027-01-02'])).toEqual({ days: 3, since: '2026-12-30', missing: 1 })
  })
  it('počasí', () => {
    expect([blockCode([1, 61, 3]), blockCode([0, 1, 3])]).toEqual([61, 1])
    expect([weatherType(10, 2), weatherType(10, 9), weatherType(90, 2), weatherType(50, 2)]).toEqual(['sunny', 'windy', 'cloudy', 'mixed'])
  })
})

describe('api', () => {
  it('čte odpovědi OTE a ČNB', () => {
    expect(parseRate('Country|Currency|Amount|Code|Rate\nEMU|euro|1|EUR|24.500\n')).toBe(24.5)
    expect(() => parseRate('nic')).toThrow()
    expect(parsePrices({ data: { dataLine: [
      { title: 'Volume (MWh)', point: [{ x: 1, y: 9 }] },
      { title: '15min price (EUR/MWh)', point: [{ x: '2', y: 2 }, { x: '1', y: 1 }, { x: '10', y: 10 }] },
    ] } })).toEqual([1, 2, 10])
    expect(parsePrices({})).toEqual([])
  })
  it('pustí jen známé soubory a dnešní den', async () => {
    expect(['recent', 'history/2026-12', '../README', 'history/2026-13', 'recent.json'].map(f => FILE_PATTERN.test(f))).toEqual([true, true, false, false, false])
    expect((await data(new Request('https://x/api/data?f=../README'))).status).toBe(400)
    expect((await refresh(new Request('https://x/api/refresh'))).status).toBe(401)
    expect((await live(new Request('https://x/api/live?d=2020-01-01'))).status).toBe(400)
  })
})
