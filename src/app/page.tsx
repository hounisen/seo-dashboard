'use client'

import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { analyzeSeo, SeoInput, SeoResult, KeywordStatus, containsKeyword, toPlainText, expectedCtr, normKw, KwStatus } from '@/lib/seoEngine'
import { parseGscQueryPage, parseAhrefsUrls, buildPerformance, Performance, PeriodInfo, normUrl, OVERLAP_LABEL, GscPageRow, GscPageParse, AhrefsUrlRow, OverlapResult, overlapLayers } from '@/lib/overlap'
import { buildBrief } from '@/lib/suggestBrief'
import { buildActionPlan, PlanEntry, ExaminedInfo, Relevance, humanTopic } from '@/lib/actionPlan'
import { parseDocx } from '@/lib/docxImport'
import { rateKeywords, rateInternalLinks, rateIntent, linkDiff, type Rating } from '@/lib/versionCompare'
import { SerpData, PageTypeInput, KIND_LABEL, SERP_VERDICT_LABEL } from '@/lib/serpAnalysis'
import FollowUp from './FollowUp'
import { StartCard, ConclusionCard, PlanCardView } from './PlanView'
import { toCard, rankCards, buildConclusion, buildApprovedVersion, guessKeyword, type Version as OptVersion, type Card } from '@/lib/optFormat'
import { buildDataQuality, type DataQuality } from '@/lib/dataQuality'
import { GscOverview } from './GscOverview'
import { toPageRows, toPageMeta, performanceSentence, filtersLabel, periodLabel, DEFAULT_GSC_SETTINGS, type GscApiResult, type GscSettings, type Kpi } from '@/lib/gscApi'
import { PAGE_TYPE_LABEL, PAGE_TYPE_FOCUS, suggestPageType } from '@/lib/pageType'

// ── Types ────────────────────────────────────────────────────────────────────
interface FormState {
  url: string
  competitorUrls: string
  targetKeyword: string
  semanticKeywords: string
  customKeywords: string
  pageTitle: string
  metaDescription: string
  h1: string
  bodyContent: string
  structuredDataTypes: string[]
  intentFit: '' | 'match' | 'partial' | 'mismatch'
  businessContext: string
  analysisMode: 'ny' | 'eksisterende'
  structuredDataVerified: boolean
  pageType: PageTypeInput
  gscUrl: string
  gscPeriod: string
  userFocus: string
}

interface GscData {
  keyword: string
  impressions: number
  clicks: number
  position: number
}

interface KwOverviewRow {
  keyword: string
  volume: number
  difficulty: number | null
  intents: string
  parentTopic: string
  trafficPotential: number | null
  cpc: number | null
}

interface ScrapedSnapshot {
  pageTitle: string
  metaDescription: string
  h1: string
  bodyContent: string
}

interface AhrefsRow {
  keyword: string
  prevPosition: number | null
  currPosition: number | null
  posChange: number | null
  volume: number
  primaryUrl: string
  otherUrls: string[]
  clicks: number
  impressions: number
  ctr: number
  gscPosition: number
}

const SCHEMA_TYPES = [
  { id: 'Product',        label: 'Product',        icon: '🛒' },
  { id: 'FAQPage',        label: 'FAQ Page',        icon: '❓' },
  { id: 'Organization',   label: 'Organization',   icon: '🏢' },
  { id: 'HotelRoom',      label: 'Hotel Room',     icon: '🛏️' },
  { id: 'LocalBusiness',  label: 'Local Business', icon: '📍' },
  { id: 'Article',        label: 'Article',        icon: '📄' },
  { id: 'BreadcrumbList', label: 'Breadcrumb',     icon: '🔗' },
  { id: 'ItemList',       label: 'Item List',      icon: '📋' },
  { id: 'Carousel',       label: 'Karrusel',       icon: '🎠' },
]

const DEFAULT_FORM: FormState = {
  url: '',
  competitorUrls: '',
  targetKeyword: '',
  semanticKeywords: '',
  customKeywords: '',
  pageTitle: '',
  metaDescription: '',
  h1: '',
  bodyContent: '',
  structuredDataTypes: [],
  intentFit: '',
  businessContext: '',
  analysisMode: 'eksisterende',
  structuredDataVerified: false,
  pageType: '',
  gscUrl: '',
  gscPeriod: '',
  userFocus: '',
}

// ── Helper components ─────────────────────────────────────────────────────────

function ScoreRing({ pct }: { pct: number }) {
  const r = 45
  const circ = 2 * Math.PI * r
  const offset = circ - (pct / 100) * circ
  const color = pct >= 70 ? '#2dce89' : pct >= 45 ? '#ffb547' : '#ff4d6a'

  return (
    <svg width="110" height="110" viewBox="0 0 110 110">
      <circle cx="55" cy="55" r={r} fill="none" stroke="#e8eaf0" strokeWidth="8" />
      <circle
        cx="55" cy="55" r={r} fill="none"
        stroke={color} strokeWidth="8" strokeLinecap="round"
        strokeDasharray={circ}
        strokeDashoffset={offset}
        transform="rotate(-90 55 55)"
        style={{ transition: 'stroke-dashoffset 0.8s cubic-bezier(0.4,0,0.2,1), stroke 0.3s' }}
      />
      <text x="55" y="55" textAnchor="middle" dominantBaseline="central"
        style={{ fontSize: 20, fontWeight: 800, fontFamily: 'Inter, sans-serif', fill: '#1a1a2e' }}>
        {pct}
      </text>
    </svg>
  )
}

function StatusPill({ status }: { status: 'ok' | 'warn' | 'error' | 'neutral' }) {
  const map = {
    neutral: { bg: 'bg-gray-100', text: 'text-gray-600', dot: 'bg-gray-400', label: 'Ikke verificeret' },
    ok:    { bg: 'bg-emerald-50', text: 'text-emerald-700', dot: 'bg-emerald-400', label: 'Optimised' },
    warn:  { bg: 'bg-amber-50',   text: 'text-amber-700',   dot: 'bg-amber-400',   label: 'Advarsel' },
    error: { bg: 'bg-red-50',     text: 'text-red-600',     dot: 'bg-red-400',     label: 'Fejl' },
  }
  const s = map[status]
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-600 ${s.bg} ${s.text}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${s.dot}`} />
      {s.label}
    </span>
  )
}

function KwStatusTag({ status }: { status: KeywordStatus }) {
  const map = {
    God:     'bg-emerald-50 text-emerald-700',
    Optimer: 'bg-amber-50 text-amber-700',
    Mangler: 'bg-red-50 text-red-600',
  }
  const dots = {
    God:     'bg-emerald-400',
    Optimer: 'bg-amber-400',
    Mangler: 'bg-red-400',
  }
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold ${map[status]}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${dots[status]}`} />
      {status}
    </span>
  )
}

function ProgressBar({ pct }: { pct: number }) {
  return (
    <div className="relative h-4 rounded-full overflow-hidden" style={{
      background: 'linear-gradient(90deg, #ff4d6a 0%, #ff8c42 20%, #ffb547 40%, #a8d85e 60%, #2dce89 80%, #e0e4ea 80%)'
    }}>
      <div
        className="absolute top-[-5px] w-0 h-0 transition-all duration-1000 ease-out"
        style={{
          left: `${Math.min(pct * 0.8 + 1, 79)}%`,
          borderLeft: '7px solid transparent',
          borderRight: '7px solid transparent',
          borderTop: '10px solid #1a1a2e',
          transform: 'translateX(-50%)',
        }}
      />
    </div>
  )
}


// ── Live Editor ───────────────────────────────────────────────────────────────
function AhrefsPanel({ data }: { data: AhrefsRow[] }) {
  const cannibal = data.filter(r => r.otherUrls.length > 0)
  const quickWins = data.filter(r => {
    const pos = r.gscPosition || r.prevPosition || 0
    return r.volume > 50 && pos >= 11 && pos <= 40 && r.impressions > 50 && r.ctr < 0.03
  })
  const urlCount: Record<string, number> = {}
  data.forEach(r => { if (r.primaryUrl) urlCount[r.primaryUrl] = (urlCount[r.primaryUrl] || 0) + 1 })
  const dominantUrl = Object.entries(urlCount).sort((a, b) => b[1] - a[1])[0]
  const shortUrl = (url: string) => { try { return '/' + new URL(url).pathname.split('/').filter(Boolean).slice(-2).join('/') } catch { return url.slice(-40) } }
  return (
    <div className="space-y-5">
      {cannibal.length > 0 && (
        <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 animate-fade-up">
          <div className="flex items-center gap-2 mb-4">
            <span className="text-lg">⚠️</span>
            <p className="text-xs font-bold tracking-widest uppercase text-red-400">Kannibalisering opdaget</p>
            <span className="ml-auto px-2 py-0.5 bg-red-50 text-red-600 text-xs font-bold rounded-full">{cannibal.length} keywords</span>
          </div>
          <div className="space-y-3">
            {cannibal.map((r, i) => (
              <div key={i} className="p-4 bg-red-50 rounded-xl border border-red-100">
                <div className="flex items-start justify-between gap-3 mb-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-sm text-gray-800">{r.keyword}</span>
                    {r.volume > 0 && <span className="text-xs bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded font-medium">{r.volume.toLocaleString()} søgn/md</span>}
                    {(r.gscPosition || r.prevPosition) && <span className="text-xs bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded font-medium">Pos {(r.gscPosition || r.prevPosition)?.toFixed(0)}</span>}
                  </div>
                  <span className="text-xs bg-red-100 text-red-700 px-2 py-0.5 rounded-full font-bold flex-shrink-0">{r.otherUrls.length + 1} URLs</span>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs"><span className="w-2 h-2 bg-emerald-400 rounded-full flex-shrink-0" /><span className="text-gray-500">Vinder:</span><span className="font-mono text-gray-700 truncate">{shortUrl(r.primaryUrl)}</span></div>
                  {r.otherUrls.map((u, j) => <div key={j} className="flex items-center gap-2 text-xs"><span className="w-2 h-2 bg-red-400 rounded-full flex-shrink-0" /><span className="text-gray-500">Kannibaliserer:</span><span className="font-mono text-gray-600 truncate">{shortUrl(u)}</span></div>)}
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
            <strong>Anbefaling:</strong> Sæt kanonisk tag på de kannibaliserende sider eller konsolider med 301-redirects.
          </div>
        </div>
      )}
      {quickWins.length > 0 && (
        <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 animate-fade-up">
          <div className="flex items-center gap-2 mb-4">
            <span className="text-lg">🎯</span>
            <p className="text-xs font-bold tracking-widest uppercase text-emerald-500">Quick Wins – lavthængende frugt</p>
            <span className="ml-auto px-2 py-0.5 bg-emerald-50 text-emerald-600 text-xs font-bold rounded-full">{quickWins.length} keywords</span>
          </div>
          <div className="space-y-2">
            {quickWins.map((r, i) => {
              const pos = r.gscPosition || r.prevPosition || 0
              return (
                <div key={i} className="flex items-center justify-between p-3 bg-emerald-50 rounded-xl border border-emerald-100">
                  <div>
                    <span className="font-semibold text-sm text-gray-800">{r.keyword}</span>
                    <div className="flex gap-3 mt-1">
                      <span className="text-xs text-gray-500">{r.volume} søgn/md</span>
                      <span className="text-xs text-gray-500">{r.impressions.toLocaleString()} visninger</span>
                      <span className="text-xs text-red-500">CTR {(r.ctr * 100).toFixed(1)}%</span>
                    </div>
                  </div>
                  <div className="text-right">
                    <span className={`text-lg font-bold tabular-nums ${pos <= 20 ? 'text-amber-600' : 'text-red-500'}`}>#{pos.toFixed(0)}</span>
                    <p className="text-xs text-gray-400">position</p>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
      {dominantUrl && dominantUrl[1] >= 4 && (
        <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 animate-fade-up">
          <div className="flex items-center gap-2 mb-3">
            <span className="text-lg">🔍</span>
            <p className="text-xs font-bold tracking-widest uppercase text-purple-400">URL-dominans</p>
          </div>
          <p className="text-sm text-gray-700 mb-2">Én URL ranker for <strong>{dominantUrl[1]} ud af {data.length}</strong> keywords:</p>
          <div className="p-3 bg-purple-50 border border-purple-200 rounded-lg font-mono text-xs text-purple-800 break-all">{dominantUrl[0]}</div>
        </div>
      )}
      <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 animate-fade-up">
        <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-4">Alle Keywords – Overblik</p>
        <div className="overflow-x-auto -mx-2">
          <table className="w-full text-sm min-w-[640px]">
            <thead><tr className="border-b border-gray-100">{['Keyword','Volume','Ahrefs pos.','GSC pos.','Visninger','CTR','Ændring'].map(h => <th key={h} className="text-left text-xs font-bold tracking-widest uppercase text-gray-400 pb-3 px-3">{h}</th>)}</tr></thead>
            <tbody>
              {data.map((r, i) => {
                const pos = r.prevPosition || r.currPosition
                const isCannibal = r.otherUrls.length > 0
                const posColor = !pos ? 'text-gray-300' : pos <= 3 ? 'text-emerald-600' : pos <= 10 ? 'text-amber-600' : 'text-red-500'
                return (
                  <tr key={i} className={`border-b border-gray-50 hover:bg-gray-50 transition ${isCannibal ? 'bg-red-50/30' : ''}`}>
                    <td className="py-3 px-3 font-medium text-gray-800"><div className="flex items-center gap-2">{r.keyword}{isCannibal && <span className="text-xs bg-red-100 text-red-600 px-1.5 py-0.5 rounded-full font-bold">⚡ kannibal</span>}</div></td>
                    <td className="py-3 px-3 text-gray-600 tabular-nums">{r.volume > 0 ? r.volume.toLocaleString() : '–'}</td>
                    <td className={`py-3 px-3 font-bold tabular-nums ${posColor}`}>{pos ? `#${pos}` : '–'}</td>
                    <td className="py-3 px-3 text-gray-600 tabular-nums">{r.gscPosition ? `#${r.gscPosition.toFixed(0)}` : '–'}</td>
                    <td className="py-3 px-3 text-gray-600 tabular-nums">{r.impressions > 0 ? r.impressions.toLocaleString() : '–'}</td>
                    <td className="py-3 px-3 text-gray-600 tabular-nums">{r.impressions > 0 ? `${(r.ctr * 100).toFixed(1)}%` : '–'}</td>
                    <td className="py-3 px-3">{r.posChange ? <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${r.posChange > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-600'}`}>{r.posChange > 0 ? `▲ +${r.posChange}` : `▼ ${r.posChange}`}</span> : <span className="text-xs text-gray-300">–</span>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ── GSC Sidebar Preview ───────────────────────────────────────────────────────
function GscPreview({ data }: { data: GscData[] }) {
  const [expanded, setExpanded] = useState(false)
  const show = expanded ? data : data.slice(0, 5)
  return (
    <div className="mt-3 rounded-xl border border-gray-100 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-xs min-w-[300px]">
          <thead><tr className="bg-gray-50 border-b border-gray-100">
            <th className="text-left text-gray-400 font-bold uppercase tracking-wide py-2 px-3">Keyword</th>
            <th className="text-right text-gray-400 font-bold uppercase tracking-wide py-2 px-3">Klik</th>
            <th className="text-right text-gray-400 font-bold uppercase tracking-wide py-2 px-3">Visn.</th>
            <th className="text-right text-gray-400 font-bold uppercase tracking-wide py-2 px-3">Pos.</th>
          </tr></thead>
          <tbody>
            {show.map((r, i) => (
              <tr key={i} className="border-b border-gray-50 hover:bg-gray-50 transition">
                <td className="py-2 px-3 font-medium text-gray-700 truncate max-w-[140px]">{r.keyword}</td>
                <td className="py-2 px-3 text-right tabular-nums text-gray-600">{r.clicks}</td>
                <td className="py-2 px-3 text-right tabular-nums text-gray-600">{r.impressions.toLocaleString()}</td>
                <td className={`py-2 px-3 text-right tabular-nums font-bold ${r.position <= 3 ? 'text-emerald-600' : r.position <= 10 ? 'text-amber-600' : 'text-red-500'}`}>{r.position.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.length > 5 && <button onClick={() => setExpanded(!expanded)} className="w-full py-2 text-xs text-gray-400 hover:text-gray-600 hover:bg-gray-50 transition font-medium">{expanded ? '↑ Vis færre' : `↓ Vis alle ${data.length} keywords`}</button>}
    </div>
  )
}

// ── Ahrefs Sidebar Preview ────────────────────────────────────────────────────
function AhrefsPreview({ data }: { data: AhrefsRow[] }) {
  const [expanded, setExpanded] = useState(false)
  const show = expanded ? data : data.slice(0, 5)
  const cannibalCount = data.filter(r => r.otherUrls.length > 0).length
  return (
    <div className="mt-3 rounded-xl border border-gray-100 overflow-hidden">
      {cannibalCount > 0 && <div className="px-3 py-2 bg-red-50 border-b border-red-100 text-xs text-red-600 font-semibold">⚡ {cannibalCount} af {data.length} keywords har kannibalisering</div>}
      <div className="overflow-x-auto">
        <table className="w-full text-xs min-w-[300px]">
          <thead><tr className="bg-gray-50 border-b border-gray-100">
            <th className="text-left text-gray-400 font-bold uppercase tracking-wide py-2 px-3">Keyword</th>
            <th className="text-right text-gray-400 font-bold uppercase tracking-wide py-2 px-3">Vol.</th>
            <th className="text-right text-gray-400 font-bold uppercase tracking-wide py-2 px-3">Pos.</th>
            <th className="text-right text-gray-400 font-bold uppercase tracking-wide py-2 px-3">URLs</th>
          </tr></thead>
          <tbody>
            {show.map((r, i) => {
              const pos = r.prevPosition || r.currPosition
              const isCannibal = r.otherUrls.length > 0
              return (
                <tr key={i} className={`border-b border-gray-50 hover:bg-gray-50 transition ${isCannibal ? 'bg-red-50/40' : ''}`}>
                  <td className="py-2 px-3 font-medium text-gray-700 truncate max-w-[130px]"><div className="flex items-center gap-1">{isCannibal && <span className="text-red-400 flex-shrink-0">⚡</span>}<span className="truncate">{r.keyword}</span></div></td>
                  <td className="py-2 px-3 text-right tabular-nums text-gray-600">{r.volume > 0 ? r.volume.toLocaleString() : '–'}</td>
                  <td className={`py-2 px-3 text-right tabular-nums font-bold ${!pos ? 'text-gray-300' : pos <= 3 ? 'text-emerald-600' : pos <= 10 ? 'text-amber-600' : 'text-red-500'}`}>{pos ? `#${pos}` : '–'}</td>
                  <td className="py-2 px-3 text-right tabular-nums"><span className={`px-1.5 py-0.5 rounded text-xs font-bold ${isCannibal ? 'bg-red-100 text-red-600' : 'bg-gray-100 text-gray-500'}`}>{r.otherUrls.length + (r.primaryUrl ? 1 : 0)}</span></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {data.length > 5 && <button onClick={() => setExpanded(!expanded)} className="w-full py-2 text-xs text-gray-400 hover:text-gray-600 hover:bg-gray-50 transition font-medium">{expanded ? '↑ Vis færre' : `↓ Vis alle ${data.length} keywords`}</button>}
    </div>
  )
}

// ── Tekstforslag (Claude API, kun efter manuel anmodning) ─────────────────────
interface Suggestion { element: string; current: string; proposed: string; reason: string; observation?: string; judgement?: string; evidence: string; source: string; placement: string; verify?: string[]; isAddition?: boolean; urlVerified?: boolean; critical?: boolean }
interface SuggItem extends Suggestion { state: 'ny' | 'anvendt' | 'afvist'; draft: string }
interface SuggDebug { [k: string]: unknown }
interface SuggText { text: string; kind: string; message: string; at: string; debug?: SuggDebug }
interface SuggSet { url: string; items: SuggItem[]; behold: { behold: boolean; reason: string } | null; meta: string; warnings?: string[]; textAnswer?: SuggText; analysisVersion?: string }

// Simpel hash af det, forslagene bygger på (indhold, søgeord, status) – bruges til at se, om analysen er ændret siden
function analysisVersion(f: FormState, kw: Record<string, string>): string {
  const str = JSON.stringify([f.url, f.pageTitle, f.metaDescription, f.h1, f.bodyContent, f.targetKeyword, f.semanticKeywords, f.pageType, f.analysisMode, kw])
  let h = 5381
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

const PROBLEM_LABEL: Record<string, string> = {
  konfiguration: 'Konfigurationsfejl', api: 'API-fejl', netvaerk: 'Netværksfejl', tomt: 'Tomt svar', afbrudt: 'Afbrudt svar',
  'ugyldig-json': 'Ugyldigt svarformat', 'manglende-felter': 'Manglende påkrævede felter', afvist: 'Svar afvist',
}

const SUGG_STORE_KEY = 'seoSuggestions'
// Forslag knyttes til den analyserede URL, så forslag fra forskellige sider ikke blandes
const suggKey = (u: string) => (u || '').trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '') || '(ingen-url)'

function DiffText({ current, proposed, cls = 'bg-yellow-200' }: { current: string; proposed: string; cls?: string }) {
  const cur = new Set(current.toLowerCase().split(/\s+/).filter(Boolean))
  return (
    <span>
      {proposed.split(/(\s+)/).map((w, i) => (w.trim() && !cur.has(w.toLowerCase()) ? <mark key={i} className={`${cls} rounded px-0.5`}>{w}</mark> : <span key={i}>{w}</span>))}
    </span>
  )
}

function periodText(info?: PeriodInfo): string {
  if (!info || !info.current) return ''
  const d = info.periods.find(p => p.label === info.current)
  return d && d.start && d.end ? `${d.start} – ${d.end}` : info.current
}

function PerformancePanel({ perf }: { perf: Performance }) {
  const f = (n: number | null | undefined, d = 0) => (n == null ? '–' : n.toLocaleString('da-DK', { minimumFractionDigits: d, maximumFractionDigits: d }))
  const pc = (n: number | null | undefined) => (n == null ? '–' : `${(n * 100).toLocaleString('da-DK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`)
  const delta = (a: number | null | undefined, b: number | null | undefined, d = 0) => (a == null || b == null ? '–' : `${a - b > 0 ? '+' : ''}${f(a - b, d)}`)
  return (
    <div data-testid="performance-panel" className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
      <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-3">GSC-udvikling for denne URL</p>
      {perf.status === 'valideringsfejl' ? (
        <p data-testid="perf-validation-error" className="text-sm font-semibold text-red-600">Datavalideringsfejl: {perf.error} CTR-analyser og andre performanceberegninger er stoppet.</p>
      ) : !perf.urlFound ? (
        <p className="text-sm text-gray-500">{perf.notes[0]}</p>
      ) : (
        <>
          <p className="text-xs text-gray-500 mb-2"><b>Aktuel periode:</b> {perf.currentLabel}{perf.previousLabel ? <> · <b>Sammenligning:</b> {perf.previousLabel}</> : ' (kun én periode – udvikling kan ikke vises)'}</p>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-gray-400"><th className="pr-2">Søgeord</th><th className="pr-2">Klik</th><th className="pr-2">Eksp.</th><th className="pr-2">CTR</th><th className="pr-2">Pos.</th>{perf.previousLabel && <><th className="pr-2">Forrige: klik</th><th className="pr-2">eksp.</th><th className="pr-2">CTR</th><th className="pr-2">pos.</th><th>Δ klik</th></>}</tr></thead>
              <tbody>
                {perf.rows.slice(0, 15).map(r => (
                  <tr key={r.keyword} data-testid="perf-row" className="border-t border-gray-50">
                    <td className="pr-2 py-1 font-semibold text-gray-700">{r.keyword}</td>
                    <td className="pr-2">{f(r.cur?.clicks)}</td><td className="pr-2">{f(r.cur?.impressions)}</td><td className="pr-2">{pc(r.cur?.ctr)}</td><td className="pr-2">{f(r.cur?.position, 1)}</td>
                    {perf.previousLabel && <><td className="pr-2 text-gray-500">{f(r.prev?.clicks)}</td><td className="pr-2 text-gray-500">{f(r.prev?.impressions)}</td><td className="pr-2 text-gray-500">{pc(r.prev?.ctr)}</td><td className="pr-2 text-gray-500">{f(r.prev?.position, 1)}</td><td>{delta(r.cur?.clicks, r.prev?.clicks)}</td></>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="mt-2 text-xs text-gray-400 list-disc ml-4">{perf.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </>
      )}
    </div>
  )
}

function DataQualityPanel({ dq, compact }: { dq: DataQuality; compact?: boolean }) {
  if (!dq.available) return null
  const cls: Record<string, string> = { ok: 'text-emerald-600', ukendt: 'text-gray-400', advarsel: 'text-amber-600', fejl: 'text-red-600' }
  const body = (
    <table className="w-full text-xs mt-2"><tbody>{dq.items.map((i, k) => (
      <tr key={k} className="border-t border-gray-50 align-top"><td className="py-1 pr-3 font-medium text-gray-700 whitespace-nowrap">{i.label}</td><td className={`pr-3 ${cls[i.status]}`}>{i.value}</td><td className="text-gray-400">{i.note}</td></tr>
    ))}</tbody></table>
  )
  return (
    <div data-testid="data-quality" className={`rounded-xl border px-3 py-2 text-xs ${dq.critical ? 'border-red-200 bg-red-50 text-red-700' : 'border-gray-100 bg-gray-50 text-gray-600'}`}>
      <b>Datagrundlag:</b> {dq.headline}
      {compact ? <details className="mt-1"><summary className="cursor-pointer font-semibold">Se datakvalitet</summary>{body}</details> : body}
    </div>
  )
}
function OverlapPanel({ overlap, gscDataNote }: { overlap: OverlapResult; gscDataNote: string }) {
  const color: Record<string, string> = { legitimt: 'bg-emerald-100 text-emerald-700', uhensigtsmaessigt: 'bg-amber-100 text-amber-700', 'mulig-kannibalisering': 'bg-orange-100 text-orange-700', begraenset: 'bg-gray-100 text-gray-600', utilstraekkeligt: 'bg-gray-100 text-gray-600', ingen: 'bg-gray-100 text-gray-600' }
  const g = overlap.sources.gsc, a = overlap.sources.ahrefs
  const pct = (x: number | null) => (x == null ? '–' : `${(x * 100).toFixed(1)} %`)
  return (
    <div data-testid="overlap-panel" className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
      <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-3">URL-overlap og mulig kannibalisering</p>
      <p className="text-sm text-gray-700 mb-2">{overlap.summary}</p>
      {overlap.validationError && <p data-testid="overlap-validation-error" className="text-sm font-semibold text-red-600 mb-2">Datavalideringsfejl: {overlap.validationError}</p>}
      <div className="text-xs text-gray-500 mb-3 space-y-0.5">
        <div><b>Kilde:</b> {g ? `GSC forespørgsel × landingsside (${g.rows} rækker, ${g.urls} URL'er, ${g.queries} forespørgsler)` : 'ingen GSC-side-data'}{a ? ` · Ahrefs (${a.rows} søgeord, ${a.withPrevCurr} med Previous/Current URL)` : ''}</div>
        <div><b>Dataperiode:</b> {overlap.period.current ? `aktuel ${overlap.period.current}${overlap.period.previous ? `, sammenligning ${overlap.period.previous}` : ''}` : g ? 'kan ikke identificeres' : 'ukendt'}{g && overlap.period.current ? ` (aflæst fra ${g.periodSource === 'ukendt' ? 'ingen kilde' : g.periodSource})` : ''}</div>
        {gscDataNote && <div>{gscDataNote}</div>}
        {overlap.otherOverlapCount > 0 && <div>{overlap.otherOverlapCount} øvrige søgeord med overlap mellem andre URL&apos;er vises ikke.</div>}
      </div>
      <div className="space-y-3">
        {overlap.keywords.map(k => (
          <details key={k.keyword} data-testid="overlap-keyword" className="rounded-xl border border-gray-100 p-3">
            <summary className="cursor-pointer flex flex-wrap items-center gap-2 text-sm">
              <span className="font-semibold text-gray-800">{k.keyword}</span>
              <span data-testid="overlap-class" className={`text-xs font-bold px-2 py-0.5 rounded-full ${color[k.classification]}`}>{OVERLAP_LABEL[k.classification]}</span>
              <span className="text-xs text-gray-400">{k.urls.length} URL&apos;er · {k.totalImpressions} eksp. ({k.primaryPeriod || 'ukendt periode'})</span>
            </summary>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-gray-400"><th className="pr-2">URL</th><th className="pr-2">Periode</th><th className="pr-2">Klik</th><th className="pr-2">Eksp.</th><th className="pr-2">CTR</th><th className="pr-2">Pos.</th><th>Andel</th></tr></thead>
                <tbody>
                  {k.urls.map(u => (u.periods.length ? u.periods : [null]).map((p, i) => (
                    <tr key={u.url + i} className="border-t border-gray-50 align-top">
                      <td className="pr-2 py-1 break-all">{i === 0 ? <>{u.isCurrent && <b>Denne side · </b>}{u.url}<div className="text-gray-400"><span data-testid="url-status" className={u.status === 'aktuel' ? 'text-emerald-600' : 'text-amber-600'}>{u.status === 'aktuel' ? 'Rangerer aktuelt' : u.status === 'kun-tidligere' ? 'Kun eksponeringer i tidligere periode' : 'Kun observeret i Ahrefs'}</span> · {u.kind !== 'ukendt' ? u.kind : 'type ukendt'} · {u.sources.join(' + ')}{u.ahrefsRole.length ? ` · ${u.ahrefsRole.join(', ')}` : ''}</div></> : ''}</td>
                      <td className="pr-2 py-1">{p ? p.period : '–'}</td><td className="pr-2 py-1">{p ? p.clicks : '–'}</td><td className="pr-2 py-1">{p ? p.impressions : '–'}</td><td className="pr-2 py-1">{p ? pct(p.ctr) : '–'}</td><td className="pr-2 py-1">{p?.position != null ? p.position.toFixed(1) : '–'}</td><td className="py-1">{p ? pct(p.share) : '–'}</td>
                    </tr>
                  )))}
                </tbody>
              </table>
            </div>
            {(() => { const L = overlapLayers(k); return (
              <div className="mt-2 text-xs grid md:grid-cols-2 gap-x-4 gap-y-1" data-testid="overlap-layers">
                <div><b className="text-gray-500">1 · Observeret overlap:</b> {L.observed}</div>
                <div><b className="text-gray-500">2 · Potentiel konflikt:</b> {L.potential}</div>
                <div><b className="text-gray-500">3 · Dokumenteret udvikling:</b> {L.documented}</div>
                <div><b className="text-gray-500">4 · Anbefalet handling:</b> {L.action}</div>
              </div>
            ) })()}
            <ul className="mt-2 text-xs text-gray-600 list-disc ml-4">{k.reasons.map((r, i) => <li key={i}>{r}</li>)}{k.switchEvidence && <li>{k.switchEvidence}</li>}</ul>
            <p className="mt-2 text-xs font-semibold text-gray-500">Usikkerhed</p>
            <ul className="text-xs text-gray-500 list-disc ml-4">{k.uncertainty.map((r, i) => <li key={i}>{r}</li>)}</ul>
            <p className="mt-2 text-xs font-semibold text-gray-500">Undersøg først</p>
            <ul className="text-xs text-gray-500 list-disc ml-4">{k.checks.map((r, i) => <li key={i}>{r}</li>)}</ul>
          </details>
        ))}
      </div>
      <ul className="mt-3 text-xs text-gray-400 list-disc ml-4">{overlap.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
    </div>
  )
}

interface CmpState { title: string; meta: string; h1: string; body: string; fileName: string; warnings: string[]; notInFile: string[]; ready: boolean }
const RANK: Record<string, number> = { ok: 0, neutral: 0, warn: 1, error: 2 }
function RatingCard({ testid, title, a, b, extra }: { testid: string; title: string; a: Rating; b: Rating; extra?: React.ReactNode }) {
  return (
    <div className="bg-gray-50 rounded-xl p-3" data-testid={testid}>
      <div className="text-xs text-gray-400">{title}</div>
      <div className="text-sm font-bold" data-testid={testid + '-score'}>{a.summary} → {b.summary}</div>
      {extra}
      {b.rows.length > 0 && (
        <details className="text-xs mt-2"><summary className="cursor-pointer font-semibold text-gray-600">Se detaljer</summary>
          <table className="w-full mt-1"><tbody>{b.rows.map((r, i) => { const o = a.rows[i]; const ic = (x: boolean | null | undefined) => x === true ? '✓' : x === false ? '✗' : '·'; return (
            <tr key={i} className="border-t border-gray-100 align-top"><td className="py-1 pr-2 text-gray-700">{r.label}{r.note ? <div className="text-gray-400">{r.note}</div> : null}</td><td className="whitespace-nowrap text-gray-500">{ic(o?.ok)} → <b className={r.ok === true ? 'text-emerald-700' : r.ok === false ? 'text-red-600' : ''}>{ic(r.ok)}</b></td></tr>
          ) })}</tbody></table>
        </details>
      )}
      {b.notes.map((t, i) => <p key={i} className="text-xs text-gray-400 mt-1">{t}</p>)}
    </div>
  )
}
function CompareTab({ scraped, cmp, setCmp, analyze, target, semantic, pageUrl, onSerp, serpBusy, serpErr }: {
  onSerp: (kw: string) => void
  serpBusy: boolean
  serpErr: string
  target: string
  semantic: string[]
  pageUrl: string
  scraped: ScrapedSnapshot
  cmp: CmpState
  setCmp: (c: CmpState) => void
  analyze: (c: { title: string; meta: string; h1: string; body: string }) => SeoResult
}) {
  const [err, setErr] = useState('')
  const hasLive = !!scraped.pageTitle || !!scraped.bodyContent
  const cur = useMemo(() => (hasLive ? analyze({ title: scraped.pageTitle, meta: scraped.metaDescription, h1: scraped.h1, body: scraped.bodyContent }) : null), [hasLive, scraped, analyze])
  const neu = useMemo(() => (hasLive ? analyze({ title: cmp.title, meta: cmp.meta, h1: cmp.h1, body: cmp.body }) : null), [hasLive, cmp.title, cmp.meta, cmp.h1, cmp.body, analyze])
  const upload = async (f: File | undefined) => {
    if (!f) return
    setErr('')
    try {
      if (!/\.docx$/i.test(f.name)) { setErr('Vælg en Word-fil (.docx).'); return }
      if (f.size > 15 * 1024 * 1024) { setErr('Word-filen er for stor (maks. 15 MB).'); return }
      const v = await parseDocx(await f.arrayBuffer())
      const notInFile = [v.title === null ? 'Title' : '', v.meta === null ? 'Meta description' : '', v.h1 === null ? 'H1' : ''].filter(Boolean)
      setCmp({ ...cmp, title: v.title ?? scraped.pageTitle, meta: v.meta ?? scraped.metaDescription, h1: v.h1 ?? scraped.h1, body: v.body || scraped.bodyContent, fileName: f.name, warnings: v.warnings, notInFile, ready: true })
    } catch (e) { setErr(e instanceof Error ? e.message : 'Filen kunne ikke læses.') }
  }
  if (!hasLive) return <p className="text-sm text-gray-500 bg-white rounded-2xl p-6 border border-gray-100" data-testid="cmp-nolive">Hent den nuværende side først (Hent og analysér), så der er noget at sammenligne med.</p>
  const rt = useMemo(() => {
    if (!hasLive) return null
    const c = { title: scraped.pageTitle, meta: scraped.metaDescription, h1: scraped.h1, body: scraped.bodyContent }
    const nw = { title: cmp.title, meta: cmp.meta, h1: cmp.h1, body: cmp.body }
    const serp = target ? (cur?.serpAnalyses[normKw(target)] ?? null) : null
    const lc = rateInternalLinks(c, pageUrl), ln = rateInternalLinks(nw, pageUrl)
    return { kwC: rateKeywords(c, target, semantic), kwN: rateKeywords(nw, target, semantic), lkC: lc, lkN: ln, ld: linkDiff(lc.links, ln.links), inC: rateIntent(c, serp), inN: rateIntent(nw, serp) }
  }, [hasLive, scraped, cmp.title, cmp.meta, cmp.h1, cmp.body, target, semantic, pageUrl, cur])
  const n = (x: number) => x.toLocaleString('da-DK')
  const words = (t: string) => (t.toLowerCase().match(/[a-zæøå0-9]+/g) || [])
  const h2 = (t: string) => (t.match(/^##\s/gm) || []).length
  const changed = cmp.title !== scraped.pageTitle || cmp.meta !== scraped.metaDescription || cmp.h1 !== scraped.h1 || cmp.body !== scraped.bodyContent
  const wc = words(toPlainText(scraped.bodyContent)).length, wn = words(toPlainText(cmp.body)).length
  const delta = (a: number, b: number) => (b === a ? '±0' : `${b > a ? '+' : ''}${b - a}`)
  const recChanges = cur && neu ? neu.recommendations.map(r => { const o = cur.recommendations.find(x => x.id === r.id); return o ? { r, o, d: RANK[r.status] - RANK[o.status] } : null }).filter((x): x is { r: typeof neu.recommendations[0]; o: typeof neu.recommendations[0]; d: number } => !!x && (x.d !== 0 || x.r.statusLabel !== x.o.statusLabel)) : []
  const field = (label: string, key: 'title' | 'meta' | 'h1', old: string, val: string, rows = 1) => (
    <div className="grid md:grid-cols-2 gap-3" data-testid={`cmp-${key}`}>
      <div><p className="text-xs font-semibold text-gray-400 mb-1">{label} – nuværende ({old.length} tegn)</p><div className="text-sm text-gray-700 bg-gray-50 rounded-lg px-3 py-2 min-h-[2.5rem] whitespace-pre-wrap">{old || <span className="text-gray-300">(tom)</span>}</div></div>
      <div><p className="text-xs font-semibold text-blue-600 mb-1">{label} – ny version ({val.length} tegn){cmp.notInFile.indexOf(key === 'title' ? 'Title' : key === 'meta' ? 'Meta description' : 'H1') >= 0 ? <span className="ml-1 text-amber-600">· ikke i filen, uændret</span> : null}</p>
        <textarea data-testid={`cmp-in-${key}`} rows={rows} value={val} onChange={e => setCmp({ ...cmp, [key]: e.target.value, ready: true })} className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:border-blue-400" />
        {val !== old && <p className="text-xs text-gray-500 mt-1"><DiffText current={old} proposed={val} /></p>}
      </div>
    </div>
  )
  return (
    <div className="space-y-4" data-testid="cmp-tab">
      <p className="text-xs text-gray-500 bg-amber-50 border border-amber-100 rounded-xl px-4 py-2">Sammenligner den nuværende (scrapede) side med en ny version. Intet publiceres, og den nuværende side og dine gemte forslag er uændrede. Scoren er kun automatiske on-page-kontroller – effekten på placeringer ses først i GSC efter publicering. Den nye version gemmes ikke ved genindlæsning.</p>
      <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <label className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold cursor-pointer">Upload Word-fil (.docx)
            <input data-testid="cmp-file" type="file" accept=".docx" className="hidden" onChange={e => { upload(e.target.files?.[0]); e.target.value = '' }} />
          </label>
          <button onClick={() => setCmp({ title: scraped.pageTitle, meta: scraped.metaDescription, h1: scraped.h1, body: scraped.bodyContent, fileName: '', warnings: [], notInFile: [], ready: true })} className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-600">Nulstil til nuværende</button>
          {cmp.fileName && <span className="text-xs text-gray-500">Indlæst: {cmp.fileName}</span>}
          <span className="text-xs text-gray-400">Eller ret direkte i felterne – sammenligningen opdateres med det samme.</span>
        </div>
        {err && <p data-testid="cmp-error" className="text-xs text-red-700 bg-red-50 border border-red-100 rounded px-3 py-2 mb-3">{err}</p>}
        {cmp.warnings.length > 0 && <ul data-testid="cmp-warnings" className="text-xs text-amber-700 bg-amber-50 rounded px-3 py-2 mb-3 list-disc ml-4">{cmp.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
        <div className="space-y-4">
          {field('Title', 'title', scraped.pageTitle, cmp.title)}
          {field('Meta description', 'meta', scraped.metaDescription, cmp.meta, 3)}
          {field('H1', 'h1', scraped.h1, cmp.h1)}
          <div>
            <p className="text-xs font-semibold text-blue-600 mb-1">Indhold – ny version (markdown: # H1, ## H2, - punkter)</p>
            <textarea data-testid="cmp-in-body" rows={10} value={cmp.body} onChange={e => { const body = e.target.value; const m = body.match(/^\s*#\s+(.+?)\s*$/m); const first = body.split('\n').find(l => l.trim()) || ''; setCmp({ ...cmp, body, h1: m && /^\s*#\s/.test(first) ? m[1].replace(/\*+/g, '').trim() : cmp.h1, ready: true }) }} className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 font-mono focus:outline-none focus:border-blue-400" />
          </div>
        </div>
      </div>
      {cur && neu && (
        <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100" data-testid="cmp-result">
          <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-3">Hvad ændringen betyder (on-page)</p>
          {!changed ? <p className="text-sm text-gray-500" data-testid="cmp-nochange">Den nye version er identisk med den nuværende. Upload en Word-fil eller ret i felterne.</p> : (<>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center mb-4">
              <div className="bg-gray-50 rounded-xl p-3"><div className="text-xs text-gray-400">Formelle kontroller (bestået)</div><div className="text-lg font-bold" data-testid="cmp-score">{cur.score}/{cur.maxScore} → {neu.score}/{neu.maxScore}</div><div className="text-xs text-gray-500">Ikke dokumentation for SEO-effekt</div></div>
              <div className="bg-gray-50 rounded-xl p-3"><div className="text-xs text-gray-400">Ord</div><div className="text-lg font-bold">{n(wc)} → {n(wn)}</div><div className="text-xs text-gray-500">{delta(wc, wn)}</div></div>
              <div className="bg-gray-50 rounded-xl p-3"><div className="text-xs text-gray-400">H2-overskrifter</div><div className="text-lg font-bold">{h2(scraped.bodyContent)} → {h2(cmp.body)}</div></div>
              <div className="bg-gray-50 rounded-xl p-3"><div className="text-xs text-gray-400">Hovedsøgeord i teksten</div><div className="text-lg font-bold">{cur.targetKeywordCount} → {neu.targetKeywordCount}</div><div className="text-xs text-gray-500">semantiske: {cur.semanticKeywordsCovered}/{cur.semanticKeywordsTotal} → {neu.semanticKeywordsCovered}/{neu.semanticKeywordsTotal}</div></div>
            </div>
            {rt && (
              <div className="grid md:grid-cols-3 gap-3 mb-4" data-testid="cmp-ratings">
                <RatingCard testid="rate-keywords" title="Søgeordsdækning" a={rt.kwC} b={rt.kwN} />
                <RatingCard testid="rate-links" title="Interne links (observation)" a={rt.lkC} b={rt.lkN} extra={<div className="text-xs text-gray-500 mt-2" data-testid="rate-links-diff">{rt.ld.added.length === 0 && rt.ld.removed.length === 0 ? 'Ingen ændring i interne links.' : <>{rt.ld.added.length > 0 && <div>Tilføjet: {rt.ld.added.map(l => l.href).join(', ')}</div>}{rt.ld.removed.length > 0 && <div>Fjernet: {rt.ld.removed.map(l => l.href).join(', ')}</div>}</>}</div>} />
                <RatingCard testid="rate-intent" title="Søgeintention (indikator)" a={rt.inC} b={rt.inN} extra={<div className="text-xs text-gray-500 mt-2">{rt.inN.serpIntent ? <>SERP: {rt.inN.serpIntent}. </> : null}Tekstretning nu: {rt.inC.lean} → ny: {rt.inN.lean}.{!rt.inN.assessed && target && <div className="mt-2"><button data-testid="rate-serp-btn" disabled={serpBusy} onClick={() => onSerp(target)} className="px-2 py-1 rounded-lg bg-blue-600 text-white font-semibold disabled:bg-gray-300">{serpBusy ? 'Henter…' : 'Hent SERP for hovedsøgeord'}</button><div className="text-gray-400 mt-1">Bruger Ahrefs-enheder én gang; gemmes 24 timer.</div>{serpErr && <div className="text-red-600 mt-1">{serpErr}</div>}</div>}</div>} />
              </div>
            )}
            <p className="text-xs font-semibold text-gray-500 mb-1">Anbefalinger, der ændrer sig</p>
            {recChanges.length === 0 ? <p className="text-xs text-gray-400 mb-3">Ingen automatiske kontroller ændrer status.</p> : (
              <ul className="space-y-1 mb-3" data-testid="cmp-recs">{recChanges.map(c => (
                <li key={c.r.id} className="text-xs flex flex-wrap gap-2 items-baseline"><span className={`font-bold px-1.5 py-0.5 rounded ${c.d < 0 ? 'bg-emerald-100 text-emerald-700' : c.d > 0 ? 'bg-red-100 text-red-600' : 'bg-gray-100 text-gray-600'}`}>{c.d < 0 ? 'Forbedret' : c.d > 0 ? 'Forværret' : 'Ændret'}</span><b className="text-gray-700">{c.r.label}</b><span className="text-gray-500">{c.o.statusLabel} → {c.r.statusLabel}</span><span className="text-gray-400">{c.r.detail.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()}</span></li>
              ))}</ul>
            )}
            <details className="text-xs" data-testid="cmp-bodydiff"><summary className="cursor-pointer font-semibold text-gray-600">Ændringer i indholdet (fjernet / tilføjet)</summary>
              <div className="grid md:grid-cols-2 gap-3 mt-2">
                <div className="bg-gray-50 rounded-lg p-3 whitespace-pre-wrap max-h-96 overflow-auto"><DiffText current={cmp.body} proposed={scraped.bodyContent} cls="bg-red-200" /></div>
                <div className="bg-gray-50 rounded-lg p-3 whitespace-pre-wrap max-h-96 overflow-auto"><DiffText current={scraped.bodyContent} proposed={cmp.body} /></div>
              </div>
              <p className="text-gray-400 mt-1">Rød = findes kun i nuværende. Gul = findes kun i ny version.</p>
            </details>
          </>)}
        </div>
      )}
    </div>
  )
}

const ACTION_STYLE: Record<string, string> = { 'BEHOLD': 'bg-emerald-100 text-emerald-700', 'OPTIMÉR': 'bg-blue-100 text-blue-700', 'UNDERSØG': 'bg-amber-100 text-amber-700', 'INGEN HANDLING': 'bg-gray-100 text-gray-600' }
type WorkStatus = 'AFVENTER' | 'I GANG' | 'UDFØRT' | 'FRAVALGT'
interface WorkEntry { status: WorkStatus; doneAt?: string; updatedAt: string }
const WORK_KEY = 'seoActionStatus'
function ActionPlanView({ plan, suggStore, open, setOpen, loading, errors, onLoad, work, onWork, onRelevance }: {
  onRelevance: (key: string, v: Relevance | '') => void
  plan: ReturnType<typeof buildActionPlan>
  suggStore: Record<string, SuggSet>
  open: string
  setOpen: (k: string) => void
  loading: string
  errors: Record<string, string>
  onLoad: (e: PlanEntry) => void
  work: Record<string, WorkEntry>
  onWork: (key: string, w: WorkEntry) => void
}) {
  const n = (x: number) => x.toLocaleString('da-DK')
  const slotTxt = (c: { clicks: number; impressions: number; position: number | null } | null) => c ? `${n(c.clicks)} klik · ${n(c.impressions)} eksp.${c.position ? ` · pos. ${c.position.toLocaleString('da-DK', { maximumFractionDigits: 1 })}` : ''}` : '–'
  return (
    <div data-testid="action-plan">
      <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-1">SEO-handlingsplan</p>
      {!plan.available ? (
        <p className="text-xs bg-amber-50 border border-amber-100 rounded-lg px-3 py-2 text-amber-700" data-testid="plan-unavailable">{plan.notes[0]}</p>
      ) : (
        <>
          {plan.summary.length > 0 && (
            <div data-testid="plan-summary" className="mb-3 rounded-xl border border-blue-100 bg-blue-50/50 px-3 py-2 text-xs text-gray-700">
              <div className="font-bold text-blue-700 mb-1">Samlet anbefaling</div>
              <ul className="space-y-0.5">{plan.summary.map((x, i) => <li key={i}>{x}</li>)}</ul>
            </div>
          )}
          <p className="text-xs text-gray-500 mb-2">Prioriteret oversigt over den analyserede URL og de øvrige Hounisen-URL&apos;er i GSC- og Ahrefs-filerne. Aktuel periode: {plan.periods.current}{plan.periods.previous ? ` · sammenlignet med ${plan.periods.previous}` : ''}.</p>
          <div className="space-y-2">
            {plan.entries.map(e => {
              const set = suggStore[suggKey(e.url)]
              const isOpen = open === e.key
              return (
                <div key={e.key} data-testid="plan-row" data-url={e.url} className={`border rounded-xl ${e.isActive ? 'border-blue-300 bg-blue-50/30' : 'border-gray-200'}`}>
                  <button onClick={() => setOpen(isOpen ? '' : e.key)} className="w-full text-left px-3 py-2.5" aria-expanded={isOpen}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span data-testid="plan-action" className={`text-xs font-bold px-2 py-0.5 rounded-full ${ACTION_STYLE[e.action]}`}>{e.action}</span>
                      <span className="text-xs text-gray-500">Prioritet: <b data-testid="plan-priority">{e.priority.toUpperCase()}</b></span>
                      <span data-testid="plan-doc" className={`text-xs font-bold px-2 py-0.5 rounded-full ${e.documentation === 'verificeret' ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>{e.documentation}</span>
                      {e.isActive && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-blue-600 text-white">Analyseret URL</span>}
                      {e.variantOfActive && <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">produktvariant</span>}
                    </div>
                    <div className="text-sm font-semibold text-gray-800 mt-1">{e.topic} <span className="text-xs font-normal text-gray-400">({KIND_LABEL[e.kind as keyof typeof KIND_LABEL] ?? e.kind})</span></div>
                    <div className="text-xs text-gray-400 break-all">{e.url}</div>
                    <div className="text-xs text-gray-600 mt-1">Nu: {slotTxt(e.totals.cur ? { ...e.totals.cur, position: e.avgPosition.cur } : null)}{e.totals.prev ? ` · Før: ${slotTxt({ ...e.totals.prev, position: e.avgPosition.prev })}` : ''}</div>
                    <div className="text-xs text-gray-700 mt-1" data-testid="plan-reason">{e.reason}</div>
                    <div className="text-xs text-gray-700 mt-1"><b>Handling:</b> <span data-testid="plan-todo">{e.todo}</span> · Forventet betydning: <b data-testid="plan-significance">{e.significance}</b></div>
                  </button>
                  {(() => {
                    const w = work[suggKey(e.url)] ?? { status: 'AFVENTER' as WorkStatus, updatedAt: '' }
                    return (
                      <div className="px-3 pb-2 flex flex-wrap items-center gap-2 text-xs" data-testid="plan-work">
                        <label className="text-gray-500">Strategisk relevans (manuelt)</label>
                        <select data-testid="plan-relevance" value={e.relevance ?? ''} onChange={ev => onRelevance(e.key, ev.target.value as Relevance | '')} className="border border-gray-200 rounded-lg px-2 py-1">
                          <option value="">ikke angivet</option><option value="høj">HØJ</option><option value="mellem">MELLEM</option><option value="lav">LAV</option>
                        </select>
                        <span className="text-gray-400">Arbejdsindsats: {e.effort}</span>
                        <label className="text-gray-500">Status</label>
                        <select data-testid="plan-status" value={w.status} onChange={ev => { const st = ev.target.value as WorkStatus; onWork(suggKey(e.url), { status: st, doneAt: st === 'UDFØRT' ? (w.doneAt || new Date().toISOString().slice(0, 10)) : w.doneAt, updatedAt: new Date().toISOString() }) }} className="border border-gray-200 rounded-lg px-2 py-1">
                          {(['AFVENTER', 'I GANG', 'UDFØRT', 'FRAVALGT'] as WorkStatus[]).map(x => <option key={x} value={x}>{x}</option>)}
                        </select>
                        {w.status === 'UDFØRT' && (<>
                          <label className="text-gray-500">Udført (manuelt) den</label>
                          <input data-testid="plan-done-date" type="date" value={w.doneAt ?? ''} onChange={ev => onWork(suggKey(e.url), { ...w, doneAt: ev.target.value, updatedAt: new Date().toISOString() })} className="border border-gray-200 rounded-lg px-2 py-1" />
                          <span className="text-gray-400">Bruges til senere at sammenligne GSC-performance før og efter.</span>
                        </>)}
                      </div>
                    )
                  })()}
                  {isOpen && (
                    <div data-testid="plan-detail" className="px-3 pb-3 text-xs border-t border-gray-100 pt-2">
                      <p className="text-gray-500 mb-2">{e.documentationNote}</p>
                      {e.keywords.length > 0 ? (
                        <table className="w-full text-xs mb-2"><thead><tr className="text-left text-gray-400"><th className="py-1 pr-2">Overlappende søgeord</th><th className="pr-2">Aktuel</th><th className="pr-2">Tidligere</th><th>Andre URL&apos;er</th></tr></thead>
                          <tbody>{e.keywords.map(k => (
                            <tr key={k.keyword} className="border-t border-gray-50 align-top"><td className="py-1 pr-2 font-medium text-gray-700">{k.keyword}{k.ahrefsShift ? <div className="font-normal text-gray-400">{k.ahrefsShift}</div> : null}</td><td className="pr-2">{slotTxt(k.cur)}</td><td className="pr-2">{slotTxt(k.prev)}</td><td>{k.sharedWith}</td></tr>
                          ))}</tbody></table>
                      ) : <p className="text-gray-400 mb-2">Ingen søgeord med væsentligt overlap til andre URL&apos;er.</p>}
                      {e.isActive ? (
                        <p className="text-gray-600">Konkrete tekstforslag til denne URL vises under handlingsplanen.</p>
                      ) : set && (set.items.length > 0 || set.behold) ? (
                        <div data-testid="plan-other-suggestions" className="space-y-2">
                          <p className="text-gray-500">Forslag til denne URL gemmes separat og kan ikke anvendes i den aktuelle kladde. Intet er ændret på siden.</p>
                          {set.behold && (set.behold.behold || set.behold.reason) && <p className="text-emerald-800 bg-emerald-50 rounded px-2 py-1">{set.behold.behold ? 'BEHOLD: ' : ''}{set.behold.reason}</p>}
                          {set.items.map((it, i) => (
                            <div key={i} data-testid="plan-other-item" className="border border-gray-200 rounded-lg p-2">
                              <div className="font-bold uppercase text-gray-700">{it.element} <span className="font-normal normal-case text-gray-500">({it.evidence})</span></div>
                              <div className="grid sm:grid-cols-2 gap-2 mt-1"><div><div className="text-gray-400">Nu</div><div className="whitespace-pre-wrap text-gray-600">{it.current || '(nyt)'}</div></div><div><div className="text-gray-400">Forslag</div><div className="whitespace-pre-wrap text-gray-800"><DiffText current={it.current} proposed={it.draft} /></div></div></div>
                              {it.observation && <p className="mt-1 text-gray-600"><b>Observation:</b> {it.observation}</p>}
                              <p className="text-gray-600"><b>Vurdering:</b> {it.judgement || it.reason}</p>
                              <p className="text-gray-400">Grundlag: {it.source}</p>
                              {it.verify && it.verify.length > 0 && <div className="mt-1 bg-red-50 border border-red-100 rounded px-2 py-1 text-red-800"><b>SKAL VERIFICERES:</b> {it.verify.join(' ')}</div>}
                              {it.isAddition && <p className="text-blue-700 font-semibold">TILFØJELSE – ikke eksisterende tekst</p>}
                            </div>
                          ))}
                          {set.warnings && set.warnings.length > 0 && <ul className="text-amber-700 list-disc ml-4">{set.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
                        </div>
                      ) : (
                        <div>
                          <p data-testid="plan-prelim" className="bg-amber-50 border border-amber-100 rounded px-2 py-1 text-amber-700">Foreløbig undersøgelsesanbefaling – sidens indhold er ikke undersøgt, så der vises ingen tekstændringer. Indlæs URL&apos;en for en supplerende analyse.</p>
                        </div>
                      )}
                      {!e.isActive && (
                        <div className="mt-2 flex items-center gap-3">
                          <button data-testid="plan-load" onClick={() => onLoad(e)} disabled={loading !== ''} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold disabled:bg-gray-300">{loading === e.key ? 'Indlæser og analyserer…' : set && (set.items.length > 0 || set.behold) ? 'Indlæs igen og analysér' : 'Indlæs URL og analysér'}</button>
                          <span className="text-gray-400">Henter siden (Firecrawl) og beder Claude om forslag baseret på sidens egen tekst.</span>
                        </div>
                      )}
                      {errors[e.key] && <p data-testid="plan-error" className="mt-2 text-red-700 bg-red-50 border border-red-100 rounded px-2 py-1">{errors[e.key]}</p>}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
          {plan.hidden.length > 0 && (
            <details data-testid="plan-hidden" className="mt-2 text-xs text-gray-500"><summary className="cursor-pointer">{plan.hidden.length} yderligere URL&apos;er med lavere relevans (grupperet – ikke analyseret)</summary>
              <ul className="mt-1 space-y-0.5">{plan.hidden.map(h => <li key={h.key} className="break-all">{h.action} · {h.url} ({h.totals.cur ? `${n(h.totals.cur.clicks)} klik, ${n(h.totals.cur.impressions)} eksp.` : 'ingen GSC'})</li>)}</ul>
            </details>
          )}
          <ul className="mt-2 text-xs text-gray-400 list-disc ml-4">{plan.notes.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </>
      )}
    </div>
  )
}

function SuggestPanel({ form, setForm, result, kwStatus, serpMap, scraped, stored, onStore, onPatch, onClear, suggStore, gscPages, gscPagesMeta, ahrefsUrls, gscValidationError, analyzeUrl, resultFresh, pendingGen, onGenStarted, onApproved, dataFlags, grounds, history, apiTotals, gscSource }: {
  form: FormState
  setForm: React.Dispatch<React.SetStateAction<FormState>>
  result: SeoResult
  kwStatus: Record<string, 'kandidat' | 'godkendt' | 'fravalgt'>
  serpMap: Record<string, SerpData>
  scraped: { pageTitle: string; metaDescription: string; h1: string; bodyContent: string }
  stored: SuggSet | undefined
  onStore: (key: string, set: SuggSet) => void
  onPatch: (key: string, fn: (cur: SuggSet | undefined) => SuggSet) => void
  onClear: (key: string) => void
  suggStore: Record<string, SuggSet>
  gscPages: GscPageRow[]
  gscPagesMeta: (GscPageParse & { periodInfo?: PeriodInfo }) | undefined
  ahrefsUrls: AhrefsUrlRow[]
  gscValidationError: string
  analyzeUrl: (url: string, c: { title: string; meta: string; h1: string; body: string }, keyword: string, pageType: PageTypeInput) => SeoResult
  resultFresh: boolean
  pendingGen: boolean
  onGenStarted: () => void
  onApproved: (v: OptVersion | null, count: number, approx: number) => boolean
  dataFlags: { serpMissing: boolean; gsc: 'ok' | 'ingen' | 'valideringsfejl' }
  apiTotals: { cur: Kpi | null; prev: Kpi | null; days: number } | null // validerede totaler fra GSC-API'et (aldrig summer af søgeordsrækker)
  gscSource: 'api' | 'manual' | 'none'
  grounds: React.ReactNode
  history: React.ReactNode
}) {
  // Forslagene ligger i forælderen (og i localStorage), så de overlever faneskift – kun indlæsningstilstand er lokal
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<{ message: string; kind: string; debug?: SuggDebug } | null>(null)
  const key = suggKey(form.url)
  const version = analysisVersion(form, kwStatus)
  const items = stored?.items ?? []
  const behold = stored?.behold ?? null
  const meta = stored?.meta ?? ''
  const approved = kwStatus[normKw(form.targetKeyword)] === 'godkendt'
  const save = (next: SuggItem[]) => onPatch(key, cur => ({ url: form.url, ...cur, items: next, behold: cur?.behold ?? behold, meta: cur?.meta ?? meta }))

  const makePayload = (res: SeoResult, brief: ReturnType<typeof buildBrief>, src: { url: string; pageType: string; targetKeyword: string; approved: boolean; title: string; meta: string; h1: string; body: string }, crossUrl: boolean) => ({
    brief,
    knownUrls: Array.from(new Set([...(gscPages ?? []).map(r => r.page), ...(ahrefsUrls ?? []).reduce((a: string[], r) => a.concat([r.currUrl, r.prevUrl, r.lastUrl], r.otherUrls), []), ...Array.from((src.body.match(/\]\(([^)\s]+)/g) || [])).map(x => x.slice(2)), src.url].filter(Boolean))).slice(0, 600),
    competitors: Array.from(new Set(Object.values(res.serpAnalyses).reduce((a: string[], x) => a.concat(x.results.map(r => (r.url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0].split('.')[0] || ''))), []).filter(d => d && !/hounisen/i.test(d)))),
    ...(crossUrl ? { crossUrl: true } : {}),
    url: src.url, pageType: src.pageType, businessContext: form.businessContext,
    targetKeyword: src.targetKeyword, keywordApproved: src.approved,
    approvedKeywords: Object.entries(kwStatus).filter(([, v]) => v === 'godkendt').map(([k]) => k),
    current: { title: src.title, meta: src.meta, h1: src.h1, body: src.body.slice(0, 6000) },
    verdicts: res.recommendations.map(r => ({ id: r.id, verdict: r.verdict, kind: r.kind, observation: r.observation, evidence: r.evidence })),
    analysisMode: res.analysisMode,
    focus: res.focus.headline,
    keywordAssessments: res.focus.candidates.map(c => ({ keyword: c.keyword, volume: c.volume, status: c.status, b2b: c.b2b.overall, basis: c.b2b.basis, role: c.role, roleReason: c.roleReason, criteria: c.b2b.criteria.map(x => ({ k: x.label, v: x.verdict })) })),
    serp: Object.values(res.serpAnalyses).map(a => ({ keyword: a.keyword, dominant: a.dominant, intent: a.probableIntent, verdict: a.verdict, uncertain: a.uncertain, date: a.dataDate, topTitles: a.results.slice(0, 5).map(r => r.title) })),
    gsc: { enough: res.potentialConfidence !== 'ingen', notes: res.potentialNotes },
    overlap: res.overlap.available ? { summary: res.overlap.summary, sources: res.overlap.sources, keywords: res.overlap.keywords.slice(0, 8).map(k => ({ keyword: k.keyword, classification: k.classification, period: k.primaryPeriod, impressions: k.totalImpressions, urls: k.urls.map(u => ({ url: u.url, current: u.isCurrent, kind: u.kind })), switchEvidence: k.switchEvidence, uncertainty: k.uncertainty })) } : null,
    performance: res.performance.status === 'ingen' ? null : { status: res.performance.status, error: res.performance.error, currentPeriod: res.performance.currentLabel, previousPeriod: res.performance.previousLabel, totals: res.performance.totals, keywords: res.performance.rows.slice(0, 10).map(r => ({ keyword: r.keyword, current: r.cur, previous: r.prev })) },
    serpAvailable: Object.keys(serpMap).length > 0,
  })

  // Handlingsplan: én vurdering pr. URL. Undersøgt indhold = gemte forslag for URL'en.
  const [planLoading, setPlanLoading] = useState('')
  const [planError, setPlanError] = useState<Record<string, string>>({})
  const [planOpen, setPlanOpen] = useState('')
  const examined: Record<string, ExaminedInfo> = {}
  Object.keys(suggStore).forEach(k => {
    const set = suggStore[k]
    if (!set || !set.url || !(set.items.length > 0 || set.behold?.behold)) return
    examined[normUrl(set.url)] = { hasItems: set.items.length > 0, behold: set.behold ? !!set.behold.behold : null, reason: set.behold?.reason ?? '', itemCount: set.items.length }
  })
  const pageText = [form.pageTitle, form.metaDescription, form.h1, toPlainText(form.bodyContent)].join(' ')
  const [relevance, setRelevance] = useState<Record<string, Relevance>>({})
  useEffect(() => { try { const r = localStorage.getItem('seoRelevance'); if (r) setRelevance(JSON.parse(r)) } catch { /* ingen */ } }, [])
  const onRelevance = (k: string, v: Relevance | '') => setRelevance(prev => { const next = { ...prev }; if (v) next[k] = v; else delete next[k]; try { localStorage.setItem('seoRelevance', JSON.stringify(next)) } catch { /* ignorer */ } return next })
  const examinedSig = JSON.stringify(examined)
  // Genbrug beregnet brief og plan, så faneskift og tastetryk ikke giver genberegning
  // Ved API-data erstattes de summerede rækker af de separat hentede, validerede URL-totaler
  const withApiTotals = <B extends { totals: { current: { clicks: number; impressions: number } | null; previous: { clicks: number; impressions: number } | null } }>(b: B): B => {
    if (!apiTotals || gscSource !== 'api') return b
    const k = (x: Kpi | null) => (x ? { clicks: x.clicks, impressions: x.impressions } : null)
    const bb = b as unknown as { summary?: string[] }
    // Linjen om summerede rækker erstattes af den korrekte beskrivelse af de separat hentede URL-totaler
    const summary = (bb.summary ?? []).filter(l => l.indexOf('summer af filens rækker') < 0)
    if (apiTotals.cur && apiTotals.prev) summary.unshift(`Klik ${apiTotals.prev.clicks.toLocaleString('da-DK')} → ${apiTotals.cur.clicks.toLocaleString('da-DK')}, visninger ${apiTotals.prev.impressions.toLocaleString('da-DK')} → ${apiTotals.cur.impressions.toLocaleString('da-DK')} (samlet URL-performance fra Google Search Console API, hentet separat fra søgeordsrækkerne).`)
    return { ...b, summary, totals: { current: k(apiTotals.cur), previous: k(apiTotals.prev) } }
  }
  const brief0 = useMemo(() => withApiTotals(buildBrief(result, pageText)), [result, pageText, apiTotals, gscSource]) // eslint-disable-line react-hooks/exhaustive-deps
  const plan = useMemo(() => buildActionPlan({
    pageUrl: form.url, gscPages, periodInfo: gscPagesMeta?.periodInfo, validationError: gscValidationError || undefined, ahrefsUrls,
    overlap: result.overlap, brief: brief0,
    activeContentLoaded: !!form.pageTitle && form.bodyContent.trim().length > 0, examined, relevance,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [relevance, form.url, gscPages, gscPagesMeta, gscValidationError, ahrefsUrls, result, brief0, form.pageTitle, form.bodyContent, examinedSig])
  // Arbejdsstatus pr. handling (URL): gemmes i browseren og ændres kun manuelt – aldrig af, at et forslag anvendes i kladden
  const [work, setWork] = useState<Record<string, WorkEntry>>({})
  useEffect(() => { try { const r = localStorage.getItem(WORK_KEY); if (r) setWork(JSON.parse(r)) } catch { /* ingen */ } }, [])
  const onWork = (k: string, w: WorkEntry) => setWork(prev => { const next = { ...prev, [k]: w }; try { localStorage.setItem(WORK_KEY, JSON.stringify(next)) } catch { /* ignorer */ } return next })
  const loadOther = async (e: PlanEntry) => {
    const setErr = (m: string) => setPlanError(p => ({ ...p, [e.key]: m }))
    setPlanLoading(e.key); setErr('')
    try {
      const sr = await fetch('/api/scrape', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: e.url }) })
      let sd: any = null
      try { sd = await sr.json() } catch { /* ikke JSON */ }
      if (!sd || !sr.ok || sd.error) { setErr(`Siden kunne ikke indlæses: ${sd?.error || `HTTP ${sr.status}`}. Der genereres ingen forslag ud fra GSC-tal alene.`); return }
      const c = { title: String(sd.title || ''), meta: String(sd.description || ''), h1: String(sd.h1 || ''), body: String(sd.bodyContent || '') }
      if (c.body.trim().length < 150 || !c.title.trim()) { setErr('Sidens indhold blev ikke indlæst tilstrækkeligt (titel eller brødtekst mangler). Der genereres ingen konkrete forslag ud fra GSC-tal alene.'); return }
      const pt = (e.kind === 'ukendt' ? '' : e.kind) as PageTypeInput
      const res = analyzeUrl(e.url, c, e.topKeyword, pt)
      const brief = buildBrief(res, [c.title, c.meta, c.h1, toPlainText(c.body)].join(' '))
      const r = await fetch('/api/suggest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(makePayload(res, brief, { url: e.url, pageType: pt, targetKeyword: e.topKeyword, approved: false, title: c.title, meta: c.meta, h1: c.h1, body: c.body }, true)) })
      let d: any = null
      try { d = await r.json() } catch { /* ikke JSON */ }
      if (!d || !r.ok || d.error || d.textOnly) { setErr(d?.error || d?.message || `Uventet svar fra serveren (HTTP ${r.status}).`); return }
      onStore(suggKey(e.url), {
        url: e.url,
        behold: { behold: !!d.behold, reason: d.beholdReason || '' },
        items: (d.suggestions || []).slice(0, 6).map((x: Suggestion) => ({ ...x, state: 'ny' as const, draft: x.proposed })),
        meta: `${d.model || ''} · ${d.generatedAt ? new Date(d.generatedAt).toLocaleString('da-DK') : ''}`,
        warnings: d.warnings || [],
      })
    } catch { setErr('Netværksfejl: kunne ikke nå serveren. Resten af analysen er upåvirket.') }
    finally { setPlanLoading('') }
  }

  const original: OptVersion = { title: scraped.pageTitle, meta: scraped.metaDescription, h1: scraped.h1, body: scraped.bodyContent }
  const hasWork = items.some(i => i.state !== 'ny' || i.draft !== i.proposed)

  const generate = async (skipConfirm?: boolean) => {
    if (!skipConfirm && hasWork && !confirm('Du har forslag med redigeringer, godkendte eller afviste forslag. "Lav nye forslag" erstatter dem alle. Fortsæt?')) return
    const reqKey = key, reqUrl = form.url, reqVersion = version
    setLoading(true); setError(null)
    try {
      const brief = withApiTotals(buildBrief(result, [form.pageTitle, form.metaDescription, form.h1, toPlainText(form.bodyContent)].join(' ')))
      const payload = { ...makePayload(result, brief, { url: form.url, pageType: form.pageType, targetKeyword: form.targetKeyword, approved, title: form.pageTitle, meta: form.metaDescription, h1: form.h1, body: form.bodyContent }, false), userFocus: form.userFocus.trim().slice(0, 200) }
      const res = await fetch('/api/suggest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      let d: any = null
      try { d = await res.json() } catch { /* ikke JSON */ }
      // Fejl: eksisterende gemte forslag røres ikke
      if (!d) { setError({ message: `Uventet svar fra serveren (HTTP ${res.status}).`, kind: 'api', debug: { status: res.status } }); return }
      if (!res.ok || d.error) { setError({ message: d.error || 'Kunne ikke generere forslag.', kind: d.kind || 'api', debug: d.debug }); return }
      if (d.textOnly) {
        // Læsbart, men ikke fortolkeligt svar: vises som foreløbigt tekstsvar ved siden af eventuelle gemte forslag
        onPatch(reqKey, cur => ({ url: reqUrl, items: [], behold: null, meta: '', ...cur, textAnswer: { text: d.text, kind: d.kind, message: d.message, at: d.generatedAt, debug: d.debug } }))
        return
      }
      onStore(reqKey, {
        url: reqUrl,
        behold: { behold: !!d.behold, reason: d.beholdReason || '' },
        items: (d.suggestions || []).slice(0, 6).map((s: Suggestion) => ({ ...s, state: 'ny' as const, draft: s.proposed })),
        meta: `${d.model || ''} · ${d.generatedAt ? new Date(d.generatedAt).toLocaleString('da-DK') : ''}`,
        warnings: d.warnings || [],
        analysisVersion: reqVersion,
      })
      onApproved(null, 0, 0) // ny forslagsrunde: den godkendte version nulstilles til den indlæste side
    } catch { setError({ message: 'Netværksfejl: kunne ikke nå serveren. Resten af analysen er upåvirket.', kind: 'netvaerk' }) }
    finally { setLoading(false) }
  }

  // Auto-start af forslag efter "Analysér side" – først når analysen er beregnet for den netop hentede side
  useEffect(() => {
    if (pendingGen && resultFresh && form.pageTitle && !loading) { onGenStarted(); generate(true) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingGen, resultFresh, form.pageTitle, loading])

  // Godkend / afvis / fortryd. "Godkendt" er en godkendt kladde – aldrig publiceret. Den godkendte version bygges altid fra den indlæste side + godkendte forslag.
  const commit = (next: SuggItem[]) => {
    const b = buildApprovedVersion(original, next)
    if (!onApproved(b.approved > 0 ? b.version : null, b.approved, b.approximate)) return
    save(next)
  }
  const setCardState = (idx: number, state: SuggItem['state']) => commit(items.map((x, i) => (i === idx ? { ...x, state } : x)))
  const setDraft = (idx: number, draft: string) => save(items.map((x, i) => (i === idx ? { ...x, draft } : x)))

  const cards = items.map((it, i) => toCard(it, i))
  const ranked = rankCards(cards)
  const staleNow = !!(stored?.analysisVersion && stored.analysisVersion !== version && items.length > 0)
  const contentLoaded = !!form.pageTitle.trim() && form.bodyContent.trim().length > 0
  const conclusion = buildConclusion({
    items, behold, hasProposals: !!stored && (items.length > 0 || !!behold), contentLoaded,
    present: { title: !!form.pageTitle.trim(), meta: !!form.metaDescription.trim(), h1: !!form.h1.trim(), body: form.bodyContent.trim().length > 0 },
    gscSentence: gscSource === 'api' && apiTotals && brief0.dataStatus !== 'valideringsfejl' ? performanceSentence(apiTotals.cur, apiTotals.prev, apiTotals.days) : undefined,
    serpMissing: dataFlags.serpMissing, gsc: brief0.dataStatus === 'valideringsfejl' ? 'valideringsfejl' : brief0.dataStatus === 'ingen' || (!brief0.totals.current && brief0.keywords.length === 0) ? 'ingen' : 'ok', stale: staleNow,
  })
  const approvedCount = items.filter(i => i.state === 'anvendt').length
  const renderCard = (c: Card, pos: number) => (
    <PlanCardView key={c.index} card={c} position={pos} draft={items[c.index].draft}
      onDraft={v => setDraft(c.index, v)} onApprove={() => setCardState(c.index, 'anvendt')} onReject={() => setCardState(c.index, 'afvist')} onUndo={() => setCardState(c.index, 'ny')} />
  )

  return (
    <div className="space-y-5" data-testid="suggest-panel">
      {loading && <p data-testid="suggest-loading" className="text-xs text-gray-500 bg-white rounded-xl border border-gray-100 px-4 py-3">Laver forslag…</p>}
      {contentLoaded && !loading && <ConclusionCard c={conclusion} meta={stored ? `${stored.meta}${stored.url ? ` · ${stored.url}` : ''}` : ''} />}
      {!approved && contentLoaded && form.targetKeyword && <p className="text-xs bg-amber-50 border border-amber-100 rounded-lg px-3 py-2 text-amber-700">«{form.targetKeyword}» er ikke bekræftet som søgeord under analysegrundlaget – forslagene er foreløbige.</p>}
      {error && (
        <div className="text-xs bg-red-50 border border-red-100 rounded-lg px-3 py-2 text-red-700" data-testid="suggest-error">
          <b>{PROBLEM_LABEL[error.kind] ?? 'Fejl'}:</b> {error.message}
          <div className="text-red-500 mt-1">Tidligere gemte forslag er bevaret.</div>
          {error.debug && <details className="mt-1"><summary className="cursor-pointer">Tekniske detaljer til fejlsøgning</summary><pre className="whitespace-pre-wrap text-gray-600">{JSON.stringify(error.debug, null, 2)}</pre></details>}
        </div>
      )}
      {staleNow && (
        <p className="text-xs bg-amber-50 border border-amber-100 rounded-lg px-3 py-2 text-amber-700" data-testid="stale-note">Forslagene er lavet til en tidligere version af analysen (indhold, søgeord eller status er ændret siden). Vurdér dem igen, eller tryk &quot;Lav nye forslag&quot;.</p>
      )}
      {stored?.warnings && stored.warnings.length > 0 && (
        <ul className="text-xs text-amber-700 list-disc ml-4" data-testid="suggest-warnings">{stored.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
      )}
      {stored?.textAnswer && (
        <div className="text-xs border border-amber-200 bg-amber-50 rounded-lg px-3 py-2" data-testid="text-answer">
          <b className="text-amber-800">Foreløbigt tekstsvar – ikke valideret ({PROBLEM_LABEL[stored.textAnswer.kind] ?? stored.textAnswer.kind}):</b> {stored.textAnswer.message}
          <pre className="whitespace-pre-wrap text-gray-700 mt-2 max-h-72 overflow-auto">{stored.textAnswer.text}</pre>
          <p className="text-gray-500 mt-1">Kan ikke godkendes, før det er valideret som forslag. Kopiér selv, hvad der er brugbart, eller lav nye forslag.</p>
          {stored.textAnswer.debug && <details className="mt-1"><summary className="cursor-pointer">Tekniske detaljer til fejlsøgning</summary><pre className="whitespace-pre-wrap text-gray-600">{JSON.stringify(stored.textAnswer.debug, null, 2)}</pre></details>}
          <button onClick={() => onPatch(key, cur => ({ url: form.url, items: [], behold: null, meta: '', ...cur, textAnswer: undefined }))} className="mt-1 text-gray-500 hover:underline">Skjul tekstsvar</button>
        </div>
      )}
      {ranked.primary.length > 0 && <div className="space-y-4" data-testid="plan">{ranked.primary.map((c, i) => renderCard(c, i + 1))}</div>}
      {ranked.more.length > 0 && (
        <details data-testid="more-cards" className="bg-white rounded-2xl border border-gray-100 shadow-sm px-5 py-3">
          <summary className="cursor-pointer text-sm font-semibold text-gray-600">Vis flere forslag ({ranked.more.length})</summary>
          <div className="space-y-4 mt-3">{ranked.more.map((c, i) => renderCard(c, ranked.primary.length + i + 1))}</div>
        </details>
      )}
      {approvedCount > 0 && <p data-testid="approved-note" className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2">{approvedCount} {approvedCount === 1 ? 'forslag er' : 'forslag er'} godkendt som kladde. Intet er publiceret. Den godkendte version ligger under Historik, hvor du kan gemme den, når den er publiceret.</p>}
      {contentLoaded && (
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <button data-testid="regenerate" onClick={() => generate()} disabled={loading} className="font-semibold text-blue-600 hover:underline disabled:text-gray-300">{items.length || behold ? 'Lav nye forslag' : 'Lav forslag'}</button>
          {(items.length > 0 || behold || stored?.textAnswer) && <button onClick={() => { if (confirm('Slet de gemte forslag for denne URL?')) { onClear(key); onApproved(null, 0, 0) } }} className="text-gray-400 hover:text-red-500">Slet gemte forslag</button>}
        </div>
      )}
      <details data-testid="grounds-fold" className="bg-white rounded-2xl border border-gray-100 shadow-sm px-6 py-3">
        <summary className="cursor-pointer text-sm font-semibold text-gray-700">Se analysegrundlaget</summary>
        <p className="text-xs text-gray-400 mt-2">Søgeord, GSC- og Ahrefs-data, SERP-observationer, kilder, perioder, begrænsninger og uverificerede punkter. Åbning af dette felt henter ingen data.</p>
        <div className="mt-3 space-y-5">
          {(() => {
            const b = withApiTotals(buildBrief(result, [form.pageTitle, form.metaDescription, form.h1, toPlainText(form.bodyContent)].join(' ')))
            const T: Record<string, string> = { fremgang: 'Fremgang', tilbagegang: 'Tilbagegang', blandet: 'Blandet', stabil: 'Stabil', ny: 'Ny synlighed', forsvundet: 'Forsvundet', 'for-faa-data': 'For få data' }
            return (
              <details data-testid="brief" className="mt-3 text-xs bg-gray-50 border border-gray-100 rounded-lg px-3 py-2">
                <summary className="cursor-pointer font-semibold text-gray-600">Beslutningsgrundlag for forslagene {b.dataStatus === 'valideringsfejl' ? '(datavalideringsfejl)' : b.currentPeriod ? `(aktuel periode ${b.currentPeriod})` : '(ingen GSC-periode)'}</summary>
                <p className="mt-2 text-gray-600" data-testid="brief-gate">{b.gate.reason}</p>
                <ul className="mt-1 list-disc ml-4 text-gray-500">{b.summary.map((x, i) => <li key={i}>{x}</li>)}</ul>
                {b.keywords.length > 0 && (
                  <ul className="mt-2 space-y-1">
                    {b.keywords.slice(0, 8).map(k => (
                      <li key={k.keyword} data-testid="brief-keyword" className="text-gray-600"><b>{k.keyword}</b> – {T[k.trend]}{k.deltaClicks != null ? ` (klik ${k.deltaClicks > 0 ? '+' : ''}${k.deltaClicks}${k.deltaPosition != null ? `, placering ${k.deltaPosition > 0 ? '+' : ''}${k.deltaPosition}` : ''})` : ''}. {k.assessment}{k.ctrNote ? ` ${k.ctrNote}` : ''}</li>
                    ))}
                  </ul>
                )}
                <p className="mt-2 text-gray-400">{b.method}</p>
                <details data-testid="brief-intent" className="mt-2"><summary className="cursor-pointer font-semibold text-gray-600">SERP, søgeintention og B2B-vurdering</summary>
                  <ul className="mt-1 list-disc ml-4 text-gray-500">
                    {result.focus.candidates.slice(0, 6).map(c => <li key={c.keyword}><b>{c.keyword}</b> – B2B: {c.b2b.overall}, rolle: {c.role}</li>)}
                    {Object.values(result.serpAnalyses).slice(0, 4).map(a => <li key={'s' + a.keyword}>SERP «{a.keyword}»: {a.probableIntent}{a.uncertain ? ' (usikkert)' : ''}</li>)}
                    {Object.keys(result.serpAnalyses).length === 0 && <li>Ingen SERP-analyse udført endnu.</li>}
                  </ul>
                </details>
              </details>
            )
          })()}
          {gscPages.length > 0 && (
            <details data-testid="other-pages" className="bg-gray-50 rounded-xl border border-gray-100 px-4 py-2"><summary className="cursor-pointer text-xs font-semibold text-gray-600">Andre sider i GSC-filen (handlingsplan)</summary>
              <ActionPlanView onRelevance={onRelevance} plan={plan} suggStore={suggStore} open={planOpen} setOpen={setPlanOpen} loading={planLoading} errors={planError} onLoad={loadOther} work={work} onWork={onWork} />
            </details>
          )}
          {grounds}
        </div>
      </details>
      <details data-testid="history-fold" className="bg-white rounded-2xl border border-gray-100 shadow-sm px-6 py-3">
        <summary className="cursor-pointer text-sm font-semibold text-gray-700">Historik</summary>
        <p className="text-xs text-gray-400 mt-2">Gemte versioner og opfølgning. Åbning af dette felt henter ingen data.</p>
        <div className="mt-3 space-y-5">{history}</div>
      </details>
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────────────────

function GscActivePanel({ data, pageText }: { data: GscData[]; pageText: string }) {
  const [showAll, setShowAll] = useState(false)
  const [rejected, setRejected] = useState<string[]>([])
  const rows = data.map(r => ({
    ...r,
    ctr: r.impressions > 0 ? r.clicks / r.impressions : 0,
    onPage: containsKeyword(pageText, r.keyword),
  }))
  const totalClicks = rows.reduce((a, r) => a + r.clicks, 0)
  const totalImp = rows.reduce((a, r) => a + r.impressions, 0)
  const insufficient = totalImp < 100 || rows.length < 5
  const notRej = (r: { keyword: string }) => !rejected.includes(r.keyword)
  const missing = insufficient ? [] : rows.filter(r => !r.onPage && r.impressions >= 10 && notRej(r)).sort((a, b) => b.impressions - a.impressions)
  const closeToTop = insufficient ? [] : rows.filter(r => r.position >= 4 && r.position <= 20 && r.impressions >= 10 && notRej(r)).sort((a, b) => b.impressions - a.impressions)
  const lowCtr = insufficient ? [] : rows.filter(r => r.impressions >= 20 && r.ctr < 0.6 * expectedCtr(r.position) && notRej(r)).sort((a, b) => b.impressions - a.impressions)
  const sorted = [...rows].sort((a, b) => b.impressions - a.impressions)
  const shown = showAll ? sorted : sorted.slice(0, 15)
  const Card = ({ title, sub, color, items, tag }: { title: string; sub: string; color: string; items: typeof rows; tag: string }) => (
    <div className={`rounded-2xl p-5 border ${color}`}>
      <h4 className="text-sm font-bold text-gray-800">{title} <span className="text-gray-400 font-medium">({items.length})</span></h4>
      <p className="text-xs text-gray-500 mb-3">{sub}</p>
      {items.length === 0 ? <p className="text-xs text-gray-400">Ingen fundet.</p> : (
        <div className="space-y-2">
          {items.slice(0, 8).map((r, i) => (
            <div key={i} className="flex items-center justify-between p-2 bg-white rounded-lg border border-gray-100">
              <div className="min-w-0">
                <div className="font-semibold text-gray-800 text-sm truncate">{r.keyword}</div>
                <div className="text-xs text-gray-500">{r.impressions.toLocaleString()} visninger · {r.clicks.toLocaleString()} klik · CTR {(r.ctr * 100).toFixed(1)}% · pos {r.position.toFixed(1)}</div>
              </div>
              <div className="ml-3 flex items-center gap-2 flex-shrink-0">
                <span className="px-2 py-1 bg-gray-100 text-gray-600 text-xs font-semibold rounded whitespace-nowrap">{tag}</span>
                <button onClick={() => setRejected(prev => [...prev, r.keyword])} className="text-xs text-gray-400 hover:text-red-500 transition" title="Afvis: ikke relevant for siden">× Afvis</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
  return (
    <div className="space-y-5">
      <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
        <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-4">Google Search Console · overblik</p>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {[
            ['Søgninger', rows.length.toLocaleString(), 'text-gray-800'],
            ['Visninger', totalImp.toLocaleString(), 'text-gray-800'],
            ['Klik', totalClicks.toLocaleString(), 'text-gray-800'],
            ['På siden', String(rows.filter(r => r.onPage).length), 'text-emerald-600'],
            ['Mangler på siden', String(missing.length), 'text-red-500'],
          ].map(([l, v, c]) => (
            <div key={l} className="bg-gray-50 rounded-xl p-3">
              <div className={`text-xl font-extrabold tabular-nums ${c}`}>{v}</div>
              <div className="text-xs text-gray-500">{l}</div>
            </div>
          ))}
        </div>
        <p className="text-xs text-gray-400 mt-3">Perioden fremgår ikke af filen – tjek eksporten i GSC. En søgning kan give visninger uden at være relevant, og at den ikke står på siden er ikke i sig selv et problem.</p>
        {insufficient && (
          <div className="mt-3 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
            <strong>Utilstrækkelige data.</strong> {rows.length} søgninger og {totalImp.toLocaleString()} visninger er for lidt til at udpege muligheder. Brug en længere periode eller flere søgninger.
          </div>
        )}
        {rejected.length > 0 && (
          <p className="text-xs text-gray-400 mt-2">{rejected.length} søgning(er) afvist. <button onClick={() => setRejected([])} className="text-blue-600 hover:underline">Fortryd</button></p>
        )}
      </div>
      <Card title="Mulige emner at dække" sub="Mindst 10 visninger og ikke på siden – vurdér relevans for sortiment og målgruppe før du tilføjer" color="bg-amber-50 border-amber-200" items={missing} tag="Vurdér" />
      <Card title="Tæt på toppen" sub="Position 4–20 og mindst 10 visninger – kun hvis søgningen er relevant for siden" color="bg-blue-50 border-blue-200" items={closeToTop} tag="Quick win" />
      <Card title="Lav CTR – optimér title/meta" sub="CTR er under 60% af det forventede for placeringen (min. 20 visninger)" color="bg-purple-50 border-purple-200" items={lowCtr} tag="Title/meta" />
      <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
        <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-4">Alle søgninger</p>
        <div className="overflow-x-auto -mx-2">
          <table className="w-full text-sm min-w-[560px]">
            <thead>
              <tr className="border-b border-gray-100">
                {['Søgning', 'Klik', 'Visninger', 'CTR', 'Position', 'På siden?'].map(h => (
                  <th key={h} className="text-left text-xs font-bold tracking-widest uppercase text-gray-400 pb-3 px-3">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((r, i) => (
                <tr key={i} className="border-b border-gray-50 hover:bg-gray-50 transition">
                  <td className="py-2.5 px-3 font-medium text-gray-800">{r.keyword}</td>
                  <td className="py-2.5 px-3 text-gray-600 tabular-nums">{r.clicks.toLocaleString()}</td>
                  <td className="py-2.5 px-3 text-gray-600 tabular-nums">{r.impressions.toLocaleString()}</td>
                  <td className="py-2.5 px-3 text-gray-600 tabular-nums">{(r.ctr * 100).toFixed(1)}%</td>
                  <td className="py-2.5 px-3 text-gray-600 tabular-nums">{r.position.toFixed(1)}</td>
                  <td className="py-2.5 px-3">{r.onPage ? <span className="text-emerald-600 text-xs font-semibold">✓ Ja</span> : <span className="text-red-500 text-xs font-semibold">✗ Nej</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {sorted.length > 15 && (
          <button onClick={() => setShowAll(!showAll)} className="text-xs text-blue-600 hover:underline mt-3">
            {showAll ? 'Vis færre' : `Vis alle ${sorted.length}`}
          </button>
        )}
      </div>
    </div>
  )
}

export default function SeoDashboard() {
  const [form, setForm] = useState<FormState>(DEFAULT_FORM)
  const [result, setResult] = useState<SeoResult | null>(null)
  const [scraping, setScraping] = useState(false)
  const [scrapeError, setScrapeError] = useState('')
  const [openRec, setOpenRec] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<'form' | 'dashboard'>('form')
  const [gscData, setGscData] = useState<GscData[]>([])
  const [gscFileName, setGscFileName] = useState('')
  const [ahrefsData, setAhrefsData] = useState<AhrefsRow[]>([])
  const [ahrefsFileName, setAhrefsFileName] = useState('')
  const [ahrefsError, setAhrefsError] = useState('')
  const [gscPages, setGscPages] = useState<GscPageRow[]>([])
  const [gscPagesMeta, setGscPagesMeta] = useState<(GscPageParse & { periodInfo?: PeriodInfo }) | undefined>(undefined)
  const [gscValidationError, setGscValidationError] = useState('')
  const [ahrefsUrls, setAhrefsUrls] = useState<AhrefsUrlRow[]>([])
  const [gscDataNote, setGscDataNote] = useState('')
  // Automatisk GSC (server-side API) – datakilden er enten 'api', 'manual' (uploadet fil) eller 'none'; de blandes aldrig
  const [gscSource, setGscSource] = useState<'api' | 'manual' | 'none'>('none')
  const [gscApi, setGscApi] = useState<GscApiResult | null>(null)
  const [gscApiBusy, setGscApiBusy] = useState(false)
  const [gscApiError, setGscApiError] = useState('')
  const [gscApiStatus, setGscApiStatus] = useState<{ mode?: string; configured: boolean; connected?: boolean; email?: string; protectionConfirmed: boolean; enabled: boolean } | null>(null)
  const [gscOauthNote, setGscOauthNote] = useState('')
  const gscSourceRef = useRef(gscSource)
  gscSourceRef.current = gscSource
  const [gscSettings, setGscSettings] = useState<GscSettings & { customStart?: string; customEnd?: string }>({ ...DEFAULT_GSC_SETTINGS })
  // Alle analysesektioner ligger samlet under "Se analysegrundlaget" (ingen faner). inTab styrer kun, hvilke gamle sektioner der vises dér.
  const GROUND = ['overblik', 'keywords', 'konkurrent', 'gsc', 'anbefalinger']
  const inTab = (old: string) => GROUND.indexOf(old) >= 0
  const [kwStatus, setKwStatus] = useState<Record<string, 'kandidat' | 'godkendt' | 'fravalgt'>>({})
  const [kwNote, setKwNote] = useState<Record<string, string>>({})
  const [b2bOverride, setB2bOverride] = useState<Record<string, 'match' | 'delvist' | 'ikke'>>({})
  const [serpMap, setSerpMap] = useState<Record<string, SerpData>>({})
  const [sortimentOk, setSortimentOk] = useState<Record<string, boolean>>({})
  const [serpIssue, setSerpIssue] = useState<Record<string, 'fejl' | 'utilgaengelig'>>({})
  const [suggStore, setSuggStore] = useState<Record<string, SuggSet>>({})
  const [serpLoading, setSerpLoading] = useState('')

  // Forslag gemmes i state (overlever faneskift) og i localStorage (overlever genindlæsning)
  useEffect(() => {
    try {
      const raw = localStorage.getItem(SUGG_STORE_KEY)
      if (raw) setSuggStore(JSON.parse(raw) as Record<string, SuggSet>)
    } catch { /* ingen gemte forslag */ }
  }, [])
  const persistSugg = (next: Record<string, SuggSet>) => { try { localStorage.setItem(SUGG_STORE_KEY, JSON.stringify(next)) } catch { /* ignorer */ } }
  const storeSugg = useCallback((key: string, set: SuggSet) => {
    setSuggStore(prev => { const next = { ...prev, [key]: set }; persistSugg(next); return next })
  }, [])
  const patchSugg = useCallback((key: string, fn: (cur: SuggSet | undefined) => SuggSet) => {
    setSuggStore(prev => { const next = { ...prev, [key]: fn(prev[key]) }; persistSugg(next); return next })
  }, [])
  const clearSugg = useCallback((key: string) => {
    setSuggStore(prev => { const next = { ...prev }; delete next[key]; persistSugg(next); return next })
  }, [])
  const [serpError, setSerpError] = useState<Record<string, string>>({})

  // Hent cachede SERP-målinger (maks. 24 timer gamle) fra browseren
  useEffect(() => {
    try {
      const raw = localStorage.getItem('serpCache')
      if (!raw) return
      const obj = JSON.parse(raw) as Record<string, SerpData>
      const fresh: Record<string, SerpData> = {}
      for (const [k, v] of Object.entries(obj)) if (Date.now() - new Date(v.fetchedAt).getTime() < 24 * 3600 * 1000) fresh[k] = v
      setSerpMap(fresh)
    } catch { /* ingen cache */ }
  }, [])

  const runSerp = useCallback(async (kw: string, refresh = false) => {
    const key = normKw(kw)
    setSerpError(prev => ({ ...prev, [key]: '' }))
    setSerpLoading(key)
    try {
      const res = await fetch('/api/serp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keyword: kw, country: 'DK', refresh }) })
      const d = await res.json()
      if (!res.ok || d.error) {
        setSerpError(prev => ({ ...prev, [key]: d.error || 'SERP-analysen fejlede.' }))
        setSerpIssue(prev => ({ ...prev, [key]: d.kind === 'utilgaengelig' ? 'utilgaengelig' : 'fejl' }))
        return
      }
      setSerpIssue(prev => { const n = { ...prev }; delete n[key]; return n })
      setSerpMap(prev => {
        const next = { ...prev, [key]: d as SerpData }
        try { localStorage.setItem('serpCache', JSON.stringify(next)) } catch { /* ignorer */ }
        return next
      })
    } catch {
      setSerpError(prev => ({ ...prev, [key]: 'Netværksfejl: kunne ikke nå serveren. Resten af analysen er upåvirket.' }))
      setSerpIssue(prev => ({ ...prev, [key]: 'fejl' }))
    } finally { setSerpLoading('') }
  }, [])
  const [kwOverview, setKwOverview] = useState<KwOverviewRow[]>([])
  const [scraped, setScraped] = useState<ScrapedSnapshot>({ pageTitle: '', metaDescription: '', h1: '', bodyContent: '' })
  const [originalResult, setOriginalResult] = useState<SeoResult | null>(null)
  const [cmp, setCmp] = useState<CmpState>({ title: '', meta: '', h1: '', body: '', fileName: '', warnings: [], notInFile: [], ready: false })
  const [activePanel, setActivePanel] = useState<'dashboard' | 'ahrefs' | 'gsc'>('dashboard')
  const [competitorAnalysis, setCompetitorAnalysis] = useState<{url: string, result: SeoResult}[]>([])
  const [analyzingCompetitor, setAnalyzingCompetitor] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true)
  const [pendingGen, setPendingGen] = useState(false)
  const [analysing, setAnalysing] = useState(false)
  const [stage, setStage] = useState('')
  const [startCollapsed, setStartCollapsed] = useState(false)
  const [kwBasis, setKwBasis] = useState('')
  const [ptBasis, setPtBasis] = useState('')
  const [resultSig, setResultSig] = useState('')
  const [loadedUrl, setLoadedUrl] = useState('')
  const kwEdited = useRef(false)
  const ptEdited = useRef(false)
  const derivedRef = useRef<OptVersion>({ title: '', meta: '', h1: '', body: '' })

  // Live-recalculate whenever form changes
  useEffect(() => {
    if (!form.targetKeyword) { setResult(null); setResultSig(''); return }
    const input: SeoInput = {
      url: form.url,
      competitorUrls: form.competitorUrls.split('\n').map(s => s.trim()).filter(Boolean),
      targetKeyword: form.targetKeyword.trim(),
      semanticKeywords: form.semanticKeywords.split(',').map(s => s.trim()).filter(Boolean),
      pageTitle: form.pageTitle,
      metaDescription: form.metaDescription,
      h1: form.h1,
      bodyContent: form.bodyContent,
      structuredDataTypes: form.structuredDataTypes,
      structuredDataVerified: form.structuredDataVerified,
      gsc: gscData,
      intentFit: form.intentFit,
      businessContext: form.businessContext,
      keywordStatus: kwStatus, b2bOverride, sortimentConfirmed: sortimentOk, serpIssues: serpIssue, analysisMode: form.analysisMode, pageType: form.pageType, gscMeta: { url: form.gscUrl, period: form.gscPeriod }, serp: serpMap, gscPages, gscPagesMeta, ahrefsUrls, gscValidationError,
      kwData: kwOverview.map(k => ({ keyword: k.keyword, volume: k.volume, difficulty: k.difficulty, intents: k.intents })),
    }
    setResult(analyzeSeo(input))
    setResultSig(analysisVersion(form, kwStatus) + '|' + Object.keys(serpMap).sort().join(','))
  }, [form, gscData, kwOverview, kwStatus, serpMap, b2bOverride, sortimentOk, serpIssue, gscPages, gscPagesMeta, ahrefsUrls, gscValidationError])

  const dataQuality = useMemo(() => buildDataQuality({ gscPages, meta: gscPagesMeta, ahrefsUrls, validationError: gscValidationError || undefined }), [gscPages, gscPagesMeta, ahrefsUrls, gscValidationError])

  // Analyse af en version af siden (nuværende eller ny) med præcis samme indstillinger som resten af dashboardet
  const analyzeVersion = useCallback((c: { title: string; meta: string; h1: string; body: string }): SeoResult => analyzeSeo({
    url: form.url, competitorUrls: [], targetKeyword: form.targetKeyword.trim(),
    semanticKeywords: form.semanticKeywords.split(',').map(x => x.trim()).filter(Boolean),
    pageTitle: c.title, metaDescription: c.meta, h1: c.h1, bodyContent: c.body,
    structuredDataTypes: form.structuredDataTypes, structuredDataVerified: form.structuredDataVerified,
    gsc: gscData, intentFit: form.intentFit, businessContext: form.businessContext, keywordStatus: kwStatus, b2bOverride, sortimentConfirmed: sortimentOk, serpIssues: serpIssue, analysisMode: form.analysisMode, pageType: form.pageType, gscMeta: { url: form.gscUrl, period: form.gscPeriod }, serp: serpMap, gscPages, gscPagesMeta, ahrefsUrls, gscValidationError,
    kwData: kwOverview.map(k => ({ keyword: k.keyword, volume: k.volume, difficulty: k.difficulty, intents: k.intents })),
  } as SeoInput), [form.url, form.targetKeyword, form.semanticKeywords, form.structuredDataTypes, form.structuredDataVerified, form.intentFit, form.businessContext, form.analysisMode, form.pageType, form.gscUrl, form.gscPeriod, gscData, kwStatus, b2bOverride, sortimentOk, serpIssue, serpMap, gscPages, gscPagesMeta, ahrefsUrls, gscValidationError, kwOverview])
  // Ny version nulstilles til den nuværende side, når siden hentes igen
  useEffect(() => { setCmp({ title: scraped.pageTitle, meta: scraped.metaDescription, h1: scraped.h1, body: scraped.bodyContent, fileName: '', warnings: [], notInFile: [], ready: false }) }, [scraped])

  // Analyse af en anden URL (til handlingsplanen) med samme regler og data som den aktive side
  const analyzeOther = (url: string, c: { title: string; meta: string; h1: string; body: string }, keyword: string, pageType: PageTypeInput): SeoResult => {
    const perf = buildPerformance(gscPages, gscPagesMeta?.periodInfo, url, gscValidationError || undefined)
    return analyzeSeo({
      url, competitorUrls: [], targetKeyword: keyword, semanticKeywords: [], pageTitle: c.title, metaDescription: c.meta, h1: c.h1, bodyContent: c.body,
      structuredDataTypes: [], structuredDataVerified: false,
      gsc: perf.status === 'ok' || perf.status === 'enkelt' ? perf.rows.filter(r => r.cur).map(r => ({ keyword: r.keyword, impressions: r.cur!.impressions, clicks: r.cur!.clicks, position: r.cur!.position ?? 0 })) : [],
      intentFit: form.intentFit, businessContext: form.businessContext, keywordStatus: kwStatus, b2bOverride, sortimentConfirmed: sortimentOk, serpIssues: serpIssue, analysisMode: 'eksisterende', pageType, gscMeta: { url: form.gscUrl, period: form.gscPeriod }, serp: serpMap, gscPages, gscPagesMeta, ahrefsUrls, gscValidationError,
      kwData: kwOverview.map(k => ({ keyword: k.keyword, volume: k.volume, difficulty: k.difficulty, intents: k.intents })),
    } as SeoInput)
  }

  // Recalculate originalResult when keywords or scraped snapshot changes
  useEffect(() => {
    if (!form.targetKeyword || !scraped.pageTitle) return
    setOriginalResult(analyzeSeo({
      url: form.url, competitorUrls: [],
      targetKeyword: form.targetKeyword.trim(),
      semanticKeywords: form.semanticKeywords.split(',').map(s => s.trim()).filter(Boolean),
      pageTitle: scraped.pageTitle, metaDescription: scraped.metaDescription,
      h1: scraped.h1, bodyContent: scraped.bodyContent,
      structuredDataTypes: form.structuredDataTypes,
      structuredDataVerified: form.structuredDataVerified,
      gsc: gscData, intentFit: form.intentFit, businessContext: form.businessContext, keywordStatus: kwStatus, b2bOverride, sortimentConfirmed: sortimentOk, serpIssues: serpIssue, analysisMode: form.analysisMode, pageType: form.pageType, gscMeta: { url: form.gscUrl, period: form.gscPeriod }, serp: serpMap, gscPages, gscPagesMeta, ahrefsUrls, gscValidationError,
      kwData: kwOverview.map(k => ({ keyword: k.keyword, volume: k.volume, difficulty: k.difficulty, intents: k.intents })),
    }))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.targetKeyword, form.semanticKeywords, scraped, form.structuredDataTypes, form.structuredDataVerified, gscData, form.intentFit, form.businessContext, kwOverview, kwStatus, serpMap, b2bOverride, sortimentOk, serpIssue, form.analysisMode, form.pageType, form.gscUrl, form.gscPeriod, gscPages, gscPagesMeta, ahrefsUrls, gscValidationError])

  const updateForm = useCallback((key: keyof FormState, val: string) => {
    setForm(prev => ({ ...prev, [key]: val }))
  }, [])

  // Scrape URL via API
  // Henter siden. Returnerer resultatet, så "Analysér side" kan fortsætte; foreslår søgeord og sidetype (kan rettes frit).
  const handleScrape = useCallback(async (override = false): Promise<{ ok: boolean; keyword: string }> => {
    if (!form.url) return { ok: false, keyword: '' }
    setScraping(true)
    setScrapeError('')
    try {
      const res = await fetch('/api/scrape', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: form.url }),
        signal: AbortSignal.timeout(70000),
      })
      let data: any = null
      try { data = await res.json() } catch { /* ikke JSON, fx timeout-side fra serveren */ }
      if (!data) { setScrapeError(`Serveren svarede ikke med data (HTTP ${res.status}). Det er typisk en timeout hos Vercel eller Firecrawl – prøv igen om lidt.`); return { ok: false, keyword: '' } }
      if (!res.ok || data.error) {
        setScrapeError(data.error ?? 'Scraping fejlede')
        return { ok: false, keyword: '' }
      }
      const newTitle = data.title || ''
      const newMeta = data.description || ''
      const newH1 = data.h1 || ''
      const newBody = data.bodyContent || ''

      // Gem uforanderligt snapshot af den hentede side (originalen)
      setScraped({ pageTitle: newTitle, metaDescription: newMeta, h1: newH1, bodyContent: newBody })
      setLoadedUrl(form.url)

      const g = guessKeyword({ h1: newH1, title: newTitle, slugTopic: humanTopic(form.url), gscRows: gscData.map(r => ({ keyword: r.keyword, impressions: r.impressions })) })
      const pt = newBody ? suggestPageType(form.url, newTitle, newBody) : null
      const useKw = override && !kwEdited.current ? (g?.keyword || form.targetKeyword) : (form.targetKeyword || g?.keyword || '')
      if (useKw !== form.targetKeyword && g && useKw === g.keyword) setKwBasis(g.basis); else if (!useKw) setKwBasis('')
      if (pt && override && !ptEdited.current) setPtBasis(pt.basis)
      setForm(prev => ({
        ...prev,
        pageTitle: newTitle || prev.pageTitle,
        metaDescription: newMeta || prev.metaDescription,
        h1: newH1 || prev.h1,
        bodyContent: newBody || prev.bodyContent,
        targetKeyword: useKw,
        pageType: pt && override && !ptEdited.current ? pt.type : prev.pageType,
      }))

      // Lås "original"-vurderingen fra den hentede side
      if (useKw) {
        setOriginalResult(analyzeSeo({
          url: form.url, competitorUrls: [],
          targetKeyword: useKw.trim(),
          semanticKeywords: form.semanticKeywords.split(',').map(x => x.trim()).filter(Boolean),
          pageTitle: newTitle, metaDescription: newMeta, h1: newH1, bodyContent: newBody,
          structuredDataTypes: form.structuredDataTypes,
        }))
      }
      return { ok: true, keyword: useKw }
    } catch {
      setScrapeError('Netværksfejl – tjek din forbindelse')
      return { ok: false, keyword: '' }
    } finally {
      setScraping(false)
    }
  }, [form.url, form.targetKeyword, form.semanticKeywords, form.structuredDataTypes, gscData])

  // Udled keyword-niveau GSC-data for den aktuelle side fra forespørgsel × side-filen (kun den aktuelle periode)
  useEffect(() => {
    if (gscPages.length === 0) { return }
    const perf = buildPerformance(gscPages, gscPagesMeta?.periodInfo, form.url)
    if (perf.status === 'valideringsfejl') { setGscData([]); setGscDataNote(`Datavalideringsfejl: ${perf.error}`); return }
    if (!perf.urlFound) { setGscData([]); setGscDataNote('Den analyserede URL findes ikke i GSC-filen – keyword-analysen bruger ikke disse tal.'); return }
    setGscData(perf.rows.filter(r => r.cur).map(r => ({ keyword: r.keyword, impressions: r.cur!.impressions, clicks: r.cur!.clicks, position: r.cur!.position ?? 0 })))
    setGscDataNote(`Aktuel periode: ${perf.currentLabel}${perf.previousLabel ? ` (sammenlignet med ${perf.previousLabel})` : ''}.`)
  }, [gscPages, gscPagesMeta, form.url])

  // Handle GSC CSV upload
  const handleGscUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 25 * 1024 * 1024) { setGscFileName(file.name); setGscPages([]); setGscPagesMeta(undefined); setGscValidationError('Filen er for stor (maks. 25 MB). Eksportér et mindre udsnit fra GSC.'); return }
    setGscFileName(file.name)
    setGscValidationError(''); setGscPages([]); setGscPagesMeta(undefined)
    // En manuelt uploadet fil erstatter API-data fuldstændigt – kilderne blandes aldrig
    setGscApi(null); setGscApiError(''); setGscSource('manual')

    const isExcel = file.name.endsWith('.xlsx') || file.name.endsWith('.xls')

    if (isExcel) {
      // Parse Excel – handles GSC export format with Danish or English headers
      const reader = new FileReader()
      reader.onload = async (evt) => {
        try {
          const XLSX = await import('xlsx')
          const wb = XLSX.read(evt.target?.result, { type: 'array' })
          const allSheets = wb.SheetNames.map(n => ({ name: n, rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: null }) as (string | number | null)[][] }))
          const qp = parseGscQueryPage(allSheets, file.name)
          if (qp) {
            setGscPages(qp.rows); setGscPagesMeta(qp)
            const pages = Array.from(new Set(qp.rows.map(r => r.page)))
            setForm(prev => {
              const mine = prev.url ? pages.find(pg => normUrl(pg) === normUrl(prev.url)) : undefined
              return { ...prev, gscUrl: prev.gscUrl || mine || '', gscPeriod: prev.gscPeriod || periodText(qp.periodInfo) }
            })
            return
          }
          const ws = wb.Sheets[wb.SheetNames[0]]
          const raw = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null }) as (string | number | null)[][]

          if (raw.length < 2) return

          // Detect column indices from header row (row 0)
          // Handles both Danish ("Mest anvendte forespørgsler", "Klik", "Eksponeringer", "Placering")
          // and English ("Top queries", "Clicks", "Impressions", "Position")
          const headers = (raw[0] as string[]).map(h => String(h ?? '').toLowerCase().trim())
          const colKeyword = headers.findIndex(h => h.includes('forespørg') || h.includes('quer') || h.includes('keyword') || h.includes('søgeord'))
          const colClicks  = headers.findIndex(h => h === 'klik' || h.includes('click'))
          const colImpr    = headers.findIndex(h => h.includes('eksponering') || h.includes('impression'))
          const colPos     = headers.findIndex(h => h.includes('placering') || h.includes('position'))

          if (colKeyword === -1) return // unrecognised format
          const clickCols = headers.filter(h => (h === 'klik' || h.includes('click') || h.startsWith('klik')) && !/(difference|forskel|ændring|change|delta)/.test(h)).length
          if (clickCols > 1) {
            setGscData([])
            setGscValidationError('Filen indeholder flere perioder (flere Klik-kolonner), men ingen landingsside-kolonne, så perioderne kan ikke tilknyttes entydigt. Indlæs en eksport med forespørgsel og landingsside, eller en fil med én periode.')
            return
          }

          const data: GscData[] = []
          for (let i = 1; i < raw.length; i++) {
            const r = raw[i]
            const kw = r[colKeyword]
            if (!kw || typeof kw !== 'string') continue
            data.push({
              keyword: kw,
              clicks:      colClicks !== -1 && r[colClicks]  != null ? Number(r[colClicks])  : 0,
              impressions: colImpr   !== -1 && r[colImpr]    != null ? Number(r[colImpr])    : 0,
              position:    colPos    !== -1 && r[colPos]     != null ? Number(r[colPos])     : 0,
            })
          }
          setGscData(data)
        } catch (err) {
          console.error('GSC Excel parse error:', err)
        }
      }
      reader.readAsArrayBuffer(file)
    } else {
      // Parse CSV (original behaviour)
      const reader = new FileReader()
      reader.onload = (evt) => {
        const text = evt.target?.result as string
        const delim = (text.split('\n')[0] || '').includes(';') ? ';' : ','
        const grid = text.split(/\r?\n/).filter(Boolean).map(l => l.split(delim).map(c => c.trim().replace(/^"|"$/g, '')))
        const qpc = parseGscQueryPage([{ name: file.name, rows: grid }], file.name)
        if (qpc) {
          setGscPages(qpc.rows); setGscPagesMeta(qpc)
          const pages = Array.from(new Set(qpc.rows.map(r => r.page)))
          setForm(prev => {
            const mine = prev.url ? pages.find(pg => normUrl(pg) === normUrl(prev.url)) : undefined
            return { ...prev, gscUrl: prev.gscUrl || mine || '', gscPeriod: prev.gscPeriod || periodText(qpc.periodInfo) }
          })
          return
        }
        const lines = text.split('\n').filter(Boolean)
        const data: GscData[] = []
        for (let i = 1; i < lines.length; i++) {
          const parts = lines[i].split(',').map(s => s.trim().replace(/"/g, ''))
          if (parts.length >= 4) {
            data.push({ keyword: parts[0], impressions: parseInt(parts[1]) || 0, clicks: parseInt(parts[2]) || 0, position: parseFloat(parts[3]) || 0 })
          }
        }
        setGscData(data)
      }
      reader.readAsText(file)
    }
  }, [])

  // Ahrefs+GSC Excel upload
  const handleAhrefsUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return
    setAhrefsFileName(file.name)
    if (file.size > 25 * 1024 * 1024) { setAhrefsError('Filen er for stor (maks. 25 MB).'); return }
    setAhrefsError('')
    const reader = new FileReader()
    reader.onload = async (evt) => {
      try {
        const XLSX = await import('xlsx')
        const wb = XLSX.read(evt.target?.result, { type: 'array' })
        const ws = wb.Sheets[wb.SheetNames[0]]
        const raw = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null }) as (string | number | null)[][]
        // Ahrefs Keywords Explorer-eksport (Keyword, Volume, Difficulty, Intents ...)
        setAhrefsUrls(parseAhrefsUrls(raw))
        const head = (raw[0] || []).map(h => String(h ?? '').trim().toLowerCase())
        const iKw = head.indexOf('keyword'), iVol = head.indexOf('volume')
        if (iKw >= 0 && iVol >= 0) {
          const iDiff = head.indexOf('difficulty'), iInt = head.indexOf('intents'), iPar = head.indexOf('parent keyword')
          const iTp = head.indexOf('traffic potential'), iCpc = head.indexOf('cpc')
          const num = (v: unknown) => (v != null && v !== '' && !isNaN(Number(v)) ? Number(v) : null)
          const ov: KwOverviewRow[] = []
          for (let i = 1; i < raw.length; i++) {
            const r = raw[i]; if (!r || !r[iKw]) continue
            ov.push({
              keyword: String(r[iKw]), volume: num(r[iVol]) ?? 0,
              difficulty: iDiff >= 0 ? num(r[iDiff]) : null,
              intents: iInt >= 0 && r[iInt] ? String(r[iInt]) : '',
              parentTopic: iPar >= 0 && r[iPar] ? String(r[iPar]) : '',
              trafficPotential: iTp >= 0 ? num(r[iTp]) : null,
              cpc: iCpc >= 0 ? num(r[iCpc]) : null,
            })
          }
          if (ov.length > 0) { setKwOverview(ov); setAhrefsFileName(file.name); return }
        }
        const rows: AhrefsRow[] = []
        for (let i = 2; i < raw.length; i++) {
          const r = raw[i]; if (!r[0]) continue
          if (!/[a-zA-ZæøåÆØÅ]/.test(String(r[0]))) continue
          const otherRaw = r[6] ? String(r[6]).split('\n').map((s: string) => s.trim()).filter((s: string) => s.startsWith('http')) : []
          rows.push({
            keyword: String(r[0]),
            prevPosition: r[1] != null ? Number(r[1]) : null,
            currPosition: r[2] != null ? Number(r[2]) : null,
            posChange: r[3] != null ? Number(r[3]) : null,
            volume: r[4] != null ? Number(r[4]) : 0,
            primaryUrl: r[5] ? String(r[5]) : '',
            otherUrls: otherRaw,
            clicks: r[7] != null ? Number(r[7]) : 0,
            impressions: r[8] != null ? Number(r[8]) : 0,
            ctr: r[9] != null ? Number(r[9]) : 0,
            gscPosition: r[10] != null ? Number(r[10]) : 0,
          })
        }
        const valid = rows.filter(r => r.primaryUrl.startsWith('http') || r.impressions > 0 || r.clicks > 0)
        if (valid.length === 0) {
          setAhrefsError('Filen ligner ikke Ahrefs+GSC-formatet (række 1 = kilder, række 2 = overskrifter, kolonne A = keyword, F = URL). Dashboardet er uændret.')
          setAhrefsFileName('')
          return
        }
        setAhrefsData(valid)
      } catch (err) {
        console.error('Ahrefs parse error:', err)
        setAhrefsError('Filen kunne ikke læses. Dashboardet er uændret.')
        setAhrefsFileName('')
      }
    }
    reader.readAsArrayBuffer(file)
  }, [])

  // Analyze competitor(s) - up to 2 competitors
  const analyzeCompetitor = useCallback(async () => {
    const competitorUrls = form.competitorUrls
      .split('\n')
      .map(u => u.trim())
      .filter(Boolean)
      .slice(0, 2) // Max 2 competitors
    
    if (competitorUrls.length === 0 || !form.targetKeyword) return
    
    setAnalyzingCompetitor(true)
    try {
      // Scrape all competitors in parallel
      const results = await Promise.all(
        competitorUrls.map(async (competitorUrl) => {
          try {
            const res = await fetch('/api/scrape', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url: competitorUrl }),
            })
            const data = await res.json()
            if (!res.ok || data.error) return null
            
            const competitorInput: SeoInput = {
              url: competitorUrl,
              competitorUrls: [],
              targetKeyword: form.targetKeyword.trim(),
              semanticKeywords: form.semanticKeywords.split(',').map(s => s.trim()).filter(Boolean),
              pageTitle: data.title || '',
              metaDescription: data.description || '',
              h1: data.h1 || '',
              bodyContent: data.bodyContent || '',
              pageType: form.pageType,
              analysisMode: form.analysisMode,
              keywordStatus: kwStatus,
            }
            const competitorResult = analyzeSeo(competitorInput)
            return { url: competitorUrl, result: competitorResult }
          } catch {
            return null
          }
        })
      )
      
      setCompetitorAnalysis(results.filter(Boolean) as {url: string, result: SeoResult}[])
    } catch {
      // Silent fail
    } finally {
      setAnalyzingCompetitor(false)
    }
  }, [form.competitorUrls, form.targetKeyword, form.semanticKeywords])

  const scrapedV: OptVersion = { title: scraped.pageTitle, meta: scraped.metaDescription, h1: scraped.h1, body: scraped.bodyContent }
  const sameV = (a: OptVersion, b: OptVersion) => a.title === b.title && a.meta === b.meta && a.h1 === b.h1 && a.body === b.body
  const resultFresh = !!result && resultSig === analysisVersion(form, kwStatus) + '|' + Object.keys(serpMap).sort().join(',')
  const kwKey = normKw(form.targetKeyword.trim())
  const dataFlags: { serpMissing: boolean; gsc: 'ok' | 'ingen' | 'valideringsfejl' } = {
    serpMissing: !kwKey || !serpMap[kwKey],
    gsc: gscValidationError ? 'valideringsfejl' : gscData.length > 0 ? 'ok' : 'ingen',
  }
  const storedForUrl = suggStore[suggKey(form.url)]
  const contentForUrl = !!scraped.pageTitle && loadedUrl !== '' && suggKey(loadedUrl) === suggKey(form.url)

  // Godkendte forslag bygges altid fra den indlæste side; kun her ændres den "nye version" (cmp), som Historik bruger.
  // Har brugeren selv indsat eller importeret en ny tekst under Historik, spørges der først.
  const onApproved = (v: OptVersion | null, _count: number, _approx: number): boolean => {
    const cur: OptVersion = { title: cmp.title, meta: cmp.meta, h1: cmp.h1, body: cmp.body }
    const userText = !sameV(cur, scrapedV) && !sameV(cur, derivedRef.current)
    if (v === null) {
      if (!userText) { setCmp(prev => ({ ...prev, title: scrapedV.title, meta: scrapedV.meta, h1: scrapedV.h1, body: scrapedV.body, fileName: '', ready: false })); derivedRef.current = scrapedV }
      return true
    }
    if (userText && !confirm('Du har indsat eller importeret en ny tekst under Historik. Godkendte forslag erstatter den. Fortsæt?')) return false
    setCmp(prev => ({ ...prev, title: v.title, meta: v.meta, h1: v.h1, body: v.body, fileName: '', ready: true }))
    derivedRef.current = v
    return true
  }

  // Når en side (gen)indlæses, bygges den godkendte version igen ud fra de gemte, godkendte forslag for netop denne URL
  // (efter genindlæsning af browseren eller "Indlæs siden uden nye forslag"). Én datakilde: forslagenes tilstand.
  useEffect(() => {
    if (!contentForUrl) return
    const b = buildApprovedVersion(scrapedV, storedForUrl?.items ?? [])
    if (b.approved === 0) return
    setCmp(prev => ({ ...prev, title: b.version.title, meta: b.version.meta, h1: b.version.h1, body: b.version.body, fileName: '', ready: true }))
    derivedRef.current = b.version
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scraped, loadedUrl])

  // Status for GSC-API'et (kalder ikke Google)
  const loadGscStatus = useCallback(() => {
    fetch('/api/gsc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'status' }) })
      .then(r => r.json()).then(d => { if (d && d.ok) setGscApiStatus({ mode: d.mode, configured: !!d.configured, connected: !!d.connected, email: d.email, protectionConfirmed: !!d.protectionConfirmed, enabled: !!d.enabled }) })
      .catch(() => setGscApiStatus(null))
  }, [])
  useEffect(() => {
    loadGscStatus()
    // Svar fra Google-login (callback sender tilbage med ?gsc=…); parameteren fjernes straks fra adressen
    try {
      const u = new URL(window.location.href), g = u.searchParams.get('gsc')
      if (g) {
        const MSG: Record<string, string> = {
          connected: 'Forbundet til Google Search Console.',
          denied: 'Forbindelsen blev afbrudt hos Google (ingen adgang givet).',
          badstate: 'Login-forsøget kunne ikke bekræftes (udløbet eller ugyldigt). Prøv igen.',
          tokenfail: 'Google afviste login. Tjek klient-ID, klient-hemmelighed og redirect-URI i Vercel og Google Cloud, og prøv igen.',
          norefresh: 'Google udstedte ikke et vedvarende login. Fjern appens adgang på din Google-konto (Sikkerhed → Tredjepartsadgang), og prøv igen.',
          forbidden: 'Den Google-konto er ikke på listen over tilladte konti.',
          noscope: 'Adgang til Search Console blev fravalgt på samtykkeskærmen. Prøv igen og lad den være markeret.',
          notconfigured: 'Google-login er ikke sat op på serveren.',
        }
        setGscOauthNote(MSG[g] || '')
        u.searchParams.delete('gsc'); window.history.replaceState(null, '', u.pathname + (u.search ? u.search : '') + u.hash)
        if (g === 'connected') setSidebarCollapsed(false)
      }
    } catch { /* ingen */ }
  }, [loadGscStatus])

  // Henter GSC-data for URL'en via serveren. Fejl blokerer aldrig analysen: kort fejl + mulighed for manuel upload.
  // Ved fejl fjernes tidligere API-data helt, så gamle tal aldrig vises sammen med en ny periode eller URL
  const dropApi = () => { setGscApi(null); if (gscSourceRef.current === 'api') { setGscSource('none'); setGscPages([]); setGscPagesMeta(undefined); setGscData([]); setGscValidationError('') } }
  const fetchGsc = useCallback(async (url: string, st: GscSettings & { customStart?: string; customEnd?: string }): Promise<boolean> => {
    setGscApiBusy(true); setGscApiError('')
    try {
      const res = await fetch('/api/gsc', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, mode: st.mode, country: st.country, device: st.device, customStart: st.customStart, customEnd: st.customEnd }),
        signal: AbortSignal.timeout(65000),
      })
      let d: any = null
      try { d = await res.json() } catch { /* ikke JSON */ }
      if (d && d.kind === 'reauth') loadGscStatus()
      if (!d || !d.ok || !d.data) { dropApi(); setGscApiError(String(d?.error || `GSC-API'et svarede ikke (HTTP ${res.status}).`)); return false }
      const data = d.data as GscApiResult
      setGscApi(data); setGscSource('api')
      setGscPages(toPageRows(data)); setGscPagesMeta(toPageMeta(data)); setGscValidationError('')
      setForm(prev => ({ ...prev, gscUrl: data.url, gscPeriod: periodLabel(data.periods.current) }))
      return true
    } catch {
      dropApi(); setGscApiError('GSC-API\'et kunne ikke nås. Prøv igen, eller upload en GSC-fil.')
      return false
    } finally { setGscApiBusy(false) }
  }, [])
  // Brug API i stedet for en manuelt uploadet fil: filen fjernes, så de to kilder aldrig blandes
  const switchToApi = () => {
    setGscData([]); setGscPages([]); setGscPagesMeta(undefined); setGscValidationError(''); setGscFileName(''); setGscSource('none')
    if (form.url.trim()) void fetchGsc(form.url.trim(), gscSettings)
  }
  const clearApiData = () => { setGscApi(null); setGscApiError(''); if (gscSource === 'api') { setGscSource('none'); setGscPages([]); setGscPagesMeta(undefined); setGscData([]); setGscValidationError('') } }

  const resetAll = () => {
    if (!confirm('Ryd alle felter og start forfra? Gemte forslag og historik beholdes.')) return
    setForm(DEFAULT_FORM)
    setGscData([]); setGscPages([]); setGscPagesMeta(undefined); setAhrefsUrls([]); setGscValidationError(''); setGscApi(null); setGscApiError(''); setGscSource('none')
    setGscFileName(''); setAhrefsData([]); setAhrefsFileName('')
    setScraped({ pageTitle: '', metaDescription: '', h1: '', bodyContent: '' })
    setOriginalResult(null); setActivePanel('dashboard'); setCompetitorAnalysis([]); setScrapeError('')
    setLoadedUrl(''); setKwBasis(''); setPtBasis(''); setStartCollapsed(false); setPendingGen(false)
    kwEdited.current = false; ptEdited.current = false
  }

  const onUrlChange = (v: string) => {
    const changedPage = loadedUrl !== '' && suggKey(v) !== suggKey(loadedUrl)
    setForm(prev => (changedPage ? { ...prev, url: v, pageTitle: '', metaDescription: '', h1: '', bodyContent: '', targetKeyword: '', pageType: '', gscUrl: '', gscPeriod: '' } : { ...prev, url: v }))
    if (changedPage) {
      setScraped({ pageTitle: '', metaDescription: '', h1: '', bodyContent: '' }); setOriginalResult(null); setLoadedUrl('')
      setKwBasis(''); setPtBasis(''); kwEdited.current = false; ptEdited.current = false; setGscData([]); setPendingGen(false)
      clearApiData()
    }
  }

  // Ét startpunkt: henter siden, foreslår søgeord/sidetype, måler SERP (hvis muligt) og beder derefter om forslag. Fejl i SERP blokerer ikke.
  const handleAnalyse = async () => {
    const url = form.url.trim()
    if (!url || analysing) return
    const st = suggStore[suggKey(url)]
    const hasWork = !!st && st.items.some(i => i.state !== 'ny' || i.draft !== i.proposed)
    if (hasWork && !confirm('Der er redigerede, godkendte eller afviste forslag for denne URL. "Analysér side" erstatter dem med nye. Fortsæt?')) return
    setAnalysing(true); setPendingGen(false)
    try {
      setStage('Henter siden…')
      const r = await handleScrape(true)
      if (!r.ok) return
      // GSC via API (hvis en manuel fil ikke er valgt). Kører parallelt med SERP; fejl stopper ikke analysen.
      const gscJob: Promise<boolean> = (gscSource !== 'manual' && gscApiStatus?.enabled) ? (setStage('Henter Search Console-data…'), fetchGsc(url, gscSettings)) : Promise.resolve(false)
      if (r.keyword) {
        // Brugeren har set og kan rette søgeordet; at starte analysen bekræfter det
        setKwStatus(prev => ({ ...prev, [normKw(r.keyword)]: 'godkendt' }))
        if (!serpMap[normKw(r.keyword)]) { setStage('Måler søgeresultatet…'); await runSerp(r.keyword) }
      }
      await gscJob
      setStage('Laver forslag…')
      setStartCollapsed(true)
      setPendingGen(true)
    } finally { setAnalysing(false) }
  }
  const loadOnly = async () => { if (analysing) return; setAnalysing(true); setStage('Henter siden…'); try { const r = await handleScrape(false); if (r.ok) setStartCollapsed(true) } finally { setAnalysing(false) } }

  const pct = result?.percentage ?? 0

  return (
    <div className="min-h-screen flex flex-col" style={{ background: '#f0f2f5', fontFamily: 'Inter, sans-serif' }}>
      {/* ── Top nav ── */}
      <nav className="bg-white border-b border-gray-100 sticky top-0 z-50 shadow-sm">
        <div className="px-4 sm:px-6 h-14 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-7 h-7 rounded-lg flex items-center justify-center text-sm font-bold text-white" style={{ background: '#4f7fff' }}>S</div>
            <span className="font-semibold text-sm text-gray-800">Sideoptimering</span>
            {(ahrefsData.length > 0 || (gscData.length > 0 && gscSource !== 'api')) && (
              <div className="flex items-center gap-1 ml-2">
                <button onClick={() => setActivePanel('dashboard')} className={`px-3 py-1 rounded-full text-xs font-semibold transition ${activePanel === 'dashboard' ? 'bg-blue-100 text-blue-700' : 'text-gray-500 hover:bg-gray-100'}`}>Dashboard</button>
                {gscData.length > 0 && gscSource !== 'api' && (
                  <button onClick={() => setActivePanel('gsc')} className={`px-3 py-1 rounded-full text-xs font-semibold transition ${activePanel === 'gsc' ? 'bg-emerald-100 text-emerald-700' : 'text-gray-500 hover:bg-gray-100'}`}>GSC</button>
                )}
                {ahrefsData.length > 0 && (
                <button onClick={() => setActivePanel('ahrefs')} className={`px-3 py-1 rounded-full text-xs font-semibold transition ${activePanel === 'ahrefs' ? 'bg-purple-100 text-purple-700' : 'text-gray-500 hover:bg-gray-100'}`}>
                  Ahrefs {ahrefsData.filter(r => r.otherUrls.length > 0).length > 0 && <span className="ml-1 bg-red-100 text-red-600 px-1 rounded">⚡{ahrefsData.filter(r => r.otherUrls.length > 0).length}</span>}
                </button>
                )}
              </div>
            )}
          </div>
          <div className="flex items-center gap-3">
            <button data-testid="settings-toggle"
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              className="px-3 py-1.5 text-xs font-medium text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-md transition"
            >
              {sidebarCollapsed ? 'Indstillinger og datakilder' : 'Skjul indstillinger'}
            </button>
          </div>
        </div>
      </nav>

      {/* ── SPLIT VIEW LAYOUT ── */}
      <div className="flex-1 flex overflow-hidden">
        
        {/* LEFT SIDEBAR - Settings (40%) */}
        <div className={`${sidebarCollapsed ? 'w-0' : 'w-full lg:w-[40%]'} overflow-y-auto border-r border-gray-200 bg-white transition-all duration-300`}>
          <div className={`${sidebarCollapsed ? 'hidden' : 'block'} p-6 space-y-6`}>

            {/* URL + Scrape */}
            <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 lg:col-span-2">
              <h2 className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-2">
                Konkurrenter (valgfrit)
              </h2>
              <p className="text-xs text-gray-400">URL og &quot;Analysér side&quot; ligger i hovedfladen. Her er kun indstillinger og datakilder (GSC, Ahrefs, forretningskontekst).</p>
              <div className="mt-4">
                <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide block mb-2">
                  Konkurrent URLs (én pr. linje)
                </label>
                <textarea
                  rows={2}
                  placeholder="https://www.konkurrent.dk/nitrilhandsker"
                  value={form.competitorUrls}
                  onChange={e => updateForm('competitorUrls', e.target.value)}
                  className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-400 transition resize-none"
                  style={{ fontFamily: 'Inter, monospace' }}
                />
                {form.competitorUrls && form.targetKeyword && (
                  <button
                    onClick={analyzeCompetitor}
                    disabled={analyzingCompetitor}
                    className="mt-3 px-4 py-2 rounded-lg text-xs font-semibold text-white transition-all disabled:opacity-50"
                    style={{ background: analyzingCompetitor ? '#94a3b8' : '#7c5cff' }}
                  >
                    {analyzingCompetitor ? 'Analyserer...' : '🔍 Analysér konkurrent'}
                  </button>
                )}
              </div>
            </div>

            {/* Keywords */}
            <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
              <h2 className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-4">
                Keywords
              </h2>
              <div className="space-y-4">
                <div>
                  <label className="text-xs font-semibold text-gray-500 block mb-1.5">
                    SEO-søgeord til analyse <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    placeholder="f.eks. nitrilhandsker"
                    value={form.targetKeyword}
                    onChange={e => updateForm('targetKeyword', e.target.value)}
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-400 transition"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-gray-500 block mb-1.5">
                    Semantiske keywords <span className="text-gray-300">(kommasepareret)</span>
                  </label>
                  <textarea
                    rows={3}
                    placeholder="pudderfri nitrilhandsker, latexallergi, engangshandsker, beskyttelseshandsker"
                    value={form.semanticKeywords}
                    onChange={e => updateForm('semanticKeywords', e.target.value)}
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-400 transition resize-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-gray-500 block mb-1.5">
                    Custom keyword-kombinationer <span className="text-gray-300">(kommasepareret)</span>
                  </label>
                  <textarea
                    rows={2}
                    placeholder="køb nitrilhandsker, nitrilhandsker tilbud, bedste nitrilhandsker"
                    value={form.customKeywords}
                    onChange={e => updateForm('customKeywords', e.target.value)}
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-400 transition resize-none"
                  />
                  <p className="text-xs text-gray-400 mt-1.5">Varianter af dit primære keyword der scores separat</p>
                </div>
                <div data-testid="gsc-settings" className="rounded-xl border border-gray-100 bg-gray-50 p-3 space-y-2">
                  <p className="text-xs font-semibold text-gray-600">Google Search Console (automatisk)</p>
                  <p data-testid="gsc-api-status" className="text-[11px] text-gray-500">
                    {gscApiStatus == null ? 'Status kunne ikke hentes.' : gscApiStatus.enabled ? `✓ Forbindelsen er sat op og aktiv${gscApiStatus.email ? ' (' + gscApiStatus.email + ')' : ''}. Data hentes automatisk ved «Analysér side».` : gscApiStatus.mode === 'oauth' ? (gscApiStatus.configured ? 'Ikke forbundet. Tryk «Forbind med Google» (kun læseadgang til Search Console).' : 'Ikke sat op endnu (serveren mangler GSC_SITE_URL). Upload en GSC-fil i stedet.') : !gscApiStatus.configured ? 'Ikke sat op endnu (serveren mangler GSC-legitimationsoplysninger). Upload en GSC-fil i stedet.' : 'Slået fra, indtil adgangsbeskyttelse af dashboardet er bekræftet. Upload en GSC-fil i stedet.'}
                  </p>
                  {gscOauthNote && <p data-testid="gsc-oauth-note" className="text-[11px] font-semibold text-gray-600">{gscOauthNote}</p>}
                  {gscApiStatus?.mode === 'oauth' && gscApiStatus.configured && (gscApiStatus.connected
                    ? <button data-testid="gsc-disconnect" onClick={async () => { try { await fetch('/api/gsc/oauth/disconnect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }) } catch { /* ignorer */ } clearApiData(); setGscOauthNote('Forbindelsen er afbrudt.'); loadGscStatus() }} className="text-xs font-semibold text-red-600 hover:underline">Afbryd forbindelsen</button>
                    : <a data-testid="gsc-connect" href="/api/gsc/oauth/start" className="inline-block text-xs font-semibold text-blue-600 hover:underline">Forbind med Google</a>)}
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <label className="block text-gray-500">Periode
                      <select data-testid="gsc-mode" value={gscSettings.mode} onChange={e => setGscSettings(prev => ({ ...prev, mode: e.target.value as GscSettings['mode'] }))} className="mt-0.5 w-full rounded-lg border border-gray-200 bg-white px-2 py-1">
                        <option value="28d">Seneste 28 dage mod de 28 før</option>
                        <option value="3m">Seneste 3 måneder mod de 3 før</option>
                        <option value="custom">Valgfri periode</option>
                      </select>
                    </label>
                    <label className="block text-gray-500">Land
                      <select data-testid="gsc-country" value={gscSettings.country} onChange={e => setGscSettings(prev => ({ ...prev, country: e.target.value }))} className="mt-0.5 w-full rounded-lg border border-gray-200 bg-white px-2 py-1">
                        <option value="dnk">Danmark</option>
                        <option value="">Alle lande</option>
                      </select>
                    </label>
                    <label className="block text-gray-500">Enhed
                      <select data-testid="gsc-device" value={gscSettings.device} onChange={e => setGscSettings(prev => ({ ...prev, device: e.target.value as GscSettings['device'] }))} className="mt-0.5 w-full rounded-lg border border-gray-200 bg-white px-2 py-1">
                        <option value="ALL">Alle enheder</option>
                        <option value="DESKTOP">Computer</option>
                        <option value="MOBILE">Mobil</option>
                        <option value="TABLET">Tablet</option>
                      </select>
                    </label>
                    <div className="text-gray-400 self-end pb-1">Søgetype: Google Web Search</div>
                  </div>
                  {gscSettings.mode === 'custom' && (
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <label className="block text-gray-500">Fra<input data-testid="gsc-custom-start" type="date" value={gscSettings.customStart ?? ''} onChange={e => setGscSettings(prev => ({ ...prev, customStart: e.target.value }))} className="mt-0.5 w-full rounded-lg border border-gray-200 bg-white px-2 py-1" /></label>
                      <label className="block text-gray-500">Til<input data-testid="gsc-custom-end" type="date" value={gscSettings.customEnd ?? ''} onChange={e => setGscSettings(prev => ({ ...prev, customEnd: e.target.value }))} className="mt-0.5 w-full rounded-lg border border-gray-200 bg-white px-2 py-1" /></label>
                      <p className="col-span-2 text-[11px] text-gray-400">Sammenligningsperioden er lige lang og ligger umiddelbart før. Kun færdige data bruges.</p>
                    </div>
                  )}
                  {gscApiStatus?.enabled && form.url.trim() && (
                    <button data-testid="gsc-fetch" onClick={() => { if (gscSource === 'manual') { if (!confirm('En uploadet GSC-fil erstattes af API-data. Fortsæt?')) return; switchToApi() } else void fetchGsc(form.url.trim(), gscSettings) }} disabled={gscApiBusy} className="text-xs font-semibold text-blue-600 hover:underline disabled:opacity-50">{gscApiBusy ? 'Henter…' : 'Hent GSC-data igen med disse indstillinger'}</button>
                  )}
                </div>
                <div>
                  <label className="text-xs font-semibold text-gray-500 block mb-1.5">
                    Google Search Console data <span className="text-gray-300">(manuel fil – bruges i stedet for API'et)</span>
                  </label>
                  <div className="relative">
                    <input
                      type="file"
                      accept=".csv,.xlsx,.xls"
                      onChange={handleGscUpload}
                      className="hidden"
                      id="gsc-upload"
                    />
                    <label
                      htmlFor="gsc-upload"
                      className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl border-2 border-dashed border-gray-200 text-sm text-gray-500 hover:border-blue-300 hover:text-blue-600 transition cursor-pointer"
                    >
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                      </svg>
                      {gscFileName || 'Upload GSC eksport (.xlsx fra GSC eller .csv)'}
                    </label>
                  </div>
                  {gscData.length > 0 && (
                    <>
                      <div className="flex items-center justify-between mt-2">
                        <p className="text-xs text-green-600 font-medium">✓ {gscData.length} keywords indlæst</p>
                        <button onClick={() => { setGscData([]); setGscPages([]); setGscPagesMeta(undefined); setGscValidationError(''); setGscFileName(''); setGscApi(null); setGscSource('none'); setActivePanel('dashboard') }} className="text-xs text-gray-400 hover:text-red-500 transition">× Fjern</button>
                      </div>
                      <GscPreview data={gscData} />
                    </>
                  )}
                </div>

                {/* ── Ahrefs Upload ── */}
                <div>
                  <label className="text-xs font-semibold text-gray-500 block mb-1.5">
                    Ahrefs + GSC analyse <span className="text-gray-300">(Excel .xlsx)</span>
                  </label>
                  <input type="file" accept=".xlsx" onChange={handleAhrefsUpload} className="hidden" id="ahrefs-upload" />
                  <label htmlFor="ahrefs-upload" className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl border-2 border-dashed border-purple-200 text-sm text-purple-500 hover:border-purple-400 hover:text-purple-700 transition cursor-pointer">
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                    {ahrefsFileName || 'Upload Ahrefs+GSC Excel (kannibalisering m.m.)'}
                  </label>
                  {ahrefsError && <p className="text-xs text-red-500 mt-2">{ahrefsError}</p>}
                  {kwOverview.length > 0 && (
                    <div className="flex items-center justify-between mt-2">
                      <p className="text-xs text-purple-600 font-medium">✓ Ahrefs keyword-oversigt: {kwOverview.length} keywords (vises på dashboardet)</p>
                      <button onClick={() => { setKwOverview([]); setAhrefsFileName('') }} className="text-xs text-gray-400 hover:text-red-500 transition">× Fjern</button>
                    </div>
                  )}
                  {ahrefsData.length > 0 && (
                    <>
                      <div className="flex items-center justify-between mt-2">
                        <div className="flex items-center gap-2">
                          <p className="text-xs text-purple-600 font-medium">✓ {ahrefsData.length} keywords indlæst</p>
                          {ahrefsData.filter(r => r.otherUrls.length > 0).length > 0 && (
                            <span className="text-xs bg-red-100 text-red-600 px-1.5 py-0.5 rounded-full font-bold">⚡ {ahrefsData.filter(r => r.otherUrls.length > 0).length} med flere URL'er</span>
                          )}
                        </div>
                        <button onClick={() => { setAhrefsData([]); setKwOverview([]); setAhrefsFileName(''); setAhrefsError(''); setActivePanel('dashboard') }} className="text-xs text-gray-400 hover:text-red-500 transition">× Fjern</button>
                      </div>
                      <AhrefsPreview data={ahrefsData} />
                    </>
                  )}
                </div>

                {/* ── Sidens formål og forretningskontekst ── */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-xs font-semibold text-gray-500">
                      Sidens formål og forretningskontekst <span className="text-gray-300">(valgfri)</span>
                    </label>
                    <button type="button"
                      onClick={() => setForm(prev => ({ ...prev, businessContext: 'Målgruppe: Danske tandlægeklinikker (B2B).\nFormål: Tiltrække nye klinikkunder og gøre løbende indkøb selvbetjente.\nSortiment: Handsker, mundbind, desinfektion, gaze, instrumentrengøring og udvalgte øvrige forbrugsvarer.\nAfgrænsning: Siden markedsfører ikke komplette dentale behandlingssystemer.\nKonvertering: Opret brugerprofil, find produkter og anvend favoritlister.' }))}
                      className="text-xs text-blue-600 hover:underline">Indsæt eksempel</button>
                  </div>
                  <textarea
                    value={form.businessContext}
                    onChange={e => setForm(prev => ({ ...prev, businessContext: e.target.value }))}
                    rows={5}
                    placeholder={'Målgruppe: ...\nFormål: ...\nSortiment: ...\nAfgrænsning: ...\nKonvertering: ...'}
                    className="w-full px-3 py-2 rounded-lg border border-gray-200 text-xs text-gray-700 focus:outline-none focus:border-blue-300" />
                  <p className="text-xs text-gray-400 mt-1">Bruges til at vurdere, om søgeordene passer til sortiment og målgruppe, og kan udlede intent, hvis du ikke selv har valgt.</p>
                </div>

                <div>
                  <label className="text-xs font-semibold text-gray-500 block mb-2">Analysetilstand</label>
                  <div className="grid grid-cols-2 gap-2">
                    {([['ny', 'Ny side – SEO-planlægning'], ['eksisterende', 'Eksisterende side – optimering']] as const).map(([val, label]) => (
                      <button key={val} type="button" onClick={() => setForm(prev => ({ ...prev, analysisMode: val }))}
                        className={`px-2 py-2 rounded-lg border text-xs font-medium transition-all ${form.analysisMode === val ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-gray-200 bg-gray-50 text-gray-500 hover:bg-gray-100'}`}>{label}</button>
                    ))}
                  </div>
                  <p className="text-xs text-gray-400 mt-1">{form.analysisMode === 'ny' ? 'Bruger indhold, forretningskontekst, Ahrefs og SERP. GSC bruges kun som inspiration, og manglende URL-historik er ikke en fejl.' : 'Kombinerer URL-specifikke GSC-data med Ahrefs, SERP og eksisterende indhold. Angiv URL og periode for GSC-data.'}</p>
                </div>
                <div>
                  <label className="text-xs font-semibold text-gray-500 block mb-2">Sidetype <span className="text-gray-300">(bruges til SERP-sammenligning)</span></label>
                  <select value={form.pageType} onChange={e => setForm(prev => ({ ...prev, pageType: e.target.value as PageTypeInput }))}
                    className="w-full px-3 py-2 rounded-lg border border-gray-200 text-xs text-gray-700 focus:outline-none focus:border-blue-300">
                    <option value="">Øvrig / ukendt</option>
                    <option value="produkt">Produktside</option>
                    <option value="kategori">Kategoriside</option>
                    <option value="artikel">Vidensartikel</option>
                    <option value="branche">Segment-/landingsside</option>
                    <option value="service">Serviceside</option>
                  </select>
                  {(() => { const g = scraped.bodyContent ? suggestPageType(form.url, scraped.pageTitle, scraped.bodyContent) : null; return (
                    <div className="text-xs text-gray-500 mt-1" data-testid="pagetype-hint">
                      <div><b>Vurderingsfokus:</b> {PAGE_TYPE_FOCUS[form.pageType]}</div>
                      {g && g.type !== form.pageType && <div className="mt-1">Forslag (gæt): {PAGE_TYPE_LABEL[g.type]} – {g.basis}. <button type="button" data-testid="pagetype-accept" onClick={() => setForm(prev => ({ ...prev, pageType: g.type }))} className="text-blue-600 hover:underline">Godkend forslag</button></div>}
                    </div>
                  ) })()}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs font-semibold text-gray-500 block mb-1">GSC-data: URL</label>
                    <input value={form.gscUrl} onChange={e => setForm(prev => ({ ...prev, gscUrl: e.target.value }))} placeholder="https://…" className="w-full px-3 py-2 rounded-lg border border-gray-200 text-xs text-gray-700 focus:outline-none focus:border-blue-300" />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-gray-500 block mb-1">GSC-data: periode</label>
                    <input value={form.gscPeriod} onChange={e => setForm(prev => ({ ...prev, gscPeriod: e.target.value }))} placeholder="fx 16 mdr. / 2026-08-01 – 2026-11-01" className="w-full px-3 py-2 rounded-lg border border-gray-200 text-xs text-gray-700 focus:outline-none focus:border-blue-300" />
                  </div>
                </div>

                {/* ── Søgeintention / B2B-match (manuel vurdering) ── */}
                <div>
                  <label className="text-xs font-semibold text-gray-500 block mb-2">
                    Søgeintention / B2B-match <span className="text-gray-300">(din vurdering af SERP)</span>
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {([['match', 'Match'], ['partial', 'Delvist'], ['mismatch', 'Ikke match']] as const).map(([val, label]) => (
                      <button key={val} type="button"
                        onClick={() => setForm(prev => ({ ...prev, intentFit: prev.intentFit === val ? '' : val }))}
                        className={`px-2 py-2 rounded-lg border text-xs font-medium transition-all ${form.intentFit === val ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-gray-200 bg-gray-50 text-gray-500 hover:bg-gray-100'}`}>
                        {label}
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-gray-400 mt-1">Tjek top-10 for søgningen: er det B2B/kategorisider eller B2C? Påvirker SEO-potentialet.</p>
                </div>

                {/* ── Structured Data Checkboxes ── */}
                <div>
                  <label className="text-xs font-semibold text-gray-500 block mb-2">
                    Structured Data / JSON-LD <span className="text-gray-300">(markér hvad siden har)</span>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {SCHEMA_TYPES.map(schema => {
                      const isChecked = form.structuredDataTypes.includes(schema.id)
                      return (
                        <button key={schema.id} type="button"
                          onClick={() => setForm(prev => ({ ...prev, structuredDataTypes: isChecked ? prev.structuredDataTypes.filter(t => t !== schema.id) : [...prev.structuredDataTypes, schema.id] }))}
                          className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium transition-all text-left ${isChecked ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-gray-200 bg-gray-50 text-gray-500 hover:border-gray-300 hover:bg-gray-100'}`}>
                          <span className={`w-3.5 h-3.5 rounded border flex-shrink-0 flex items-center justify-center ${isChecked ? 'bg-emerald-500 border-emerald-500' : 'border-gray-300 bg-white'}`}>
                            {isChecked && <span className="text-white text-xs leading-none">✓</span>}
                          </span>
                          <span>{schema.icon} {schema.label}</span>
                        </button>
                      )
                    })}
                  </div>
                  {form.structuredDataTypes.length > 0 && (
                    <div className="mt-2">
                      <p className="text-xs text-amber-700 font-medium">Manuelt oplyst: {form.structuredDataTypes.join(', ')} – giver ingen point, før du har verificeret markup.</p>
                      <label className="flex items-center gap-2 text-xs text-gray-600 mt-1 cursor-pointer">
                        <input type="checkbox" checked={form.structuredDataVerified} onChange={e => setForm(prev => ({ ...prev, structuredDataVerified: e.target.checked }))} />
                        Jeg har verificeret markup i Rich Results Test (værktøjet læser ikke selv sidens markup)
                      </label>
                    </div>
                  )}
                  <p className="text-xs text-gray-400 mt-1.5">
                    Tjek via <a href="https://search.google.com/test/rich-results" target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:underline">Google Rich Results Test</a>
                  </p>
                </div>
              </div>
            </div>

            {/* Meta */}
            <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
              <h2 className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-4">
                Meta Tags
              </h2>
              <div className="space-y-4">
                <div>
                  <label className="text-xs font-semibold text-gray-500 flex items-center justify-between mb-1.5">
                    <span>Title Tag</span>
                    <span className={`text-xs font-normal tabular-nums ${
                      form.pageTitle.length > 60 ? 'text-amber-500' :
                      form.pageTitle.length >= 30 ? 'text-emerald-500' : 'text-gray-400'
                    }`}>{form.pageTitle.length}/60</span>
                  </label>
                  <input
                    type="text"
                    placeholder="Nitrilhandsker – Pudderfri Engangshandsker | Hounisen"
                    value={form.pageTitle}
                    onChange={e => updateForm('pageTitle', e.target.value)}
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-400 transition"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-gray-500 flex items-center justify-between mb-1.5">
                    <span>Meta Description</span>
                    <span className={`text-xs font-normal tabular-nums ${
                      form.metaDescription.length > 160 ? 'text-red-400' :
                      form.metaDescription.length >= 120 ? 'text-emerald-500' : 'text-gray-400'
                    }`}>{form.metaDescription.length}/160</span>
                  </label>
                  <textarea
                    rows={3}
                    placeholder="Køb pudderfri nitrilhandsker til laboratoriet – CE-mærket, latexfri og allergivenlig..."
                    value={form.metaDescription}
                    onChange={e => updateForm('metaDescription', e.target.value)}
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-400 transition resize-none"
                  />
                </div>
              </div>
            </div>

            {/* Content */}
            <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 lg:col-span-2">
              <h2 className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-4">
                Sideindhold
              </h2>
              <div className="space-y-4">
                <div>
                  <label className="text-xs font-semibold text-gray-500 block mb-1.5">H1 Overskrift</label>
                  <input
                    type="text"
                    placeholder="Nitrilhandsker"
                    value={form.h1}
                    onChange={e => updateForm('h1', e.target.value)}
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-400 transition"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-gray-500 flex items-center justify-between mb-1.5">
                    <span>Brødtekst / Indhold</span>
                    <span className={`text-xs font-normal tabular-nums ${
                      (result?.wordCount ?? 0) >= 500 ? 'text-emerald-500' :
                      (result?.wordCount ?? 0) >= 300 ? 'text-amber-500' : 'text-gray-400'
                    }`}>
                      {result?.wordCount ?? form.bodyContent.split(/\s+/).filter(Boolean).length} ord
                    </span>
                  </label>
                  <textarea
                    rows={8}
                    placeholder="Indsæt eller rediger sidens brødtekst her. Den opdateres automatisk ved scraping."
                    value={form.bodyContent}
                    onChange={e => updateForm('bodyContent', e.target.value)}
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-400 transition resize-y"
                  />
                </div>
              </div>
            </div>

            {/* CTA */}
            {result && (
              <div className="lg:col-span-2 flex justify-center">
                <button
                  onClick={() => setActiveTab('dashboard')}
                  className="px-8 py-3 rounded-xl text-white text-sm font-semibold transition-all active:scale-95 shadow-md"
                  style={{ background: 'linear-gradient(135deg, #4f7fff, #7c5cff)' }}
                >
                  Se dashboard →
                </button>
              </div>
            )}
          </div>
        </div>

        {/* RIGHT PANEL - Results (60%) */}
        <div className="flex-1 overflow-y-auto bg-gray-50 p-6">
          <div className="max-w-5xl mx-auto space-y-5">
            {activePanel === 'ahrefs' && ahrefsData.length > 0 && <AhrefsPanel data={ahrefsData} />}
            {activePanel === 'gsc' && gscData.length > 0 && <GscActivePanel data={gscData} pageText={[form.pageTitle, form.metaDescription, form.h1, toPlainText(form.bodyContent)].join(' ')} />}

            {activePanel === 'dashboard' && (<>
            <StartCard url={form.url} focus={form.userFocus} keyword={form.targetKeyword} keywordBasis={kwBasis} pageType={form.pageType} pageTypeBasis={ptBasis}
              busy={analysing || pendingGen} stage={stage} error={scrapeError} collapsed={startCollapsed} canAnalyse={!!form.url.trim()}
              hasStored={!!storedForUrl && !contentForUrl} onLoadOnly={loadOnly}
              onUrl={onUrlChange} onFocus={v => updateForm('userFocus', v)}
              onKeyword={v => { kwEdited.current = true; setKwBasis(''); updateForm('targetKeyword', v) }}
              onPageType={v => { ptEdited.current = true; setPtBasis(''); setForm(prev => ({ ...prev, pageType: v })) }}
              onAnalyse={handleAnalyse} onToggle={() => setStartCollapsed(!startCollapsed)} onReset={resetAll} />
            {contentForUrl && dataQuality.critical && !gscValidationError && (
              <div data-testid="dq-banner" className="rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-sm font-semibold text-red-700">{dataQuality.headline} <span className="font-normal text-xs">Detaljer under «Se analysegrundlaget».</span></div>
            )}
            {contentForUrl && (() => {
              const man = gscSource === 'manual' ? buildPerformance(gscPages, gscPagesMeta?.periodInfo, form.url, gscValidationError || undefined) : null
              const asKpi = (x: { clicks: number; impressions: number } | null | undefined): Kpi | null => (x ? { clicks: x.clicks, impressions: x.impressions, ctr: x.impressions > 0 ? x.clicks / x.impressions : null, position: null } : null)
              const api = gscSource === 'api' ? gscApi : null
              const noData = !!api && !api.totals.cur
              const settingsChanged = !!api && (api.mode !== gscSettings.mode || api.device !== gscSettings.device || (api.country || '') !== (gscSettings.country || '') || (api.mode === 'custom' && (api.periods.current.start !== gscSettings.customStart || api.periods.current.end !== gscSettings.customEnd)))
              return <GscOverview
                source={gscSource} apiAvailable={!!gscApiStatus?.enabled} loading={gscApiBusy}
                cur={api ? api.totals.cur : man?.status === 'valideringsfejl' ? null : asKpi(man?.totals.cur)}
                prev={api ? api.totals.prev : man?.status === 'valideringsfejl' ? null : asKpi(man?.totals.prev)}
                periodText={api ? `${api.periods.current.start} – ${api.periods.current.end} mod ${api.periods.previous.start} – ${api.periods.previous.end}` : man?.currentLabel ? `${man.currentLabel}${man.previousLabel ? ' mod ' + man.previousLabel : ''}` : ''}
                filtersText={api ? filtersLabel(api) : ''} fetchedAt={api?.fetchedAt} cached={api?.cached}
                note={man ? 'Summer af rækkerne i den uploadede fil for denne URL – ikke validerede totaler (anonymiserede søgninger udelades). Filtre og position kendes ikke fra filen.' : api ? api.limitations.slice(0, 1).join(' ') : undefined}
                error={gscApiError} noDataForUrl={noData}
                variantsNote={api && api.variants.length > 0 ? `Der findes data for URL-varianter (${api.variants.length}); de er ikke lagt sammen automatisk.` : undefined}
                validationError={man?.status === 'valideringsfejl' ? (man.error || gscValidationError) : gscValidationError || undefined}
                settingsChanged={settingsChanged}
                onRetry={gscApiStatus?.enabled && form.url.trim() ? () => { void fetchGsc(form.url.trim(), gscSettings) } : undefined}
                onUseApi={gscApiStatus?.enabled ? switchToApi : undefined} />
            })()}
            {!result || !contentForUrl ? (
              <div data-testid="start-hint" className="bg-white rounded-2xl p-10 text-center shadow-sm border border-gray-100">
                <p className="text-gray-500 text-sm">Skriv en URL og tryk &quot;Analysér side&quot;.</p>
                <p className="text-gray-400 text-xs mt-2">Du får en kort konklusion (BEHOLD, RET eller AFKLAR) og højst tre prioriterede ændringer med færdig tekst.</p>
              </div>
            ) : (
              <SuggestPanel form={form} setForm={setForm} result={result} kwStatus={kwStatus} serpMap={serpMap} scraped={scraped} stored={storedForUrl}
                onStore={storeSugg} onPatch={patchSugg} onClear={clearSugg} suggStore={suggStore} gscPages={gscPages} gscPagesMeta={gscPagesMeta}
                ahrefsUrls={ahrefsUrls} gscValidationError={gscValidationError} analyzeUrl={analyzeOther}
                apiTotals={gscSource === 'api' && gscApi ? { cur: gscApi.totals.cur, prev: gscApi.totals.prev, days: gscApi.periods.current.days } : null} gscSource={gscSource}
                resultFresh={resultFresh} pendingGen={pendingGen} onGenStarted={() => setPendingGen(false)} onApproved={onApproved} dataFlags={dataFlags}
                history={<>
                <p className="text-xs font-bold tracking-widest uppercase text-gray-400 -mb-2">A. Redaktionel sammenligning (ikke dokumentation for SEO-effekt)</p>
                  <CompareTab onSerp={kw => runSerp(kw, false)} serpBusy={serpLoading === normKw(form.targetKeyword.trim())} serpErr={serpError[normKw(form.targetKeyword.trim())] || ''} target={form.targetKeyword.trim()} semantic={form.semanticKeywords.split(',').map(x => x.trim()).filter(Boolean)} pageUrl={form.url} scraped={scraped} cmp={cmp} setCmp={setCmp} analyze={analyzeVersion} />
                <FollowUp url={form.url} original={{ title: scraped.pageTitle, meta: scraped.metaDescription, h1: scraped.h1, body: scraped.bodyContent }} approved={{ title: cmp.title, meta: cmp.meta, h1: cmp.h1, body: cmp.body }} changed={cmp.title !== scraped.pageTitle || cmp.meta !== scraped.metaDescription || cmp.h1 !== scraped.h1 || cmp.body !== scraped.bodyContent} primaryKeyword={form.targetKeyword.trim()} secondaryKeywords={form.semanticKeywords.split(',').map(x => x.trim()).filter(Boolean)} pageType={form.pageType} analysisMode={form.analysisMode} gscPages={gscPages} gscMeta={gscPagesMeta} gscError={gscValidationError} />
                </>}
                grounds={<>
                <div className="text-xs text-gray-500 bg-white rounded-xl border border-gray-100 px-4 py-2">Analysetilstand: <b>{result.analysisMode === 'ny' ? 'Ny side – SEO-planlægning' : 'Eksisterende side – optimering'}</b>{result.analysisMode === 'ny' ? ' · GSC bruges kun som inspiration.' : ''}</div>
                <DataQualityPanel dq={dataQuality} />
                {inTab('konkurrent') && competitorAnalysis.length > 0 && (<>
                <details className="bg-white rounded-2xl border border-gray-100 shadow-sm px-6 py-3"><summary className="cursor-pointer text-xs font-bold tracking-widest uppercase text-gray-400">Konkurrenter (foldet sammen)</summary><div className="mt-3 space-y-4">
                {/* Competitor comparison */}
                {competitorAnalysis.length > 0 && (
                  <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 animate-fade-up-1">
                    <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-4">
                      Konkurrent-Sammenligning (Benchmarks)
                    </p>
                    
                    {/* Benchmark Table */}
                    <div className="overflow-x-auto -mx-2 mb-6">
                      <table className="w-full text-sm min-w-[600px]">
                        <thead>
                          <tr className="border-b-2 border-gray-200">
                            <th className="text-left text-xs font-bold tracking-widest uppercase text-gray-400 pb-3 px-3">Metrik</th>
                            <th className="text-center text-xs font-bold tracking-widest uppercase text-blue-600 pb-3 px-3">Din Side</th>
                            {competitorAnalysis.map((comp, i) => (
                              <th key={i} className="text-center text-xs font-bold tracking-widest uppercase text-gray-600 pb-3 px-3">
                                Konkurrent {i + 1}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          <tr className="border-b border-gray-100">
                            <td className="py-3 px-3 text-gray-600 font-medium">Ordantal</td>
                            <td className="py-3 px-3 text-center">
                              <span className={`font-bold ${(result?.wordCount || 0) >= Math.max(...competitorAnalysis.map(c => c.result.wordCount)) ? 'text-emerald-600' : 'text-amber-600'}`}>
                                {result?.wordCount || 0}
                              </span>
                            </td>
                            {competitorAnalysis.map((comp, i) => (
                              <td key={i} className="py-3 px-3 text-center text-gray-700 font-semibold">
                                {comp.result.wordCount}
                              </td>
                            ))}
                          </tr>
                          <tr className="border-b border-gray-100">
                            <td className="py-3 px-3 text-gray-600 font-medium">Keywords Dækket</td>
                            <td className="py-3 px-3 text-center">
                              <span className="font-bold text-emerald-600">{result?.keywordsFound || 0}/{(result?.keywordsFound || 0) + (result?.keywordsMissing || 0)}</span>
                            </td>
                            {competitorAnalysis.map((comp, i) => (
                              <td key={i} className="py-3 px-3 text-center text-gray-700 font-semibold">
                                {comp.result.keywordsFound}/{comp.result.keywordsFound + comp.result.keywordsMissing}
                              </td>
                            ))}
                          </tr>
                          <tr className="border-b border-gray-100">
                            <td className="py-3 px-3 text-gray-600 font-medium">Readability</td>
                            <td className="py-3 px-3 text-center font-bold text-gray-800">{result?.readabilityScore || 'Medium'}</td>
                            {competitorAnalysis.map((comp, i) => (
                              <td key={i} className="py-3 px-3 text-center text-gray-700 font-semibold">
                                {comp.result.readabilityScore}
                              </td>
                            ))}
                          </tr>
                          <tr className="border-b border-gray-100">
                            <td className="py-3 px-3 text-gray-600 font-medium">Structured Data</td>
                            <td className="py-3 px-3 text-center">
                              {result && result.recommendations.find(r => r.id === 'structured-data')?.status === 'ok' ? (
                                <span className="text-emerald-600 font-bold">✓</span>
                              ) : (
                                <span className="text-red-500 font-bold">✗</span>
                              )}
                            </td>
                            {competitorAnalysis.map((comp, i) => (
                              <td key={i} className="py-3 px-3 text-center">
                                {comp.result.recommendations.find(r => r.id === 'structured-data')?.status === 'ok' ? (
                                  <span className="text-emerald-600 font-bold">✓</span>
                                ) : (
                                  <span className="text-red-500 font-bold">✗</span>
                                )}
                              </td>
                            ))}
                          </tr>
                          <tr>
                            <td className="py-3 px-3 text-gray-600 font-medium">SEO Score</td>
                            <td className="py-3 px-3 text-center">
                              <span className={`text-2xl font-bold ${pct >= Math.max(...competitorAnalysis.map(c => c.result.percentage)) ? 'text-emerald-600' : 'text-amber-600'}`}>
                                {pct}%
                              </span>
                            </td>
                            {competitorAnalysis.map((comp, i) => (
                              <td key={i} className="py-3 px-3 text-center text-gray-700 text-2xl font-bold">
                                {comp.result.percentage}%
                              </td>
                            ))}
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    
                    {/* Insights */}
                    <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg text-sm">
                      <div className="font-semibold text-blue-900 mb-2">📊 Nøgleindsigter:</div>
                      <ul className="text-blue-800 space-y-1.5 ml-4 list-disc">
                        {(() => {
                          const maxCompWordCount = Math.max(...competitorAnalysis.map(c => c.result.wordCount))
                          const maxCompKeywords = Math.max(...competitorAnalysis.map(c => c.result.keywordsFound))
                          const maxCompScore = Math.max(...competitorAnalysis.map(c => c.result.percentage))
                          
                          return (
                            <>
                              {maxCompWordCount > (result?.wordCount || 0) && (
                                <li>Top konkurrent har <strong>{maxCompWordCount - (result?.wordCount || 0)} flere ord</strong> – overvej at uddybe indholdet</li>
                              )}
                              {(result?.wordCount || 0) > maxCompWordCount && (
                                <li className="text-emerald-700"><strong>✓ Du har dybere indhold</strong> end alle konkurrenter med {(result?.wordCount || 0) - maxCompWordCount} flere ord</li>
                              )}
                              {(result?.keywordsFound || 0) > maxCompKeywords && (
                                <li className="text-emerald-700"><strong>✓ Bedre keyword-dækning</strong> – du dækker {(result?.keywordsFound || 0) - maxCompKeywords} flere keywords end top konkurrent</li>
                              )}
                              {maxCompKeywords > (result?.keywordsFound || 0) && (
                                <li>Top konkurrent dækker <strong>{maxCompKeywords - (result?.keywordsFound || 0)} flere keywords</strong></li>
                              )}
                              {pct > maxCompScore ? (
                                <li className="text-emerald-700"><strong>✓ Du ligger foran!</strong> Din side scorer {pct - maxCompScore} point højere end den bedste konkurrent</li>
                              ) : pct < maxCompScore && (
                                <li>Top konkurrent scorer <strong>{maxCompScore - pct} point højere</strong> samlet</li>
                              )}
                            </>
                          )
                        })()}
                      </ul>
                    </div>
                  </div>
                )}

                </div></details>
                </>)}
                {inTab('anbefalinger') && (<>
                {/* Recommendations */}
                <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 animate-fade-up-1">
                  <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-4">SEO Recommendations</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {result.recommendations.map(rec => (
                      <div key={rec.id}>
                        <button
                          onClick={() => setOpenRec(openRec === rec.id ? null : rec.id)}
                          className="w-full text-left flex items-center justify-between p-4 rounded-xl bg-gray-50 hover:bg-gray-100 transition border border-transparent hover:border-gray-200"
                        >
                          <div>
                            <div className="text-xs font-bold tracking-wide uppercase text-gray-400 mb-1.5">{rec.label}</div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${rec.verdict === 'behold' ? 'bg-emerald-100 text-emerald-700' : rec.verdict === 'optimer' ? 'bg-blue-100 text-blue-700' : rec.verdict === 'ikke-verificeret' ? 'bg-gray-100 text-gray-600' : 'bg-amber-100 text-amber-700'}`}>
                                {rec.verdict === 'behold' ? 'BEHOLD' : rec.verdict === 'optimer' ? 'OPTIMÉR' : rec.verdict === 'ikke-verificeret' ? 'IKKE VERIFICERET' : 'MANUEL VURDERING'}
                              </span>
                              {/^(Aktiv|Manuelt oplyst|Verificeret)/.test(rec.statusLabel) && <span className="text-xs text-gray-500">{rec.statusLabel}</span>}
                              {rec.kind && <span data-testid="rec-kind" className="text-xs text-gray-500">{rec.kind === 'problem' ? 'Dokumenteret problem' : rec.kind === 'redaktionel' ? 'Redaktionel mulighed' : 'Længdeafvigelse'}</span>}
                            </div>
                          </div>
                          <span className="text-gray-300 text-lg font-light ml-2 flex-shrink-0">›</span>
                        </button>
                        {openRec === rec.id && (
                          <div className="mt-1 p-4 bg-white border border-gray-100 rounded-xl text-sm text-gray-600 leading-relaxed"
                            dangerouslySetInnerHTML={{ __html: rec.detail.replace(/\n/g, '<br/>') }} />
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                </>)}
                {inTab('keywords') && (<>
                <div className={`rounded-2xl p-6 shadow-sm border ${result.focus.conclusion === 'godkendt' ? 'bg-emerald-50 border-emerald-200' : result.focus.conclusion === 'afventer' ? 'bg-gray-50 border-gray-200' : 'bg-blue-50 border-blue-200'}`}>
                  <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-1">Søgeordsfokus</p>
                  <h3 className="text-base font-bold text-gray-800">{result.focus.headline}</h3>
                  {result.focus.conclusion === 'primaer' && !result.focus.comparable && <p className="text-xs font-semibold text-amber-700 mt-1">Ikke verificeret: øvrige kandidater kan endnu ikke sammenlignes på et tilstrækkeligt grundlag.</p>}
                  <p className="text-xs text-gray-600 mt-1">{result.focus.reason}</p>
                  <div className="overflow-x-auto -mx-2 mt-4">
                    <table className="w-full text-sm min-w-[720px]">
                      <thead>
                        <tr className="border-b border-gray-200">
                          {['Kandidat', 'Volumen', 'KD', 'SERP', 'B2B-vurdering', 'Status', 'Begrundelse'].map(h => (
                            <th key={h} className="text-left text-xs font-bold tracking-widest uppercase text-gray-400 pb-2 px-3">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {result.focus.candidates.map((c, idx) => {
                          const key = normKw(c.keyword)
                          const stLabel: Record<KwStatus, string> = { afventer: 'AFVENTER', kandidat: 'KANDIDAT', godkendt: 'GODKENDT', fravalgt: 'FRAVALGT' }
                          const stCls: Record<KwStatus, string> = { afventer: 'bg-gray-100 text-gray-600', kandidat: 'bg-blue-100 text-blue-700', godkendt: 'bg-emerald-100 text-emerald-700', fravalgt: 'bg-red-100 text-red-600' }
                          return (
                          <tr key={idx} className="border-b border-gray-100 align-top">
                            <td className="py-2 px-3 font-medium text-gray-800">{c.keyword}<div className="text-xs text-gray-400">{c.onPage ? '✓ på siden' : 'ikke på siden'}</div></td>
                            <td className="py-2 px-3 tabular-nums text-gray-600">{c.volume ?? '–'}</td>
                            <td className="py-2 px-3 tabular-nums text-gray-600">{c.kd ?? '–'}</td>
                            <td className="py-2 px-3 text-xs">
                              {c.serpState === 'tom' ? (<span className="text-amber-600 font-semibold">Ahrefs gav ingen SERP-resultater{(c.volume ?? 0) > 0 ? <span className="block font-normal text-gray-400">Ahrefs viser dog volumen {c.volume} – tomt SERP skyldes ikke nul søgevolumen</span> : null}</span>)
                                : c.serp ? (<>
                                <span className={`font-semibold ${c.serp.verdict === 'primaer' ? 'text-emerald-600' : c.serp.verdict === 'sekundaer' ? 'text-blue-600' : c.serp.verdict === 'fravaelg' ? 'text-red-500' : 'text-amber-600'}`}>
                                  {c.serp.verdict === 'primaer' ? 'Passer (primær)' : c.serp.verdict === 'sekundaer' ? 'Delvist (sekundær)' : c.serp.verdict === 'fravaelg' ? 'Andre sidetyper dominerer' : 'Usikker'}
                                </span>
                                <div className="text-gray-400">{c.serp.summary}</div>
                              </>) : <span className="text-gray-400">Ikke analyseret</span>}
                              <button disabled={serpLoading === key} onClick={() => runSerp(c.keyword, !!serpMap[key])} className="mt-1 block text-blue-600 hover:underline disabled:text-gray-300">
                                {serpLoading === key ? 'Henter…' : serpMap[key] ? 'Opdatér SERP' : 'Analysér SERP'}
                              </button>
                              {serpError[key] && <div className="text-red-500 mt-1 max-w-[220px]">{serpError[key]}</div>}
                              {!c.serp && c.serpState !== 'ikke-analyseret' && c.serpState !== 'tom' && !serpError[key] && <div className="text-red-500 mt-1">{c.serpState === 'utilgaengelig' ? 'SERP-data utilgængelige' : 'SERP-kald fejlede'}</div>}
                            </td>
                            <td className="py-2 px-3 text-xs min-w-[220px]">
                              <span className={`font-bold px-2 py-0.5 rounded-full ${c.b2b.overall === 'MATCH' ? 'bg-emerald-100 text-emerald-700' : c.b2b.overall === 'DELVIST MATCH' ? 'bg-amber-100 text-amber-700' : c.b2b.overall === 'IKKE MATCH' ? 'bg-red-100 text-red-600' : 'bg-gray-100 text-gray-600'}`}>{c.b2b.overall}</span>
                              <div className={`mt-1 ${c.b2b.basis === 'estimat' ? 'text-gray-400' : 'text-gray-500'}`}>{c.b2b.basisLabel}</div>
                              <div className="text-gray-400">{c.b2b.summary}</div>
                              <details className="mt-1">
                                <summary className="cursor-pointer text-blue-600">Vis kriterier</summary>
                                <ul className="mt-1 space-y-1">
                                  {c.b2b.criteria.map(cr => (
                                    <li key={cr.key}><b className={cr.verdict === 'match' ? 'text-emerald-600' : cr.verdict === 'delvist' ? 'text-amber-600' : cr.verdict === 'ikke' ? 'text-red-500' : 'text-gray-400'}>{cr.label}: {cr.verdict === 'match' ? 'MATCH' : cr.verdict === 'delvist' ? 'DELVIST' : cr.verdict === 'ikke' ? 'IKKE MATCH' : cr.verdict === 'ikke-verificeret' ? 'IKKE VERIFICERET' : 'IKKE VURDERET'}</b><div className="text-gray-500">{cr.note}</div></li>
                                  ))}
                                </ul>
                              </details>
                              <div className="flex flex-wrap gap-2 mt-1">
                                <span className="text-gray-400">Ret vurdering:</span>
                                <button onClick={() => setB2bOverride(prev => ({ ...prev, [key]: 'match' }))} className="text-emerald-600 hover:underline">Match</button>
                                <button onClick={() => setB2bOverride(prev => ({ ...prev, [key]: 'delvist' }))} className="text-amber-600 hover:underline">Delvist</button>
                                <button onClick={() => setB2bOverride(prev => ({ ...prev, [key]: 'ikke' }))} className="text-red-500 hover:underline">Ikke</button>
                                <button onClick={() => setSortimentOk(prev => { const n = { ...prev }; if (n[key]) delete n[key]; else n[key] = true; return n })} className="text-gray-600 hover:underline">{sortimentOk[key] ? 'Fjern sortimentsbekræftelse' : 'Bekræft sortiment'}</button>
                                {c.b2b.overridden && <button onClick={() => setB2bOverride(prev => { const n = { ...prev }; delete n[key]; return n })} className="text-gray-400 hover:underline">Nulstil</button>}
                              </div>
                              <div className="text-gray-400 mt-1">Tekstligt overlap: {c.context === 'sortiment' ? 'ja (indikation)' : c.context === 'afgrænset' ? 'med afgrænsning' : c.context === 'ikke-nævnt' ? 'nej' : 'ingen kontekst'} – afgør aldrig match alene</div>
                            </td>
                            <td className="py-2 px-3 text-xs">
                              <span className={`font-bold px-2 py-0.5 rounded-full ${stCls[c.status]}`}>{stLabel[c.status]}</span>
                              <div className={`mt-1 font-semibold ${c.role === 'primaer' ? 'text-emerald-700' : c.role === 'sekundaer' ? 'text-blue-600' : c.role === 'fravaelg' ? 'text-red-500' : c.role === 'anden-side' ? 'text-purple-600' : 'text-gray-400'}`}>
                                Anbefaling: {c.role === 'primaer' ? (c.provisional ? 'Foreløbig primær kandidat' : 'Primær kandidat') : c.role === 'sekundaer' ? 'Sekundær' : c.role === 'fravaelg' ? 'Fravælg' : c.role === 'anden-side' ? 'Anden eksisterende URL kan være bedre' : 'Afventer grundlag'}
                              </div>
                              <div className="flex flex-wrap gap-2 mt-1">
                                <button onClick={() => setKwStatus(prev => ({ ...prev, [key]: 'kandidat' }))} className="text-blue-600 hover:underline">Kandidat</button>
                                <button onClick={() => setKwStatus(prev => ({ ...prev, [key]: 'godkendt' }))} className="text-emerald-600 hover:underline">Godkend</button>
                                <button onClick={() => setKwStatus(prev => ({ ...prev, [key]: 'fravalgt' }))} className="text-red-500 hover:underline">Fravælg</button>
                                {c.status !== 'afventer' && <button onClick={() => setKwStatus(prev => { const n = { ...prev }; delete n[key]; return n })} className="text-gray-400 hover:underline">Nulstil</button>}
                                {key !== normKw(form.targetKeyword) && <button onClick={() => setForm(prev => ({ ...prev, targetKeyword: c.keyword }))} className="text-gray-500 hover:underline">Analysér som søgeord</button>}
                              </div>
                              <input data-testid="kw-note" value={kwNote[key] ?? ''} onChange={e => setKwNote(prev => ({ ...prev, [key]: e.target.value.slice(0, 200) }))} placeholder="Kort begrundelse for din beslutning" className="mt-1 w-full border border-gray-200 rounded px-2 py-1 text-xs" />
                            </td>
                            <td className="py-2 px-3 text-xs text-gray-500 max-w-[260px]">{c.rationale}</td>
                          </tr>
                        )})}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-xs text-gray-400 mt-3">Status ændres aldrig automatisk – kun du godkender. Kun GODKENDTE søgeord aktiverer søgeordskontroller. Øvrige reducerer ikke on-page-scoren. Tekstligt overlap afgør aldrig forretningsmatch alene. Volumen i Ahrefs er ikke hele sandheden.</p>
                </div>
                {result.performance.status !== 'ingen' && <PerformancePanel perf={result.performance} />}
                {result.overlap.available && <OverlapPanel overlap={result.overlap} gscDataNote={gscDataNote} />}
                {Object.keys(result.serpAnalyses).length > 0 && (
                <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
                  <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-3">SERP-analyse (Ahrefs SERP Overview, Danmark)</p>
                  <p className="text-xs text-gray-400 mb-3">Viser kun denne analyses søgeord. Målinger gemmes i 24 timer i denne browser for at spare Ahrefs-enheder. <button onClick={() => { if (confirm('Slet alle gemte SERP-målinger i denne browser?')) { setSerpMap({}); try { localStorage.removeItem('serpCache') } catch { /* ignorer */ } } }} className="text-blue-600 hover:underline">Ryd gemte SERP-målinger</button></p>
                  {Object.entries(result.serpAnalyses).map(([k, a]) => (
                    <details key={k} className="mb-3 border-b border-gray-100 pb-3">
                      <summary className="cursor-pointer text-sm font-semibold text-gray-800">«{a.keyword}» – {a.organicCount} organiske resultater · {a.uncertain ? 'usikker klassifikation' : 'klassifikation'}: {SERP_VERDICT_LABEL[a.verdict]}</summary>
                      <p className="text-xs text-gray-400 mt-1">Kilde: Ahrefs · marked: Danmark (DK) · {a.organicCount} organiske resultater · hentet {new Date(a.fetchedAt).toLocaleString('da-DK')} · SERP-dato {a.dataDate ? a.dataDate.slice(0, 10) : 'ukendt'}{a.organicCount < 10 ? ' · begrænsning: færre end 10 organiske resultater i data' : ''}{a.uncertain ? ' · begrænsning: usikker klassifikation (få resultater eller sidetype gættet)' : ''}. SERP-features er ikke tilgængelige i data.</p>
                      <div className="text-xs mt-2 grid md:grid-cols-2 gap-x-4 gap-y-1" data-testid="serp-layers">
                        <div><b className="text-gray-500">1 · Observeret SERP:</b> {Object.entries(a.shares).filter(([, v]) => (v ?? 0) > 0).sort((x, y) => (y[1] ?? 0) - (x[1] ?? 0)).map(([kk, v]) => `${Math.round((v ?? 0) * a.organicCount)} × ${KIND_LABEL[kk as keyof typeof KIND_LABEL].toLowerCase()}`).join(', ') || 'ingen resultater'}</div>
                        <div><b className="text-gray-500">2 · Automatisk klassifikation:</b> {a.probableIntent} – {SERP_VERDICT_LABEL[a.verdict]}</div>
                        <div><b className="text-gray-500">3 · Faglig vurdering:</b> {a.softIntent ? 'informativ eller blandet intention – ingen automatisk konklusion om fravalg' : 'kommerciel/transaktionel intention er sandsynlig – vurdér sortiment og B2B-relevans'}</div>
                        <div><b className="text-gray-500">4 · Manuel beslutning:</b> {kwStatus[k] ? `${kwStatus[k]}${kwNote[k] ? ' – «' + kwNote[k] + '»' : ' (ingen begrundelse noteret)'}` : 'ingen beslutning truffet'}</div>
                      </div>
                      <p className="text-xs text-gray-500 mt-1">Dominerende sidetype: {KIND_LABEL[a.dominant]} · {a.probableIntent}{a.compatibleShare !== null ? ` · ${Math.round(a.compatibleShare * 100)} % samme type som din side` : ''}</p>
                      <ul className="text-xs text-gray-600 mt-2 list-disc ml-4 space-y-0.5">{a.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
                      {a.results.length > 0 && (
                        <div className="overflow-x-auto mt-2">
                          <table className="w-full text-xs min-w-[520px]">
                            <thead><tr className="text-left text-gray-400"><th className="pr-2">#</th><th className="pr-2">Titel / URL</th><th className="pr-2">Sidetype</th><th>Dato</th></tr></thead>
                            <tbody>
                              {a.results.map((r, i) => (
                                <tr key={i} className="border-t border-gray-50 align-top">
                                  <td className="pr-2 py-1 tabular-nums">{r.position}</td>
                                  <td className="pr-2 py-1"><div className="text-gray-800">{r.title || '–'}{r.b2c && <span className="ml-2 text-amber-600 font-semibold">forbrugersignal</span>}</div><div className="text-gray-400 break-all">{r.url}</div></td>
                                  <td className="pr-2 py-1">{KIND_LABEL[r.kind]}<div className="text-gray-400">{r.basis === 'ahrefs' ? 'Ahrefs' : 'gættet fra titel/URL'}</div></td>
                                  <td className="py-1">{r.updateDate ? r.updateDate.slice(0, 10) : '–'}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </details>
                  ))}
                  <p className="text-xs text-gray-400">Sidetyperne er Ahrefs&apos; forudsigelser og en vurdering – ikke bevis. SERP-analysen ændrer aldrig dit SEO-fokus automatisk.</p>
                </div>
                )}
                </>)}
                {inTab('keywords') && (<>
                {/* Keyword pills + table */}
                <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 animate-fade-up-2">
                  <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-4">Brug disse keywords mere</p>
                  <div className="flex flex-wrap gap-2 mb-6">
                    {result.keywords.map(k => (
                      <span key={k.keyword}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-transform hover:scale-105 ${
                          k.status === 'God'
                            ? 'bg-emerald-50 text-emerald-700'
                            : k.status === 'Optimer'
                            ? 'bg-amber-50 text-amber-700 border border-amber-200'
                            : 'bg-red-50 text-red-600 border border-red-200'
                        }`}>
                        {k.keyword}
                        {k.status === 'God' && <span className="text-emerald-500">✓</span>}
                        {k.currentCount > 0 && k.status !== 'God' && (
                          <span className="bg-black/10 rounded-full px-1.5">{k.currentCount}×</span>
                        )}
                      </span>
                    ))}
                  </div>

                  <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-3">Keyword Frekvens Tabel</p>
                  <div className="overflow-x-auto -mx-2">
                    <table className="w-full text-sm min-w-[480px]">
                      <thead>
                        <tr className="border-b border-gray-100">
                          {['Keyword', 'Status', 'Vurdering', 'Nuværende'].map(h => (
                            <th key={h} className="text-left text-xs font-bold tracking-widest uppercase text-gray-400 pb-3 px-3">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {result.keywords.map(k => (
                          <tr key={k.keyword} className="border-b border-gray-50 hover:bg-gray-50 transition">
                            <td className="py-3 px-3 font-medium text-gray-800">{k.keyword}</td>
                            <td className="py-3 px-3"><KwStatusTag status={k.status} /></td>
                            <td className="py-3 px-3 text-gray-400 tabular-nums text-xs">{k.note}</td>
                            <td className="py-3 px-3 text-gray-400 tabular-nums text-xs font-semibold">{k.currentCount}×</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>


                </>)}
                {inTab('keywords') && (<>
                {/* Ahrefs keyword-oversigt (volumen, KD, intent) */}
                {kwOverview.length > 0 && (
                  <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 animate-fade-up-3">
                    <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-4">Ahrefs keyword-data · volumen, sværhedsgrad og intent</p>
                    <div className="overflow-x-auto -mx-2">
                      <table className="w-full text-sm min-w-[560px]">
                        <thead>
                          <tr className="border-b border-gray-100">
                            {['Keyword', 'Volumen', 'KD', 'Trafikpotentiale', 'Intent (Ahrefs)', 'Samme emne som'].map(h => (
                              <th key={h} className="text-left text-xs font-bold tracking-widest uppercase text-gray-400 pb-3 px-3">{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {kwOverview.map((k, i) => {
                            const onPage = containsKeyword([form.pageTitle, form.metaDescription, form.h1, toPlainText(form.bodyContent)].join(' '), k.keyword)
                            return (
                              <tr key={i} className="border-b border-gray-50">
                                <td className="py-3 px-3 font-medium text-gray-800">{k.keyword} <span className={`ml-1 text-xs font-semibold ${onPage ? 'text-emerald-600' : 'text-red-500'}`}>{onPage ? '✓ på siden' : '✗ mangler'}</span></td>
                                <td className="py-3 px-3 text-gray-600 tabular-nums">{k.volume.toLocaleString()}</td>
                                <td className="py-3 px-3 text-gray-600 tabular-nums">{k.difficulty ?? '–'}</td>
                                <td className="py-3 px-3 text-gray-600 tabular-nums">{k.trafficPotential ?? '–'}</td>
                                <td className="py-3 px-3 text-gray-600 text-xs">{k.intents || '–'}</td>
                                <td className="py-3 px-3 text-gray-500 text-xs">{k.parentTopic || '–'}</td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                    <p className="text-xs text-gray-400 mt-3">Intent fra Ahrefs er vejledende – vurdér selv i feltet "Søgeintention / B2B-match", om SERP'en passer til jeres målgruppe.</p>
                  </div>
                )}

                </>)}
                {inTab('gsc') && gscData.length > 0 && result.analysisMode === 'ny' && (
                  <div className="text-xs bg-amber-50 border border-amber-100 rounded-xl px-4 py-2 text-amber-700">Ny side: GSC-data bruges kun som søgeordsinspiration på domæneniveau – ikke som dokumentation for sidens performance.</div>
                )}
                {inTab('gsc') && gscData.length > 0 && (<>
                <details className="bg-white rounded-2xl border border-gray-100 shadow-sm px-6 py-3"><summary className="cursor-pointer text-xs font-bold tracking-widest uppercase text-gray-400">GSC-detaljer (foldet sammen)</summary><div className="mt-3 space-y-4">
                {/* GSC Data comparison */}
                {gscData.length > 0 && (
                  <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 animate-fade-up-3">
                    <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-4">Google Search Console Data</p>
                    <div className="overflow-x-auto -mx-2">
                      <table className="w-full text-sm min-w-[480px]">
                        <thead>
                          <tr className="border-b border-gray-100">
                            {['Keyword', 'Clicks', 'Impressions', 'Position', 'På siden?'].map(h => (
                              <th key={h} className="text-left text-xs font-bold tracking-widest uppercase text-gray-400 pb-3 px-3">{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {gscData.slice(0, 10).map((row, i) => {
                            const text = [form.pageTitle, form.metaDescription, form.h1, toPlainText(form.bodyContent)].join(' ')
                            const onPage = containsKeyword(text, row.keyword)
                            return (
                              <tr key={i} className="border-b border-gray-50 hover:bg-gray-50 transition">
                                <td className="py-3 px-3 font-medium text-gray-800">{row.keyword}</td>
                                <td className="py-3 px-3 text-gray-600 tabular-nums">{row.clicks.toLocaleString()}</td>
                                <td className="py-3 px-3 text-gray-600 tabular-nums">{row.impressions.toLocaleString()}</td>
                                <td className="py-3 px-3 text-gray-600 tabular-nums">{row.position.toFixed(1)}</td>
                                <td className="py-3 px-3">
                                  {onPage ? (
                                    <span className="text-emerald-600 text-xs font-semibold">✓ Ja</span>
                                  ) : (
                                    <span className="text-red-500 text-xs font-semibold">✗ Nej</span>
                                  )}
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                    {gscData.length > 10 && (
                      <p className="text-xs text-gray-400 mt-3">Viser top 10 af {gscData.length} keywords fra GSC</p>
                    )}
                  </div>
                )}

                </div></details>
                </>)}
                {inTab('gsc') && gscData.length > 0 && (<>
                <details className="bg-white rounded-2xl border border-gray-100 shadow-sm px-6 py-3"><summary className="cursor-pointer text-xs font-bold tracking-widest uppercase text-gray-400">GSC-detaljer (foldet sammen)</summary><div className="mt-3 space-y-4">
                {/* GSC Keyword Gap Analysis - Low-Hanging Fruit */}
                {gscData.length > 0 && (
                  <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 animate-fade-up-3">
                    <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-2">
                      GSC Keyword Gap Analysis
                    </p>
                    <p className="text-sm text-gray-600 mb-4">Quick wins baseret på dine faktiske Google data</p>
                    
                    {/* Low-hanging fruit - keywords not on page but getting impressions */}
                    {(() => {
                      const text = [form.pageTitle, form.metaDescription, form.h1, toPlainText(form.bodyContent)].join(' ')
                      const missingHighImpression = gscData
                        .filter(row => !containsKeyword(text, row.keyword) && row.impressions >= 10)
                        .sort((a, b) => b.impressions - a.impressions)
                        .slice(0, 5)
                      
                      const lowPosition = gscData
                        .filter(row => row.position >= 4 && row.position <= 15 && row.impressions >= 10)
                        .sort((a, b) => b.impressions - a.impressions)
                        .slice(0, 5)
                      
                      const highImpressionLowCtr = gscData
                        .filter(row => {
                          const ctr = row.impressions > 0 ? (row.clicks / row.impressions) * 100 : 0
                          return row.impressions >= 50 && ctr < 5
                        })
                        .sort((a, b) => b.impressions - a.impressions)
                        .slice(0, 5)
                      
                      return (
                        <div className="space-y-4">
                          {/* Missing keywords with impressions */}
                          {missingHighImpression.length > 0 && (
                            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
                              <div className="flex items-center gap-2 mb-3">
                                <span className="text-xl">🎯</span>
                                <div>
                                  <h4 className="text-sm font-bold text-amber-900">Mulige emner (vurdér relevans)</h4>
                                  <p className="text-xs text-amber-700">Mindst 10 visninger og ikke på siden – tilføj kun, hvis det passer til sortiment og målgruppe</p>
                                </div>
                              </div>
                              <div className="space-y-2">
                                {missingHighImpression.map((row, i) => (
                                  <div key={i} className="flex items-center justify-between p-2 bg-white rounded-lg border border-amber-100">
                                    <div className="flex-1">
                                      <span className="font-semibold text-gray-800 text-sm">{row.keyword}</span>
                                      <div className="text-xs text-gray-500 mt-0.5">
                                        {row.impressions.toLocaleString()} impressions · {row.clicks.toLocaleString()} clicks · Pos {row.position.toFixed(1)}
                                      </div>
                                    </div>
                                    <span className="px-2 py-1 bg-amber-100 text-amber-800 text-xs font-semibold rounded">Vurdér</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                          
                          {/* Position 4-15 opportunities */}
                          {lowPosition.length > 0 && (
                            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
                              <div className="flex items-center gap-2 mb-3">
                                <span className="text-xl">📈</span>
                                <div>
                                  <h4 className="text-sm font-bold text-blue-900">Tæt på Top 3</h4>
                                  <p className="text-xs text-blue-700">Placering tæt på top 3 – observation, ikke en prognose</p>
                                </div>
                              </div>
                              <div className="space-y-2">
                                {lowPosition.map((row, i) => {
                                  return (
                                    <div key={i} className="flex items-center justify-between p-2 bg-white rounded-lg border border-blue-100">
                                      <div className="flex-1">
                                        <span className="font-semibold text-gray-800 text-sm">{row.keyword}</span>
                                        <div className="text-xs text-gray-500 mt-0.5">
                                          Position #{row.position.toFixed(1)} · {row.impressions.toLocaleString()} impressions
                                        </div>
                                      </div>

                                    </div>
                                  )
                                })}
                              </div>
                            </div>
                          )}
                          
                          {/* High impressions, low CTR */}
                          {highImpressionLowCtr.length > 0 && (
                            <div className="bg-purple-50 border border-purple-200 rounded-xl p-4">
                              <div className="flex items-center gap-2 mb-3">
                                <span className="text-xl">💡</span>
                                <div>
                                  <h4 className="text-sm font-bold text-purple-900">Forbedr Title/Meta</h4>
                                  <p className="text-xs text-purple-700">Høje visninger men lav CTR – optimér beskrivelser</p>
                                </div>
                              </div>
                              <div className="space-y-2">
                                {highImpressionLowCtr.map((row, i) => {
                                  const ctr = row.impressions > 0 ? ((row.clicks / row.impressions) * 100).toFixed(1) : '0'
                                  return (
                                    <div key={i} className="flex items-center justify-between p-2 bg-white rounded-lg border border-purple-100">
                                      <div className="flex-1">
                                        <span className="font-semibold text-gray-800 text-sm">{row.keyword}</span>
                                        <div className="text-xs text-gray-500 mt-0.5">
                                          {row.impressions.toLocaleString()} impressions · CTR {ctr}%
                                        </div>
                                      </div>
                                      <span className="px-2 py-1 bg-purple-100 text-purple-800 text-xs font-semibold rounded">Lav CTR</span>
                                    </div>
                                  )
                                })}
                              </div>
                            </div>
                          )}
                          
                          {missingHighImpression.length === 0 && lowPosition.length === 0 && highImpressionLowCtr.length === 0 && (
                            <div className="text-center py-8 text-gray-400 text-sm">
                              Ingen umiddelbare quick wins fundet i GSC-data. Din side performer stærkt! 🎉
                            </div>
                          )}
                        </div>
                      )
                    })()}
                  </div>
                )}

                </div></details>
                </>)}
                {inTab('overblik') && (<>
                <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
                  <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-1">Sådan er kontrollerne beregnet</p>
                  <p className="text-xs text-gray-500">{result.scoreFormula}</p>
                  <p className="text-xs text-gray-500 mb-4">{result.relevanceFormula}</p>
                  <div className="overflow-x-auto -mx-2">
                    <table className="w-full text-sm min-w-[480px]">
                      <thead>
                        <tr className="border-b border-gray-100">
                          {['Kontrol', 'Bestået', 'Forklaring'].map(h => (
                            <th key={h} className="text-left text-xs font-bold tracking-widest uppercase text-gray-400 pb-2 px-3">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {result.scoreBreakdown.map((r, i) => (
                          <tr key={i} className={`border-b border-gray-50 ${r.excluded ? 'opacity-40' : ''}`}>
                            <td className="py-2 px-3 text-gray-800"><span className="text-[10px] uppercase tracking-wide text-gray-400 mr-2">{r.group === 'on-page' ? 'Formel' : 'Søgeord'}</span>{r.label}</td>
                            <td className={`py-2 px-3 tabular-nums font-semibold ${r.excluded ? 'text-gray-400' : r.earned < r.max && !r.bonus ? 'text-red-500' : 'text-emerald-600'}`}>
                              {r.excluded ? '–' : `${r.earned}${r.max > 0 ? ` / ${r.max}` : ''}`}
                            </td>
                            <td className="py-2 px-3 text-xs text-gray-500">{r.note}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-xs text-gray-400 mt-3">Kontroller, der ikke kan vurderes, er udeladt uden strafpoint. Ikke-verificerede forhold (fx structured data) er ikke fejl.</p>
                  <div className="mt-3 text-xs text-gray-600" data-testid="score-scope">
                    <p><b>Indgår i de formelle kontroller:</b> {result.scoreScope.included.join(' · ')}</p>
                    <p className="mt-1"><b>Indgår ikke:</b> {result.scoreScope.excluded.map(e => `${e.label} (${e.reason})`).join(' · ')}</p>
                  </div>
                  <div className="mt-4" data-testid="diagnostics">
                    <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-1">Diagnostiske observationer (ingen point)</p>
                    <table className="w-full text-xs"><tbody>{result.diagnostics.map((d, i) => (
                      <tr key={i} className="border-t border-gray-50 align-top"><td className="py-1 pr-3 font-medium text-gray-700 whitespace-nowrap">{d.label}</td><td className="pr-3 tabular-nums">{d.value}</td><td className="text-gray-400">{d.note}</td></tr>
                    ))}</tbody></table>
                  </div>
                </div>
                <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
                  <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-1">Analysegrundlag</p>
                  <p className="text-sm font-semibold text-gray-800 mb-3">{result.coverage.done} af {result.coverage.total} forhold undersøgt – ikke en samlet SEO-vurdering</p>
                  <ul className="space-y-1">
                    {result.coverage.items.map((c, i) => (
                      <li key={i} className="text-xs flex gap-2"><span className={c.done ? 'text-emerald-600' : 'text-gray-300'}>{c.done ? '✓' : '○'}</span><span className="text-gray-700">{c.label}</span><span className="text-gray-400">– {c.note}</span></li>
                    ))}
                  </ul>
                  <p className="text-xs text-gray-400 mt-3">{result.relevanceScore === null ? 'Søgeordsdækning er ikke beregnet, fordi intet søgeord er godkendt.' : `Søgeordsdækning (godkendte søgeord): ${result.relevanceScore} %.`} Ukendt er ikke en fejl og giver ikke fuld score.</p>
                </div>
                </>)}
                {inTab('keywords') && (<>
                {/* Keyword Sections */}
                {(() => {
                  const optimizeKeywords = result.keywords.filter(k => k.status === 'Optimer')
                  const missingKeywords = result.keywords.filter(k => k.status === 'Mangler')
                  const customKeywordsArray = form.customKeywords.split(',').map(k => k.trim()).filter(Boolean)
                  
                  return (
                    <>
                      {/* USE THESE KEYWORDS MORE */}
                      {optimizeKeywords.length > 0 && (
                        <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 animate-fade-up-5">
                          <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-4">Use These Keywords More</p>
                          <div className="flex flex-wrap gap-2">
                            {optimizeKeywords.map((kw, i) => (
                              <span key={i} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                                {kw.keyword}
                                <span className="text-amber-500">({kw.currentCount})</span>
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* CONSIDER SEMANTIC RICH KEYWORDS */}
                      {missingKeywords.length > 0 && (
                        <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 animate-fade-up-6">
                          <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-4">Consider Semantic Rich Keywords</p>
                          <div className="flex flex-wrap gap-2">
                            {missingKeywords.map((kw, i) => (
                              <span key={i} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-red-50 text-red-600 border border-red-200">
                                {kw.keyword}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* CUSTOM KEYWORDS */}
                      {customKeywordsArray.length > 0 && (
                        <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 animate-fade-up-7">
                          <p className="text-xs font-bold tracking-widest uppercase text-gray-400 mb-4">Custom Keywords</p>
                          <div className="flex flex-wrap gap-2">
                            {customKeywordsArray.map((kw, i) => {
                              const text = [form.pageTitle, form.metaDescription, form.h1, form.bodyContent].join(' ').toLowerCase()
                              const normalizedKeyword = kw.toLowerCase().trim().replace(/\s+/g, '\\s*')
                              const matches = text.match(new RegExp(normalizedKeyword, 'g'))
                              const count = matches ? matches.length : 0
                              const found = count > 0
                              
                              return (
                                <span key={i} className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold ${
                                  found 
                                    ? 'bg-emerald-50 text-emerald-700' 
                                    : 'bg-red-50 text-red-600 border border-red-200'
                                }`}>
                                  {kw}
                                  {found && <span className="text-emerald-500">✓</span>}
                                </span>
                              )
                            })}
                          </div>
                        </div>
                      )}
                    </>
                  )
                })()}
                </>)}
                </>} />
            )}
            </>)}
          </div>
        </div>
      </div>

      <footer className="bg-white border-t border-gray-100 py-3 text-center text-xs text-gray-400">
        SEO Dashboard · Hounisen · {new Date().getFullYear()} · <a href="/privacy" data-testid="privacy-link" className="underline hover:text-gray-600">Privatlivspolitik</a>
      </footer>
    </div>
  )
}
