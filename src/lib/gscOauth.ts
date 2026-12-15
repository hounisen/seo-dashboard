// OAuth 2.0 (authorization code + PKCE) til Google Search Console – kun server-side hjælpefunktioner.
// Hemmeligheder (client secret, cookie-nøgle) ligger kun i miljøvariabler. Refresh-tokenet gemmes aldrig i klartekst:
// det ligger krypteret (AES-256-GCM) i en HttpOnly-cookie i brugerens egen browser og kan ikke læses af frontend-kode.
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'crypto'

export const CALLBACK_PATH = '/api/gsc/oauth/callback'
export const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly'
export const OAUTH_SCOPES = [GSC_SCOPE, 'openid', 'email']
export const COOKIE_SESSION = 'gsc_session'
export const COOKIE_STATE = 'gsc_oauth_state'
export const SESSION_DAYS = 30

export interface OauthCfg {
  clientId: string; clientSecret: string; redirectUri: string; key: Buffer; allowedEmails: string[]
  authUrl: string; tokenUrl: string; revokeUrl: string; secureCookies: boolean; home: string
}

/** Redirect-URI'en skal være præcis den, der er registreret i Google Cloud: https, ingen query/fragment, og slutte på callback-stien. */
export function redirectUriProblem(u: string): string | null {
  let url: URL
  try { url = new URL(u) } catch { return 'ugyldig URL' }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return 'skal bruge https'
  if (url.search || url.hash || url.username || url.password) return 'må ikke have query, fragment eller login'
  if (url.pathname !== CALLBACK_PATH) return 'skal slutte på ' + CALLBACK_PATH
  return null
}

/** Læser OAuth-opsætningen. Returnerer null, hvis noget mangler eller er ugyldigt (så er OAuth slået fra). */
export function readOauthCfg(env: NodeJS.ProcessEnv = process.env): OauthCfg | null {
  const clientId = (env.GSC_OAUTH_CLIENT_ID || '').trim()
  const clientSecret = (env.GSC_OAUTH_CLIENT_SECRET || '').trim()
  const redirectUri = (env.GSC_OAUTH_REDIRECT_URI || '').trim()
  const secret = env.GSC_OAUTH_COOKIE_SECRET || ''
  const allowedEmails = (env.GSC_ALLOWED_EMAILS || '').split(/[,;\s]+/).map(s => s.trim().toLowerCase()).filter(Boolean)
  if (!clientId || !clientSecret || !redirectUri || secret.length < 32 || allowedEmails.length === 0) return null
  if (redirectUriProblem(redirectUri)) return null
  const url = new URL(redirectUri)
  return {
    clientId, clientSecret, redirectUri, allowedEmails,
    key: createHash('sha256').update('gsc-oauth-cookie-v1:' + secret).digest(),
    authUrl: env.GSC_OAUTH_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: env.GSC_TOKEN_URL || 'https://oauth2.googleapis.com/token',
    revokeUrl: env.GSC_OAUTH_REVOKE_URL || 'https://oauth2.googleapis.com/revoke',
    secureCookies: url.protocol === 'https:',
    home: url.origin + '/',
  }
}

/** Fejlfinding af opsætningen: navne på manglende/ugyldige variabler og ufarlige nøgletal – aldrig selve værdierne (undtagen redirect-URI og begyndelsen af klient-ID). */
export function oauthConfigDiag(env: NodeJS.ProcessEnv = process.env): { problems: string[]; info: Record<string, string | number | boolean> } {
  const problems: string[] = []
  const rawSecret = env.GSC_OAUTH_CLIENT_SECRET || '', secret = rawSecret.trim()
  const clientId = (env.GSC_OAUTH_CLIENT_ID || '').trim(), redirect = (env.GSC_OAUTH_REDIRECT_URI || '').trim()
  const cookie = env.GSC_OAUTH_COOKIE_SECRET || '', emails = (env.GSC_ALLOWED_EMAILS || '').split(/[,;\s]+/).filter(Boolean)
  if (!clientId) problems.push('GSC_OAUTH_CLIENT_ID mangler')
  if (!secret) problems.push('GSC_OAUTH_CLIENT_SECRET mangler')
  if (!redirect) problems.push('GSC_OAUTH_REDIRECT_URI mangler')
  else { const r = redirectUriProblem(redirect); if (r) problems.push('GSC_OAUTH_REDIRECT_URI: ' + r) }
  if (!cookie) problems.push('GSC_OAUTH_COOKIE_SECRET mangler')
  else if (cookie.length < 32) problems.push('GSC_OAUTH_COOKIE_SECRET er kortere end 32 tegn')
  if (emails.length === 0) problems.push('GSC_ALLOWED_EMAILS mangler')
  return {
    problems,
    info: {
      redirectUri: redirect,
      clientIdStart: clientId.slice(0, 12), clientIdLooksGoogle: /\.apps\.googleusercontent\.com$/.test(clientId),
      secretLength: secret.length, secretLooksGoogle: secret.indexOf('GOCSPX-') === 0, secretHadWhitespaceOrQuotes: rawSecret !== secret || /^["']|["']$/.test(secret),
      cookieSecretLength: cookie.length, allowedEmails: emails.length,
    },
  }
}

const b64u = (b: Buffer) => b.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
const unb64u = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')

/** Krypterer og autentificerer et objekt (AES-256-GCM) med udløbstid. */
export function seal(obj: Record<string, unknown>, key: Buffer, ttlSec: number): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([c.update(JSON.stringify({ ...obj, exp: Math.floor(Date.now() / 1000) + ttlSec }), 'utf8'), c.final()])
  return b64u(Buffer.concat([iv, c.getAuthTag(), ct]))
}
/** Åbner en forseglet værdi. Returnerer null ved manipulation, forkert nøgle eller udløb. */
export function open(token: string, key: Buffer): Record<string, any> | null {
  try {
    const raw = unb64u(token)
    if (raw.length < 29) return null
    const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12)); d.setAuthTag(raw.subarray(12, 28))
    const obj = JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'))
    if (!obj || typeof obj.exp !== 'number' || obj.exp < Math.floor(Date.now() / 1000)) return null
    return obj
  } catch { return null }
}

export const newState = () => b64u(randomBytes(32))
export const newVerifier = () => b64u(randomBytes(48))
export const challengeOf = (verifier: string) => b64u(createHash('sha256').update(verifier).digest())
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export function parseCookies(header: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  ;(header || '').split(';').forEach(p => { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = p.slice(i + 1).trim() })
  return out
}
export function setCookie(name: string, value: string, o: { maxAge: number; path: string; secure: boolean }): string {
  return `${name}=${value}; Max-Age=${o.maxAge}; Path=${o.path}; HttpOnly; SameSite=Lax${o.secure ? '; Secure' : ''}`
}
export const clearCookie = (name: string, path: string, secure: boolean) => setCookie(name, '', { maxAge: 0, path, secure })

/** Kontrollerer id_token (modtaget direkte fra Googles token-endpoint over TLS). Returnerer e-mail eller en kort årsag til afvisning. */
export function checkIdToken(idToken: unknown, clientId: string): { email: string | null; problem: string | null } {
  if (typeof idToken !== 'string' || !idToken) return { email: null, problem: 'mangler' }
  try {
    const p = JSON.parse(unb64u(idToken.split('.')[1] || '').toString('utf8'))
    const iss = String(p.iss || '')
    if (iss !== 'https://accounts.google.com' && iss !== 'accounts.google.com') return { email: null, problem: 'forkert_udsteder' }
    const aud = Array.isArray(p.aud) ? p.aud : [p.aud]
    if (aud.indexOf(clientId) < 0) return { email: null, problem: 'forkert_klient' }
    if (typeof p.exp === 'number' && p.exp < Math.floor(Date.now() / 1000)) return { email: null, problem: 'udloebet' }
    if (typeof p.email !== 'string' || !p.email) return { email: null, problem: 'ingen_email' }
    if (p.email_verified !== true) return { email: null, problem: 'email_ikke_bekraeftet' }
    return { email: p.email.toLowerCase(), problem: null }
  } catch { return { email: null, problem: 'ulaeselig' } }
}
/** Udtrækker e-mail fra id_token (null hvis id_token afvises). */
export function emailFromIdToken(idToken: string, clientId: string): string | null { return checkIdToken(idToken, clientId).email }

export interface Session { rt: string; email: string }
export function readSession(cookieHeader: string | null | undefined, cfg: OauthCfg): Session | null {
  const v = parseCookies(cookieHeader)[COOKIE_SESSION]
  if (!v) return null
  const o = open(v, cfg.key)
  if (!o || typeof o.rt !== 'string' || typeof o.email !== 'string') return null
  if (cfg.allowedEmails.indexOf(o.email.toLowerCase()) < 0) return null // listen kan være ændret siden
  return { rt: o.rt, email: o.email.toLowerCase() }
}
