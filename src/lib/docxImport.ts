// lib/docxImport.ts
// Læser en Word-fil (.docx) uden eksterne biblioteker og trækker title, meta description, H1 og brødtekst ud.
// Forventet format (som i Hounisens tekstudkast): «Title: …», «Meta description: …», en streg, derefter teksten
// med fed overskrift først (H1) og fede overskrifter som H2. Punktlister bliver til «- ». Intet gættes: det, der ikke findes, meldes tilbage.

export interface DocxVersion {
  title: string | null
  meta: string | null
  h1: string | null
  body: string            // markdown som i den scrapede side: «# H1», «## H2», «- punkt»
  warnings: string[]
}
interface Seg { text: string; bold: boolean }
interface Line { segs: Seg[]; list: boolean; style: string }

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const DS = (globalThis as any).DecompressionStream
  if (!DS) throw new Error('Browseren understøtter ikke indlæsning af Word-filer her. Brug en nyere Chrome, Edge eller Safari, eller indsæt teksten i felterne.')
  const ds = new DS('deflate-raw')
  const stream = new Blob([data as any]).stream().pipeThrough(ds)
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export async function readDocumentXml(buf: ArrayBuffer): Promise<string> {
  if (buf.byteLength > 15 * 1024 * 1024) throw new Error('Word-filen er for stor (maks. 15 MB).')
  const u8 = new Uint8Array(buf), dv = new DataView(buf)
  if (u8.length < 22 || dv.getUint32(0, true) !== 0x04034b50) throw new Error('Filen er ikke en gyldig .docx-fil (Word-dokument).')
  let eocd = -1
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) throw new Error('Filen kunne ikke læses som et Word-dokument (.docx).')
  const count = dv.getUint16(eocd + 10, true)
  let p = dv.getUint32(eocd + 16, true)
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true)
    const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true)
    const off = dv.getUint32(p + 42, true)
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nlen))
    if (name === 'word/document.xml') {
      if (dv.getUint32(p + 24, true) > 40 * 1024 * 1024) throw new Error('Word-dokumentets tekst er for stor til at blive importeret.')
      const lnlen = dv.getUint16(off + 26, true), lelen = dv.getUint16(off + 28, true)
      const start = off + 30 + lnlen + lelen
      const raw = u8.subarray(start, start + csize)
      const out = method === 0 ? raw : method === 8 ? await inflateRaw(raw) : null
      if (!out) throw new Error('Word-filens komprimering understøttes ikke.')
      return new TextDecoder('utf-8').decode(out)
    }
    p += 46 + nlen + elen + clen
  }
  throw new Error('Word-dokumentet indeholder ingen tekst (word/document.xml mangler).')
}

const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d))).replace(/&amp;/g, '&')
const isBold = (rpr: string) => /<w:b(?:\s[^>]*)?\/>/.test(rpr) && !/<w:b\s[^>]*w:val="(?:0|false)"/.test(rpr)

export function xmlToLines(xml: string): Line[] {
  const lines: Line[] = []
  const paras = xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []
  for (const para of paras) {
    const ppr = (para.match(/<w:pPr>[\s\S]*?<\/w:pPr>/) || [''])[0]
    const style = (ppr.match(/<w:pStyle w:val="([^"]*)"/) || [, ''])[1] as string
    const list = /<w:numPr>/.test(ppr) || /^(List|Liste)/i.test(style)
    let cur: Seg[] = []
    const flush = () => { lines.push({ segs: cur, list, style }); cur = [] }
    // Gennemløb runs og linjeskift i rækkefølge
    const tokens = para.match(/<w:r[ >][\s\S]*?<\/w:r>|<w:br\s*\/>/g) || []
    for (const t of tokens) {
      if (t.startsWith('<w:br')) { if (!/w:type="page"/.test(t)) flush(); continue }
      const rpr = (t.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0]
      const bold = isBold(rpr)
      if (/<w:br\s*\/>/.test(t) && !/<w:t[ >]/.test(t)) { flush(); continue }
      const text = (t.match(/<w:t(?:\s[^>]*)?>[\s\S]*?<\/w:t>|<w:tab\s*\/>/g) || []).map(x => x.startsWith('<w:tab') ? ' ' : decode(x.replace(/<[^>]+>/g, ''))).join('')
      if (text) cur.push({ text, bold })
    }
    flush()
  }
  return lines
}

const plain = (l: Line) => l.segs.map(s => s.text).join('').replace(/\s+/g, ' ').trim()
function headingOf(l: Line): number | 0 {
  const m = l.style.match(/^(?:Heading|Overskrift)\s*(\d)$/i)
  if (m) return Number(m[1])
  const t = plain(l)
  if (!t || l.list || t.length > 90) return 0
  const all = l.segs.reduce((a, s) => a + s.text.replace(/\s/g, '').length, 0)
  const bold = l.segs.filter(s => s.bold).reduce((a, s) => a + s.text.replace(/\s/g, '').length, 0)
  return all > 0 && bold / all >= 0.9 ? 99 : 0
}
function inlineMd(l: Line): string {
  return l.segs.map(s => (s.bold && s.text.trim() ? s.text.replace(/^(\s*)(.*?)(\s*)$/, (_, a, b, c) => `${a}**${b}**${c}`) : s.text)).join('').replace(/\*\*\s*\*\*/g, '').replace(/\s+/g, ' ').trim()
}

export function structureLines(lines: Line[]): DocxVersion {
  const warnings: string[] = []
  let title: string | null = null, meta: string | null = null, h1: string | null = null
  const rest: Line[] = []
  for (const l of lines) {
    const t = plain(l)
    if (!t) continue
    const mt = t.match(/^title\s*[:：]\s*(.*)$/i), mm = t.match(/^(?:meta\s*description|metabeskrivelse|meta)\s*[:：]\s*(.*)$/i)
    if (mt && title === null && rest.length === 0) { title = mt[1].trim(); continue }
    if (mm && meta === null && rest.length === 0) { meta = mm[1].trim(); continue }
    rest.push(l)
  }
  // H1: Word-typografi «Heading 1», ellers første fede korte linje
  let h1Idx = rest.findIndex(l => headingOf(l) === 1)
  if (h1Idx < 0) h1Idx = rest.findIndex(l => headingOf(l) > 0)
  if (h1Idx >= 0 && h1Idx <= 2) h1 = plain(rest[h1Idx]); else if (h1Idx >= 0) warnings.push('H1 kunne ikke udledes sikkert (første fede overskrift står langt nede) – tjek feltet.'); else warnings.push('Ingen overskrift fundet til H1.')
  const out: string[] = []
  rest.forEach((l, i) => {
    const t = plain(l)
    if (i === h1Idx && h1) { out.push(`# ${h1}`); return }
    const hl = headingOf(l)
    if (hl > 0 && i < rest.length - 1) { out.push(`## ${t}`); return }
    out.push(l.list ? `- ${inlineMd(l)}` : inlineMd(l))
  })
  if (title === null) warnings.push('Ingen «Title:»-linje fundet – titlen vises som uændret.')
  if (meta === null) warnings.push('Ingen «Meta description:»-linje fundet – meta description vises som uændret.')
  // Blank linje mellem afsnit/overskrifter, men punkter holdes samlet
  const body = out.reduce((acc, line, i) => acc + (i === 0 ? '' : (line.startsWith('- ') && out[i - 1].startsWith('- ') ? '\n' : '\n\n')) + line, '')
  return { title, meta, h1, body, warnings }
}

export async function parseDocx(buf: ArrayBuffer): Promise<DocxVersion> {
  return structureLines(xmlToLines(await readDocumentXml(buf)))
}
