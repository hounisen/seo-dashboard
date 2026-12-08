// Sidetypespecifikt vurderingsfokus. Sidetypen godkendes eller ændres manuelt; forslaget er kun et gæt.
import type { PageTypeInput } from '@/lib/serpAnalysis'

export const PAGE_TYPE_LABEL: Record<PageTypeInput, string> = {
  '': 'Øvrig / ukendt',
  produkt: 'Produktside',
  kategori: 'Kategoriside',
  artikel: 'Vidensartikel',
  branche: 'Segment-/landingsside',
  service: 'Serviceside',
}

export const PAGE_TYPE_FOCUS: Record<PageTypeInput, string> = {
  '': 'Manuel vurdering eller begrænset analyse – vælg en sidetype for et mere præcist vurderingsfokus.',
  produkt: 'Produktidentifikation, specifikationer, anvendelse og differentiering. En kort side med præcise specifikationer er ikke dårligere end en lang.',
  kategori: 'Sortiment, produktvalg, kommerciel relevans og navigation.',
  artikel: 'Informationsbehov, faglig korrekthed, forklaring og relevante henvisninger.',
  branche: 'Målgrupperelevans, behov, sortiment og relevante handlinger.',
  service: 'Ydelsens formål, betingelser og næste skridt.',
}

export interface PageTypeGuess { type: PageTypeInput; basis: string }

export function suggestPageType(url: string, title: string, body: string): PageTypeGuess | null {
  const u = (url || '').toLowerCase()
  const links = ((body || '').match(/\]\(/g) || []).length
  if (/\/(videnunivers|viden|guides?|artikler|blog|nyheder)\b/.test(u)) return { type: 'artikel', basis: 'URL-stien peger på viden/guide' }
  if (/\/(service|support|kontakt|levering|om-os|kalibrering)\b/.test(u)) return { type: 'service', basis: 'URL-stien peger på service' }
  if (/\/(brancher?|segmenter?|loesninger|løsninger)\b/.test(u)) return { type: 'branche', basis: 'URL-stien peger på branche/segment' }
  if (/(varenr|art\.?\s?nr|vare\s?nr|artikelnummer)/i.test(body || '') && links < 8) return { type: 'produkt', basis: 'indholdet nævner varenummer og har få links' }
  if (u && !/\d{4,}/.test(u) && links >= 3) return { type: 'kategori', basis: 'URL uden produkt-id og flere links til underordnede sider' }
  return null
}
