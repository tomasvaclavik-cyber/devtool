/**
 * Předpočítané JSON z větve `data` na GitHubu (složka web-data) přes CDN Vercelu.
 * Nová data se tak na webu objeví do pár minut bez nového nasazení.
 */
const SOURCE = 'https://raw.githubusercontent.com/tomasvaclavik-cyber/devtool/data/web-data'

// Jen soubory, které export opravdu tvoří – endpoint nesmí fungovat jako otevřená proxy
export const FILE_PATTERN = /^(recent|stats|forecast|evaluation|history\/20\d\d-(0[1-9]|1[0-2]))$/

export async function GET(request: Request): Promise<Response> {
  const file = new URL(request.url).searchParams.get('f') ?? ''
  if (!FILE_PATTERN.test(file)) return Response.json({ error: 'Neznámý soubor' }, { status: 400 })
  try {
    const upstream = await fetch(`${SOURCE}/${file}.json`, { signal: AbortSignal.timeout(8000) })
    if (!upstream.ok) {
      return Response.json({ error: `GitHub ${upstream.status}` },
        { status: upstream.status === 404 ? 404 : 502 })
    }
    return new Response(upstream.body, {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
        'Vercel-CDN-Cache-Control': 'max-age=300, stale-while-revalidate=3600, stale-if-error=86400',
      },
    })
  } catch {
    return Response.json({ error: 'GitHub neodpovídá' }, { status: 504 })
  }
}
