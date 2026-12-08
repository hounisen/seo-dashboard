// Arbejdshistorik og effektmåling efter publicering. Ren logik uden netværk.
// Observation er aldrig dokumentation for årsagssammenhæng: formuleringerne er bevidst forsigtige.
import { normUrl, type GscPageRow, type PeriodInfo } from '@/lib/overlap'

export const HISTORY_KEY = 'seoHistory'
export const METHOD_VERSION = '2026-12-revision-1'
export const HISTORY_FORMAT = 1

export interface Totals { clicks: number; impressions: number; ctr: number | null; position: number | null }
export interface KwSlot { keyword: string; clicks: number; impressions: number; position: number | null }
export interface Snapshot { periodLabel: string; days: number | null; start: string | null; end: string | null; url: Totals | null; keywords: KwSlot[]; filters: string; source: string }
export interface Measurement { id: string; label: '28 dage' | '56 dage' | 'andet'; addedAt: string; snap: Snapshot }
export interface Version { title: string; meta: string; h1: string; body: string }
export interface HistoryEntry {
  id: string
  url: string
  approvedAt: string
  original: Version
  approved: Version
  publishedAt: string | null // faktisk publiceringsdato (YYYY-MM-DD), angivet manuelt
  primaryKeyword: string
  secondaryKeywords: string[]
  purpose: string
  otherChanges: string // øvrige kendte ændringer i perioden (tekst)
  baseline: Snapshot | null
  methodVersion: string
  settings: { pageType: string; analysisMode: string }
  measurements: Measurement[]
}
export interface HistoryFile { format: number; exportedAt: string; methodVersion: string; entries: HistoryEntry[]; work?: unknown; relevance?: unknown; suggestions?: unknown }

const daysBetween = (a: string, b: string) => {
  const x = Date.parse(a), y = Date.parse(b)
  return isFinite(x) && isFinite(y) && y >= x ? Math.round((y - x) / 86400000) + 1 : null
}
export const addDays = (iso: string, n: number) => { const t = Date.parse(iso); return isFinite(t) ? new Date(t + n * 86400000).toISOString().slice(0, 10) : '' }

function totalsOf(rows: GscPageRow[]): Totals | null {
  if (rows.length === 0) return null
  const clicks = rows.reduce((a, r) => a + r.clicks, 0), impressions = rows.reduce((a, r) => a + r.impressions, 0)
  const pw = rows.filter(r => r.position != null && r.impressions > 0)
  const wi = pw.reduce((a, r) => a + r.impressions, 0)
  // Placering vægtes efter visninger – aldrig et simpelt gennemsnit af rækker
  const position = wi > 0 ? pw.reduce((a, r) => a + (r.position as number) * r.impressions, 0) / wi : null
  return { clicks, impressions, ctr: impressions > 0 ? clicks / impressions : null, position }
}

// Fanger URL'ens tal for den aktuelle periode i den indlæste GSC-fil
export function snapshotFromGsc(gscPages: GscPageRow[] | undefined, info: PeriodInfo | undefined, url: string): { ok: true; snap: Snapshot } | { ok: false; reason: string } {
  if (!gscPages || gscPages.length === 0) return { ok: false, reason: 'Ingen GSC-fil (forespørgsel × side) er indlæst.' }
  if (!info || info.status === 'uklar' || !info.current) return { ok: false, reason: info?.error || 'Perioden i GSC-filen kan ikke identificeres entydigt – måling stoppet.' }
  const me = normUrl(url)
  if (!me) return { ok: false, reason: 'URL mangler.' }
  const rows = gscPages.filter(r => normUrl(r.page) === me && r.period === info.current)
  if (rows.length === 0) return { ok: false, reason: 'Den analyserede URL findes ikke i GSC-filens aktuelle periode – ingen tal tilskrives siden.' }
  const def = info.periods.find(p => p.label === info.current)
  const byKw: Record<string, GscPageRow[]> = {}
  rows.forEach(r => { const k = r.query.toLowerCase().trim(); (byKw[k] = byKw[k] || []).push(r) })
  const keywords: KwSlot[] = Object.keys(byKw).map(k => { const t = totalsOf(byKw[k])!; return { keyword: byKw[k][0].query, clicks: t.clicks, impressions: t.impressions, position: t.position } }).sort((a, b) => b.impressions - a.impressions)
  return { ok: true, snap: { periodLabel: info.current, days: def ? daysBetween(def.start, def.end) : null, start: def?.start ?? null, end: def?.end ?? null, url: totalsOf(rows), keywords, filters: 'ukendt (ikke angivet i filen)', source: 'GSC-eksport (forespørgsel × side)' } }
}

export function newEntry(a: { url: string; original: Version; approved: Version; publishedAt: string | null; primaryKeyword: string; secondaryKeywords: string[]; purpose: string; otherChanges: string; baseline: Snapshot | null; settings: HistoryEntry['settings'] }): HistoryEntry {
  return { id: 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), approvedAt: new Date().toISOString(), methodVersion: METHOD_VERSION, measurements: [], ...a }
}

export function dueDates(e: HistoryEntry): { d28: string; d56: string } | null {
  return e.publishedAt ? { d28: addDays(e.publishedAt, 28), d56: addDays(e.publishedAt, 56) } : null
}

export type Outcome = 'observeret fremgang' | 'observeret tilbagegang' | 'ingen tydelig ændring' | 'utilstrækkeligt datagrundlag'
export interface MetricRow { label: string; base: string; now: string; abs: string; pct: string }
export interface Comparison {
  outcome: Outcome
  problems: string[] // hvorfor perioderne ikke er sammenlignelige
  notes: string[]
  url: MetricRow[]
  fixedKeywords: { keyword: string; base: KwSlot; now: KwSlot | null }[]
  fixedTotals: { base: Totals; now: Totals | null; missing: number } | null
}

const MIN_BASE_IMPRESSIONS = 100
const fmt = (n: number | null, d = 0) => (n == null ? '–' : n.toLocaleString('da-DK', { minimumFractionDigits: d, maximumFractionDigits: d }))
const pctTxt = (a: number | null, b: number | null) => (a == null || b == null || a === 0 ? '–' : `${((b - a) / a * 100) >= 0 ? '+' : ''}${fmt(((b - a) / a) * 100, 0)} %`) // aldrig procent fra nul
const absTxt = (a: number | null, b: number | null, d = 0) => (a == null || b == null ? '–' : `${b - a >= 0 ? '+' : ''}${fmt(b - a, d)}`)

export function compareSnapshots(e: HistoryEntry, m: Measurement): Comparison {
  const base = e.baseline, now = m.snap
  const problems: string[] = [], notes: string[] = []
  const empty: Comparison = { outcome: 'utilstrækkeligt datagrundlag', problems, notes, url: [], fixedKeywords: [], fixedTotals: null }
  if (!base || !base.url) { problems.push('Der er ingen GSC-baseline for denne version (ingen URL-data fra før ændringen).'); return empty }
  if (!now.url) { problems.push('Målingen indeholder ingen data for URL\'en.'); return empty }
  if (base.days == null || now.days == null) problems.push('Antal dage i en af perioderne kan ikke udledes – perioderne kan ikke bekræftes som sammenlignelige.')
  else if (Math.abs(base.days - now.days) > Math.max(2, Math.round(base.days * 0.15))) problems.push(`Perioderne er ikke lige lange (${base.days} mod ${now.days} dage) – absolutte ændringer er ikke sammenlignelige.`)
  if (e.publishedAt && now.start && now.start < e.publishedAt) problems.push(`Måleperioden starter (${now.start}) før den angivne publiceringsdato (${e.publishedAt}) og dækker dermed tiden før ændringen.`)
  if (!e.publishedAt) problems.push('Publiceringsdato er ikke angivet – målingen kan ikke placeres efter ændringen.')
  if (base.periodLabel === now.periodLabel) problems.push('Baseline og måling er samme periode.')
  if (base.url.impressions < MIN_BASE_IMPRESSIONS) notes.push(`Lille datamængde i baseline (${fmt(base.url.impressions)} visninger) – vægt på absolutte ændringer, ikke procent.`)
  const row = (label: string, a: number | null, b: number | null, d = 0): MetricRow => ({ label, base: fmt(a, d), now: fmt(b, d), abs: absTxt(a, b, d), pct: pctTxt(a, b) })
  const url = [
    row('Klik', base.url.clicks, now.url.clicks), row('Visninger', base.url.impressions, now.url.impressions),
    { label: 'CTR (klik ÷ visninger)', base: base.url.ctr == null ? '–' : fmt(base.url.ctr * 100, 2) + ' %', now: now.url.ctr == null ? '–' : fmt(now.url.ctr * 100, 2) + ' %', abs: base.url.ctr == null || now.url.ctr == null ? '–' : `${now.url.ctr >= base.url.ctr ? '+' : ''}${fmt((now.url.ctr - base.url.ctr) * 100, 2)} pkt.`, pct: '–' },
    { ...row('Placering (vægtet efter visninger)', base.url.position, now.url.position, 1), pct: '–' },
  ]
  // Det samme faste udvalg af søgeord før og efter (top 10 efter visninger i baseline). Manglende værdier er ukendte, ikke nul.
  const fixed = base.keywords.slice(0, 10).map(b => ({ keyword: b.keyword, base: b, now: now.keywords.find(k => k.keyword.toLowerCase().trim() === b.keyword.toLowerCase().trim()) ?? null }))
  const present = fixed.filter(f => f.now)
  const fixedTotals = present.length > 0 ? {
    base: { clicks: present.reduce((a, f) => a + f.base.clicks, 0), impressions: present.reduce((a, f) => a + f.base.impressions, 0), ctr: null, position: null } as Totals,
    now: { clicks: present.reduce((a, f) => a + f.now!.clicks, 0), impressions: present.reduce((a, f) => a + f.now!.impressions, 0), ctr: null, position: null } as Totals,
    missing: fixed.length - present.length,
  } : null
  if (fixed.length - present.length > 0) notes.push(`${fixed.length - present.length} af de faste søgeord findes ikke i målingen – de er udeladt af det faste udvalg og behandles ikke som nul.`)
  notes.push('Sammenligningen viser observeret udvikling og er ikke dokumentation for, at ændringen har forårsaget den. Sæson, indeksering, algoritmeændringer, konkurrenter og øvrige ændringer kan have påvirket tallene.')
  if (e.otherChanges.trim()) notes.push(`Øvrige kendte ændringer i perioden: ${e.otherChanges.trim()}`)
  let outcome: Outcome
  if (problems.length > 0) outcome = 'utilstrækkeligt datagrundlag'
  else {
    const dc = now.url.clicks - base.url.clicks
    const rel = base.url.clicks > 0 ? dc / base.url.clicks : null
    const clear = Math.abs(dc) >= 10 && (rel == null || Math.abs(rel) >= 0.2) && base.url.impressions >= MIN_BASE_IMPRESSIONS
    outcome = !clear ? 'ingen tydelig ændring' : dc > 0 ? 'observeret fremgang' : 'observeret tilbagegang'
  }
  return { outcome, problems, notes, url, fixedKeywords: fixed, fixedTotals }
}

// ── Import/eksport ──────────────────────────────────────────────────────────
export function exportHistory(entries: HistoryEntry[], extra: { work?: unknown; relevance?: unknown; suggestions?: unknown }): string {
  const f: HistoryFile = { format: HISTORY_FORMAT, exportedAt: new Date().toISOString(), methodVersion: METHOD_VERSION, entries, ...extra }
  return JSON.stringify(f, null, 2)
}

const isStr = (x: unknown): x is string => typeof x === 'string'
const isVersion = (v: any): v is Version => !!v && isStr(v.title) && isStr(v.meta) && isStr(v.h1) && isStr(v.body)
const isEntry = (e: any): e is HistoryEntry => !!e && isStr(e.id) && isStr(e.url) && isStr(e.approvedAt) && isVersion(e.original) && isVersion(e.approved) && Array.isArray(e.measurements) && Array.isArray(e.secondaryKeywords)

export function parseHistoryFile(text: string): { ok: true; file: HistoryFile } | { ok: false; error: string } {
  if (text.length > 8_000_000) return { ok: false, error: 'Filen er for stor (over 8 MB).' }
  let j: any
  try { j = JSON.parse(text) } catch { return { ok: false, error: 'Filen er ikke gyldig JSON.' } }
  if (!j || typeof j !== 'object' || j.format !== HISTORY_FORMAT || !Array.isArray(j.entries)) return { ok: false, error: 'Filen er ikke en eksport fra dette dashboard (format ukendt).' }
  const bad = j.entries.filter((e: unknown) => !isEntry(e)).length
  if (bad > 0) return { ok: false, error: `${bad} poster i filen er ugyldige – importen er afbrudt, og intet er ændret.` }
  return { ok: true, file: j as HistoryFile }
}

// Flet ind: samme id → den med flest målinger / nyeste godkendelse vinder. Intet slettes.
export function mergeEntries(have: HistoryEntry[], incoming: HistoryEntry[]): HistoryEntry[] {
  const out = have.slice()
  incoming.forEach(n => {
    const i = out.findIndex(x => x.id === n.id)
    if (i < 0) out.push(n)
    else if (n.measurements.length > out[i].measurements.length) out[i] = n
  })
  return out
}
