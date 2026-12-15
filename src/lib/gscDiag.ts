// Fejldiagnostik for Search Console API-kald: tolker Googles fejlsvar og ejendomslisten (sites.list). Ingen tokens eller hemmeligheder.
export interface GoogleErr { code: number | null; status: string | null; reasons: string[]; message: string }

const REASON_RE = /^[A-Za-z][A-Za-z0-9_]{2,60}$/
const STATUS_RE = /^[A-Z][A-Z_]{2,40}$/

/** Udtrækker Googles fejlstatus, årsagskoder (errors[].reason og details[].reason) og besked fra et API-fejlsvar. */
export function parseGoogleError(j: any): GoogleErr {
  const e = j && typeof j === 'object' && j.error && typeof j.error === 'object' ? j.error : {}
  const reasons: string[] = []
  const add = (r: unknown) => { if (typeof r === 'string' && REASON_RE.test(r) && reasons.indexOf(r) < 0 && reasons.length < 6) reasons.push(r) }
  if (Array.isArray(e.errors)) e.errors.forEach((x: any) => add(x && x.reason))
  if (Array.isArray(e.details)) e.details.forEach((x: any) => add(x && x.reason))
  return {
    code: typeof e.code === 'number' ? e.code : null,
    status: typeof e.status === 'string' && STATUS_RE.test(e.status) ? e.status : null,
    reasons,
    message: typeof e.message === 'string' ? e.message : '',
  }
}

export type Forbidden = 'apidisabled' | 'scope' | 'permission'
/** Hvad et HTTP 403 faktisk betyder, ud fra Googles egne årsagskoder. */
export function classify403(g: GoogleErr): Forbidden {
  if (g.reasons.some(r => r === 'SERVICE_DISABLED' || r === 'accessNotConfigured' || r === 'API_KEY_SERVICE_BLOCKED')) return 'apidisabled'
  if (g.reasons.some(r => r === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT') || /insufficient (authentication )?scopes?/i.test(g.message)) return 'scope'
  return 'permission'
}

export interface SiteSummary { count: number; listed: boolean; permissionLevel: string | null; similar: string[] }
const SITE_RE = /^(sc-domain:[A-Za-z0-9.\-]{1,100}|https?:\/\/[A-Za-z0-9.\-]+(:[0-9]{1,5})?(\/[A-Za-z0-9._\-\/%]*)?)$/
export const isSiteId = (s: unknown): s is string => typeof s === 'string' && SITE_RE.test(s)

/** Sammenligner den konfigurerede ejendom med dem, kontoen faktisk kan se (sites.list). Viser kun ejendomme, der ligner den konfigurerede. */
export function summarizeSites(j: any, site: string): SiteSummary {
  const entries: any[] = j && Array.isArray(j.siteEntry) ? j.siteEntry : []
  const host = site.replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '').toLowerCase()
  let listed = false, level: string | null = null
  const similar: string[] = []
  entries.forEach(e => {
    const u = e && typeof e.siteUrl === 'string' ? e.siteUrl : ''
    if (u === site) { listed = true; level = typeof e.permissionLevel === 'string' && REASON_RE.test(e.permissionLevel) ? e.permissionLevel : null }
    else if (host && isSiteId(u) && u.toLowerCase().indexOf(host) >= 0 && similar.length < 5) similar.push(u)
  })
  return { count: entries.length, listed, permissionLevel: level, similar }
}

/** Dansk brugerbesked for et 403, så den peger på den faktiske årsag. */
export function forbiddenMessage(kind: Forbidden, who: 'oauth' | 'service-account', site: string, g: GoogleErr, sum: SiteSummary | null): string {
  const tag = ' [Google 403' + (g.status ? ' ' + g.status : '') + (g.reasons.length ? ' / ' + g.reasons.join(', ') : '') + ']'
  if (kind === 'apidisabled') return 'Search Console API er ikke aktiveret i Google Cloud-projektet bag ' + (who === 'oauth' ? 'OAuth-klienten' : 'servicekontoen') + '. Aktivér «Google Search Console API» under APIs & Services → Library, vent et par minutter, og prøv igen.' + tag
  if (kind === 'scope') return 'Login mangler tilladelsen til Search Console. Tryk «Afbryd forbindelsen», og forbind igen – lad Search Console-afkrydsningen stå markeret.' + tag
  let why: string
  if (sum && !sum.listed) why = 'Kontoen kan ikke se ejendommen «' + site + '» (den kan se ' + sum.count + ' ejendomme' + (sum.similar.length ? ', bl.a. ' + sum.similar.join(', ') : '') + '). Tjek GSC_SITE_URL, og at den forbundne konto er tilføjet på netop den ejendom.'
  else if (sum && sum.listed && sum.permissionLevel === 'siteUnverifiedUser') why = 'Kontoen er kun ikke-verificeret bruger på «' + site + '». Den skal være ejer eller bruger med fuld/begrænset adgang.'
  else if (sum && sum.listed) why = 'Kontoen kan se «' + site + '» (' + (sum.permissionLevel || 'ukendt niveau') + '), men Google afviste alligevel forespørgslen.'
  else why = (who === 'oauth' ? 'Den forbundne Google-konto' : 'Servicekontoen') + ' har ikke adgang til Search Console-ejendommen «' + site + '».'
  return why + tag
}
