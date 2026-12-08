// Simple beskyttelser til API-routerne: gyldig URL, ingen interne adresser, størrelsesgrænser.

export const MAX_BODY_BYTES = 600 * 1024 // 600 KB pr. kald er rigeligt til en side + analyse

/** Returnerer en renset http(s)-URL, eller null hvis den ikke må hentes. */
export function safePublicUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 2000) return null
  let u: URL
  try { u = new URL(raw.trim()) } catch { return null }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  if (u.username || u.password) return null
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!h.includes('.') && !h.includes(':')) return null // localhost, intranet-navne
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return null
  if (h.includes(':')) { // IPv6: kun offentlige adresser – afvis loopback, link-local, unique-local
    if (h === '::1' || h === '::' || /^fe[89ab]/.test(h) || /^f[cd]/.test(h) || h.startsWith('::ffff:')) return null
    return u.toString()
  }
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])]
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224) return null
  }
  return u.toString()
}

/** Læser JSON fra en request med størrelsesgrænse. Kaster Error ved for stor/ugyldig body. */
export async function readJsonLimited(req: Request, maxBytes: number = MAX_BODY_BYTES): Promise<any> {
  const len = Number(req.headers.get('content-length') || 0)
  if (len > maxBytes) throw new Error('For stor forespørgsel.')
  const text = await req.text()
  if (text.length > maxBytes) throw new Error('For stor forespørgsel.')
  return JSON.parse(text)
}
