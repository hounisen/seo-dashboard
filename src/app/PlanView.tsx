'use client'
import { useState } from 'react'
import { PAGE_TYPE_LABEL } from '@/lib/pageType'
import type { PageTypeInput } from '@/lib/serpAnalysis'
import type { Card, Conclusion, Outcome } from '@/lib/optFormat'

// Præsentationskomponenter til "Sideoptimering": start, konklusion og forslagskort.
// Al logik (hentning, forslag, gemning) ligger i page.tsx – her vises og redigeres kun.

const OUTCOME_STYLE: Record<Outcome, string> = {
  BEHOLD: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  RET: 'bg-blue-100 text-blue-800 border-blue-200',
  AFKLAR: 'bg-amber-100 text-amber-800 border-amber-200',
}

function DiffText({ current, proposed }: { current: string; proposed: string }) {
  const cur: Record<string, boolean> = {}
  current.toLowerCase().split(/\s+/).forEach(w => { if (w) cur[w] = true })
  return (
    <span>
      {proposed.split(/(\s+)/).map((w, i) => (w.trim() && !cur[w.toLowerCase()] ? <mark key={i} className="bg-yellow-200 rounded px-0.5">{w}</mark> : <span key={i}>{w}</span>))}
    </span>
  )
}

export function StartCard(props: {
  url: string; focus: string; keyword: string; keywordBasis: string; pageType: PageTypeInput | ''; pageTypeBasis: string
  busy: boolean; stage: string; error: string; collapsed: boolean; canAnalyse: boolean; hasStored: boolean; onLoadOnly: () => void
  onUrl: (v: string) => void; onFocus: (v: string) => void; onKeyword: (v: string) => void; onPageType: (v: PageTypeInput | '') => void
  onAnalyse: () => void; onToggle: () => void; onReset: () => void
}) {
  const types = (Object.keys(PAGE_TYPE_LABEL) as PageTypeInput[]).filter(t => t !== '')
  if (props.collapsed) {
    return (
      <div data-testid="start-collapsed" className="bg-white rounded-2xl px-5 py-3 shadow-sm border border-gray-100 flex flex-wrap items-center gap-3 text-sm">
        <span className="text-xs font-bold tracking-widest uppercase text-gray-400">Side</span>
        <span className="text-gray-700 truncate max-w-[40ch]">{props.url || '(ingen URL)'}</span>
        {props.keyword && <span className="text-xs bg-gray-100 text-gray-600 rounded-full px-2 py-0.5">søgeord: {props.keyword}</span>}
        <button data-testid="start-toggle" onClick={props.onToggle} className="ml-auto text-xs font-semibold text-blue-600 hover:underline">Vis input</button>
      </div>
    )
  }
  return (
    <div data-testid="start-card" className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
      <div className="flex items-center justify-between mb-3">
        <p className="text-xs font-bold tracking-widest uppercase text-gray-400">Start her</p>
        <button data-testid="start-toggle" onClick={props.onToggle} className="text-xs text-gray-400 hover:text-gray-600">Skjul input</button>
      </div>
      <div className="flex flex-col sm:flex-row gap-3">
        <input data-testid="start-url" type="url" placeholder="https://www.hounisen.com/…" value={props.url} onChange={e => props.onUrl(e.target.value)}
          className="flex-1 px-4 py-3 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-400" />
        <button data-testid="start-analyse" onClick={props.onAnalyse} disabled={!props.canAnalyse || props.busy}
          className="px-6 py-3 rounded-xl text-sm font-semibold text-white disabled:opacity-50 active:scale-95" style={{ background: props.busy ? '#94a3b8' : '#4f7fff' }}>
          {props.busy ? 'Arbejder…' : 'Analysér side'}
        </button>
      </div>
      <div className="grid sm:grid-cols-3 gap-3 mt-3">
        <label className="text-xs text-gray-500">Fokus (valgfrit)
          <input data-testid="start-focus" value={props.focus} onChange={e => props.onFocus(e.target.value)} placeholder="fx titel og meta, eller et bestemt søgeord"
            className="mt-1 w-full px-3 py-2 rounded-lg border border-gray-200 text-sm text-gray-800" />
        </label>
        <label className="text-xs text-gray-500">Primært søgeord
          <input data-testid="start-keyword" value={props.keyword} onChange={e => props.onKeyword(e.target.value)} placeholder="udfyldes automatisk efter hentning"
            className="mt-1 w-full px-3 py-2 rounded-lg border border-gray-200 text-sm text-gray-800" />
          {props.keywordBasis && <span className="block mt-1 text-[11px] text-gray-400">Foreslået ud fra: {props.keywordBasis}. Ret frit.</span>}
        </label>
        <label className="text-xs text-gray-500">Sidetype
          <select data-testid="start-pagetype" value={props.pageType} onChange={e => props.onPageType(e.target.value as PageTypeInput | '')} className="mt-1 w-full px-3 py-2 rounded-lg border border-gray-200 text-sm text-gray-800 bg-white">
            <option value="">(foreslås automatisk)</option>
            {types.map(t => <option key={t} value={t}>{PAGE_TYPE_LABEL[t]}</option>)}
          </select>
          {props.pageTypeBasis && <span className="block mt-1 text-[11px] text-gray-400">Foreslået: {props.pageTypeBasis}. Ret frit.</span>}
        </label>
      </div>
      <div className="flex items-center justify-between mt-3">
        <p className="text-xs text-gray-400" data-testid="start-stage">{props.busy ? props.stage : 'Henter siden, måler søgeresultatet (hvis muligt) og laver forslag. Intet publiceres.'}</p>
        <button onClick={props.onReset} className="text-xs text-gray-400 hover:text-red-500">Ryd alt</button>
      </div>
      {props.hasStored && !props.busy && (
        <p data-testid="start-stored" className="mt-2 text-xs text-gray-500">Der er gemte forslag for denne URL. <button onClick={props.onLoadOnly} className="text-blue-600 font-semibold hover:underline">Indlæs siden uden nye forslag</button> – eller tryk &quot;Analysér side&quot; for at erstatte dem.</p>
      )}
      {props.error && <p data-testid="start-error" className="mt-2 text-xs text-red-600">⚠ {props.error}</p>}
    </div>
  )
}

export function ConclusionCard({ c, meta }: { c: Conclusion; meta: string }) {
  return (
    <div data-testid="conclusion" className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 border-l-4" style={{ borderLeftColor: c.overall === 'BEHOLD' ? '#10b981' : c.overall === 'RET' ? '#3b82f6' : '#f59e0b' }}>
      <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-2">Konklusion</p>
      <ul className="space-y-1">
        {c.sentences.map((s, i) => <li key={i} data-testid="conclusion-sentence" className="text-sm text-gray-800">{s}</li>)}
      </ul>
      <div className="flex flex-wrap gap-2 mt-3">
        {c.outcomes.map(o => (
          <span key={o.label} data-testid="element-outcome" className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${OUTCOME_STYLE[o.outcome]}`}>
            {o.label}: {o.outcome}{o.note ? ` (${o.note})` : ''}
          </span>
        ))}
      </div>
      {meta && <p className="text-[11px] text-gray-400 mt-3">{meta}</p>}
    </div>
  )
}

const PRIO_STYLE: Record<string, string> = { 'høj': 'bg-red-100 text-red-700', mellem: 'bg-amber-100 text-amber-700', lav: 'bg-gray-100 text-gray-600' }

export function PlanCardView(props: {
  card: Card; position: number; draft: string
  onDraft: (v: string) => void; onApprove: () => void; onReject: () => void; onUndo: () => void
}) {
  const { card } = props
  const [editing, setEditing] = useState(false)
  const [copied, setCopied] = useState(false)
  const done = card.state === 'anvendt'
  const rejected = card.state === 'afvist'
  const copy = () => { try { navigator.clipboard.writeText(props.draft); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* ignorer */ } }
  const row = (label: string, body: React.ReactNode, testid?: string) => (
    <div className="grid sm:grid-cols-[110px_1fr] gap-x-3 gap-y-0.5 py-1.5 border-t border-gray-100 first:border-t-0">
      <div className="text-xs font-semibold text-gray-400">{label}</div>
      <div className="text-sm text-gray-800 whitespace-pre-wrap break-words" data-testid={testid}>{body}</div>
    </div>
  )
  return (
    <div data-testid="plan-card" className={`bg-white rounded-2xl p-5 shadow-sm border ${rejected ? 'opacity-50 border-gray-100' : card.critical ? 'border-red-200' : 'border-gray-100'}`}>
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <span className="text-sm font-bold text-gray-800">{props.position}. {card.handling}</span>
        {card.critical && <span data-testid="card-critical" className="text-xs font-bold px-2 py-0.5 rounded-full bg-red-600 text-white" title="Faktuel eller sikkerhedsrelevant oplysning (konkrete tal, enheder eller standarder i teksten)">KRITISK</span>}
        <span data-testid="card-status" className={`text-xs font-bold px-2 py-0.5 rounded-full ${card.status === 'RET' ? 'bg-blue-100 text-blue-700' : 'bg-amber-100 text-amber-700'}`} title={card.status === 'RET' ? 'Konkret forbedring med tilstrækkeligt grundlag til redaktionel godkendelse' : 'Relevant forbedring, men der mangler afgørende oplysninger – se «Skal verificeres»'}>{card.status}</span>
        <span data-testid="card-state" className={`text-xs font-bold ml-auto ${done ? 'text-emerald-600' : rejected ? 'text-red-500' : 'text-gray-400'}`}>{done ? '✓ GODKENDT (kladde – ikke publiceret)' : rejected ? 'AFVIST' : 'AFVENTER'}</span>
      </div>
      <div>
        {row('Placering', card.placering, 'card-placering')}
        {row('Nuværende', card.nuvaerendeNy
          ? <span data-testid="card-current-new" className="inline-flex items-center gap-2"><span className="text-xs font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-700">NY – findes ikke på siden i dag</span></span>
          : card.nuvaerende, 'card-current')}
        {row('Forslag', editing
          ? <textarea data-testid="card-edit" value={props.draft} onChange={e => props.onDraft(e.target.value)} rows={Math.min(10, Math.max(3, Math.ceil(props.draft.length / 70)))} className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm" />
          : <span data-testid="card-proposal"><DiffText current={card.nuvaerende} proposed={props.draft} /></span>)}
        {row('Hvorfor', card.begrundelse || '–', 'card-reason')}
      </div>
      <details data-testid="card-doc" className="mt-2 text-xs text-gray-500">
        <summary className="cursor-pointer font-semibold text-gray-500">Se begrundelse og dokumentation</summary>
        <div className="mt-1 space-y-1">
          <p><b>Grundlag:</b> <span data-testid="card-basis">{card.grundlag || '–'}</span></p>
          <p><b>Prioritet:</b> <span data-testid="card-priority">{card.priority}</span> · <b>Status:</b> {card.status === 'RET' ? 'RET – tilstrækkeligt dokumenteret til redaktionel godkendelse' : 'AFKLAR – mangler afgørende oplysninger'}</p>
          {card.critical && <p>Markeret kritisk, fordi teksten indeholder konkrete tal, enheder eller standarder/transportoplysninger.</p>}
        </div>
      </details>
      {card.verify.length > 0 && (
        <div data-testid="verify-box" className="mt-2 text-xs bg-red-50 border border-red-100 rounded-lg px-3 py-2 text-red-800">
          <b>Skal verificeres før publicering:</b>
          <ul className="list-disc ml-4 mt-1">{card.verify.map((v, i) => <li key={i}>{v}</li>)}</ul>
        </div>
      )}
      <div className="flex flex-wrap gap-4 mt-3 text-xs font-semibold">
        {card.state === 'ny' && <button data-testid="card-approve" onClick={() => { setEditing(false); props.onApprove() }} className="text-emerald-600 hover:underline">Godkend som kladde</button>}
        {card.state === 'ny' && <button data-testid="card-toggle-edit" onClick={() => setEditing(!editing)} className="text-blue-600 hover:underline">{editing ? 'Færdig med redigering' : 'Redigér'}</button>}
        <button data-testid="card-copy" onClick={copy} className="text-gray-600 hover:underline">{copied ? 'Kopieret ✓' : 'Kopiér tekst'}</button>
        {card.state === 'ny' && <button data-testid="card-reject" onClick={props.onReject} className="text-red-500 hover:underline">Afvis</button>}
        {card.state !== 'ny' && <button data-testid="card-undo" onClick={props.onUndo} className="text-gray-500 hover:underline">{done ? 'Fortryd godkendelse' : 'Fortryd afvisning'}</button>}
      </div>
    </div>
  )
}
