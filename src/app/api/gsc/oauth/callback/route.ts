import { NextRequest, NextResponse } from 'next/server'
import { readOauthCfg, oauthConfigDiag, parseCookies, open, safeEqual, setCookie, clearCookie, checkIdToken, seal, COOKIE_STATE, COOKIE_SESSION, SESSION_DAYS, GSC_SCOPE, CALLBACK_PATH } from '@/lib/gscOauth'
import { oauthLog, safeErrCode, safeErrName, safeScopes, scrubText, tokenErrorHint, type LogVal } from '@/lib/oauthLog'

// Modtager svaret fra Google. Alle fejl ender som et kort, hemmelighedsfrit statuskode i adressen (?gsc=…) – aldrig Googles rå fejltekst.
// Hvert kald skriver ÉN diagnostik-linje til serverloggen (se lib/oauthLog.ts): fejlkoder, scopes og ja/nej-felter – aldrig koder, tokens, cookies eller secrets.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const STATE_PATH = CALLBACK_PATH.replace('/callback', '')

export async function GET(req: NextRequest) {
  const cfg = readOauthCfg()
  if (!cfg) {
    oauthLog('error', 'callback_notconfigured', { problems: oauthConfigDiag().problems })
    return NextResponse.redirect(new URL('/?gsc=notconfigured', process.env.GSC_OAUTH_REDIRECT_URI || 'http://localhost'), 303)
  }
  const q = req.nextUrl.searchParams
  const code = q.get('code') || '', state = q.get('state') || ''
  const secrets = [cfg.clientSecret, code, state] // skjules i loggen, hvis de mod forventning dukker op i en tekst
  const diag: Record<string, LogVal> = {}
  const done = (result: string, session?: string) => {
    oauthLog(result === 'connected' ? 'info' : 'error', 'callback', { result, ...diag }, secrets)
    const res = NextResponse.redirect(new URL('/?gsc=' + result, cfg.home), 303)
    res.headers.append('Set-Cookie', clearCookie(COOKIE_STATE, STATE_PATH, cfg.secureCookies))
    if (session) res.headers.append('Set-Cookie', session)
    res.headers.set('Cache-Control', 'no-store')
    return res
  }
  // Det Google har sendt tilbage i adressen (scope er Googles liste over faktisk givne rettigheder)
  const cbScopes = safeScopes(q.get('scope'))
  Object.assign(diag, {
    hasCode: !!code, hasState: !!state, googleError: safeErrCode(q.get('error')),
    googleErrorDescription: q.get('error_description') ? scrubText(q.get('error_description'), 160, secrets) : undefined,
    callbackScopes: q.get('scope') ? cbScopes : undefined, callbackHasSearchConsoleScope: q.get('scope') ? cbScopes.indexOf(GSC_SCOPE) >= 0 : undefined,
  })
  if (q.get('error')) return done('denied')

  const sealed = parseCookies(req.headers.get('cookie'))[COOKIE_STATE]
  const st = sealed ? open(sealed, cfg.key) : null
  const stateOk = !!(st && typeof st.state === 'string' && typeof st.verifier === 'string' && state && safeEqual(state, st.state))
  Object.assign(diag, { stateCookiePresent: !!sealed, stateCookieValid: !!st, stateMatches: stateOk })
  if (!code || !state || !st || !stateOk) return done('badstate')
  if (code.length > 2000) return done('badstate')

  let tok: any = {}
  let status = 0
  try {
    const r = await fetch(cfg.tokenUrl, {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(15000),
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: cfg.redirectUri, client_id: cfg.clientId, client_secret: cfg.clientSecret, code_verifier: st.verifier }).toString(),
    })
    status = r.status
    let parsed = true
    tok = await r.json().catch(() => { parsed = false; return {} })
    const gErr = safeErrCode(tok && tok.error)
    Object.assign(diag, { tokenHttpStatus: status, tokenResponseIsJson: parsed })
    if (!r.ok) {
      Object.assign(diag, {
        tokenError: gErr, tokenErrorDescription: tok && tok.error_description ? scrubText(tok.error_description, 160, secrets) : undefined,
        hint: tokenErrorHint(gErr, status), tokenUrlHost: new URL(cfg.tokenUrl).host,
      })
      return done('tokenfail')
    }
  } catch (e) {
    Object.assign(diag, { tokenHttpStatus: 0, tokenFetchError: safeErrName(e), hint: tokenErrorHint(null, 0) })
    return done('tokenfail')
  }

  const revoke = async (t: string) => { // bedste forsøg; udfaldet logges (ok, HTTP-status eller fejltype), så en fejlet tilbagekaldelse kan ses
    try {
      const rr = await fetch(cfg.revokeUrl, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: t }).toString(), signal: AbortSignal.timeout(8000) })
      diag.revokeResult = rr.ok ? 'ok' : 'http_' + rr.status
    } catch (e) { diag.revokeResult = safeErrName(e) }
  }
  const idc = checkIdToken(tok.id_token, cfg.clientId)
  const email = idc.email
  const tokScopes = safeScopes(tok.scope)
  const hasGsc = tokScopes.indexOf(GSC_SCOPE) >= 0
  Object.assign(diag, {
    tokenScopes: tokScopes, tokenHasSearchConsoleScope: hasGsc, hasRefreshToken: typeof tok.refresh_token === 'string' && !!tok.refresh_token,
    hasIdToken: typeof tok.id_token === 'string' && !!tok.id_token, idTokenProblem: idc.problem, emailOnAllowList: email ? cfg.allowedEmails.indexOf(email) >= 0 : null,
  })
  if (typeof tok.refresh_token !== 'string' || !tok.refresh_token) return done('norefresh')
  if (!email || cfg.allowedEmails.indexOf(email) < 0) { await revoke(tok.refresh_token); return done('forbidden') }
  if (!hasGsc) { await revoke(tok.refresh_token); diag.hint = 'Google har ikke givet Search Console-adgang (fravalgt på samtykkeskærmen, eller scope mangler under Data Access i Google Cloud).'; return done('noscope') }

  const maxAge = SESSION_DAYS * 86400
  return done('connected', setCookie(COOKIE_SESSION, seal({ rt: tok.refresh_token, email }, cfg.key, maxAge), { maxAge, path: '/api/gsc', secure: cfg.secureCookies }))
}
