// Datakvalitetskontrol af importerede GSC- og Ahrefs-filer. Manglende oplysninger markeres som «ukendt» – de antages aldrig.
import type { GscPageRow, GscPageParse, PeriodInfo, AhrefsUrlRow } from '@/lib/overlap'

export type DqStatus = 'ok' | 'ukendt' | 'advarsel' | 'fejl'
export interface DqItem { label: string; value: string; status: DqStatus; note: string }
export interface DataQuality { available: boolean; critical: boolean; headline: string; items: DqItem[] }

const days = (a: string, b: string) => {
  const x = Date.parse(a), y = Date.parse(b)
  return isFinite(x) && isFinite(y) && y >= x ? Math.round((y - x) / 86400000) + 1 : null
}
const CAPS = [1000, 5000, 10000, 25000, 50000, 100000]

export function buildDataQuality(args: {
  gscPages: GscPageRow[] | undefined
  meta: (GscPageParse & { periodInfo?: PeriodInfo }) | undefined
  ahrefsUrls: AhrefsUrlRow[] | undefined
  validationError?: string
}): DataQuality {
  const rows = args.gscPages ?? []
  const items: DqItem[] = []
  const hasGsc = rows.length > 0 || !!args.validationError
  if (!hasGsc && !(args.ahrefsUrls && args.ahrefsUrls.length)) return { available: false, critical: false, headline: 'Ingen GSC- eller Ahrefs-fil indlæst.', items }
  let critical = false
  if (hasGsc) {
    const info = args.meta?.periodInfo
    items.push({ label: 'Datakilde', value: 'GSC, forespørgsel × side', status: 'ok', note: 'Eksportdato: ukendt – står ikke i filen.' })
    if (args.validationError || !info || info.status === 'uklar') {
      critical = true
      items.push({ label: 'Perioder', value: 'ikke entydige', status: 'fejl', note: args.validationError || info?.error || 'Perioderne kan ikke identificeres – performanceanalyser er stoppet.' })
    } else {
      const defs = info.periods
      const cur = defs.find(d => d.label === info.current), prev = defs.find(d => d.label === info.previous)
      const dc = cur ? days(cur.start, cur.end) : null, dp = prev ? days(prev.start, prev.end) : null
      items.push({ label: 'Aktuel periode', value: `${info.current ?? 'ukendt'}${dc ? ` (${dc} dage)` : ''}`, status: info.current ? 'ok' : 'ukendt', note: dc ? '' : 'Antal dage kan ikke udledes af periodeangivelsen.' })
      items.push({ label: 'Sammenligningsperiode', value: info.previous ? `${info.previous}${dp ? ` (${dp} dage)` : ''}` : 'ingen', status: info.previous ? 'ok' : 'ukendt', note: info.previous ? '' : 'Kun én periode i filen – ingen udvikling kan beregnes.' })
      if (dc && dp && dc !== dp) items.push({ label: 'Periodelængde', value: `${dc} mod ${dp} dage`, status: 'advarsel', note: 'Perioderne er ikke lige lange – absolutte ændringer er ikke direkte sammenlignelige.' })
    }
    items.push({ label: 'Land, enhed, søgetype og øvrige filtre', value: 'ukendt', status: 'ukendt', note: args.meta?.periodSource === 'filtre' ? 'Kun perioden kunne læses af filtrene i filen. Øvrige filtre antages ikke.' : 'Står ikke i filen og antages ikke.' })
    const dataRows = args.meta?.dataRows ?? rows.length
    items.push({ label: 'Importerede rækker', value: `${dataRows.toLocaleString('da-DK')}${args.meta?.pairs ? ` (${args.meta.pairs.toLocaleString('da-DK')} unikke forespørgsel × URL)` : ''}`, status: dataRows > 0 ? 'ok' : 'fejl', note: args.meta?.skippedRows ? `${args.meta.skippedRows} rækker uden forespørgsel/side er sprunget over.` : '' })
    items.push({ label: 'Aggregeringsniveau', value: 'forespørgsel × URL × periode', status: 'ok', note: 'Koblingen mellem søgeord og URL findes direkte i filen.' })
    const seen: Record<string, number> = {}
    let dup = 0, bad = 0
    for (const r of rows) {
      const k = `${r.query.toLowerCase()}|${r.page}|${r.period}`
      seen[k] = (seen[k] ?? 0) + 1
      if (seen[k] === 2) dup++
      if (!(r.clicks >= 0) || !(r.impressions >= 0) || r.clicks > r.impressions || (r.ctr != null && (r.ctr < 0 || r.ctr > 1)) || (r.position != null && r.position <= 0)) bad++
    }
    items.push({ label: 'Dubletter', value: String(dup), status: dup > 0 ? 'advarsel' : 'ok', note: dup > 0 ? 'Samme forespørgsel, URL og periode forekommer flere gange – rækkerne lægges sammen, ikke overskrives.' : '' })
    items.push({ label: 'Ugyldige værdier', value: String(bad), status: bad > 0 ? 'advarsel' : 'ok', note: bad > 0 ? 'Rækker med negative tal, flere klik end visninger, CTR uden for 0–100 % eller position ≤ 0.' : '' })
    const capHit = CAPS.some(c => dataRows === c || dataRows === c * 2)
    items.push({ label: 'Eksportbegrænsning / dækning', value: capHit ? 'mulig afkortning' : 'ingen tydelig afkortning', status: capHit ? 'advarsel' : 'ukendt', note: (capHit ? 'Rækkeantallet svarer til en typisk eksportgrænse. ' : '') + 'GSC udelader anonymiserede søgninger og kan afkorte eksporter, så summerne er ikke komplette domæne- eller URL-totaler.' })
    items.push({ label: 'Eksporttotaler', value: 'ukendt', status: 'ukendt', note: 'Der er ingen totaler at sammenligne med – forskelle mellem eksportsum og GSC-totaler kan ikke kontrolleres.' })
  }
  const ah = args.ahrefsUrls ?? []
  if (ah.length > 0) items.push({ label: 'Ahrefs', value: `${ah.length} søgeord med URL-oplysninger`, status: 'ok', note: 'Ahrefs-placeringer er målinger af en bestemt dag og må ikke blandes med GSC-gennemsnitspositioner.' })
  const worst = items.some(i => i.status === 'fejl') ? 'fejl' : items.some(i => i.status === 'advarsel') ? 'advarsel' : 'ok'
  const headline = critical ? 'Kritisk datafejl: berørte performanceanalyser er stoppet.' : worst === 'advarsel' ? 'Datagrundlaget har begrænsninger – se detaljer.' : 'Ingen kritiske datafejl fundet. Ukendte forhold er markeret og antages ikke.'
  return { available: true, critical, headline, items }
}
