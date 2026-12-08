'use client'
import { useEffect, useState } from 'react'
import type { GscPageRow, GscPageParse, PeriodInfo } from '@/lib/overlap'
import { HISTORY_KEY, HISTORY_FORMAT, METHOD_VERSION, newEntry, snapshotFromGsc, compareSnapshots, dueDates, exportHistory, parseHistoryFile, mergeEntries, type HistoryEntry, type Measurement } from '@/lib/history'

type V = { title: string; meta: string; h1: string; body: string }
const LS = (k: string) => { try { return JSON.parse(localStorage.getItem(k) || 'null') } catch { return null } }

export default function FollowUp({ url, original, approved, changed, primaryKeyword, secondaryKeywords, pageType, analysisMode, gscPages, gscMeta, gscError }: {
  url: string
  original: V
  approved: V
  changed: boolean
  primaryKeyword: string
  secondaryKeywords: string[]
  pageType: string
  analysisMode: string
  gscPages: GscPageRow[] | undefined
  gscMeta: (GscPageParse & { periodInfo?: PeriodInfo }) | undefined
  gscError: string
}) {
  const [entries, setEntries] = useState<HistoryEntry[]>([])
  const [loaded, setLoaded] = useState(false)
  const [msg, setMsg] = useState('')
  const [publishedAt, setPublishedAt] = useState('')
  const [purpose, setPurpose] = useState('')
  const [other, setOther] = useState('')
  useEffect(() => {
    const st = LS(HISTORY_KEY)
    if (st && st.format === HISTORY_FORMAT && Array.isArray(st.entries)) setEntries(st.entries)
    setLoaded(true)
  }, [])
  const persist = (next: HistoryEntry[]) => { setEntries(next); try { localStorage.setItem(HISTORY_KEY, JSON.stringify({ format: HISTORY_FORMAT, entries: next })) } catch { setMsg('Kunne ikke gemme i browseren (lager fyldt?). Eksportér historikken.') } }

  const save = () => {
    const snap = gscError ? { ok: false as const, reason: gscError } : snapshotFromGsc(gscPages, gscMeta?.periodInfo, url)
    const e = newEntry({ url, original, approved, publishedAt: publishedAt || null, primaryKeyword, secondaryKeywords, purpose: purpose.trim(), otherChanges: other.trim(), baseline: snap.ok ? snap.snap : null, settings: { pageType, analysisMode } })
    persist([e, ...entries])
    setMsg(snap.ok ? `Version gemt med GSC-baseline for ${snap.snap.periodLabel}.` : `Version gemt UDEN GSC-baseline: ${snap.reason}`)
    setPurpose(''); setOther('')
  }
  const patch = (id: string, f: (e: HistoryEntry) => HistoryEntry) => persist(entries.map(e => (e.id === id ? f(e) : e)))
  const measure = (e: HistoryEntry, label: Measurement['label']) => {
    const snap = gscError ? { ok: false as const, reason: gscError } : snapshotFromGsc(gscPages, gscMeta?.periodInfo, e.url)
    if (!snap.ok) { setMsg('Måling ikke registreret: ' + snap.reason); return }
    const m: Measurement = { id: 'm' + Date.now().toString(36), label, addedAt: new Date().toISOString(), snap: snap.snap }
    patch(e.id, x => ({ ...x, measurements: [...x.measurements, m] }))
    setMsg(`Måling (${label}) registreret for perioden ${snap.snap.periodLabel}.`)
  }
  const doExport = () => {
    const txt = exportHistory(entries, { work: LS('seoActionStatus'), relevance: LS('seoRelevance'), suggestions: LS('seoSuggestions') })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([txt], { type: 'application/json' }))
    a.download = `seo-arbejdshistorik-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    setMsg('Historikken er eksporteret.')
  }
  const doImport = async (f: File | undefined) => {
    if (!f) return
    if (!/\.json$/i.test(f.name)) { setMsg('Vælg en .json-fil eksporteret fra dette dashboard.'); return }
    const r = parseHistoryFile(await f.text())
    if (!r.ok) { setMsg('Import afbrudt: ' + r.error); return }
    persist(mergeEntries(entries, r.file.entries))
    const mergeObj = (key: string, inc: unknown) => { if (inc && typeof inc === 'object') { try { localStorage.setItem(key, JSON.stringify({ ...(inc as object), ...(LS(key) || {}) })) } catch { /* ignorer */ } } }
    mergeObj('seoActionStatus', r.file.work); mergeObj('seoRelevance', r.file.relevance); mergeObj('seoSuggestions', r.file.suggestions)
    setMsg(`${r.file.entries.length} poster importeret og flettet ind (intet er slettet). Genindlæs siden for at se importerede forslag og arbejdsstatus.`)
  }

  const fmtDate = (iso: string) => (iso ? new Date(iso).toLocaleDateString('da-DK') : '–')
  const today = new Date().toISOString().slice(0, 10)
  if (!loaded) return null
  return (
    <div className="space-y-4" data-testid="followup">
      <p className="text-xs font-bold tracking-widest uppercase text-gray-400">B. Målt performance efter publicering</p>
      <p className="text-xs text-gray-500 bg-amber-50 border border-amber-100 rounded-xl px-4 py-2">Her gemmes den godkendte version med en GSC-baseline, og effekten følges efter 28 og 56 dage ved at indlæse en ny GSC-eksport (samme upload som ellers). Tallene viser observeret udvikling – de dokumenterer ikke, at ændringen har forårsaget den. Alt gemmes kun i denne browser; brug eksport for at sikre historikken.</p>
      <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 space-y-3">
        <p className="text-sm font-semibold text-gray-800">Godkend og gem den nye version</p>
        <div className="grid md:grid-cols-3 gap-3 text-xs">
          <label className="block"><span className="text-gray-500">Faktisk publiceringsdato (kan udfyldes senere)</span><input data-testid="fu-published" type="date" value={publishedAt} onChange={e => setPublishedAt(e.target.value)} className="mt-1 w-full border border-gray-200 rounded-lg px-2 py-1" /></label>
          <label className="block md:col-span-2"><span className="text-gray-500">Formål med ændringen</span><input data-testid="fu-purpose" value={purpose} onChange={e => setPurpose(e.target.value.slice(0, 300))} placeholder="fx styrke dækning af hovedsøgeordet" className="mt-1 w-full border border-gray-200 rounded-lg px-2 py-1" /></label>
          <label className="block md:col-span-3"><span className="text-gray-500">Øvrige kendte ændringer i perioden (kampagner, tekniske ændringer m.m.)</span><input data-testid="fu-other" value={other} onChange={e => setOther(e.target.value.slice(0, 400))} className="mt-1 w-full border border-gray-200 rounded-lg px-2 py-1" /></label>
        </div>
        <p className="text-xs text-gray-500">Søgeordsfokus gemmes: primært «{primaryKeyword || '–'}»{secondaryKeywords.length ? `, sekundære: ${secondaryKeywords.join(', ')}` : ''}. Metodeversion: {METHOD_VERSION}.</p>
        <button data-testid="fu-save" disabled={!changed || !url} onClick={save} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold disabled:bg-gray-300">Godkend og gem version</button>
        {!changed && <span className="text-xs text-gray-400 ml-2">Ret først i den nye version ovenfor.</span>}
      </div>
      <div className="flex flex-wrap gap-2 items-center text-xs">
        <button data-testid="fu-export" onClick={doExport} className="px-3 py-1.5 rounded-lg border border-gray-200 font-semibold text-gray-600">Eksportér arbejdshistorik (.json)</button>
        <label className="px-3 py-1.5 rounded-lg border border-gray-200 font-semibold text-gray-600 cursor-pointer">Importér arbejdshistorik<input data-testid="fu-import" type="file" accept=".json" className="hidden" onChange={e => { doImport(e.target.files?.[0]); e.target.value = '' }} /></label>
        {msg && <span data-testid="fu-msg" className="text-gray-600">{msg}</span>}
      </div>
      {entries.length === 0 ? <p className="text-xs text-gray-400" data-testid="fu-empty">Ingen gemte versioner endnu.</p> : (
        <div className="space-y-3">{entries.map(e => {
          const due = dueDates(e)
          return (
            <details key={e.id} data-testid="fu-entry" className="bg-white rounded-2xl border border-gray-100 shadow-sm px-6 py-3">
              <summary className="cursor-pointer text-sm"><b className="text-gray-800">{e.url}</b> <span className="text-xs text-gray-400">· godkendt {fmtDate(e.approvedAt)} · {e.measurements.length} målinger · {e.publishedAt ? `publiceret ${fmtDate(e.publishedAt)}` : 'ikke publiceret (dato mangler)'}</span></summary>
              <div className="mt-3 space-y-3 text-xs text-gray-600">
                <div className="grid md:grid-cols-2 gap-3">
                  <div><b>Oprindelig</b><div className="bg-gray-50 rounded p-2 mt-1">Title: {e.original.title || '–'}<br />H1: {e.original.h1 || '–'}<br />Meta: {e.original.meta || '–'}</div></div>
                  <div><b>Godkendt</b><div className="bg-blue-50 rounded p-2 mt-1">Title: {e.approved.title || '–'}<br />H1: {e.approved.h1 || '–'}<br />Meta: {e.approved.meta || '–'}</div></div>
                </div>
                <div>Fokus: <b>{e.primaryKeyword || '–'}</b>{e.secondaryKeywords.length ? ` + ${e.secondaryKeywords.join(', ')}` : ''} · Formål: {e.purpose || '–'} · Metodeversion: {e.methodVersion}{e.methodVersion !== METHOD_VERSION ? ' (ældre metode end den nuværende – scoregrundlag kan afvige)' : ''}</div>
                {e.otherChanges && <div>Øvrige ændringer: {e.otherChanges}</div>}
                <div data-testid="fu-baseline">{e.baseline && e.baseline.url ? <>GSC-baseline: <b>{e.baseline.periodLabel}</b> ({e.baseline.days ?? 'ukendt antal'} dage) – {e.baseline.url.clicks.toLocaleString('da-DK')} klik, {e.baseline.url.impressions.toLocaleString('da-DK')} visninger. Filtre: {e.baseline.filters}.</> : <span className="text-amber-700">Ingen GSC-baseline gemt – effekten kan ikke måles på tal.</span>}</div>
                <div className="flex flex-wrap items-center gap-3">
                  <label>Publiceringsdato <input data-testid="fu-date" type="date" value={e.publishedAt ?? ''} onChange={ev => patch(e.id, x => ({ ...x, publishedAt: ev.target.value || null }))} className="border border-gray-200 rounded px-2 py-1" /></label>
                  {due && <span>Opfølgning: 28 dage <b>{due.d28}</b>{due.d28 <= today ? ' (kan måles nu)' : ''} · 56 dage <b>{due.d56}</b>{due.d56 <= today ? ' (kan måles nu)' : ''}</span>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button data-testid="fu-m28" onClick={() => measure(e, '28 dage')} className="px-2 py-1 rounded border border-gray-200 font-semibold">Registrér måling (28 dage) fra indlæst GSC-fil</button>
                  <button data-testid="fu-m56" onClick={() => measure(e, '56 dage')} className="px-2 py-1 rounded border border-gray-200 font-semibold">Registrér måling (56 dage)</button>
                  <button onClick={() => { if (confirm('Slet denne gemte version og dens målinger?')) persist(entries.filter(x => x.id !== e.id)) }} className="px-2 py-1 rounded text-red-500 hover:underline">Slet</button>
                </div>
                {e.measurements.map(m => {
                  const c = compareSnapshots(e, m)
                  return (
                    <div key={m.id} data-testid="fu-measure" className="border border-gray-100 rounded-xl p-3">
                      <div className="font-semibold text-gray-700">Måling {m.label} – periode {m.snap.periodLabel} ({m.snap.days ?? 'ukendt antal'} dage) · registreret {fmtDate(m.addedAt)}</div>
                      <div className="mt-1" data-testid="fu-outcome"><b>{c.outcome}</b></div>
                      {c.problems.length > 0 && <ul className="list-disc ml-4 text-amber-700 mt-1" data-testid="fu-problems">{c.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>}
                      {c.url.length > 0 && (
                        <table className="w-full mt-2"><thead><tr className="text-left text-gray-400"><th>Hele URL&apos;en</th><th>Baseline</th><th>Måling</th><th>Absolut</th><th>Procent</th></tr></thead>
                          <tbody>{c.url.map(r => <tr key={r.label} className="border-t border-gray-50"><td className="py-1">{r.label}</td><td>{r.base}</td><td>{r.now}</td><td>{r.abs}</td><td>{r.pct}</td></tr>)}</tbody></table>
                      )}
                      {c.fixedKeywords.length > 0 && (
                        <table className="w-full mt-2"><thead><tr className="text-left text-gray-400"><th>Fast udvalg af søgeord (top 10 i baseline)</th><th>Klik før → nu</th><th>Visninger før → nu</th></tr></thead>
                          <tbody>{c.fixedKeywords.map(k => <tr key={k.keyword} className="border-t border-gray-50"><td className="py-1">{k.keyword}</td><td>{k.base.clicks} → {k.now ? k.now.clicks : 'ukendt'}</td><td>{k.base.impressions} → {k.now ? k.now.impressions : 'ukendt'}</td></tr>)}</tbody></table>
                      )}
                      <ul className="list-disc ml-4 text-gray-400 mt-1">{c.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
                    </div>
                  )
                })}
              </div>
            </details>
          )
        })}</div>
      )}
    </div>
  )
}
