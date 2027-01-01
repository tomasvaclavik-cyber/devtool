/**
 * Vercel Cron: jakmile OTE zveřejní zítřek, hned spustí přepočet na GitHubu.
 * Plánované běhy GitHubu chodí i o hodiny později a predikce bez zítřejších cen je výrazně horší.
 *
 * Proměnné prostředí: CRON_SECRET (ověření volání od Vercelu) a GITHUB_DISPATCH_TOKEN
 * (fine-grained token jen pro tento repozitář, oprávnění Actions: read and write).
 * Bez nich endpoint nic nedělá a data se obnovují jen podle plánu GitHubu.
 */
import { addDay, fetchDay, pragueToday } from './live.js'

const REPO = 'tomasvaclavik-cyber/devtool'

export async function GET(request: Request): Promise<Response> {
  const { CRON_SECRET, GITHUB_DISPATCH_TOKEN } = process.env
  if (!CRON_SECRET || request.headers.get('authorization') !== `Bearer ${CRON_SECRET}`) {
    return Response.json({ error: 'Nepovoleno' }, { status: 401 })
  }
  if (!GITHUB_DISPATCH_TOKEN) {
    return Response.json({ error: 'Chybí GITHUB_DISPATCH_TOKEN' }, { status: 503 })
  }
  try {
    const tomorrow = addDay(pragueToday())
    const raw = `https://raw.githubusercontent.com/${REPO}/data/web-data/forecast.json`
    const done = await fetch(raw, { signal: AbortSignal.timeout(8000) })
      .then(r => (r.ok ? r.json() as Promise<{ lastKnown: string }> : null)).catch(() => null)
    if (done && done.lastKnown >= tomorrow) return Response.json({ status: 'hotovo' })
    if ((await fetchDay(tomorrow)).length < 92) return Response.json({ status: 'čeká na OTE' })
    const run = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/daily-save.yml/dispatches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${GITHUB_DISPATCH_TOKEN}`, Accept: 'application/vnd.github+json',
        'User-Agent': 'ote-forecasting',
      },
      body: JSON.stringify({ ref: 'data' }),
      signal: AbortSignal.timeout(8000),
    })
    return run.ok ? Response.json({ status: 'spuštěno' })
      : Response.json({ error: `GitHub ${run.status}` }, { status: 502 })
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : 'Chyba' }, { status: 502 })
  }
}
