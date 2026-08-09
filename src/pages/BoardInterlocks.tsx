import { useEffect, useMemo, useState } from 'react'
import ReactECharts from 'echarts-for-react'
import { logoUrl, PALETTE } from '../components/GraphCanvas'
import { useDuckDB } from '../db/useDuckDB'
import type { GraphEdge, GraphMetric, GraphNode } from '../types'

type View = 'directors' | 'companies' | 'interlocks'
type RawRow = Record<string, unknown>

interface Company {
  id: string
  name: string
  nseSymbol: string
  sector: string
  groupName: string
  inNifty100: boolean
  snapshotDate: string
  coverageStatus: string
  marketCapCr: number
}

interface Director {
  id: string
  din: string
  name: string
  identityStatus: string
  degree: number
  betweenness: number
  pagerank: number
}

interface Appointment {
  id: string
  companyId: string
  directorId: string
  designation: string
  executiveStatus: string
  independenceStatus: string
  promoterStatus: string
  chairperson: boolean
  status: string
  appointmentDate: string
  reappointmentDate: string
  cessationDate: string
  snapshotDate: string
  sourceId: string
}

interface Committee {
  id: string
  companyId: string
  directorId: string
  name: string
  role: string
  sourceId: string
}

interface Source {
  id: string
  companyId: string
  url: string
  reportingPeriod: string
  sourceType: string
  locator: string
  reviewStatus: string
  fallback: boolean
}

interface SharedPair {
  a: string
  b: string
  aName: string
  bName: string
  companyIds: string[]
}

interface BoardData {
  companies: Company[]
  directors: Director[]
  appointments: Appointment[]
  committees: Committee[]
  sources: Source[]
  typed: boolean
}

const EMPTY_DATA: BoardData = {
  companies: [], directors: [], appointments: [], committees: [], sources: [], typed: false,
}

const text = (row: RawRow, ...keys: string[]) => {
  for (const key of keys) {
    const value = row[key]
    if (value !== null && value !== undefined && String(value).trim()) return String(value)
  }
  return ''
}

const bool = (row: RawRow, ...keys: string[]) => {
  const value = keys.map(key => row[key]).find(candidate => candidate !== null && candidate !== undefined)
  return value === true || value === 1 || ['true', 'yes', 'y', '1'].includes(String(value).toLowerCase())
}

const num = (row: RawRow, ...keys: string[]) => Number(text(row, ...keys) || 0)

const publishedCoverage = (status: string) => ['reviewed_complete', 'reviewed_current', 'reviewed_fallback'].includes(status.toLowerCase())
const currentCoverage = (status: string) => ['reviewed_complete', 'reviewed_current'].includes(status.toLowerCase())

function normalizeTyped(
  companyRows: RawRow[], directorRows: RawRow[], appointmentRows: RawRow[],
  committeeRows: RawRow[], sourceRows: RawRow[], metricRows: RawRow[],
): BoardData {
  const metrics = new Map(metricRows.map(row => [text(row, 'node_id', 'director_id', 'director_key'), row]))
  const companies = companyRows.map(row => ({
    id: text(row, 'company_id', 'company_key', 'node_id', 'nse_symbol'),
    name: text(row, 'display_name', 'legal_name', 'name', 'company_name'),
    nseSymbol: text(row, 'nse_symbol', 'symbol'),
    sector: text(row, 'sector'),
    groupName: text(row, 'group_name'),
    inNifty100: row.in_nifty100 === undefined ? true : bool(row, 'in_nifty100'),
    snapshotDate: text(row, 'snapshot_date'),
    coverageStatus: text(row, 'coverage_status', 'review_status') || 'reviewed',
    marketCapCr: num(row, 'market_cap_cr'),
  })).filter(row => row.id)
  const directors = directorRows.map(row => {
    const id = text(row, 'director_id', 'director_key', 'node_id', 'din')
    const metric = metrics.get(id) ?? metrics.get(text(row, 'node_id')) ?? {}
    return {
      id,
      din: text(row, 'din'),
      name: text(row, 'canonical_name', 'name', 'director_name'),
      identityStatus: text(row, 'identity_status') || 'verified',
      degree: num(metric, 'board_degree', 'degree'),
      betweenness: num(metric, 'board_betweenness_centrality', 'betweenness_centrality'),
      pagerank: num(metric, 'pagerank'),
    }
  }).filter(row => row.id)
  const appointments = appointmentRows.map((row, index) => ({
    id: text(row, 'appointment_key', 'appointment_id', 'board_appointment_id') || `appointment-${index}`,
    companyId: text(row, 'company_id', 'company_key', 'company_node_id'),
    directorId: text(row, 'director_id', 'director_key', 'director_node_id'),
    designation: text(row, 'designation_raw', 'raw_designation', 'designation', 'role'),
    executiveStatus: row.is_executive !== undefined ? (bool(row, 'is_executive') ? 'Executive' : 'Non-executive') : text(row, 'executive_status', 'executive_role'),
    independenceStatus: bool(row, 'is_independent') ? 'Independent' : text(row, 'independence_status', 'independence_role'),
    promoterStatus: bool(row, 'is_promoter') ? 'Promoter' : text(row, 'promoter_status', 'promoter_role'),
    chairperson: bool(row, 'is_chairperson', 'chairperson'),
    status: text(row, 'appointment_status', 'status') || 'current',
    appointmentDate: text(row, 'appointment_date', 'appointment_date_reason') || 'Not disclosed',
    reappointmentDate: text(row, 'reappointment_date', 'reappointment_date_reason'),
    cessationDate: text(row, 'cessation_date', 'cessation_date_reason'),
    snapshotDate: text(row, 'snapshot_date'),
    sourceId: text(row, 'source_id'),
  })).filter(row => row.companyId && row.directorId)
  const committees = committeeRows.map((row, index) => ({
    id: text(row, 'committee_membership_key', 'committee_membership_id', 'committee_id') || `committee-${index}`,
    companyId: text(row, 'company_id', 'company_key'),
    directorId: text(row, 'director_id', 'director_key'),
    name: text(row, 'committee_name', 'name'),
    role: text(row, 'committee_role', 'membership_role', 'role') || 'Member',
    sourceId: text(row, 'source_id'),
  })).filter(row => row.companyId && row.directorId)
  const sources = sourceRows.map(row => ({
    id: text(row, 'source_id'),
    companyId: text(row, 'company_id', 'company_key'),
    url: text(row, 'canonical_url', 'source_url', 'url'),
    reportingPeriod: text(row, 'reporting_period'),
    sourceType: text(row, 'source_type'),
    locator: text(row, 'evidence_locator', 'source_locator', 'locator'),
    reviewStatus: text(row, 'review_status'),
    fallback: bool(row, 'is_fallback', 'fallback'),
  })).filter(row => row.id)
  return { companies, directors, appointments, committees, sources, typed: true }
}

function roleLabel(appointment: Appointment) {
  return [
    appointment.chairperson ? 'Chairperson' : '',
    appointment.executiveStatus,
    appointment.independenceStatus,
    appointment.promoterStatus,
  ].filter(Boolean).join(' · ') || appointment.designation || 'Director'
}

function isProvisionalIdentity(director: Director) {
  return director.identityStatus.toLowerCase().includes('provisional')
}

function safeDate(value: string) {
  if (!value) return '—'
  const parsed = new Date(value)
  return Number.isNaN(parsed.valueOf()) ? value.replaceAll('_', ' ') : parsed.toLocaleDateString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
  })
}

function Badge({ children, tone = 'slate' }: { children: React.ReactNode; tone?: 'slate' | 'violet' | 'amber' | 'emerald' | 'rose' }) {
  const colors = {
    slate: 'bg-slate-100 text-slate-700', violet: 'bg-violet-100 text-violet-700',
    amber: 'bg-amber-100 text-amber-800', emerald: 'bg-emerald-100 text-emerald-700', rose: 'bg-rose-100 text-rose-700',
  }
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${colors[tone]}`}>{children}</span>
}

function EvidenceLink({ source }: { source?: Source }) {
  if (!source?.url) return <span className="text-xs text-slate-400">Evidence unavailable</span>
  return (
    <a href={source.url} target="_blank" rel="noopener noreferrer" className="text-xs text-indigo-600 hover:underline">
      Evidence{source.locator ? ` · ${source.locator}` : ''} ↗
    </a>
  )
}

export function BoardInterlocks() {
  const { query, ready, loading } = useDuckDB()
  const [data, setData] = useState<BoardData>(EMPTY_DATA)
  const [view, setView] = useState<View>('directors')
  const [search, setSearch] = useState('')
  const [companyFilter, setCompanyFilter] = useState('')
  const [roleFilter, setRoleFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('current')
  const [boardFilter, setBoardFilter] = useState('all')
  const [selectedDirector, setSelectedDirector] = useState<string | null>(null)
  const [selectedCompany, setSelectedCompany] = useState<string | null>(null)
  const [selectedPair, setSelectedPair] = useState<[string, string] | null>(null)
  const [showExternal, setShowExternal] = useState(false)
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    if (!ready) return
    let cancelled = false
    async function load() {
      try {
        const [companies, directors, appointments, committees, sources, metrics] = await Promise.all([
          query<RawRow>(`SELECT * FROM parquet_scan('company_universe.parquet')`, ['company_universe.parquet']),
          query<RawRow>(`SELECT * FROM parquet_scan('directors.parquet')`, ['directors.parquet']),
          query<RawRow>(`SELECT * FROM parquet_scan('board_appointments.parquet')`, ['board_appointments.parquet']),
          query<RawRow>(`SELECT * FROM parquet_scan('board_committees.parquet')`, ['board_committees.parquet']),
          query<RawRow>(`SELECT * FROM parquet_scan('director_sources.parquet')`, ['director_sources.parquet']),
          query<RawRow>(`SELECT * FROM parquet_scan('board_metrics.parquet')`, ['board_metrics.parquet']),
        ])
        if (!cancelled) setData(normalizeTyped(companies, directors, appointments, committees, sources, metrics))
      } catch (typedError) {
        try {
          const [directorRows, companyRows, edgeRows, metricRows] = await Promise.all([
            query<GraphNode>(`SELECT * FROM parquet_scan('nodes.parquet') WHERE node_type = 'director'`, ['nodes.parquet']),
            query<GraphNode>(`SELECT * FROM parquet_scan('nodes.parquet') WHERE node_type IN ('company','bank')`, ['nodes.parquet']),
            query<GraphEdge>(`SELECT * FROM parquet_scan('edges.parquet') WHERE edge_type = 'board_member'`, ['edges.parquet']),
            query<GraphMetric>(`SELECT * FROM parquet_scan('graph_metrics.parquet')`, ['graph_metrics.parquet']),
          ])
          const metrics = new Map(metricRows.map(row => [row.node_id, row]))
          const legacy: BoardData = {
            typed: false,
            companies: companyRows.map(row => ({
              id: row.node_id, name: row.name, nseSymbol: row.node_id.replace(/\.NS$/, ''), sector: row.sector,
              groupName: row.group_name, inNifty100: true, snapshotDate: '', coverageStatus: 'legacy partial',
              marketCapCr: Number(row.market_cap_cr),
            })),
            directors: directorRows.map(row => {
              const metric = metrics.get(row.node_id)
              return { id: row.node_id, din: row.node_id.replace(/^DIR_/, ''), name: row.name, identityStatus: 'verified',
                degree: Number(metric?.degree ?? 0), betweenness: Number(metric?.betweenness_centrality ?? 0), pagerank: Number(metric?.pagerank ?? 0) }
            }),
            appointments: edgeRows.map((row, index) => ({
              id: row.edge_id || `legacy-${index}`, companyId: row.target_id, directorId: row.source_id,
              designation: 'Director', executiveStatus: '', independenceStatus: '', promoterStatus: '', chairperson: false,
              status: 'current', appointmentDate: 'Not disclosed', reappointmentDate: '', cessationDate: '',
              snapshotDate: '', sourceId: '',
            })),
            committees: [], sources: [],
          }
          if (!cancelled) setData(legacy)
        } catch (legacyError) {
          console.error(typedError, legacyError)
          if (!cancelled) setLoadError('The board datasets could not be loaded. Please refresh and try again.')
        }
      }
    }
    load()
    return () => { cancelled = true }
  }, [ready, query])

  const companyMap = useMemo(() => new Map(data.companies.map(company => [company.id, company])), [data.companies])
  const directorMap = useMemo(() => new Map(data.directors.map(director => [director.id, director])), [data.directors])
  const sourceMap = useMemo(() => new Map(data.sources.map(source => [source.id, source])), [data.sources])
  const appointmentsByDirector = useMemo(() => {
    const result = new Map<string, Appointment[]>()
    for (const appointment of data.appointments) result.set(appointment.directorId, [...(result.get(appointment.directorId) ?? []), appointment])
    return result
  }, [data.appointments])
  const appointmentsByCompany = useMemo(() => {
    const result = new Map<string, Appointment[]>()
    for (const appointment of data.appointments) result.set(appointment.companyId, [...(result.get(appointment.companyId) ?? []), appointment])
    return result
  }, [data.appointments])

  const directors = useMemo(() => data.directors.map(director => ({
    ...director,
    degree: new Set((appointmentsByDirector.get(director.id) ?? []).filter(a => a.status.toLowerCase() !== 'former').map(a => a.companyId)).size,
  })), [data.directors, appointmentsByDirector])

  const filteredDirectors = useMemo(() => directors.filter(director => {
    const appointments = appointmentsByDirector.get(director.id) ?? []
    const needle = search.trim().toLowerCase()
    if (needle && !`${director.name} ${director.din}`.toLowerCase().includes(needle)) return false
    if (companyFilter && !appointments.some(a => a.companyId === companyFilter)) return false
    if (roleFilter && !appointments.some(a => roleLabel(a).toLowerCase().includes(roleFilter.toLowerCase()))) return false
    if (statusFilter && statusFilter !== 'all' && !appointments.some(a => a.status.toLowerCase() === statusFilter)) return false
    if (boardFilter === 'interlocked' && director.degree < 2) return false
    return true
  }), [directors, appointmentsByDirector, search, companyFilter, roleFilter, statusFilter, boardFilter])

  const sharedPairs = useMemo<SharedPair[]>(() => {
    const companyToDirectors = new Map<string, Set<string>>()
    for (const appointment of data.appointments) {
      if (appointment.status.toLowerCase() === 'former') continue
      if (!showExternal && !companyMap.get(appointment.companyId)?.inNifty100) continue
      const set = companyToDirectors.get(appointment.companyId) ?? new Set<string>()
      set.add(appointment.directorId)
      companyToDirectors.set(appointment.companyId, set)
    }
    const pairCompanies = new Map<string, Set<string>>()
    for (const [companyId, ids] of companyToDirectors) {
      const sorted = [...ids].sort()
      for (let i = 0; i < sorted.length; i++) for (let j = i + 1; j < sorted.length; j++) {
        const key = `${sorted[i]}|${sorted[j]}`
        const set = pairCompanies.get(key) ?? new Set<string>()
        set.add(companyId)
        pairCompanies.set(key, set)
      }
    }
    return [...pairCompanies.entries()].map(([key, ids]) => {
      const [a, b] = key.split('|')
      return { a, b, aName: directorMap.get(a)?.name ?? a, bName: directorMap.get(b)?.name ?? b, companyIds: [...ids] }
    }).filter(pair => pair.companyIds.length >= 2)
      .sort((a, b) => b.companyIds.length - a.companyIds.length || a.aName.localeCompare(b.aName))
  }, [data.appointments, companyMap, directorMap, showExternal])

  const snapshotDate = data.companies.map(company => company.snapshotDate).filter(Boolean).sort().at(-1) || '9 Aug 2026'
  const niftyCompanies = data.companies.filter(company => company.inNifty100)
  const coveredCompanies = niftyCompanies.filter(company => publishedCoverage(company.coverageStatus))
  const pendingCompanies = niftyCompanies.filter(company => company.coverageStatus.toLowerCase() === 'research_pending')
  const fallbackSources = data.sources.filter(source => source.fallback).length
  const provisionalIdentities = directors.filter(isProvisionalIdentity).length
  const selected = selectedDirector ? directorMap.get(selectedDirector) : undefined

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-800">Directors & Board Interlocks</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">
            Explore board composition, director roles and the people linking India’s NIFTY 100 companies.
          </p>
        </div>
        <span className="text-xs text-slate-500">Snapshot: {safeDate(snapshotDate)}</span>
      </div>

      {!data.typed && !loadError && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          Showing the legacy verified subset while the complete typed NIFTY 100 board snapshot is unavailable.
        </div>
      )}
      {loadError && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{loadError}</div>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        <SummaryStat label="Published boards" value={`${coveredCompanies.length}/${niftyCompanies.length || 100}`} />
        <SummaryStat label="Directors" value={directors.length} />
        <SummaryStat label="Appointments" value={data.appointments.length} />
        <SummaryStat label="Committees" value={data.committees.length} />
        <SummaryStat label="Fallback sources" value={fallbackSources} warning={fallbackSources > 0} />
        <SummaryStat label="Provisional IDs" value={provisionalIdentities} warning={provisionalIdentities > 0} />
        <SummaryStat label="Pending board research" value={pendingCompanies.length} warning={pendingCompanies.length > 0} />
      </div>

      <div className="flex overflow-x-auto border-b border-slate-200" role="tablist" aria-label="Board data views">
        {([['directors', 'Directors'], ['companies', 'Company Boards'], ['interlocks', 'Interlocks']] as const).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={view === id} onClick={() => setView(id)}
            className={`whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${view === id ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
            {label}
          </button>
        ))}
      </div>

      {loading && !data.directors.length ? <p className="py-12 text-center text-sm text-slate-400">Loading board data…</p> : null}
      {view === 'directors' && (
        <DirectorsView directors={filteredDirectors} companies={data.companies} appointmentsByDirector={appointmentsByDirector}
          companyMap={companyMap} search={search} setSearch={setSearch} companyFilter={companyFilter}
          setCompanyFilter={setCompanyFilter} roleFilter={roleFilter} setRoleFilter={setRoleFilter}
          statusFilter={statusFilter} setStatusFilter={setStatusFilter} boardFilter={boardFilter}
          setBoardFilter={setBoardFilter} selectedDirector={selectedDirector} setSelectedDirector={setSelectedDirector} />
      )}
      {view === 'companies' && (
        <CompaniesView companies={niftyCompanies} appointmentsByCompany={appointmentsByCompany} directorMap={directorMap}
          sourceMap={sourceMap} selectedCompany={selectedCompany} setSelectedCompany={setSelectedCompany}
          onSelectDirector={id => { setSelectedDirector(id); setView('directors') }} />
      )}
      {view === 'interlocks' && (
        <InterlocksView directors={directors} companies={data.companies} appointments={data.appointments}
          sharedPairs={sharedPairs} companyMap={companyMap} selectedPair={selectedPair} setSelectedPair={setSelectedPair}
          showExternal={showExternal} setShowExternal={setShowExternal} />
      )}

      {selected && view === 'directors' && (
        <DirectorDetail director={selected} appointments={appointmentsByDirector.get(selected.id) ?? []}
          committees={data.committees.filter(item => item.directorId === selected.id)} companyMap={companyMap}
          sourceMap={sourceMap} onClose={() => setSelectedDirector(null)} />
      )}
    </div>
  )
}

function SummaryStat({ label, value, warning = false }: { label: string; value: string | number; warning?: boolean }) {
  return <div className={`rounded-lg border p-3 ${warning ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-white'}`}>
    <div className="text-lg font-semibold text-slate-800">{value}</div><div className="text-[11px] text-slate-500">{label}</div>
  </div>
}

interface DirectorsViewProps {
  directors: Director[]; companies: Company[]; appointmentsByDirector: Map<string, Appointment[]>;
  companyMap: Map<string, Company>; search: string; setSearch: (value: string) => void;
  companyFilter: string; setCompanyFilter: (value: string) => void; roleFilter: string; setRoleFilter: (value: string) => void;
  statusFilter: string; setStatusFilter: (value: string) => void; boardFilter: string; setBoardFilter: (value: string) => void;
  selectedDirector: string | null; setSelectedDirector: (value: string | null) => void;
}

function DirectorsView(props: DirectorsViewProps) {
  return <div className="space-y-3">
    <div className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-5">
      <input value={props.search} onChange={e => props.setSearch(e.target.value)} placeholder="Search name or DIN…" aria-label="Search directors"
        className="rounded border border-slate-200 bg-white px-3 py-2 text-sm lg:col-span-2" />
      <select value={props.companyFilter} onChange={e => props.setCompanyFilter(e.target.value)} aria-label="Filter by company" className="rounded border border-slate-200 bg-white px-2 py-2 text-sm">
        <option value="">All companies</option>{[...props.companies].sort((a, b) => a.name.localeCompare(b.name)).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <input value={props.roleFilter} onChange={e => props.setRoleFilter(e.target.value)} placeholder="Filter role…" aria-label="Filter by role" className="rounded border border-slate-200 bg-white px-3 py-2 text-sm" />
      <div className="flex gap-2">
        <select value={props.statusFilter} onChange={e => props.setStatusFilter(e.target.value)} aria-label="Filter by appointment status" className="min-w-0 flex-1 rounded border border-slate-200 bg-white px-2 py-2 text-sm">
          <option value="all">All statuses</option><option value="current">Current at source</option><option value="former">Recently ceased</option>
        </select>
        <select value={props.boardFilter} onChange={e => props.setBoardFilter(e.target.value)} aria-label="Filter by board count" className="min-w-0 flex-1 rounded border border-slate-200 bg-white px-2 py-2 text-sm">
          <option value="all">Any count</option><option value="interlocked">2+ boards</option>
        </select>
      </div>
    </div>
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full min-w-[720px] text-left text-xs">
        <thead className="bg-slate-50 text-slate-500"><tr><th className="px-3 py-2">Director</th><th className="px-3 py-2">DIN</th><th className="px-3 py-2">Published boards</th><th className="px-3 py-2">Roles</th><th className="px-3 py-2 text-right">Boards</th></tr></thead>
        <tbody className="divide-y divide-slate-100">{props.directors.map(director => {
          const appointments = props.appointmentsByDirector.get(director.id) ?? []
          return <tr key={director.id} onClick={() => props.setSelectedDirector(director.id)} className={`cursor-pointer hover:bg-indigo-50 ${props.selectedDirector === director.id ? 'bg-indigo-50' : ''}`}>
            <td className="px-3 py-3 font-medium text-slate-800">{director.name}{isProvisionalIdentity(director) && <span className="ml-2"><Badge tone="amber">Provisional</Badge></span>}</td>
            <td className="px-3 py-3 font-mono text-slate-500">{isProvisionalIdentity(director) ? 'No DIN' : director.din || 'No DIN'}</td>
            <td className="max-w-xs px-3 py-3 text-slate-600">{appointments.filter(a => a.status.toLowerCase() !== 'former').map(a => props.companyMap.get(a.companyId)?.name ?? a.companyId).join(', ')}</td>
            <td className="max-w-xs px-3 py-3 text-slate-500">{[...new Set(appointments.map(roleLabel))].join(', ')}</td>
            <td className="px-3 py-3 text-right font-semibold text-indigo-700">{director.degree}</td>
          </tr>
        })}</tbody>
      </table>
      {!props.directors.length && <p className="p-8 text-center text-sm text-slate-400">No directors match these filters.</p>}
    </div>
  </div>
}

function DirectorDetail({ director, appointments, committees, companyMap, sourceMap, onClose }: {
  director: Director; appointments: Appointment[]; committees: Committee[]; companyMap: Map<string, Company>;
  sourceMap: Map<string, Source>; onClose: () => void;
}) {
  return <aside className="fixed inset-x-3 bottom-3 z-30 max-h-[82vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 shadow-2xl sm:inset-x-auto sm:right-5 sm:top-5 sm:bottom-auto sm:w-[460px]" aria-label={`${director.name} details`}>
    <div className="flex items-start justify-between gap-3"><div><h2 className="text-lg font-semibold text-slate-900">{director.name}</h2><p className="font-mono text-xs text-slate-500">DIN {isProvisionalIdentity(director) ? 'not available' : director.din || 'not available'}</p></div><button onClick={onClose} aria-label="Close director details" className="rounded px-2 py-1 text-slate-400 hover:bg-slate-100">✕</button></div>
    <div className="mt-4 space-y-4">
      {[...appointments].sort((a, b) => Number(a.status === 'former') - Number(b.status === 'former')).map(appointment => {
        const company = companyMap.get(appointment.companyId)
        const source = sourceMap.get(appointment.sourceId)
        return <section key={appointment.id} className="rounded-lg border border-slate-200 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-medium text-slate-800">{company?.name ?? appointment.companyId}</h3><div className="flex gap-1"><Badge tone={company?.inNifty100 === false ? 'amber' : 'violet'}>{company?.inNifty100 === false ? 'External listed' : 'NIFTY 100'}</Badge><Badge tone={source?.fallback ? 'amber' : appointment.status === 'former' ? 'slate' : 'emerald'}>{source?.fallback && appointment.status === 'current' ? 'current at stale source' : appointment.status}</Badge></div></div>
          <p className="mt-2 text-xs font-medium text-slate-700">{roleLabel(appointment)}</p>
          {appointment.designation && <p className="mt-1 text-xs text-slate-500">Reported as: {appointment.designation}</p>}
          <dl className="mt-2 grid grid-cols-2 gap-2 text-xs"><div><dt className="text-slate-400">Appointed</dt><dd>{safeDate(appointment.appointmentDate)}</dd></div><div><dt className="text-slate-400">Reappointed</dt><dd>{safeDate(appointment.reappointmentDate)}</dd></div>{appointment.cessationDate && <div><dt className="text-slate-400">Ceased</dt><dd>{safeDate(appointment.cessationDate)}</dd></div>}</dl>
          {committees.filter(item => item.companyId === appointment.companyId).length > 0 && <div className="mt-3 flex flex-wrap gap-1">{committees.filter(item => item.companyId === appointment.companyId).map(item => <Badge key={item.id}>{item.name} · {item.role}</Badge>)}</div>}
          <div className="mt-3"><EvidenceLink source={source} /></div>
        </section>
      })}
    </div>
  </aside>
}

function CompaniesView({ companies, appointmentsByCompany, directorMap, sourceMap, selectedCompany, setSelectedCompany, onSelectDirector }: {
  companies: Company[]; appointmentsByCompany: Map<string, Appointment[]>; directorMap: Map<string, Director>; sourceMap: Map<string, Source>;
  selectedCompany: string | null; setSelectedCompany: (id: string | null) => void; onSelectDirector: (id: string) => void;
}) {
  const [query, setQuery] = useState('')
  const visible = companies.filter(company => company.name.toLowerCase().includes(query.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name))
  const chosen = companies.find(company => company.id === selectedCompany) ?? visible[0]
  const roster = chosen ? appointmentsByCompany.get(chosen.id) ?? [] : []
  const source = roster.map(item => sourceMap.get(item.sourceId)).find(Boolean)
  return <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
    <div className="rounded-lg border border-slate-200 bg-white p-3"><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search companies…" className="mb-2 w-full rounded border border-slate-200 px-3 py-2 text-sm" /><div className="max-h-[620px] overflow-y-auto divide-y divide-slate-100">{visible.map(company => {
      const count = (appointmentsByCompany.get(company.id) ?? []).filter(a => a.status !== 'former').length
      return <button key={company.id} onClick={() => setSelectedCompany(company.id)} className={`flex w-full items-center justify-between gap-2 px-2 py-3 text-left text-xs ${chosen?.id === company.id ? 'bg-indigo-50 text-indigo-800' : 'hover:bg-slate-50'}`}><span className="font-medium">{company.name}</span><span className={count ? 'text-slate-400' : 'text-amber-600'}>{count || (company.coverageStatus === 'research_pending' ? 'Research pending' : 'No roster')}</span></button>
    })}</div></div>
    <div className="min-w-0 rounded-lg border border-slate-200 bg-white p-4">{chosen ? <>
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-semibold text-slate-800">{chosen.name}</h2><p className="text-xs text-slate-500">{chosen.nseSymbol}{chosen.snapshotDate ? ` · Snapshot ${safeDate(chosen.snapshotDate)}` : ''}</p></div><div className="flex flex-wrap gap-1"><Badge tone={currentCoverage(chosen.coverageStatus) ? 'emerald' : 'amber'}>{chosen.coverageStatus.replaceAll('_', ' ')}</Badge>{roster.length > 0 && <Badge>{roster.filter(a => a.status !== 'former').length} published directors</Badge>}</div></div>
      <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[640px] text-left text-xs"><thead className="bg-slate-50 text-slate-500"><tr><th className="px-3 py-2">Director</th><th className="px-3 py-2">Role</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Appointed</th></tr></thead><tbody className="divide-y divide-slate-100">{roster.map(appointment => <tr key={appointment.id}><td className="px-3 py-3"><button onClick={() => onSelectDirector(appointment.directorId)} className="font-medium text-indigo-700 hover:underline">{directorMap.get(appointment.directorId)?.name ?? appointment.directorId}</button></td><td className="px-3 py-3 text-slate-600">{roleLabel(appointment)}</td><td className="px-3 py-3"><Badge tone={appointment.status === 'former' ? 'slate' : 'emerald'}>{appointment.status}</Badge></td><td className="px-3 py-3 text-slate-500">{safeDate(appointment.appointmentDate)}</td></tr>)}</tbody></table></div>
      {!roster.length && <p className="py-12 text-center text-sm text-amber-700">Primary-source roster research is still pending for this company.</p>}
      {source && <div className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500"><div>{source.sourceType} · {source.reportingPeriod}{source.fallback ? ' · fallback source' : ''}</div><EvidenceLink source={source} /></div>}
    </> : <p className="py-12 text-center text-sm text-slate-400">No company selected.</p>}</div>
  </div>
}

function InterlocksView({ directors, companies, appointments, sharedPairs, companyMap, selectedPair, setSelectedPair, showExternal, setShowExternal }: {
  directors: Director[]; companies: Company[]; appointments: Appointment[]; sharedPairs: SharedPair[]; companyMap: Map<string, Company>;
  selectedPair: [string, string] | null; setSelectedPair: (pair: [string, string] | null) => void; showExternal: boolean; setShowExternal: (value: boolean) => void;
}) {
  const graph = useMemo(() => {
    const eligibleAppointments = appointments.filter(a => a.status !== 'former' && (showExternal || companyMap.get(a.companyId)?.inNifty100 !== false))
    const chosenDirectors = selectedPair ? new Set(selectedPair) : new Set(directors.filter(d => d.degree >= 2).slice(0, 30).map(d => d.id))
    const graphAppointments = eligibleAppointments.filter(a => chosenDirectors.has(a.directorId))
    const companyIds = new Set(graphAppointments.map(a => a.companyId))
    const graphCompanies = companies.filter(company => companyIds.has(company.id))
    const nodes = [
      ...directors.filter(d => chosenDirectors.has(d.id)).map((director, index) => ({ id: director.id, name: director.name, x: 80, y: 40 + index * (720 / Math.max(chosenDirectors.size, 1)), symbolSize: 13 + Math.min(20, director.degree * 3), itemStyle: { color: '#8b5cf6' }, label: { show: true, position: 'left', fontSize: 10 } })),
      ...graphCompanies.map((company, index) => ({ id: company.id, name: company.name, x: 520, y: 40 + index * (720 / Math.max(graphCompanies.length, 1)), symbol: logoUrl(company.nseSymbol || company.id) ? `image://${logoUrl(company.nseSymbol || company.id)}` : 'circle', symbolSize: 25, itemStyle: { color: PALETTE[index % PALETTE.length] }, label: { show: true, position: 'right', fontSize: 10 } })),
    ]
    const edges = graphAppointments.map(a => ({ source: a.directorId, target: a.companyId, lineStyle: { color: selectedPair && sharedPairs.find(p => p.a === selectedPair[0] && p.b === selectedPair[1])?.companyIds.includes(a.companyId) ? '#db2777' : '#c4b5fd', width: 1.5, opacity: 0.75 } }))
    return { tooltip: { trigger: 'item' }, series: [{ type: 'graph', layout: 'none', roam: true, nodes, edges, emphasis: { focus: 'adjacency' } }] }
  }, [appointments, companies, companyMap, directors, selectedPair, sharedPairs, showExternal])
  return <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
    <div className="space-y-3"><label className="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={showExternal} onChange={e => setShowExternal(e.target.checked)} className="accent-indigo-600" />Show verified external listed companies</label>
      <div><h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Shared-board pairs ({sharedPairs.length})</h2><div className="max-h-[700px] divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 bg-white">{sharedPairs.map(pair => {
        const active = selectedPair?.[0] === pair.a && selectedPair?.[1] === pair.b
        return <button key={`${pair.a}|${pair.b}`} onClick={() => setSelectedPair(active ? null : [pair.a, pair.b])} className={`w-full px-3 py-3 text-left text-xs ${active ? 'bg-pink-50' : 'hover:bg-slate-50'}`}><div className="font-medium text-slate-800">{pair.aName} ↔ {pair.bName}</div><div className="mt-1 text-slate-500">{pair.companyIds.length} shared boards: {pair.companyIds.map(id => companyMap.get(id)?.name ?? id).join(', ')}</div></button>
      })}{!sharedPairs.length && <p className="p-6 text-center text-xs text-slate-400">No director pairs share two or more boards in this snapshot.</p>}</div></div>
    </div>
    <div className="min-w-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50"><ReactECharts option={graph} style={{ height: 760, width: '100%' }} notMerge /></div>
    <p className="text-xs text-slate-500 lg:col-span-2">Only pairs with at least two shared boards are counted and ranked. External companies are hidden by default and never affect NIFTY 100 coverage.</p>
  </div>
}
