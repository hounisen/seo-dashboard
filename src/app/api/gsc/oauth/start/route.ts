import { NextRequest, NextResponse } from 'next/server'
import { oauthLog } from '@/lib/oauthLog'
import { oauthConfigDiag, readOauthCfg, newState, newVerifier, challengeOf, seal, setCookie, COOKIE_STATE, OAUTH_SCOPES, CALLBACK_PATH } from '@/lib/gscOauth'

// Starter Google-login (authorization code + PKCE + state). Redirect-URI'en kommer fra miljøvariablen – aldrig fra requestens host.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(_req: NextRequest) {
  const cfg = readOauthCfg()
  if (!cfg) {
    oauthLog('error', 'start_notconfigured', { problems: oauthConfigDiag().problems })
    return NextResponse.redirect(new URL('/?gsc=notconfigured', process.env.GSC_OAUTH_REDIRECT_URI || 'http://localhost'), 303)
  }
  const state = newState(), verifier = newVerifier()
  const u = new URL(cfg.authUrl)
  u.searchParams.set('client_id', cfg.clientId)
  u.searchParams.set('redirect_uri', cfg.redirectUri)
  u.searchParams.set('response_type', 'code')
  u.searchParams.set('scope', OAUTH_SCOPES.join(' '))
  u.searchParams.set('state', state)
  u.searchParams.set('code_challenge', challengeOf(verifier))
  u.searchParams.set('code_challenge_method', 'S256')
  u.searchParams.set('access_type', 'offline') // giver refresh-token
  u.searchParams.set('prompt', 'consent')      // sikrer, at der udstedes et refresh-token
  const d = oauthConfigDiag().info
  oauthLog('info', 'start', { requestedScopes: OAUTH_SCOPES, redirectUri: cfg.redirectUri, clientIdStart: d.clientIdStart as string, secretLength: d.secretLength as number, secretLooksGoogle: d.secretLooksGoogle as boolean, secretHadWhitespaceOrQuotes: d.secretHadWhitespaceOrQuotes as boolean }, [cfg.clientSecret])
  const res = NextResponse.redirect(u.toString(), 303)
  res.headers.append('Set-Cookie', setCookie(COOKIE_STATE, seal({ state, verifier }, cfg.key, 600), { maxAge: 600, path: CALLBACK_PATH.replace('/callback', ''), secure: cfg.secureCookies }))
  res.headers.set('Cache-Control', 'no-store')
  return res
}
