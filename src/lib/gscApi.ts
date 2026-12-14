// lib/gscApi.ts
// Ren logik til den automatiske Google Search Console-integration (ingen netværk, ingen hemmeligheder).
// Bruges af serverruten /api/gsc og af browseren (tolkning af svaret, KPI'er, mapping til de eksisterende GSC-strukturer).
// ES5-sikker: ingen regex-lookbehind, ingen for-of over Set/Map.

import type { GscPageRow, GscPageParse, PeriodInfo, PeriodDef } from './overlap'

export type GscMode = '28d' | '3m' | 'custom'
export type GscDevice = 'ALL' | 'DESKTOP' | 'MOBILE' | 'TABLET'

export interface GscSettings {
  mode: GscMode
  country: string // ISO 3166-1 alpha-3, små bogstaver ('dnk'); '' = alle lande
  device: GscDevice
  customStart?: string
  customEnd?: string
}
export const DEFAULT_GSC_SETTINGS: GscSettings = { mode: '28d', country: 'dnk', device: 'ALL' }

export interface Kpi { clicks: number; impressions: number; ctr: number | null; position: number | null }
export interface DateRange { start: string; end: string; days: number }
export interface ApiQueryRow { query: string; cur: Kpi | null; prev: Kpi | null }
export interface GscApiResult {
  source: 'api'
  site: string
  url: string
  searchType: 'web'
  country: string
  device: GscDevice
  mode: GscMode
  periods: { current: DateRange; previous: DateRange }
  latestDataDate: string
  totals: { cur: Kpi | null; prev: Kpi | null }
  queries: ApiQueryRow[]
  variants: { page: string; clicks: number; impressions: number }[]
  limitations: string[]
  fetchedAt: string
  cached?: boolean
}

// ── Datoregning (UTC-kalenderdage; GSC's datoer er i Pacific Time, se begrænsninger) ──────────────
const DAY = 86400000
export const isIsoDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && isFinite(Date.parse(s + 'T00:00:00Z'))
const toMs = (d: string) => Date.parse(d + 'T00:00:00Z')
export const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10)
export const addDays = (d: string, n: number) => fromMs(toMs(d) + n * DAY)
export const daysBetween = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / DAY) + 1

// Perioder ud fra den seneste dato, hvor GSC faktisk har (finaliserede) data – ikke lokal dagsdato.
// 28d: seneste 28 dage mod de foregående 28. 3m: 90 dage mod foregående 90 (sammenlignelig længde). custom: valgt periode mod lige lang periode umiddelbart før.
export function computePeriods(latest: string, s: GscSettings): { current: DateRange; previous: DateRange } | { error: string } {
  if (!isIsoDate(latest)) return { error: 'Seneste dato med GSC-data kunne ikke bestemmes.' }
  let start: string, end: string
  if (s.mode === 'custom') {
    if (!s.customStart || !s.customEnd || !isIsoDate(s.customStart) || !isIsoDate(s.customEnd)) return { error: 'Angiv både start- og slutdato (åååå-mm-dd).' }
    if (s.customStart > s.customEnd) return { error: 'Startdatoen skal ligge før slutdatoen.' }
    if (s.customEnd > latest) return { error: `Slutdatoen ${s.customEnd} ligger efter de seneste finaliserede data (${latest}).` }
    start = s.customStart; end = s.customEnd
  } else {
    const n = s.mode === '3m' ? 90 : 28
    end = latest; start = addDays(latest, -(n - 1))
  }
  const n = daysBetween(start, end)
  if (n > 400) return { error: 'Perioden er for lang (maks. 400 dage).' }
  const pEnd = addDays(start, -1), pStart = addDays(pEnd, -(n - 1))
  return { current: { start, end, days: n }, previous: { start: pStart, end: pEnd, days: n } }
}

// GSC gemmer 16 måneders data. Sammenligningsperioden må ikke ligge længere tilbage.
export function checkRetention(prev: DateRange, today: string): string | null {
  const limit = addDays(today, -16 * 30)
  return prev.start < limit ? `Sammenligningsperioden (${prev.start}) ligger uden for de ca. 16 måneders data, GSC gemmer.` : null
}

export const periodLabel = (r: DateRange) => `${r.start} – ${r.end}`

// ── URL-vagt: kun autoriserede domæner ──────────────────────────────────────────────────────────
export function allowedHostsFrom(env: string | undefined): string[] {
  return (env || 'hounisen.com').split(',').map(x => x.trim().toLowerCase()).filter(Boolean)
}
export function hostAllowed(url: string, allowed: string[]): boolean {
  let h = ''
  try { const u = new URL(url); if (u.protocol !== 'https:' && u.protocol !== 'http:') return false; if (u.username || u.password) return false; h = u.hostname.toLowerCase() } catch { return false }
  return allowed.some(a => h === a || h.slice(-(a.length + 1)) === '.' + a)
}

// Egenskab (siteUrl) må kun være en, der svarer til det autoriserede domæne
export function siteAllowed(site: string, allowed: string[]): boolean {
  const s = (site || '').trim().toLowerCase()
  if (s.indexOf('sc-domain:') === 0) { const d = s.slice('sc-domain:'.length); return allowed.indexOf(d) >= 0 }
  return hostAllowed(s, allowed)
}

// ── Svar fra searchAnalytics.query ───────────────────────────────────────────────────────────────
export interface RawRow { keys?: string[]; clicks?: number; impressions?: number; ctr?: number; position?: number }
export const rowToKpi = (r: RawRow | undefined | null): Kpi | null => (r && isFinite(Number(r.clicks)) && isFinite(Number(r.impressions)))
  ? { clicks: Number(r.clicks), impressions: Number(r.impressions), ctr: r.ctr != null && isFinite(Number(r.ctr)) ? Number(r.ctr) : (Number(r.impressions) > 0 ? Number(r.clicks) / Number(r.impressions) : null), position: r.position != null && isFinite(Number(r.position)) ? Number(r.position) : null }
  : null

// Uden dimensioner returnerer GSC højst én samlet række. Ingen række = ingen data (ikke nul).
export const totalFromRows = (rows: RawRow[] | undefined): Kpi | null => (rows && rows.length > 0 ? rowToKpi(rows[0]) : null)

export function mergeQueries(cur: RawRow[] | undefined, prev: RawRow[] | undefined): ApiQueryRow[] {
  const map: Record<string, ApiQueryRow> = {}
  const order: string[] = []
  const add = (rows: RawRow[] | undefined, slot: 'cur' | 'prev') => {
    ;(rows || []).forEach(r => {
      const q = (r.keys && r.keys[0]) || ''
      if (!q) return
      const k = q.toLowerCase()
      if (!map[k]) { map[k] = { query: q, cur: null, prev: null }; order.push(k) }
      map[k][slot] = rowToKpi(r)
    })
  }
  add(cur, 'cur'); add(prev, 'prev')
  return order.map(k => map[k]).sort((a, b) => ((b.cur ? b.cur.impressions : 0) - (a.cur ? a.cur.impressions : 0)))
}

// ── Mapping til de eksisterende GSC-strukturer (forespørgsel × side), så al validering og alle analyser genbruges ──
export function toPageRows(res: GscApiResult): GscPageRow[] {
  const curL = periodLabel(res.periods.current), prevL = periodLabel(res.periods.previous)
  const rows: GscPageRow[] = []
  res.queries.forEach(q => {
    if (q.cur) rows.push({ query: q.query, page: res.url, period: curL, clicks: q.cur.clicks, impressions: q.cur.impressions, ctr: q.cur.ctr, position: q.cur.position })
    if (q.prev) rows.push({ query: q.query, page: res.url, period: prevL, clicks: q.prev.clicks, impressions: q.prev.impressions, ctr: q.prev.ctr, position: q.prev.position })
  })
  return rows
}

export function toPageMeta(res: GscApiResult): GscPageParse & { periodInfo: PeriodInfo } {
  const curL = periodLabel(res.periods.current), prevL = periodLabel(res.periods.previous)
  const defs: PeriodDef[] = [
    { label: prevL, start: res.periods.previous.start, end: res.periods.previous.end, hint: 'tidligere' },
    { label: curL, start: res.periods.current.start, end: res.periods.current.end, hint: 'ny' },
  ]
  const rows = toPageRows(res)
  const pairs: Record<string, true> = {}
  rows.forEach(r => { pairs[r.query.toLowerCase() + '|' + r.page] = true })
  return {
    rows, periods: [prevL, curL], periodSource: 'filtre', warnings: res.limitations.slice(), dataRows: rows.length, skippedRows: 0, pairs: Object.keys(pairs).length,
    periodInfo: { status: 'ok', current: curL, previous: prevL, periods: defs },
  }
}

// ── KPI-ændringer til visning ────────────────────────────────────────────────────────────────────
export interface KpiDelta { label: string; value: string; change: string; dir: 'bedre' | 'værre' | 'uændret' | 'ukendt' }
const nf = (n: number, d = 0) => n.toLocaleString('da-DK', { minimumFractionDigits: d, maximumFractionDigits: d })
const pct = (n: number | null, d = 1) => (n == null ? '–' : nf(n * 100, d) + ' %')
const signed = (n: number, d = 0) => (n > 0 ? '+' : n < 0 ? '−' : '±') + nf(Math.abs(n), d)

export function kpiDeltas(cur: Kpi | null, prev: Kpi | null): KpiDelta[] {
  const rel = (a: number, b: number): { change: string; dir: KpiDelta['dir'] } => {
    if (b <= 0) return { change: 'ingen sammenligning', dir: 'ukendt' }
    const p = (a - b) / b * 100
    return { change: signed(p, Math.abs(p) < 10 ? 1 : 0) + ' %', dir: Math.abs(p) < 0.5 ? 'uændret' : p > 0 ? 'bedre' : 'værre' }
  }
  if (!cur) return [
    { label: 'Klik', value: '–', change: 'ingen data', dir: 'ukendt' }, { label: 'Visninger', value: '–', change: 'ingen data', dir: 'ukendt' },
    { label: 'CTR', value: '–', change: 'ingen data', dir: 'ukendt' }, { label: 'Gns. position', value: '–', change: 'ingen data', dir: 'ukendt' },
  ]
  const c = prev ? rel(cur.clicks, prev.clicks) : { change: 'ingen sammenligning', dir: 'ukendt' as const }
  const i = prev ? rel(cur.impressions, prev.impressions) : { change: 'ingen sammenligning', dir: 'ukendt' as const }
  let ctr: { change: string; dir: KpiDelta['dir'] } = { change: 'ingen sammenligning', dir: 'ukendt' }
  if (prev && cur.ctr != null && prev.ctr != null) { const d = (cur.ctr - prev.ctr) * 100; ctr = { change: signed(d, 1) + ' procentpoint', dir: Math.abs(d) < 0.05 ? 'uændret' : d > 0 ? 'bedre' : 'værre' } }
  let pos: { change: string; dir: KpiDelta['dir'] } = { change: 'ingen sammenligning', dir: 'ukendt' }
  if (prev && cur.position != null && prev.position != null) { const d = cur.position - prev.position; pos = { change: (d > 0 ? '+' : d < 0 ? '−' : '±') + nf(Math.abs(d), 1) + (d < 0 ? ' (bedre)' : d > 0 ? ' (dårligere)' : ''), dir: Math.abs(d) < 0.05 ? 'uændret' : d < 0 ? 'bedre' : 'værre' } }
  return [
    { label: 'Klik', value: nf(cur.clicks), ...c },
    { label: 'Visninger', value: nf(cur.impressions), ...i },
    { label: 'CTR', value: pct(cur.ctr), ...ctr },
    { label: 'Gns. position', value: cur.position != null ? nf(cur.position, 1) : '–', ...pos },
  ]
}

// Kort, forsigtig beskrivelse af udviklingen – kun observation, aldrig årsag.
export function performanceSentence(cur: Kpi | null, prev: Kpi | null, days: number): string {
  if (!cur) return ''
  if (!prev || prev.impressions <= 0) return `Siden har ${nf(cur.clicks)} klik og ${nf(cur.impressions)} visninger de seneste ${days} dage; der er ikke tilstrækkeligt grundlag til at sammenligne med den foregående periode.`
  const d = kpiDeltas(cur, prev)
  const part = (k: KpiDelta, word: string) => `${word} ${k.change.indexOf('ingen') === 0 ? 'uden sammenligning' : k.change.replace(' (bedre)', '').replace(' (dårligere)', '')}`
  const small = cur.impressions < 100 && prev.impressions < 100
  const base = `Seneste ${days} dage mod de foregående ${days}: ${part(d[0], 'klik')}, ${part(d[1], 'visninger')}, CTR ${d[2].change}, position ${d[3].change.replace(' (bedre)', ' – bedre').replace(' (dårligere)', ' – dårligere')}.`
  return small ? base + ' Grundlaget er lille, så udsving siger lidt.' : base
}

// ── Begrænsninger, der altid skal vises ──────────────────────────────────────────────────────────
export function standardLimitations(s: GscSettings): string[] {
  const out = [
    'Datoer i Search Console følger Pacific Time.',
    'Search Console udelader anonymiserede forespørgsler; summen af søgeordsrækkerne er ikke sidens samlede trafik. Samlet URL-performance er hentet som separat forespørgsel.',
    'Forespørgselslisten er begrænset til de øverste rækker (API\'et garanterer ikke alle).',
  ]
  if (s.device !== 'ALL') out.push(`Kun enhedstypen ${s.device.toLowerCase()}.`)
  return out
}

export function filtersLabel(r: Pick<GscApiResult, 'country' | 'device' | 'searchType'>): string {
  const country = r.country ? (r.country === 'dnk' ? 'Danmark' : r.country.toUpperCase()) : 'alle lande'
  const dev = r.device === 'ALL' ? 'alle enheder' : r.device === 'DESKTOP' ? 'computer' : r.device === 'MOBILE' ? 'mobil' : 'tablet'
  return `${country} · Google Web Search · ${dev}`
}
