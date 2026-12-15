// lib/gscTrace.ts
// Midlertidig teknisk diagnostik af GSC-integrationen. Slås KUN til med miljøvariablen GSC_DEBUG_TRACE=true (Vercel → Environment Variables + nyt deploy)
// og skrives som én JSON-linje pr. hændelse til serverloggen (Vercel → Logs, søg på «gsc-trace»). Slås fra ved at fjerne/ændre variablen og deploye igen.
//
// Der logges KUN: datoer, filtre (land/enhed/sidetype), HTTP-status, antal rækker, samlede tal (klik, visninger, CTR, position), cache-oplysninger
// og om dashboardets behandling har ændret tallene. Der logges ALDRIG: tokens, cookies, e-mailadresser, søgeforespørgsler (nøglerne i forespørgselsrækkerne
// læses ikke), Googles fejltekster eller andre fritekster. URL'er logges uden query-streng/fragment. Diagnostikken kan aldrig ændre svaret til browseren:
// al logning er pakket ind, så en fejl i den bliver ignoreret.
//
// ES5-sikker (ingen for-of over Map/Set, ingen regex-lookbehind).

import { randomBytes } from 'crypto'
import { SITE_RE } from './oauthLog'
import { kpiDeltas, type Kpi, type RawRow, type DateRange } from './gscApi'

export const TRACE_SRC = 'gsc-trace'

/** Kun den eksakte værdi «true» slår diagnostikken til. */
export function traceEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return String(env.GSC_DEBUG_TRACE || '').trim().toLowerCase() === 'true'
}

// ── Rensning ────────────────────────────────────────────────────────────────────────────────────
/** Sidste sikkerhedsnet på den færdige logtekst: skjuler tokens, JWT og e-mailadresser, hvis de mod forventning skulle optræde. */
export function finalGuard(line: string): string {
  return line
    .replace(/eyJ[A-Za-z0-9_\-]{5,}\.[A-Za-z0-9_\-]{5,}(\.[A-Za-z0-9_\-]*)?/g, '[skjult]')
    .replace(/(ya29\.|1\/\/|GOCSPX-)[A-Za-z0-9_\-\.\/]*/g, '[skjult]')
    .replace(/[^\s@"\\/]+@[^\s@"\\/]+\.[^\s@"\\/]+/g, '[e-mail]')
}

export const safeNum = (v: unknown): number | null => {
  if (v == null || v === '') return null
  const n = Number(v)
  return isFinite(n) ? Math.round(n * 1e6) / 1e6 : null
}
const safeDate = (v: unknown): string => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '[ugyldig]')
const pick = (v: unknown, list: string[]): string => (typeof v === 'string' && list.indexOf(v) >= 0 ? v : '[andet]')

/** URL uden query-streng, fragment og loginoplysninger (kun oprindelse + sti), afkortet. */
export function safeUrl(v: unknown): string {
  const s = String(v == null ? '' : v).slice(0, 2000)
  try {
    const u = new URL(s)
    if (u.protocol === 'http:' || u.protocol === 'https:') return finalGuard((u.origin + u.pathname).slice(0, 240))
  } catch { /* ikke en fuld URL – prøv som sti */ }
  const p = s.split('?')[0].split('#')[0]
  return /^\/[A-Za-z0-9._\-\/%~]{0,240}$/.test(p) ? finalGuard(p) : '[andet]'
}
const safeSite = (v: unknown): string => { const s = String(v == null ? '' : v); return SITE_RE.test(s) ? s : '[andet]' }

const DIMS = ['date', 'query', 'page', 'country', 'device', 'searchAppearance']
const OPS = ['equals', 'notEquals', 'contains', 'notContains', 'includingRegex', 'excludingRegex']

export interface TraceFilter { dimension: string; operator: string; expression: string }
export interface TraceRequest {
  site: string; startDate: string; endDate: string; type: string; dataState: string; aggregationType: string
  dimensions: string[]; rowLimit: number | null; filters: TraceFilter[]
}

/** De parametre, der faktisk sendes til Google, i en rensede form. Søgeord er aldrig med (dimensionen «query» bruges kun som dimension, ikke som filter). */
export function describeRequest(site: string, body: any): TraceRequest {
  const b = body && typeof body === 'object' ? body : {}
  const groups: any[] = Array.isArray(b.dimensionFilterGroups) ? b.dimensionFilterGroups : []
  const filters: TraceFilter[] = []
  groups.forEach(g => {
    ;(g && Array.isArray(g.filters) ? g.filters : []).slice(0, 8).forEach((f: any) => {
      const dim = pick(f && f.dimension, DIMS), op = pick(f && f.operator, OPS)
      let expr = '[skjult]'
      if (dim === 'country') expr = /^[a-z]{3}$/i.test(String(f.expression)) ? String(f.expression) : '[andet]'
      else if (dim === 'device') expr = pick(f.expression, ['DESKTOP', 'MOBILE', 'TABLET'])
      else if (dim === 'page') expr = safeUrl(f.expression)
      filters.push({ dimension: dim, operator: op, expression: expr })
    })
  })
  return {
    site: safeSite(site), startDate: safeDate(b.startDate), endDate: safeDate(b.endDate),
    type: pick(b.type, ['web', 'image', 'video', 'news', 'discover', 'googleNews']),
    dataState: pick(b.dataState, ['final', 'all', 'hourly_all']),
    aggregationType: b.aggregationType == null ? 'ikke sendt (Google bruger auto)' : pick(b.aggregationType, ['auto', 'byPage', 'byProperty']),
    dimensions: (Array.isArray(b.dimensions) ? b.dimensions : []).slice(0, 6).map((d: unknown) => pick(d, DIMS)),
    rowLimit: safeNum(b.rowLimit), filters,
  }
}

export interface TraceKpiRaw {
  clicks: number | null; impressions: number | null; ctr: number | null; position: number | null
  ctrFromClicksImpressions: number | null
  fields: { clicks: boolean; impressions: boolean; ctr: boolean; position: boolean } // fandtes feltet i Googles række?
}
export interface TraceResponse {
  httpStatus: number; bodyIsJson: boolean | null; hasRowsField: boolean | null; rowCount: number | null
  responseAggregationType: string | null
  sumClicks: number | null; sumImpressions: number | null
  first: TraceKpiRaw | null
  dateMin?: string | null; dateMax?: string | null // kun ved dimensionen «date»
  pages?: string[] // kun ved dimensionen «page» (URL-varianter), uden query-streng
}

export function rawFirst(row: RawRow | undefined | null): TraceKpiRaw | null {
  if (!row) return null
  const r: any = row
  const c = safeNum(r.clicks), i = safeNum(r.impressions)
  return {
    clicks: c, impressions: i, ctr: safeNum(r.ctr), position: safeNum(r.position),
    ctrFromClicksImpressions: c != null && i != null && i > 0 ? Math.round((c / i) * 1e6) / 1e6 : null,
    fields: { clicks: r.clicks != null, impressions: r.impressions != null, ctr: r.ctr != null, position: r.position != null },
  }
}

/** Opsummerer Googles svar uden at læse søgeord: kun antal rækker, summer og første rækkes tal (og datoer/URL'er for dimensionerne date/page). */
export function describeResponse(httpStatus: number, json: any, rows: RawRow[] | null, bodyIsJson: boolean | null, dims: string[]): TraceResponse {
  const j = json && typeof json === 'object' ? json : {}
  const agg = typeof j.responseAggregationType === 'string' && /^[A-Za-z]{2,30}$/.test(j.responseAggregationType) ? j.responseAggregationType : null
  if (rows == null) return { httpStatus, bodyIsJson, hasRowsField: null, rowCount: null, responseAggregationType: agg, sumClicks: null, sumImpressions: null, first: null }
  let sc = 0, si = 0
  rows.forEach(r => { sc += Number((r as any).clicks) || 0; si += Number((r as any).impressions) || 0 })
  const out: TraceResponse = {
    httpStatus, bodyIsJson, hasRowsField: Array.isArray(j.rows), rowCount: rows.length, responseAggregationType: agg,
    sumClicks: rows.length ? safeNum(sc) : null, sumImpressions: rows.length ? safeNum(si) : null, first: rawFirst(rows[0]),
  }
  if (dims.length === 1 && dims[0] === 'date') {
    const ds = rows.map(r => (r.keys && typeof r.keys[0] === 'string' ? r.keys[0] : '')).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()
    out.dateMin = ds.length ? ds[0] : null; out.dateMax = ds.length ? ds[ds.length - 1] : null
  }
  if (dims.length === 1 && dims[0] === 'page') out.pages = rows.slice(0, 10).map(r => safeUrl(r.keys && r.keys[0]))
  return out
}

// ── Sammenligning rå → behandlet ────────────────────────────────────────────────────────────────
export interface RawVsProcessed { rawRowFromGoogle: boolean; processedPresent: boolean; unchanged: boolean; changedFields: string[] }
const same = (a: number | null, b: number | null) => (a == null && b == null) || (a != null && b != null && Math.abs(a - b) < 1e-9)

/** Sammenligner Googles første række (uden dimensioner) med det Kpi-objekt, dashboardet får, felt for felt. */
export function compareRawToProcessed(raw: RawRow | undefined | null, processed: Kpi | null): RawVsProcessed {
  const r = rawFirst(raw)
  if (!r) return { rawRowFromGoogle: false, processedPresent: !!processed, unchanged: !processed, changedFields: processed ? ['række_opfundet'] : [] }
  if (!processed) return { rawRowFromGoogle: true, processedPresent: false, unchanged: false, changedFields: ['række_mistet'] }
  const ch: string[] = []
  if (!same(r.clicks, safeNum(processed.clicks))) ch.push('clicks')
  if (!same(r.impressions, safeNum(processed.impressions))) ch.push('impressions')
  // CTR: hvis Google sender ctr, skal den være uændret; ellers udregnes den (klik/visninger) – det er en kendt, dokumenteret behandling
  if (r.fields.ctr ? !same(r.ctr, safeNum(processed.ctr)) : !same(r.ctrFromClicksImpressions, safeNum(processed.ctr))) ch.push('ctr')
  if (!same(r.position, safeNum(processed.position))) ch.push('position')
  return { rawRowFromGoogle: true, processedPresent: true, unchanged: ch.length === 0, changedFields: ch }
}

// ── Logning ─────────────────────────────────────────────────────────────────────────────────────
function emit(level: 'info' | 'error', event: string, fields: Record<string, unknown>): void {
  try {
    const line = finalGuard(JSON.stringify({ src: TRACE_SRC, event, ts: new Date().toISOString(), ...fields }))
    ;(level === 'error' ? console.error : console.info)(line)
  } catch { /* diagnostikken må aldrig vælte et GSC-kald */ }
}

const kpiOut = (k: Kpi | null) => (k ? { clicks: safeNum(k.clicks), impressions: safeNum(k.impressions), ctr: safeNum(k.ctr), position: safeNum(k.position) } : null)
const rng = (r: DateRange) => ({ start: safeDate(r.start), end: safeDate(r.end), days: safeNum(r.days) })

export interface TraceSettings { mode: string; country: string; device: string }
const settingsOut = (s: TraceSettings) => ({ mode: pick(s.mode, ['28d', '3m', 'custom']), country: /^[a-z]{3}$/i.test(s.country) ? s.country : s.country ? '[andet]' : '(alle)', device: pick(s.device, ['ALL', 'DESKTOP', 'MOBILE', 'TABLET']) })

/** Én instans pr. forespørgsel til /api/gsc. Alle metoder sluger egne fejl. */
export class GscTrace {
  readonly id: string
  private calls: { label: string; req: TraceRequest; resp: TraceResponse }[] = []
  constructor() { this.id = randomBytes(4).toString('hex') }

  /** Kaldes for hvert svar fra Google (også fejlsvar, hvor json/rows er null). */
  call(label: string, site: string, body: unknown, httpStatus: number, json: unknown, rows: RawRow[] | null, bodyIsJson: boolean | null): void {
    try {
      const req = describeRequest(site, body)
      const resp = describeResponse(httpStatus, json, rows, bodyIsJson, req.dimensions)
      this.calls.push({ label, req, resp })
      emit(httpStatus >= 400 ? 'error' : 'info', 'gsc_trace_call', { reqId: this.id, label, request: req, response: resp })
    } catch { /* ignorer */ }
  }

  private find(label: string) { for (let i = 0; i < this.calls.length; i++) if (this.calls[i].label === label) return this.calls[i]; return null }

  /** Ét resumé efter en vellykket hentning fra Google: perioder, rå totaler, behandlede totaler, forskelle og det, dashboardet viser. */
  summary(p: { who: string; url: string; settings: TraceSettings; latest: string; today: string; periods: { current: DateRange; previous: DateRange }; rawTotCur: RawRow[]; rawTotPrev: RawRow[]; totals: { cur: Kpi | null; prev: Kpi | null }; variantsCount: number; queriesMerged: number; cacheTtlSeconds: number }): void {
    try {
      const cmpCur = compareRawToProcessed(p.rawTotCur[0], p.totals.cur), cmpPrev = compareRawToProcessed(p.rawTotPrev[0], p.totals.prev)
      const callCur = this.find('totCur'), callPrev = this.find('totPrev')
      emit('info', 'gsc_trace_summary', {
        reqId: this.id, source: 'api (nyt kald til Google)', mode: p.who, url: safeUrl(p.url), settings: settingsOut(p.settings),
        todayUtc: safeDate(p.today), latestFinalDate: safeDate(p.latest), dataState: callCur ? callCur.req.dataState : null,
        periods: { current: rng(p.periods.current), previous: rng(p.periods.previous) },
        googleHttpStatus: { totCur: callCur ? callCur.resp.httpStatus : null, totPrev: callPrev ? callPrev.resp.httpStatus : null },
        googleRows: { totCur: callCur ? callCur.resp.rowCount : null, totPrev: callPrev ? callPrev.resp.rowCount : null },
        googleTotals: { cur: callCur ? callCur.resp.first : null, prev: callPrev ? callPrev.resp.first : null },
        processedTotals: { cur: kpiOut(p.totals.cur), prev: kpiOut(p.totals.prev) },
        rawVsProcessed: { cur: cmpCur, prev: cmpPrev },
        previousPeriodMissing: !p.totals.prev, previousPeriodMissingReason: !p.totals.prev ? (callPrev && callPrev.resp.rowCount === 0 ? 'Google returnerede 0 rækker for foregående periode' : 'ingen brugbar række fra Google for foregående periode') : null,
        dashboardShows: kpiDeltas(p.totals.cur, p.totals.prev).map(d => ({ kpi: d.label, value: d.value, change: d.change })),
        variantsCount: p.variantsCount, mergedQueryRows: p.queriesMerged, cacheTtlSeconds: p.cacheTtlSeconds,
      })
    } catch { /* ignorer */ }
  }
}

/** Logger et svar, der kom fra serverens cache (intet nyt kald til Google). */
export function traceCacheHit(p: { reqId?: string; url: string; settings: TraceSettings; ageSeconds: number; ttlSeconds: number; fetchedAt: string; periods: { current: DateRange; previous: DateRange }; totals: { cur: Kpi | null; prev: Kpi | null } }): void {
  try {
    emit('info', 'gsc_trace_cache_hit', {
      reqId: p.reqId || randomBytes(4).toString('hex'), source: 'servercache (intet nyt kald til Google)', url: safeUrl(p.url), settings: settingsOut(p.settings),
      cacheAgeSeconds: safeNum(Math.round(p.ageSeconds)), cacheTtlSeconds: safeNum(p.ttlSeconds), originalFetchedAt: typeof p.fetchedAt === 'string' && /^[0-9T:.\-Z]{10,30}$/.test(p.fetchedAt) ? p.fetchedAt : '[ugyldig]',
      periods: { current: rng(p.periods.current), previous: rng(p.periods.previous) },
      processedTotals: { cur: kpiOut(p.totals.cur), prev: kpiOut(p.totals.prev) },
    })
  } catch { /* ignorer */ }
}
