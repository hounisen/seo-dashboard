import { NextRequest, NextResponse } from 'next/server'
import { readOauthCfg, readSession, clearCookie, COOKIE_SESSION } from '@/lib/gscOauth'

// Afbryder forbindelsen: tilbagekalder tokenet hos Google (bedste forsøg) og sletter cookien.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const cfg = readOauthCfg()
  if (!cfg) return NextResponse.json({ ok: false, error: 'OAuth er ikke sat op.' }, { status: 503 })
  // Kun JSON-kald fra siden selv (blokerer simple cross-site formularer)
  if (!(req.headers.get('content-type') || '').includes('application/json')) return NextResponse.json({ ok: false, error: 'Ugyldig forespørgsel.' }, { status: 400 })
  const s = readSession(req.headers.get('cookie'), cfg)
  if (s) { try { await fetch(cfg.revokeUrl, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: s.rt }).toString(), signal: AbortSignal.timeout(8000) }) } catch { /* bedste forsøg */ } }
  const res = NextResponse.json({ ok: true })
  res.headers.append('Set-Cookie', clearCookie(COOKIE_SESSION, '/api/gsc', cfg.secureCookies))
  res.headers.set('Cache-Control', 'no-store')
  return res
}
