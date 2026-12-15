import { oauthLog, safeErrCode, safeErrName, safeFrames, safeScopes, scrubText, tokenErrorHint } from '@/lib/oauthLog'
import { parseGoogleError, classify403, summarizeSites, forbiddenMessage, type SiteSummary } from '@/lib/gscDiag'
import { NextRequest, NextResponse } from 'next/server'
import { createSign, createHash } from 'crypto'
import { readOauthCfg, readSession, clearCookie, COOKIE_SESSION, type OauthCfg } from '@/lib/gscOauth'
import { readJsonLimited } from '@/lib/inputGuard'
import { GscTrace, traceEnabled, traceCacheHit } from '@/lib/gscTrace'
import {
  GscSettings, GscApiResult, RawRow, computePeriods, checkRetention, addDays, allowedHostsFrom, hostAllowed, siteAllowed,
  totalFromRows, mergeQueries, standardLimitations, isIsoDate,
} from '@/lib/gscApi'

// Server-side integration til Google Search Console API (searchAnalytics.query).
// To adgangsmåder (kun læseadgang, webmasters.readonly): (1) OAuth 2.0 – brugeren forbinder sin egen Google-konto (e-mail skal stå på GSC_ALLOWED_EMAILS);
// (2) servicekonto. OAuth bruges, hvis det er sat op. Hemmeligheder ligger kun i Vercel Environment Variables / krypteret HttpOnly-cookie.
export const runtime = 'nodejs'
export const maxDuration = 60

const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly'
// Adresserne kan kun ændres via serverens miljøvariabler (bruges til test mod en mock-server)
const TOKEN_URL = process.env.GSC_TOKEN_URL || 'https://oauth2.googleapis.com/token'
const API = process.env.GSC_API_BASE_URL || 'https://www.googleapis.com/webmasters/v3/sites'
const CACHE_MS = 30 * 60 * 1000

// Den samlede fejlbesked til brugeren indeholder aldrig nøgler, tokens eller Googles rå svar.
class GscError extends Error { constructor(public kind: string, msg: string, public status = 502) { super(msg) } }

interface Creds { email: string; key: string }
function readCreds(): Creds | null {
  const raw = process.env.GSC_SERVICE_ACCOUNT_JSON
  if (raw) {
    try {
      const j = JSON.parse(raw)
      if (j && typeof j.client_email === 'string' && typeof j.private_key === 'string') return { email: j.client_email, key: j.private_key.replace(/\\n/g, '\n') }
    } catch { /* ugyldig JSON behandles som ikke konfigureret */ }
    return null
  }
  const email = process.env.GSC_CLIENT_EMAIL, key = process.env.GSC_PRIVATE_KEY
  return email && key ? { email, key: key.replace(/\\n/g, '\n') } : null
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')

let tokenCache: { token: string; exp: number } | null = null
async function getToken(c: Creds, signal: AbortSignal): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  if (tokenCache && tokenCache.exp - 60 > now) return tokenCache.token
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claim = b64url(JSON.stringify({ iss: c.email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }))
  let sig: string
  try {
    const s = createSign('RSA-SHA256'); s.update(head + '.' + claim); s.end()
    sig = b64url(s.sign(c.key))
  } catch {
    throw new GscError('config', 'Servicekontoens private nøgle kan ikke bruges (ugyldigt format). Tjek miljøvariablen i Vercel.', 500)
  }
  const res = await fetch(TOKEN_URL, { method: 'POST', cache: 'no-store', signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: head + '.' + claim + '.' + sig }).toString() })
  const j: any = await res.json().catch(() => ({}))
  if (!res.ok || !j.access_token) {
    throw new GscError('auth', res.status === 400 || res.status === 401 ? 'Google afviste servicekontoens login. Tjek nøglen, og at Search Console API er aktiveret i Google Cloud-projektet.' : 'Google-login midlertidigt utilgængeligt.', 502)
  }
  tokenCache = { token: j.access_token, exp: now + Number(j.expires_in || 3600) }
  return j.access_token
}

// Access-token via refresh-token (OAuth). Cachet pr. refresh-token (hash) i hukommelsen indtil kort før udløb.
const oauthTokens = new Map<string, { token: string; exp: number }>()
const tokenScopes = new Map<string, string>() // access-token → scopes Google har givet (kun til diagnostik; i hukommelsen)
async function getOauthToken(cfg: OauthCfg, rt: string, signal: AbortSignal): Promise<string> {
  const id = createHash('sha256').update(rt).digest('hex'), now = Math.floor(Date.now() / 1000)
  const hit = oauthTokens.get(id)
  if (hit && hit.exp - 60 > now) return hit.token
  const res = await fetch(cfg.tokenUrl, { method: 'POST', cache: 'no-store', signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: rt, client_id: cfg.clientId, client_secret: cfg.clientSecret }).toString() })
  const j: any = await res.json().catch(() => ({}))
  if (!res.ok || !j.access_token) {
    oauthLog('error', 'refresh_failed', { httpStatus: res.status, googleError: safeErrCode(j && j.error), hint: tokenErrorHint(safeErrCode(j && j.error), res.status, 'refresh') }, [rt, cfg.clientSecret])
    if (res.status === 400 || res.status === 401) throw new GscError('reauth', 'Forbindelsen til Google er udløbet eller tilbagekaldt. Tryk «Forbind med Google» igen.', 401)
    throw new GscError('upstream', 'Google-login er midlertidigt utilgængeligt. Prøv igen om lidt.', 502)
  }
  if (oauthTokens.size > 20) { const f = oauthTokens.keys().next().value; if (f !== undefined) oauthTokens.delete(f) }
  oauthTokens.set(id, { token: j.access_token, exp: now + Number(j.expires_in || 3600) })
  if (tokenScopes.size > 20) tokenScopes.clear()
  tokenScopes.set(j.access_token, String(j.scope || ''))
  return j.access_token
}

type Who = 'oauth' | 'service-account'
/** Kaldes ved fejl fra Search Console: logger status, Googles fejlkode og ejendomsidentifikatoren (aldrig tokens) og henter kontoens ejendomsliste ved 403/404. */
async function diagnose(res: Response, token: string, site: string, who: Who): Promise<{ g: ReturnType<typeof parseGoogleError>; sum: SiteSummary | null }> {
  const g = parseGoogleError(await res.json().catch(() => ({})))
  let sum: SiteSummary | null = null, listStatus: number | null = null
  if (res.status === 403 || res.status === 404) {
    try {
      const r = await fetch(API, { cache: 'no-store', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) })
      listStatus = r.status
      if (r.ok) sum = summarizeSites(await r.json().catch(() => ({})), site)
    } catch { listStatus = 0 }
  }
  const sc = safeScopes(tokenScopes.get(token) || '')
  oauthLog('error', 'gsc_query_failed', {
    mode: who, httpStatus: res.status, googleStatus: g.status, googleReasons: g.reasons, googleMessage: scrubText(g.message, 200, [token]),
    site, siteEncodedInPath: encodeURIComponent(site), siteLength: site.length, siteHasQuotesOrSpaces: /["'\s]/.test(site),
    tokenScopes: tokenScopes.has(token) ? sc : undefined, tokenHasSearchConsoleScope: tokenScopes.has(token) ? sc.indexOf(SCOPE) >= 0 : undefined,
    sitesListHttpStatus: listStatus, sitesVisibleToAccount: sum ? sum.count : undefined, siteListed: sum ? sum.listed : undefined,
    sitePermissionLevel: sum ? sum.permissionLevel : undefined, similarSites: sum ? sum.similar : undefined,
  }, [token])
  return { g, sum }
}

async function queryRaw(token: string, site: string, body: Record<string, unknown>, signal: AbortSignal, who: Who, trace: GscTrace | null = null, label = ''): Promise<RawRow[]> {
  const res = await fetch(`${API}/${encodeURIComponent(site)}/searchAnalytics/query`, { method: 'POST', cache: 'no-store', signal, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok) {
    if (trace) trace.call(label, site, body, res.status, null, null, null) // midlertidig diagnostik (GSC_DEBUG_TRACE) – ingen indflydelse på svaret
    const { g, sum } = await diagnose(res, token, site, who)
    if (res.status === 401) { tokenCache = null; oauthTokens.clear(); throw new GscError('auth', 'Google afviste adgangstokenet. Prøv igen.', 502) }
    if (res.status === 403) {
      const kind = classify403(g)
      throw new GscError(kind === 'apidisabled' ? 'apidisabled' : kind === 'scope' ? 'scope' : 'forbidden', forbiddenMessage(kind, who, site, g, sum), 502)
    }
    if (res.status === 404) throw new GscError('notfound', 'Search Console-ejendommen blev ikke fundet. Tjek GSC_SITE_URL (fx sc-domain:hounisen.com).' + (sum && !sum.listed ? ' Kontoen kan se ' + sum.count + ' ejendomme, men ikke «' + site + '».' : ''), 502)
    if (res.status === 429) throw new GscError('quota', 'Google har midlertidigt begrænset antallet af forespørgsler. Prøv igen om lidt, eller upload en GSC-fil.', 429)
    if (res.status === 400) throw new GscError('bad', 'Google afviste forespørgslen (ugyldig periode eller filter).', 400)
    throw new GscError('upstream', 'Search Console er midlertidigt utilgængelig.', 502)
  }
  let isJson = true
  const j: any = await res.json().catch(() => { isJson = false; return {} })
  const rows: RawRow[] = Array.isArray(j.rows) ? j.rows : []
  if (trace) trace.call(label, site, body, res.status, j, rows, isJson)
  return rows
}

const cache = new Map<string, { at: number; data: GscApiResult }>()

function parseSettings(b: any): GscSettings | { error: string } {
  const mode = b?.mode === '3m' || b?.mode === 'custom' ? b.mode : '28d'
  const country = typeof b?.country === 'string' ? b.country.trim().toLowerCase() : 'dnk'
  if (country && !/^[a-z]{3}$/.test(country)) return { error: 'Ugyldig landekode (brug tre bogstaver, fx dnk).' }
  const device = b?.device === 'DESKTOP' || b?.device === 'MOBILE' || b?.device === 'TABLET' ? b.device : 'ALL'
  const s: GscSettings = { mode, country, device }
  if (mode === 'custom') {
    const a = String(b?.customStart ?? ''), z = String(b?.customEnd ?? '')
    if (!isIsoDate(a) || !isIsoDate(z)) return { error: 'Ugyldige datoer (brug åååå-mm-dd).' }
    s.customStart = a; s.customEnd = z
  }
  return s
}

export async function POST(req: NextRequest) {
  let body: any
  try { body = await readJsonLimited(req, 4 * 1024) } catch { return NextResponse.json({ ok: false, kind: 'bad', error: 'Ugyldig forespørgsel.' }, { status: 400 }) }

  const creds = readCreds()
  const oauth = readOauthCfg()
  const site = (process.env.GSC_SITE_URL || '').trim()
  const allowed = allowedHostsFrom(process.env.GSC_ALLOWED_HOSTS)
  const protectedOk = process.env.DASHBOARD_PROTECTION_CONFIRMED === 'true'
  const siteOk = !!site && siteAllowed(site, allowed)
  const who: Who = oauth ? 'oauth' : 'service-account'
  const session = oauth ? readSession(req.headers.get('cookie'), oauth) : null

  // Statuskald: røber kun om opsætningen er på plads (og hvilken konto der er forbundet til den, der spørger) – aldrig værdier
  if (body?.action === 'status') {
    const res = oauth
      ? { ok: true, mode: 'oauth', configured: siteOk, connected: !!session, email: session ? session.email : undefined, protectionConfirmed: protectedOk, enabled: siteOk && !!session, connectUrl: '/api/gsc/oauth/start' }
      : { ok: true, mode: creds ? 'service-account' : 'none', configured: !!creds && siteOk, connected: !!creds, protectionConfirmed: protectedOk, enabled: !!creds && siteOk && protectedOk }
    const r = NextResponse.json(res); r.headers.set('Cache-Control', 'no-store'); return r
  }

  // Servicekonto: fail-closed, til ejeren har bekræftet adgangsbeskyttelse. OAuth er bundet til en tilladt, forbundet Google-konto.
  if (!oauth && !protectedOk) return NextResponse.json({ ok: false, kind: 'protection', error: 'GSC-integrationen er slået fra, indtil adgangsbeskyttelse af dashboardet er bekræftet (miljøvariablen DASHBOARD_PROTECTION_CONFIRMED=true). Upload en GSC-fil i stedet.' }, { status: 403 })
  if ((!oauth && !creds) || !site) return NextResponse.json({ ok: false, kind: 'config', error: 'GSC-integrationen er ikke sat op endnu. Upload en GSC-fil i stedet.' }, { status: 503 })
  if (!siteOk) return NextResponse.json({ ok: false, kind: 'config', error: 'Search Console-ejendommen svarer ikke til det autoriserede domæne.' }, { status: 500 })
  if (oauth && !session) return NextResponse.json({ ok: false, kind: 'reauth', error: 'Ikke forbundet til Google. Tryk «Forbind med Google» under Indstillinger og datakilder.' }, { status: 401 })
  const trace = traceEnabled() ? new GscTrace() : null // midlertidig diagnostik; slået fra, medmindre GSC_DEBUG_TRACE=true
  const query = (t: string, st: string, b: Record<string, unknown>, sig: AbortSignal, label: string) => queryRaw(t, st, b, sig, who, trace, label)

  const url = typeof body?.url === 'string' ? body.url.trim() : ''
  if (!url || url.length > 2000 || !hostAllowed(url, allowed)) return NextResponse.json({ ok: false, kind: 'url', error: 'URL\'en hører ikke til et autoriseret Hounisen-domæne, så GSC-data kan ikke hentes.' }, { status: 400 })
  const settings = parseSettings(body)
  if ('error' in settings) return NextResponse.json({ ok: false, kind: 'bad', error: settings.error }, { status: 400 })

  const key = JSON.stringify([who, session ? session.email : '', url, settings])
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) {
    if (trace) traceCacheHit({ reqId: trace.id, url, settings, ageSeconds: (Date.now() - hit.at) / 1000, ttlSeconds: CACHE_MS / 1000, fetchedAt: hit.data.fetchedAt, periods: hit.data.periods, totals: hit.data.totals })
    return NextResponse.json({ ok: true, data: { ...hit.data, cached: true } })
  }

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 50000)
  let stage = 'token' // hvor i forløbet vi er (token → probe → queries → compose); vises i svar og log, hvis noget fejler
  try {
    const token = oauth && session ? await getOauthToken(oauth, session.rt, ctrl.signal) : await getToken(creds as Creds, ctrl.signal)
    const filters = (extra: { dimension: string; operator: string; expression: string }[]) => {
      const f = extra.slice()
      if (settings.country) f.push({ dimension: 'country', operator: 'equals', expression: settings.country })
      if (settings.device !== 'ALL') f.push({ dimension: 'device', operator: 'equals', expression: settings.device })
      return f.length ? [{ groupType: 'and', filters: f }] : undefined
    }
    const base = (start: string, end: string, dims: string[], extra: { dimension: string; operator: string; expression: string }[], rowLimit: number) => ({
      startDate: start, endDate: end, dimensions: dims, type: 'web', dataState: 'final', rowLimit, dimensionFilterGroups: filters(extra),
    })

    stage = 'probe'
    // 1) Seneste dato med finaliserede data (ikke lokal dagsdato)
    const today = new Date().toISOString().slice(0, 10)
    const probe = await query(token, site, base(addDays(today, -14), today, ['date'], [], 30), ctrl.signal, 'probe')
    let latest = ''
    probe.forEach(r => { const d = r.keys && r.keys[0]; if (d && d > latest) latest = d })
    if (!latest) throw new GscError('nodata', 'Search Console har ingen finaliserede data for de valgte filtre de seneste 14 dage.', 404)

    const per = computePeriods(latest, settings)
    if ('error' in per) throw new GscError('bad', per.error, 400)
    const ret = checkRetention(per.previous, today)
    if (ret) throw new GscError('bad', ret, 400)

    stage = 'queries'
    // 2) Fem separate forespørgsler: samlet URL-performance (2 perioder), forespørgsler (2 perioder), URL-varianter
    const pageEq = [{ dimension: 'page', operator: 'equals', expression: url }]
    const path = (() => { try { return new URL(url).pathname } catch { return '' } })()
    const [totCur, totPrev, qCur, qPrev, variantRows] = await Promise.all([
      query(token, site, base(per.current.start, per.current.end, [], pageEq, 1), ctrl.signal, 'totCur'),
      query(token, site, base(per.previous.start, per.previous.end, [], pageEq, 1), ctrl.signal, 'totPrev'),
      query(token, site, base(per.current.start, per.current.end, ['query'], pageEq, 250), ctrl.signal, 'qCur'),
      query(token, site, base(per.previous.start, per.previous.end, ['query'], pageEq, 250), ctrl.signal, 'qPrev'),
      path.length > 1 ? query(token, site, base(per.current.start, per.current.end, ['page'], [{ dimension: 'page', operator: 'contains', expression: path.replace(/\/+$/, '') }], 10), ctrl.signal, 'variants') : Promise.resolve([] as RawRow[]),
    ])

    stage = 'compose'
    const limitations = standardLimitations(settings)
    if (qCur.length >= 250 || qPrev.length >= 250) limitations.push('Der er hentet de 250 øverste forespørgsler pr. periode; flere findes muligvis.')
    const variants = variantRows
      .map(r => ({ page: (r.keys && r.keys[0]) || '', clicks: Number(r.clicks || 0), impressions: Number(r.impressions || 0) }))
      .filter(v => v.page && v.page !== url)
    if (variants.length) limitations.push('Der findes GSC-data for andre URL-varianter af siden (vises under analysegrundlaget). De er ikke lagt sammen med den analyserede URL.')

    const data: GscApiResult = {
      source: 'api', site, url, searchType: 'web', country: settings.country, device: settings.device, mode: settings.mode,
      periods: { current: per.current, previous: per.previous }, latestDataDate: latest,
      totals: { cur: totalFromRows(totCur), prev: totalFromRows(totPrev) },
      queries: mergeQueries(qCur, qPrev), variants, limitations, fetchedAt: new Date().toISOString(),
    }
    if (trace) trace.summary({ who, url, settings, latest, today, periods: data.periods, rawTotCur: totCur, rawTotPrev: totPrev, totals: data.totals, variantsCount: variants.length, queriesMerged: data.queries.length, cacheTtlSeconds: CACHE_MS / 1000 })
    if (cache.size > 50) { const first = cache.keys().next().value; if (first !== undefined) cache.delete(first) }
    cache.set(key, { at: Date.now(), data })
    return NextResponse.json({ ok: true, data })
  } catch (e) {
    // Hver fejl, der forlader ruten, logges her præcis én gang (de detaljerede logs ovenfor er ekstra) og bærer kort «trin» + fejltype i svaret.
    if (e instanceof GscError) {
      oauthLog('error', 'gsc_request_failed', { branch: 'gsc-error', kind: e.kind, httpStatus: e.status, stage, mode: who })
      const r = NextResponse.json({ ok: false, kind: e.kind, stage, error: e.message }, { status: e.status })
      if (e.kind === 'reauth' && oauth) r.headers.append('Set-Cookie', clearCookie(COOKIE_SESSION, '/api/gsc', oauth.secureCookies))
      return r
    }
    const aborted = e instanceof Error && e.name === 'AbortError'
    const errName = safeErrName(e)
    const isNet = !aborted && e instanceof TypeError && /fetch failed|network|socket|ECONN|ENOTFOUND|ETIMEDOUT/i.test(String((e as Error).message) + String(((e as any).cause && (e as any).cause.code) || ''))
    const kind = aborted ? 'timeout' : isNet ? 'network' : 'internal'
    const status = aborted ? 504 : isNet ? 502 : 500
    oauthLog('error', 'gsc_request_failed', { branch: 'unexpected-exception', kind, httpStatus: status, stage, mode: who, errName, errMessage: aborted ? undefined : scrubText((e as any) && (e as any).message, 200, [process.env.GSC_OAUTH_CLIENT_SECRET || '']), frames: safeFrames(e) })
    const msg = aborted ? 'Search Console svarede ikke i tide. Prøv igen, eller upload en GSC-fil.'
      : isNet ? 'Netværksfejl mod Google (trin: ' + stage + ', ' + errName + '). Prøv igen, eller upload en GSC-fil.'
      : 'Uventet fejl i dashboardets server (trin: ' + stage + ', fejltype: ' + errName + '). Upload en GSC-fil i stedet, og send trin og fejltype videre.'
    return NextResponse.json({ ok: false, kind, stage, errName, error: msg }, { status })
  } finally {
    clearTimeout(timer)
  }
}
