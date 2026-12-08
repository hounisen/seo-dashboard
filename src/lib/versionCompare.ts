// Deterministiske vurderinger af en sideversion: søgeord, interne links og søgeintention.
// Ingen eksterne kald. Tallene er checklister – ikke en forudsigelse af placeringer.
import { countOccurrences, toPlainText } from '@/lib/seoEngine'
import type { SerpAnalysis } from '@/lib/serpAnalysis'

export interface VersionText { title: string; meta: string; h1: string; body: string }
export interface CheckRow { label: string; ok: boolean | null; note: string } // ok=null: ren observation
export interface Rating {
  summary: string // fx «4 af 5 dækket» – aldrig en procentscore
  passed: number | null
  total: number | null
  rows: CheckRow[]
  notes: string[]
}

const words = (t: string) => (t.toLowerCase().match(/[a-zæøå0-9]+/g) || [])
const h2Lines = (md: string) => (md || '').split('\n').filter(l => /^##\s/.test(l.trim())).map(l => l.replace(/^#+\s*/, ''))

// ── Søgeord ────────────────────────────────────────────────────────────────
export function rateKeywords(v: VersionText, target: string, semantic: string[]): Rating {
  const t = (target || '').trim()
  if (!t) return { summary: 'ikke vurderet', passed: null, total: null, rows: [], notes: ['Intet hovedsøgeord angivet – dækning kan ikke vurderes.'] }
  const plain = toPlainText(v.body)
  const cnt = countOccurrences(plain, t)
  const wc = words(plain).length
  const density = wc > 0 ? (cnt / wc) * 100 : 0
  const head = v.title + ' ' + v.h1 + ' ' + v.meta
  const rows: CheckRow[] = [
    { label: 'Hovedsøgeord i title', ok: countOccurrences(v.title, t) > 0, note: '' },
    { label: 'Hovedsøgeord i H1', ok: countOccurrences(v.h1, t) > 0, note: '' },
    { label: 'Hovedsøgeord i meta description', ok: countOccurrences(v.meta, t) > 0, note: '' },
    { label: 'Hovedsøgeord dækket naturligt i teksten', ok: cnt >= 1, note: 'Antal forekomster belønnes ikke' },
  ]
  const missing: string[] = []
  semantic.forEach(k => { if (countOccurrences(plain, k) === 0 && countOccurrences(head, k) === 0) missing.push(k) })
  if (semantic.length > 0) rows.push({ label: `Semantiske søgeord dækket (${semantic.length - missing.length}/${semantic.length})`, ok: missing.length === 0, note: missing.length ? 'mangler: ' + missing.slice(0, 5).join(', ') : '' })
  const passed = rows.filter(r => r.ok).length
  const notes = [`Observation: hovedsøgeordet nævnes ${cnt} gange (${density.toLocaleString('da-DK', { maximumFractionDigits: 1 })} % af ordene). Gentagelser og tæthed er ikke et kvalitetsmål.`]
  if (density > 3) notes.push('Høj tæthed kan læses som unaturligt – vurdér teksten manuelt.')
  if (semantic.length === 0) notes.push('Ingen semantiske søgeord angivet – kun hovedsøgeordet er vurderet.')
  return { summary: `${passed} af ${rows.length} dækket`, passed, total: rows.length, rows, notes }
}

// ── Interne links ──────────────────────────────────────────────────────────
export interface LinkInfo { text: string; href: string; internal: boolean }
const GENERIC_ANCHOR = /^(klik her|læs mere|læs her|her|se mere|mere|link|read more|click here|more)$/i

export function extractLinks(md: string, pageUrl: string): LinkInfo[] {
  const out: LinkInfo[] = []
  const host = (pageUrl || '').replace(/^https?:\/\//i, '').split('/')[0].replace(/^www\./i, '').toLowerCase()
  const push = (text: string, href: string) => {
    const h = href.trim()
    if (!h || /^(#|mailto:|tel:|javascript:)/i.test(h)) return
    let internal = true
    const m = h.match(/^https?:\/\/([^/?#]+)/i)
    if (m) internal = !!host && m[1].replace(/^www\./i, '').toLowerCase() === host
    else if (/^\/\//.test(h)) internal = false
    out.push({ text: text.replace(/\s+/g, ' ').trim(), href: h.split('#')[0], internal })
  }
  const mdRe = /(!?)\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g
  let m: RegExpExecArray | null
  while ((m = mdRe.exec(md || '')) !== null) { if (m[1] !== '!') push(m[2], m[3]) }
  const aRe = /<a\s[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
  while ((m = aRe.exec(md || '')) !== null) push(m[2].replace(/<[^>]+>/g, ''), m[1])
  return out
}

export function rateInternalLinks(v: VersionText, pageUrl: string): Rating & { links: LinkInfo[] } {
  const links = extractLinks(v.body, pageUrl)
  const internal = links.filter(l => l.internal)
  const uniq: string[] = []
  internal.forEach(l => { if (uniq.indexOf(l.href) < 0) uniq.push(l.href) })
  const generic = internal.filter(l => !l.text || GENERIC_ANCHOR.test(l.text))
  const rows: CheckRow[] = [
    { label: 'Interne links i hovedindholdet', ok: null, note: `${internal.length} links til ${uniq.length} forskellige destinationer` },
    { label: 'Ankertekst', ok: internal.length === 0 ? null : generic.length === 0, note: internal.length === 0 ? 'ingen links' : generic.length === 0 ? 'alle ankertekster er beskrivende' : `${generic.length} generiske (fx «læs mere», «her») – overvej tydeligere tekst` },
  ]
  const notes = [
    'Ingen score: antal links dokumenterer ikke relevans. Vurdér selv, om destinationerne hjælper brugeren videre og passer til kategori-, produkt- og vidensstrukturen. Destinationerne er ikke verificeret her.',
    'Kun links i selve indholdet i markdown-format [tekst](/url) tælles – ikke menu, footer eller hyperlinks, der kun findes i en Word-fil. Manglende menu-/footer-links i scrapet data er ikke bevis for manglende intern linking på siden.',
  ]
  return { summary: `${internal.length} interne links`, passed: null, total: null, rows, notes, links }
}

export function linkDiff(cur: LinkInfo[], neu: LinkInfo[]): { added: LinkInfo[]; removed: LinkInfo[] } {
  const key = (l: LinkInfo) => l.href.toLowerCase().replace(/\/$/, '')
  const ck = cur.map(key), nk = neu.map(key)
  return { added: neu.filter(l => ck.indexOf(key(l)) < 0), removed: cur.filter(l => nk.indexOf(key(l)) < 0) }
}

// ── Søgeintention ──────────────────────────────────────────────────────────
const COMM = /\b(køb|bestil|pris|priser|tilbud|levering|leveres|lager|lagerført|kontakt|tilføj|se udvalg|se vores|webshop|rabat|ekskl\.? moms|abonnement)\b/gi
const INFO = /\b(hvad er|hvordan|sådan|guide|vejledning|forklaring|forskel|fordele|ulemper|typer|hvorfor|hvornår|tips)\b/gi

export interface IntentRating extends Rating {
  serpIntent: string | null
  lean: 'kommerciel' | 'informativ' | 'blandet' | 'uklar'
  assessed: boolean
  fit: 'ligner match' | 'mulig afvigelse' | 'blandet søgebillede' | 'uklart' | 'ikke vurderet'
}

export function rateIntent(v: VersionText, serp: SerpAnalysis | null | undefined): IntentRating {
  const plain = toPlainText(v.title + ' ' + v.meta + ' ' + v.h1 + ' ' + v.body)
  const comm = (plain.match(COMM) || []).length
  const info = (plain.match(INFO) || []).length
  const lean: IntentRating['lean'] = comm + info < 2 ? 'uklar' : comm >= info * 2 ? 'kommerciel' : info >= comm * 2 ? 'informativ' : 'blandet'
  const notes: string[] = ['Indikator, ikke en dom: tekstretningen bygger på signalord og er ikke en vurdering af, om siden faktisk besvarer søgerens behov. Sidetype og B2B-relevans afgør, hvad der er rigtigt.']
  if (!serp || serp.status !== 'ok') {
    return { summary: 'ikke vurderet', passed: null, total: null, rows: [{ label: 'Tekstretning', ok: null, note: `${lean} (${comm} kommercielle, ${info} informative signalord)` }], notes: ['Ikke verificeret: ingen SERP-data for hovedsøgeordet. Hent SERP for at sammenligne.', ...notes], serpIntent: null, lean, assessed: false, fit: 'ikke vurderet' }
  }
  const serpInfo = serp.dominant === 'artikel'
  const mixed = serp.softIntent && !serpInfo
  let fit: IntentRating['fit']
  if (lean === 'uklar') fit = 'uklart'
  else if (serp.softIntent && lean === 'kommerciel' && serpInfo) fit = 'mulig afvigelse'
  else if (mixed || lean === 'blandet') fit = 'blandet søgebillede'
  else if ((serpInfo && lean === 'informativ') || (!serpInfo && lean === 'kommerciel')) fit = 'ligner match'
  else fit = 'mulig afvigelse'
  if (serp.uncertain) notes.push('SERP-klassifikationen er usikker (få resultater eller sidetype gættet).')
  if (fit === 'mulig afvigelse') notes.push('En afvigelse er ikke i sig selv en fejl: en B2B-kategoriside kan med rette være kommerciel, selvom søgebilledet er informativt. Overvej evt. en kort vejledende sektion – kun hvis den passer til sidens formål.')
  const rows: CheckRow[] = [
    { label: 'Søgebilledet (SERP)', ok: null, note: serp.probableIntent },
    { label: 'Tekstretning', ok: null, note: `${lean} (${comm} kommercielle, ${info} informative signalord)` },
    { label: 'Vurdering', ok: fit === 'ligner match' ? true : fit === 'mulig afvigelse' ? false : null, note: fit },
  ]
  return { summary: fit, passed: null, total: null, rows, notes, serpIntent: serp.probableIntent, lean, assessed: true, fit }
}
