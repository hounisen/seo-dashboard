'use client'
// Kompakt GSC-overblik direkte under URL og søgeordsfokus: fire KPI'er, tydelig datakilde og periode. Ingen grafer, ingen tabeller.
import { Kpi, kpiDeltas, KpiDelta } from '@/lib/gscApi'

const DIR_STYLE: Record<KpiDelta['dir'], string> = { bedre: 'text-emerald-600', 'værre': 'text-red-500', uændret: 'text-gray-400', ukendt: 'text-gray-400' }
const DIR_ICON: Record<KpiDelta['dir'], string> = { bedre: '▲', 'værre': '▼', uændret: '▬', ukendt: '' }

export interface GscOverviewProps {
  source: 'api' | 'manual' | 'none'
  cur: Kpi | null
  prev: Kpi | null
  periodText: string // fx «2026-11-14 – 2026-12-11 mod 2026-10-17 – 2026-11-13»
  filtersText: string // fx «Danmark · Google Web Search · alle enheder»
  fetchedAt?: string
  cached?: boolean
  note?: string // fx «Summer af rækker i den uploadede fil – ikke validerede totaler»
  error?: string // fejl fra API-hentning (dashboardet fortsætter)
  loading?: boolean
  noDataForUrl?: boolean
  variantsNote?: string
  validationError?: string
  settingsChanged?: boolean
  apiAvailable: boolean
  onRetry?: () => void
  onUseApi?: () => void
}

export function GscOverview(p: GscOverviewProps) {
  if (p.loading) return <div data-testid="gsc-overview" className="bg-white rounded-2xl px-5 py-3 shadow-sm border border-gray-100 text-xs text-gray-500">Henter Search Console-data…</div>
  if (p.source === 'none' && !p.error && !p.validationError) return null
  const k = kpiDeltas(p.cur, p.prev)
  const srcLabel = p.source === 'api' ? 'Google Search Console (API)' : p.source === 'manual' ? 'Manuelt uploadet GSC-fil' : 'Ingen GSC-data'
  return (
    <div data-testid="gsc-overview" className="bg-white rounded-2xl px-5 py-4 shadow-sm border border-gray-100">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <p className="text-xs font-bold tracking-widest uppercase text-gray-400">Performance i Google</p>
        <p data-testid="gsc-source" className="text-[11px] text-gray-400">
          Datakilde: <b className="text-gray-500">{srcLabel}</b>{p.periodText ? ` · ${p.periodText}` : ''}{p.filtersText ? ` · ${p.filtersText}` : ''}{p.fetchedAt ? ` · hentet ${new Date(p.fetchedAt).toLocaleString('da-DK', { dateStyle: 'short', timeStyle: 'short' })}${p.cached ? ' (cache)' : ''}` : ''}
        </p>
      </div>
      {p.validationError && <p data-testid="gsc-validation-error" className="text-sm font-semibold text-red-600 mb-2">Datavalideringsfejl: {p.validationError} Performanceberegninger er stoppet.</p>}
      {p.cur && !p.validationError && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          {k.map(x => (
            <div key={x.label} data-testid="gsc-kpi" className="bg-gray-50 rounded-xl px-3 py-2">
              <div className="text-[11px] text-gray-400">{x.label}</div>
              <div className="text-lg font-bold text-gray-800 leading-tight">{x.value}</div>
              <div className={`text-[11px] font-semibold ${DIR_STYLE[x.dir]}`}>{DIR_ICON[x.dir]} {x.change}</div>
            </div>
          ))}
        </div>
      )}
      {p.noDataForUrl && !p.validationError && <p data-testid="gsc-nodata" className="text-sm text-gray-600">Search Console har ingen data for præcis denne URL i perioden.{p.variantsNote ? ' ' + p.variantsNote : ''}</p>}
      {p.note && <p className="text-[11px] text-gray-400 mt-2">{p.note}</p>}
      {p.settingsChanged && <p data-testid="gsc-settings-changed" className="text-[11px] text-amber-600 mt-1">Indstillingerne for periode/filtre er ændret siden hentningen. {p.onRetry && <button onClick={p.onRetry} className="underline font-semibold">Hent igen</button>}</p>}
      {p.error && (
        <p data-testid="gsc-error" className="text-xs text-red-600 mt-2">⚠ GSC-API: {p.error} {p.source !== 'api' && 'Dashboardet fortsætter uden GSC-data – upload en GSC-fil under «Indstillinger og datakilder».'}
          {p.onRetry && <> <button onClick={p.onRetry} className="underline font-semibold">Prøv igen</button></>}
        </p>
      )}
      {p.source === 'manual' && p.apiAvailable && p.onUseApi && <p className="text-[11px] text-gray-400 mt-1">En manuelt uploadet fil bruges i stedet for API'et. <button onClick={p.onUseApi} className="underline font-semibold">Brug API i stedet</button> (fjerner filen)</p>}
    </div>
  )
}
