import { NextRequest, NextResponse } from 'next/server'
import { cleanMarkdown, cleanMetaDescription } from '@/lib/cleanContent'
import { safePublicUrl, readJsonLimited } from '@/lib/inputGuard'

// Giver Vercel-funktionen længere tid (Firecrawl kan være langsom på store sider)
export const maxDuration = 60

export async function POST(req: NextRequest) {
  let body: any
  try { body = await readJsonLimited(req, 20 * 1024) } catch { return NextResponse.json({ error: 'Ugyldig forespørgsel.' }, { status: 400 }) }
  if (!body?.url) return NextResponse.json({ error: 'URL mangler' }, { status: 400 })
  const url = safePublicUrl(body.url)
  if (!url) return NextResponse.json({ error: 'URL skal være en offentlig adresse, der starter med http:// eller https://.' }, { status: 400 })
  const apiKey = process.env.FIRECRAWL_API_KEY
  if (!apiKey) return NextResponse.json({ error: 'FIRECRAWL_API_KEY er ikke sat' }, { status: 500 })
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 55000)
  try {
    const response = await fetch('https://api.firecrawl.dev/v1/scrape', {
      signal: ctrl.signal,
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, formats: ['markdown'], onlyMainContent: true, maxAge: 0 }),
    })
    const data = await response.json().catch(() => ({} as Record<string, any>))
    if (!response.ok) return NextResponse.json({ error: data.error ?? `Firecrawl svarede med fejl (HTTP ${response.status})` }, { status: 500 })
    const rawMarkdown = data.data?.markdown ?? data.markdown ?? ''
    const h1Match = rawMarkdown.match(/^#\s+(.+)$/m)
    const h1 = h1Match ? h1Match[1].trim() : ''
    const bodyContent = cleanMarkdown(rawMarkdown)
    const rawDescription = data.data?.metadata?.description ?? data.metadata?.description ?? ''
    const description = cleanMetaDescription(rawDescription)
    return NextResponse.json({ title: data.data?.metadata?.title ?? data.metadata?.title ?? '', description, h1, bodyContent })
  } catch (e) {
    const aborted = e instanceof Error && e.name === 'AbortError'
    return NextResponse.json({ error: aborted ? 'Firecrawl svarede ikke inden for 55 sekunder. Prøv igen om lidt, eller tjek Firecrawl-status og credits.' : 'Netværksfejl – tjek din forbindelse' }, { status: aborted ? 504 : 500 })
  } finally {
    clearTimeout(timer)
  }
}
