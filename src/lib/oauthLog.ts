// Sikker diagnostik-logning til Google-login (OAuth). Skrives til serverens log (Vercel → Logs).
// Der logges KUN tekniske felter: fejlkoder, HTTP-status, scopes og ja/nej-felter. Aldrig authorization code, state, tokens,
// cookies, klient-hemmelighed, cookie-nøgle eller e-mailadresser. Alle tekster renses, før de skrives.

export type LogVal = string | number | boolean | null | undefined | string[]

const SCOPE_RE = /^(openid|email|profile|https:\/\/www\.googleapis\.com\/auth\/[A-Za-z0-9._\-\/]{1,80})$/
const CODE_RE = /^[a-z][a-z0-9_]{2,40}$/

/** Renser en fri tekst: fjerner kontroltegn og skjuler alt, der ligner en kode, et token, en JWT eller en hemmelighed. */
export function scrubText(input: unknown, max: number, secrets: string[] = []): string {
  let s = String(input == null ? '' : input)
  for (const sec of secrets) { if (sec && sec.length >= 6) s = s.split(sec).join('[skjult]') }
  s = s.replace(/[\u0000-\u001f\u007f]+/g, ' ')
  s = s.replace(/eyJ[A-Za-z0-9_\-]{5,}\.[A-Za-z0-9_\-]{5,}(\.[A-Za-z0-9_\-]*)?/g, '[skjult]')           // JWT / id_token
  s = s.replace(/\b(ya29\.|1\/\/|GOCSPX-)[A-Za-z0-9_\-\.\/]*/g, '[skjult]')                              // Google access-/refresh-token / client secret
  s = s.replace(/\b(code|state|token|access_token|refresh_token|id_token|client_secret|code_verifier|secret|password|cookie)\s*[=:]\s*\S+/gi, '$1=[skjult]')
  s = s.replace(/[A-Za-z0-9_\-\.\/+=]{24,}/g, '[skjult]')                                                  // lange tilfældige strenge
  s = s.replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[e-mail]')
  s = s.replace(/\s+/g, ' ').trim()
  return s.length > max ? s.slice(0, max) + '…' : s
}

/** Googles fejlkode (fx invalid_client). Kun små bogstaver/tal/understreg – ellers null. */
export function safeErrCode(v: unknown): string | null {
  return typeof v === 'string' && CODE_RE.test(v) ? v : null
}

/** Liste af scopes (mellemrum-adskilt streng eller liste). Kendte formater bevares, alt andet bliver «[andet]». */
export function safeScopes(v: unknown): string[] {
  const parts = Array.isArray(v) ? v.map(String) : String(v == null ? '' : v).split(/[\s,]+/).filter(Boolean)
  return parts.slice(0, 12).map(p => (SCOPE_RE.test(p) ? p : '[andet]'))
}

/** Fejlnavn fra en netværksfejl (fx TimeoutError, ENOTFOUND) – aldrig beskeden. */
export function safeErrName(e: unknown): string {
  const x: any = e
  const name = x && typeof x.name === 'string' && /^[A-Za-z]{2,40}$/.test(x.name) ? x.name : 'Error'
  const c = x && x.cause && typeof x.cause.code === 'string' && /^[A-Z0-9_]{3,30}$/.test(x.cause.code) ? ':' + x.cause.code : ''
  return name + c
}

/** De første kodesteder (filnavn:linje:kolonne) i en fejls stak – uden stier og uden fejlbeskeder. Bruges til at finde, hvor en uventet fejl opstod. */
export function safeFrames(e: unknown): string[] {
  const st = e && typeof (e as any).stack === 'string' ? (e as any).stack as string : ''
  const out: string[] = []
  st.split('\n').slice(1).forEach(line => {
    if (out.length >= 4 || line.indexOf('node:') >= 0 || line.indexOf('node_modules') >= 0) return
    const m = line.match(/([A-Za-z0-9_.\-]{1,60}\.(?:js|ts|mjs|cjs)):(\d{1,7}):(\d{1,7})/)
    if (m) out.push(m[1] + ':' + m[2] + ':' + m[3])
  })
  return out
}

/** Dansk hjælpetekst til de kendte tokenfejl fra Google. */
export function tokenErrorHint(code: string | null, status: number, kind: 'code' | 'refresh' = 'code'): string {
  if (kind === 'refresh' && code === 'invalid_grant') return 'Det gemte login er tilbagekaldt eller udløbet (fx efter 7 dage, hvis appen står som Testing i Google Cloud). Brugeren skal forbinde igen.'
  switch (code) {
    case 'invalid_client': return 'Google kender ikke kombinationen af klient-ID og klient-hemmelighed: forkert eller deaktiveret secret, eller miljøvariablerne er ændret uden nyt deploy.'
    case 'invalid_grant': return 'Koden er allerede brugt eller udløbet, eller code_verifier og redirect-URI passer ikke til den oprindelige anmodning.'
    case 'redirect_uri_mismatch': return 'Redirect-URI i tokenkaldet er ikke identisk med den registrerede i Google Cloud.'
    case 'invalid_request': return 'Google mener, at et påkrævet felt mangler eller er forkert formateret.'
    case 'unauthorized_client': return 'Klienten må ikke bruge denne tildelingstype i Google Cloud.'
    case 'access_denied': return 'Adgang nægtet hos Google (fx konto uden for testbrugerne, eller politik hos domænet).'
    default: return status >= 500 ? 'Google svarede med en serverfejl.' : status === 0 ? 'Intet svar fra Google (netværk eller timeout).' : 'Ukendt fejl fra Google.'
  }
}

const SCOPE_FIELDS = ['requestedScopes', 'callbackScopes', 'tokenScopes']
const SITE_FIELDS = ['site', 'similarSites']                                   // Search Console-ejendomsidentifikatorer (sc-domain:… eller URL) – ikke hemmelige
export const SITE_RE = /^(sc-domain:[A-Za-z0-9.\-]{1,100}|https?:\/\/[A-Za-z0-9.\-]+(:[0-9]{1,5})?(\/[A-Za-z0-9._\-\/%]*)?)$/   // lister, hvor hvert element skal være et kendt scope-format
const URL_RE = /^https?:\/\/[A-Za-z0-9.\-]+(:[0-9]{1,5})?(\/[A-Za-z0-9._\-\/]*)?$/        // adresse uden query/fragment/login (redirectUri)

/** Skriver én linje JSON til serverloggen. `secrets` er kendte hemmeligheder, der skjules, hvis de mod forventning dukker op. */
export function oauthLog(level: 'info' | 'warn' | 'error', event: string, fields: Record<string, LogVal>, secrets: string[] = []): void {
  const out: Record<string, unknown> = { src: 'gsc-oauth', event, ts: new Date().toISOString() }
  const hit = (x: string) => secrets.some(sec => sec && sec.length >= 6 && x.indexOf(sec) >= 0)
  for (const k of Object.keys(fields)) {
    const v = fields[k]
    if (v === undefined) continue
    if (Array.isArray(v)) {
      out[k] = v.slice(0, 12).map(x => ((SCOPE_FIELDS.indexOf(k) >= 0 && SCOPE_RE.test(String(x))) || (SITE_FIELDS.indexOf(k) >= 0 && SITE_RE.test(String(x)))) && !hit(String(x)) ? String(x) : scrubText(x, 120, secrets))
    } else if (typeof v === 'string') {
      out[k] = ((k === 'redirectUri' && URL_RE.test(v)) || (SITE_FIELDS.indexOf(k) >= 0 && SITE_RE.test(v))) && !hit(v) ? v : scrubText(v, 240, secrets)
    } else out[k] = v
  }
  const line = JSON.stringify(out)
  try { (level === 'error' ? console.error : level === 'warn' ? console.warn : console.info)(line) } catch { /* logning må aldrig vælte login */ }
}
