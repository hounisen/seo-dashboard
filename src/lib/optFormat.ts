// lib/optFormat.ts
// Ren logik til det korte resultatformat i "Sideoptimering": konklusion (BEHOLD / RET / AFKLAR),
// prioriteret plan (max tre primære ændringer, kritiske vises altid), forslagskort og godkendt version.
// Ingen netværk, ingen React – kan testes isoleret.

import { hasFactTokens } from './suggestSafety'

export type Outcome = 'BEHOLD' | 'RET' | 'AFKLAR'
export type CardState = 'ny' | 'anvendt' | 'afvist'
export type CardPriority = 'høj' | 'mellem' | 'lav'
export type CardStatus = 'RET' | 'AFKLAR'

export const MAX_PRIMARY = 3
export const MAX_TOTAL = 6

const lc = (x: string) => (x === 'H1' ? x : x.toLowerCase())
export const ELEMENT_LABEL: Record<string, string> = {
  title: 'Titel', meta: 'Meta-beskrivelse', h1: 'H1', h2: 'Underoverskrift', intro: 'Indledning', body: 'Brødtekst', link: 'Internt link',
}

export interface RawItem {
  element: string
  current: string
  proposed: string
  draft: string
  judgement?: string
  reason?: string
  observation?: string
  source: string
  evidence: string
  placement: string
  verify?: string[]
  isAddition?: boolean
  critical?: boolean
  state: CardState
}

export interface Card {
  index: number // position i den gemte forslagsliste (stabil)
  element: string
  elementLabel: string
  handling: string
  placering: string
  nuvaerende: string
  nuvaerendeNy: boolean // true = ny tekst, ikke eksisterende
  forslag: string
  begrundelse: string
  grundlag: string
  status: CardStatus
  priority: CardPriority
  critical: boolean
  verify: string[]
  state: CardState
}

// Højst n sætninger (uden regex-lookbehind, så koden er ES5-sikker)
export function firstSentences(text: string, n: number): string {
  const t = (text || '').replace(/\s+/g, ' ').trim()
  if (!t) return ''
  const m = t.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g)
  if (!m) return t
  return m.slice(0, n).join('').trim()
}

export function priorityOf(it: Pick<RawItem, 'critical' | 'evidence'>): CardPriority {
  if (it.critical) return 'høj'
  return it.evidence === 'dokumenteret' ? 'mellem' : 'lav'
}

export function handlingFor(it: Pick<RawItem, 'element' | 'current' | 'isAddition'>): string {
  const label = (ELEMENT_LABEL[it.element] || it.element).toLowerCase()
  if (it.element === 'link') return it.current && !it.isAddition ? 'Ret internt link' : 'Tilføj internt link'
  if (it.isAddition || !it.current.trim()) return it.element === 'h2' ? 'Tilføj underoverskrift' : 'Tilføj afsnit'
  return `Erstat ${label}`
}

export function placeringFor(it: Pick<RawItem, 'element' | 'placement'>): string {
  if (it.element === 'title') return 'Sidens titel (<title>)'
  if (it.element === 'meta') return 'Meta-beskrivelse'
  if (it.element === 'h1') return 'H1'
  return it.placement.trim() || (ELEMENT_LABEL[it.element] || it.element)
}

export function toCard(it: RawItem, index: number): Card {
  const verify = it.verify ?? []
  const addition = !!it.isAddition || !it.current.trim()
  const grundlagParts: string[] = []
  if (it.source.trim()) grundlagParts.push(it.source.trim())
  if (it.observation && it.observation.trim()) grundlagParts.push(firstSentences(it.observation, 1))
  return {
    index,
    element: it.element,
    elementLabel: ELEMENT_LABEL[it.element] || it.element,
    handling: handlingFor(it),
    placering: placeringFor(it),
    nuvaerende: addition ? '' : it.current,
    nuvaerendeNy: addition,
    forslag: it.draft,
    begrundelse: firstSentences(it.judgement || it.reason || '', 2),
    grundlag: grundlagParts.join(' – '),
    // RET = tilstrækkeligt dokumenteret til redaktionel godkendelse. AFKLAR = der mangler afgørende oplysninger (fx uverificerede produktpåstande).
    status: verify.length > 0 ? 'AFKLAR' : 'RET',
    priority: priorityOf(it),
    critical: !!it.critical && hasFactTokens(it.current + ' ' + it.proposed),
    verify,
    state: it.state,
  }
}

const PRIO_RANK: Record<CardPriority, number> = { 'høj': 0, mellem: 1, lav: 2 }

// Primære kort: alle kritiske, derefter de bedst rangerede op til MAX_PRIMARY i alt. Resten ligger under "Vis flere".
// Der fyldes aldrig op: færre end tre (eller ingen) er helt i orden.
export function rankCards(cards: Card[]): { primary: Card[]; more: Card[] } {
  const order = cards.slice().sort((a, b) => PRIO_RANK[a.priority] - PRIO_RANK[b.priority] || a.index - b.index)
  const crit = order.filter(c => c.critical)
  const room = Math.max(0, MAX_PRIMARY - crit.length)
  const primary: Card[] = crit.slice()
  let added = 0
  const more: Card[] = []
  for (let i = 0; i < order.length; i++) {
    const c = order[i]
    if (c.critical) continue
    if (added < room) { primary.push(c); added++ } else more.push(c)
  }
  primary.sort((a, b) => PRIO_RANK[a.priority] - PRIO_RANK[b.priority] || a.index - b.index)
  return { primary, more }
}

// Kritiske først (alle bevares), derefter øvrige op til MAX_TOTAL. Bevarer rækkefølgen.
export function capTotal<T extends { critical?: boolean }>(list: T[]): { kept: T[]; dropped: number } {
  if (list.length <= MAX_TOTAL) return { kept: list, dropped: 0 }
  let critCount = 0
  for (let i = 0; i < list.length; i++) if (list[i].critical) critCount++
  let room = Math.max(0, MAX_TOTAL - critCount)
  const kept: T[] = []
  for (let i = 0; i < list.length; i++) {
    const x = list[i]
    if (x.critical) { kept.push(x); continue }
    if (room > 0) { kept.push(x); room-- }
  }
  return { kept, dropped: list.length - kept.length }
}

export interface ConclusionCtx {
  items: RawItem[]
  behold: { behold: boolean; reason: string } | null
  hasProposals: boolean // der findes et gemt forslagssæt (også et tomt "behold")
  contentLoaded: boolean
  present: { title: boolean; meta: boolean; h1: boolean; body: boolean }
  serpMissing: boolean
  gsc: 'ok' | 'ingen' | 'valideringsfejl'
  stale: boolean
  gscSentence?: string // kort, forsigtig observation af GSC-udviklingen (kun hvis validerede data findes)
}

export interface ElementOutcome { label: string; outcome: Outcome; note: string }
export interface Conclusion { sentences: string[]; outcomes: ElementOutcome[]; overall: Outcome }

export function buildConclusion(c: ConclusionCtx): Conclusion {
  const live = c.items.filter(i => i.state !== 'afvist')
  const outcomes: ElementOutcome[] = []
  const names: [string, string, boolean][] = [['title', 'Titel', c.present.title], ['meta', 'Meta-beskrivelse', c.present.meta], ['h1', 'H1', c.present.h1], ['body', 'Brødtekst', c.present.body]]
  for (let i = 0; i < names.length; i++) {
    const key = names[i][0], label = names[i][1], present = names[i][2]
    const group = key === 'body' ? ['body', 'intro', 'h2', 'link'] : [key]
    const mine = live.filter(x => group.indexOf(x.element) >= 0)
    if (!c.contentLoaded || !present) outcomes.push({ label, outcome: 'AFKLAR', note: 'mangler eller kunne ikke læses' })
    else if (mine.length > 0) outcomes.push({ label, outcome: 'RET', note: mine.length === 1 ? '1 ændring' : `${mine.length} ændringer` })
    else if (c.hasProposals) outcomes.push({ label, outcome: 'BEHOLD', note: '' })
    else outcomes.push({ label, outcome: 'AFKLAR', note: 'endnu ikke vurderet' })
  }
  const sentences: string[] = []
  if (!c.contentLoaded) {
    return { sentences: ['AFKLAR: sidens indhold er ikke indlæst, så der kan hverken anbefales behold eller ændringer.'], outcomes, overall: 'AFKLAR' }
  }
  if (!c.hasProposals) {
    return { sentences: ['AFKLAR: siden er indlæst, men endnu ikke vurderet. Tryk på "Analysér side" for en konklusion og forslag.'], outcomes, overall: 'AFKLAR' }
  }
  const crit = live.filter(x => x.critical)
  const retLabels: string[] = []
  for (let i = 0; i < live.length; i++) { const l = lc(ELEMENT_LABEL[live[i].element] || live[i].element); if (retLabels.indexOf(l) < 0) retLabels.push(l) }
  const keepLabels = outcomes.filter(o => o.outcome === 'BEHOLD').map(o => lc(o.label))
  let overall: Outcome
  const gscS = c.gsc === 'ok' && c.gscSentence ? c.gscSentence : ''
  if (gscS) sentences.push(gscS)
  if (live.length === 0) {
    overall = 'BEHOLD'
    const why = firstSentences(c.behold?.reason || '', 1)
    sentences.push(`BEHOLD: ${why || 'det eksisterende indhold bevares – der er ikke dokumenteret en konkret mangel.'}`)
  } else {
    overall = 'RET'
    const head = crit.length > 0
      ? `RET: ${crit.length === 1 ? 'ét kritisk punkt' : `${crit.length} kritiske punkter`} (faktuelt eller sikkerhedsrelevant) og i alt ${live.length} ${live.length === 1 ? 'ændring' : 'ændringer'} – ${retLabels.join(', ')}`
      : `RET: ${live.length} ${live.length === 1 ? 'ændring' : 'ændringer'} anbefales – ${retLabels.join(', ')}`
    sentences.push(keepLabels.length > 0 ? `${head}; BEHOLD: ${keepLabels.join(', ')}.` : `${head}.`)
  }
  const afklar: string[] = []
  const pending = live.filter(x => (x.verify ?? []).length > 0).length
  if (pending > 0) afklar.push(`${pending} ${pending === 1 ? 'forslag' : 'forslag'} skal verificeres før publicering`)
  if (c.serpMissing) afklar.push('søgeintention er ikke målt (SERP mangler)')
  if (c.gsc === 'valideringsfejl') afklar.push('GSC-data er ikke valideret')
  else if (c.gsc === 'ingen') afklar.push('der er ingen GSC-data for siden')
  if (c.stale && live.length > 0) afklar.push('forslagene bygger på et ældre grundlag og bør vurderes igen')
  if (afklar.length > 0 && sentences.length < 3) sentences.push(`AFKLAR: ${afklar.join('; ')}.`)
  return { sentences: sentences.slice(0, 3), outcomes, overall }
}

// ── Godkendt version ────────────────────────────────────────────────────────────
export interface Version { title: string; meta: string; h1: string; body: string }

// Samme placeringsregler som tidligere "Anvend i kladde": erstat eksisterende tekst, ellers indsæt efter en citeret overskrift, ellers sidst.
export function applyOne(v: Version, it: Pick<RawItem, 'element' | 'current' | 'placement'>, text: string): { v: Version; exact: boolean } {
  if (it.element === 'title') return { v: { ...v, title: text }, exact: true }
  if (it.element === 'meta') return { v: { ...v, meta: text }, exact: true }
  if (it.element === 'h1') return { v: { ...v, h1: text }, exact: true }
  const body = v.body
  if (it.current && body.indexOf(it.current) >= 0) return { v: { ...v, body: body.replace(it.current, text) }, exact: true }
  const m = it.placement.match(/[«'"“]([^»'"”]+)[»'"”]/)
  if (m && m[1]) {
    const lines = body.split('\n')
    let at = -1
    for (let i = 0; i < lines.length; i++) if (lines[i].toLowerCase().indexOf(m[1].toLowerCase()) >= 0) { at = i; break }
    if (at >= 0) { lines.splice(at + 1, 0, '', text); return { v: { ...v, body: lines.join('\n') }, exact: false } }
  }
  return { v: { ...v, body: body.replace(/\s+$/, '') + '\n\n' + text }, exact: false }
}

// Bygger den godkendte version ud fra den originale side + godkendte forslag (state 'anvendt'). "Godkendt" er en kladde – ikke publiceret.
export function buildApprovedVersion(original: Version, items: RawItem[]): { version: Version; approved: number; approximate: number } {
  let v = { ...original }
  let approved = 0, approximate = 0
  for (let i = 0; i < items.length; i++) {
    const it = items[i]
    if (it.state !== 'anvendt') continue
    const r = applyOne(v, it, it.draft)
    v = r.v; approved++
    if (!r.exact) approximate++
  }
  return { version: v, approved, approximate }
}

// ── Startforslag til sidetype og primært søgeord ────────────────────────────────────
export interface KeywordGuess { keyword: string; basis: string }

export function guessKeyword(a: { h1: string; title: string; slugTopic: string; gscRows?: { keyword: string; impressions: number }[] }): KeywordGuess | null {
  const rows = (a.gscRows || []).filter(r => r.keyword && !/hounis+en/i.test(r.keyword) && r.impressions > 0)
  if (rows.length > 0) {
    const top = rows.slice().sort((x, y) => y.impressions - x.impressions)[0]
    return { keyword: top.keyword, basis: `flest visninger i GSC for siden (${top.impressions})` }
  }
  const clean = (s: string) => s.replace(/\s*[|–-]\s*Hounisen.*$/i, '').replace(/\s+/g, ' ').trim()
  const h1 = clean(a.h1 || '')
  if (h1 && h1.length <= 60) return { keyword: h1.toLowerCase(), basis: 'sidens H1' }
  const t = clean(a.title || '')
  if (t && t.length <= 60) return { keyword: t.toLowerCase(), basis: 'sidens titel' }
  if (a.slugTopic) return { keyword: a.slugTopic.toLowerCase(), basis: 'sidens URL' }
  return null
}
