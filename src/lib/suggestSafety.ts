// Faktakontrol af AI-forslag (Hounisen: laboratorieudstyr, kemi, medicinsk udstyr).
// Ren logik uden netværk. Uverificerede fakta afvises ikke lydløst – de markeres SKAL VERIFICERES.

export interface SafetyCtx { pageText: string; businessContext: string; knownUrls: string[]; competitors: string[] }
export interface SafeSuggestion { element: string; current: string; proposed: string; [k: string]: any; verify?: string[]; isAddition?: boolean; urlVerified?: boolean }

const norm = (t: string) => (t || '').toLowerCase().replace(/\s+/g, ' ')
const FACT_PATTERNS: RegExp[] = [
  /\b(?:CE|ISO\s?\d[\w-]*|EN\s?\d[\w:-]*|DIN\s?\d[\w-]*|ASTM\s?[\w-]+|USP|ACS|Ph\.?\s?Eur\.?|MDR|IVDR|GMP|REACH)(?:-mærk\w*)?\b/gi,
  /\b\d+(?:[.,]\d+)?\s?(?:mm|cm|ml|µl|ul|l|g|kg|mg|%|°c|bar|mol|nm|stk|kr|dage|timer)\b/gi,
  // Transport-/sikkerhedsoplysninger (fareklasse, UN-nummer, emballagegruppe, CAS, H-sætninger): må aldrig opfindes
  /\b(?:fareklasse\s+\d+(?:\.\d+)?|UN\s?\d{4}|emballagegruppe\s+[IV]+|CAS(?:[- ]?(?:nr\.?|nummer))?\s?\d{2,7}-\d{2}-\d|H\d{3}[A-Z]{0,2})\b/gi,
  /\b(?:steril\w*|dag[- ]til[- ]dag|på lager|lagerført|gratis (?:fragt|levering)|garanti\w*|certificer\w*|godkendt til|latexfri|pudderfri|autoklav\w*)\b/gi,
]

export function normPath(u: string): string {
  return (u || '').trim().toLowerCase().replace(/^https?:\/\/(www\.)?[^/]+/, '').replace(/[?#].*$/, '').replace(/\/+$/, '')
}

export function findUnverifiedFacts(proposed: string, ctx: Pick<SafetyCtx, 'pageText' | 'businessContext'>): string[] {
  const hay = norm(ctx.pageText + ' ' + ctx.businessContext)
  const out: string[] = []
  FACT_PATTERNS.forEach(re => {
    const m = (proposed || '').match(re) || []
    m.forEach(tok => {
      const t = norm(tok).trim()
      if (t && hay.indexOf(t) < 0 && out.indexOf(tok.trim()) < 0) out.push(tok.trim())
    })
  })
  return out
}

export function extractLinkTargets(proposed: string): string[] {
  const out: string[] = []
  const md = /\]\(([^)\s]+)/g
  let m: RegExpExecArray | null
  while ((m = md.exec(proposed || '')) !== null) out.push(m[1])
  const bare = /(?:^|\s)(https?:\/\/[^\s)]+|\/[a-z0-9æøå][\w\-æøå/]*)/gi
  while ((m = bare.exec(proposed || '')) !== null) out.push(m[1])
  return out
}

export function applySafety<T extends SafeSuggestion>(data: { suggestions: T[]; warnings: string[]; [k: string]: any }, ctx: SafetyCtx): typeof data {
  const known = ctx.knownUrls.map(normPath).filter(Boolean)
  const hayAll = norm(ctx.pageText + ' ' + ctx.businessContext)
  // Domænenavne, der også er almindelige ord på siden eller i forretningskonteksten (fx «laboratorieudstyr»), er ikke konkurrentnavne
  const comps = ctx.competitors.map(c => c.toLowerCase()).filter(c => c.length >= 4 && hayAll.indexOf(c) < 0)
  const kept: T[] = []
  const warnings = [...data.warnings]
  for (const s of data.suggestions) {
    const low = norm(s.proposed)
    const hit = comps.find(c => new RegExp(`(^|[^\\p{L}\\d])${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\d])`, 'iu').test(low))
    if (hit) { warnings.push(`Et forslag til ${s.element} er afvist: det nævner konkurrenten «${hit}». Konkurrentnavne må ikke indgå i publiceringsklare tekster.`); continue }
    const verify: string[] = []
    findUnverifiedFacts(s.proposed, ctx).forEach(f => verify.push(`Faktuel oplysning «${f}» findes ikke på siden eller i forretningskonteksten – bekræft mod kilde, før teksten publiceres.`))
    let urlVerified: boolean | undefined
    if (s.element === 'link') {
      const targets = extractLinkTargets(s.proposed)
      const bad = targets.filter(t => known.indexOf(normPath(t)) < 0)
      urlVerified = targets.length > 0 && bad.length === 0
      if (targets.length === 0) verify.push('Linkforslaget angiver ingen destination – vælg en eksisterende URL.')
      bad.forEach(t => verify.push(`Linkdestinationen ${t} er ikke verificeret (findes ikke i siden, GSC- eller Ahrefs-data) – kontrollér, at siden findes og er relevant.`))
    }
    kept.push({ ...s, isAddition: !(s.current || '').trim(), verify, ...(urlVerified === undefined ? {} : { urlVerified }) })
  }
  return { ...data, suggestions: kept, warnings }
}
