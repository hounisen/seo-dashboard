import { NextRequest, NextResponse } from 'next/server'
import { readOauthCfg, parseCookies, open, safeEqual, setCookie, clearCookie, emailFromIdToken, seal, COOKIE_STATE, COOKIE_SESSION, SESSION_DAYS, GSC_SCOPE, CALLBACK_PATH } from '@/lib/gscOauth'

// Modtager svaret fra Google. Alle fejl ender som et kort, hemmelighedsfrit statuskode i adressen (?gsc=…) – aldrig Googles rå fejltekst.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const STATE_PATH = CALLBACK_PATH.replace('/callback', '')

export async function GET(req: NextRequest) {
  const cfg = readOauthCfg()
  if (!cfg) return NextResponse.redirect(new URL('/?gsc=notconfigured', process.env.GSC_OAUTH_REDIRECT_URI || 'http://localhost'), 303)
  const done = (code: string, session?: string) => {
    const res = NextResponse.redirect(new URL('/?gsc=' + code, cfg.home), 303)
    res.headers.append('Set-Cookie', clearCookie(COOKIE_STATE, STATE_PATH, cfg.secureCookies))
    if (session) res.headers.append('Set-Cookie', session)
    res.headers.set('Cache-Control', 'no-store')
    return res
  }
  const q = req.nextUrl.searchParams
  if (q.get('error')) return done('denied')
  const code = q.get('code') || '', state = q.get('state') || ''
  const sealed = parseCookies(req.headers.get('cookie'))[COOKIE_STATE]
  const st = sealed ? open(sealed, cfg.key) : null
  if (!code || !state || !st || typeof st.state !== 'string' || typeof st.verifier !== 'string' || !safeEqual(state, st.state)) return done('badstate')
  if (code.length > 2000) return done('badstate')

  let tok: any
  try {
    const r = await fetch(cfg.tokenUrl, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(15000),
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: cfg.redirectUri, client_id: cfg.clientId, client_secret: cfg.clientSecret, code_verifier: st.verifier }).toString(),
    })
    tok = await r.json().catch(() => ({}))
    if (!r.ok) return done('tokenfail')
  } catch { return done('tokenfail') }

  const revoke = async (t: string) => { try { await fetch(cfg.revokeUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: t }).toString(), signal: AbortSignal.timeout(8000) }) } catch { /* bedste forsøg */ } }
  const email = typeof tok.id_token === 'string' ? emailFromIdToken(tok.id_token, cfg.clientId) : null
  const scopes = String(tok.scope || '').split(' ')
  if (typeof tok.refresh_token !== 'string' || !tok.refresh_token) return done('norefresh')
  if (!email || cfg.allowedEmails.indexOf(email) < 0) { await revoke(tok.refresh_token); return done('forbidden') }
  if (scopes.indexOf(GSC_SCOPE) < 0) { await revoke(tok.refresh_token); return done('noscope') }

  const maxAge = SESSION_DAYS * 86400
  return done('connected', setCookie(COOKIE_SESSION, seal({ rt: tok.refresh_token, email }, cfg.key, maxAge), { maxAge, path: '/api/gsc', secure: cfg.secureCookies }))
}
