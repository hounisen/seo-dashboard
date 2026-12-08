// Deterministiske vurderinger af en sideversion: søgeord, interne links og søgeintention.
// Ingen eksterne kald. Tallene er checklister – ikke en forudsigelse af placeringer.
import { countOccurrences, toPlainText } from '@/lib/seoEngine'
import type { SerpAnalysis } from '@/lib/serpAnalysis'

export interface VersionText { title: string; meta: string; h1: string; body: string }
export interface CheckRow { label: string; earned: number; max: number; note: string }
export interface Rating {
  score: number | null // 0–100, null = ikke vurderet
  rows: CheckRow[]
  notes: string[]
}

const total = (rows: CheckRow[]) => {
  const max = rows.reduce((s, r) => s + r.max, 0)
  const got = rows.reduce((s, r) => s + r.earned, 0)
  return max > 0 ? Math.round((got / max) * 100) : null
}
const words = (t: string) => (t.toLowerCase().match(/[a-zæøå0-9]+/g) || [])
const h2Lines = (md: string) => (md || '').split('\n').filter(l => /^##\s/.test(l.trim())).map(l => l.replace(/^#+\s*/, ''))

// ── Søgeord ────────────────────────────────────────────────────────────────
export function rateKeywords(v: VersionText, target: string, semantic: string[]): Rating {
  const t = (target || '').trim()
  if (!t) return { score: null, rows: [], notes: ['Intet hovedsøgeord angivet – søgeord kan ikke vurderes.'] }
  const plain = toPlainText(v.body)
  const first100 = words(plain).slice(0, 100).join(' ')
  const h2s = h2Lines(v.body)
  const cnt = countOccurrences(plain, t)
  const wc = words(plain).length
  const density = wc > 0 ? (cnt / wc) * 100 : 0
  const rows: CheckRow[] = [
    { label: 'Hovedsøgeord i title', earned: countOccurrences(v.title, t) > 0 ? 20 : 0, max: 20, note: '' },
    { label: 'Hovedsøgeord i H1', earned: countOccurrences(v.h1, t) > 0 ? 20 : 0, max: 20, note: '' },
    { label: 'Hovedsøgeord i meta description', earned: countOccurrences(v.meta, t) > 0 ? 10 : 0, max: 10, note: '' },
    { label: 'Hovedsøgeord i de første ~100 ord', earned: countOccurrences(first100, t) > 0 ? 10 : 0, max: 10, note: '' },
    { label: 'Hovedsøgeord i mindst én H2', earned: h2s.some(h => countOccurrences(h, t) > 0) ? 10 : 0, max: 10, note: h2s.length === 0 ? 'ingen H2' : '' },
    { label: 'Hovedsøgeord nævnt mindst 2 gange (højst ca. 3 % af ordene)', earned: cnt >= 2 && density <= 3 ? 10 : cnt === 1 ? 5 : 0, max: 10, note: `${cnt} gange (${density.toLocaleString('da-DK', { maximumFractionDigits: 1 })} % af ordene)` },
  ]
  const notes: string[] = []
  if (density > 3) notes.push('Hovedsøgeordet fylder over 3 % af teksten – risiko for overoptimering. Pointen i det sidste punkt trækkes derfor ikke ind.')
  if (semantic.length > 0) {
    const cov = semantic.filter(k => countOccurrences(plain, k) > 0 || countOccurrences(v.title + ' ' + v.h1 + ' ' + v.meta, k) > 0).length
    rows.push({ label: `Semantiske søgeord dækket (${cov}/${semantic.length})`, earned: Math.round((cov / semantic.length) * 20), max: 20, note: cov === semantic.length ? '' : 'mangler: ' + semantic.filter(k => countOccurrences(plain, k) === 0 && countOccurrences(v.title + ' ' + v.h1 + ' ' + v.meta, k) === 0).slice(0, 5).join(', ') })
  } else notes.push('Ingen semantiske søgeord angivet – kun hovedsøgeordet er vurderet.')
  return { score: total(rows), rows, notes }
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
    { label: 'Mindst ét internt link', earned: internal.length >= 1 ? 30 : 0, max: 30, note: `${internal.length} fundet` },
    { label: 'Mindst 3 interne links', earned: Math.min(internal.length, 3) * 10 > 30 ? 30 : Math.min(internal.length, 3) * 10, max: 30, note: '' },
    { label: 'Mindst 2 forskellige destinationer', earned: uniq.length >= 2 ? 20 : 0, max: 20, note: `${uniq.length} unikke` },
    { label: 'Beskrivende ankertekst (ikke «læs mere»/«her»)', earned: internal.length === 0 ? 0 : Math.round((1 - generic.length / internal.length) * 20), max: 20, note: generic.length > 0 ? `${generic.length} generiske` : '' },
  ]
  const notes = [
    'Tæller kun links i selve indholdet i markdown-format [tekst](/url) – ikke menu, footer eller links, der kun findes som hyperlink i en Word-fil. Relevansen af destinationerne vurderes ikke.',
  ]
  return { score: total(rows), rows, notes, links }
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
}

export function rateIntent(v: VersionText, serp: SerpAnalysis | null | undefined): IntentRating {
  const plain = toPlainText(v.title + ' ' + v.meta + ' ' + v.h1 + ' ' + v.body)
  const comm = (plain.match(COMM) || []).length
  const info = (plain.match(INFO) || []).length
  const lean: IntentRating['lean'] = comm + info < 2 ? 'uklar' : comm >= info * 2 ? 'kommerciel' : info >= comm * 2 ? 'informativ' : 'blandet'
  const notes: string[] = ['Tekstsignaler er ord og mønstre – ikke en vurdering af, om siden faktisk besvarer søgerens behov.']
  if (!serp || serp.status !== 'ok') {
    return { score: null, rows: [], notes: ['Søgeintentionen er ikke vurderet: der er ingen SERP-data for hovedsøgeordet (hent SERP under Keywords). Teksten læner sig ' + (lean === 'uklar' ? 'ikke tydeligt mod noget' : 'mod ' + lean) + '.', ...notes], serpIntent: null, lean, assessed: false }
  }
  const wantInfo = serp.dominant === 'artikel' || serp.softIntent
  const wantComm = !wantInfo
  const wc = words(plain).length
  const h2 = h2Lines(v.body)
  const rows: CheckRow[] = []
  if (wantComm) {
    rows.push({ label: 'Teksten læner sig mod kommerciel intention', earned: lean === 'kommerciel' ? 40 : lean === 'blandet' ? 25 : lean === 'uklar' ? 10 : 0, max: 40, note: `${comm} kommercielle vs. ${info} informative signalord` })
    rows.push({ label: 'Handlingsopfordring / næste skridt (køb, bestil, kontakt)', earned: comm >= 2 ? 30 : comm === 1 ? 15 : 0, max: 30, note: '' })
    rows.push({ label: 'Struktureret med H2-sektioner', earned: h2.length >= 3 ? 30 : h2.length >= 1 ? 15 : 0, max: 30, note: `${h2.length} H2` })
  } else {
    rows.push({ label: 'Teksten læner sig mod informativ intention', earned: lean === 'informativ' ? 40 : lean === 'blandet' ? 25 : lean === 'uklar' ? 10 : 0, max: 40, note: `${info} informative vs. ${comm} kommercielle signalord` })
    rows.push({ label: 'Tilstrækkelig dybde (mindst ca. 300 ord)', earned: wc >= 300 ? 30 : wc >= 150 ? 15 : 0, max: 30, note: `${wc} ord` })
    rows.push({ label: 'Struktureret med H2-sektioner', earned: h2.length >= 3 ? 30 : h2.length >= 1 ? 15 : 0, max: 30, note: `${h2.length} H2` })
  }
  if (serp.uncertain) notes.push('SERP-klassifikationen er usikker (få resultater eller sidetype gættet) – tag vurderingen med forbehold.')
  return { score: total(rows), rows, notes, serpIntent: serp.probableIntent, lean, assessed: true }
}
