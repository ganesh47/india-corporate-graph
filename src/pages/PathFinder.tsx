import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import ReactECharts from 'echarts-for-react'
import { useDuckDB } from '../db/useDuckDB'
import { useAsyncData } from '../db/useAsyncData'
import { DataStatus } from '../components/DataStatus'
import { escapeHtml, parseMetadata } from '../lib/graph'
import type { GraphEdge, GraphNode } from '../types'

type RelationshipType = 'board_member' | 'subsidiary' | 'promoter_holding' | 'same_auditor'
type RouteMode = 'all' | 'board' | 'corporate' | 'custom'

interface EnrichedNode extends GraphNode {
  din?: string
  identity_status?: string
  is_provisional?: boolean
  company_key?: string
  coverage_status?: string
  coverage_note?: string
  company_source_id?: string
  employees?: number
  revenue_cr?: number
  book_value_cr?: number
  total_debt_cr?: number
  degree: number
  betweenness_centrality: number
  pagerank: number
  community_id: number
  board_degree: number
  board_betweenness_centrality: number
}

interface DirectorSourceRow {
  source_id: string
  canonical_url: string
  reporting_period: string
  period_end_date: string
  source_type: string
  evidence_locator: string
  is_fallback: boolean
  archive_status?: string
  archive_path?: string
  observed_as_of?: string
  review_status?: string
}

interface RouteResult {
  path_ids: string[]
  edge_ids: string[]
  edge_types: RelationshipType[]
  depth: number
}

interface PathEdge extends GraphEdge {
  metadata: Record<string, unknown>
  sourceRecord?: DirectorSourceRow
}

const RELATIONSHIPS: Record<RelationshipType, { label: string; short: string; color: string; button: string }> = {
  board_member: { label: 'Board membership', short: 'board', color: '#818cf8', button: 'border-indigo-300 bg-indigo-50 text-indigo-700' },
  subsidiary: { label: 'Subsidiary ownership', short: 'subsidiary', color: '#f59e0b', button: 'border-amber-300 bg-amber-50 text-amber-700' },
  promoter_holding: { label: 'Promoter holding', short: 'promoter', color: '#a78bfa', button: 'border-violet-300 bg-violet-50 text-violet-700' },
  same_auditor: { label: 'Audit relationship', short: 'auditor', color: '#14b8a6', button: 'border-teal-300 bg-teal-50 text-teal-700' },
}

const MODE_TYPES: Record<Exclude<RouteMode, 'custom'>, RelationshipType[]> = {
  all: ['board_member', 'subsidiary', 'promoter_holding', 'same_auditor'],
  board: ['board_member'],
  corporate: ['subsidiary', 'promoter_holding', 'same_auditor'],
}

const NODE_COLORS: Record<string, string> = {
  company: '#4f46e5', bank: '#e11d48', director: '#f59e0b', promoter_group: '#9333ea', audit_firm: '#0d9488', external_company: '#64748b',
}

function sqlLiteral(value: string) {
  return `'${value.replaceAll("'", "''")}'`
}

function compactName(name: string) {
  return name.length > 23 ? `${name.slice(0, 21)}…` : name
}

function nodeSubtitle(node: EnrichedNode) {
  if (node.node_type === 'director') return node.din ? `DIN ${node.din}` : 'Provisional identity'
  if (node.node_type === 'company' || node.node_type === 'bank') return [node.group_name, node.sector].filter(Boolean).join(' · ') || 'Listed company'
  return node.node_type.replaceAll('_', ' ')
}

function EntitySearch({ id, label, selected, search, onSearch, onSelect, options }: {
  id: string
  label: string
  selected?: EnrichedNode
  search: string
  onSearch: (value: string) => void
  onSelect: (node: EnrichedNode | undefined) => void
  options: EnrichedNode[]
}) {
  const [open, setOpen] = useState(false)
  const [highlighted, setHighlighted] = useState(0)
  return (
    <div className="relative">
      <label htmlFor={id} className="mb-1 block text-xs font-semibold text-slate-500">{label}</label>
      <input
        id={id}
        role="combobox" aria-autocomplete="list" aria-expanded={open && !selected && Boolean(search.trim())} aria-controls={`${id}-options`}
        aria-activedescendant={open && options.length ? `${id}-option-${Math.min(highlighted, options.length - 1)}` : undefined}
        onKeyDown={event => {
          if (event.key === 'Escape') setOpen(false)
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); setHighlighted(index => Math.max(0, Math.min(options.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))) }
          if (event.key === 'Enter' && open && options[highlighted]) { event.preventDefault(); onSelect(options[highlighted]); onSearch(''); setOpen(false) }
        }}
        value={selected ? selected.name : search}
        onChange={event => { onSelect(undefined); onSearch(event.target.value); setOpen(true); setHighlighted(0) }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        placeholder="Search name, ticker or DIN…"
        className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-3 pr-28 text-sm text-slate-800 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
      />
      {selected && <span className="pointer-events-none absolute right-3 top-8 rounded bg-slate-100 px-1.5 py-0.5 text-[9px] uppercase text-slate-500">{selected.node_type.replaceAll('_', ' ')}</span>}
      {open && !selected && search.trim() && (
        <div id={`${id}-options`} role="listbox" aria-label={`${label} matches`} className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
          {options.length ? options.map((node, index) => (
            <button id={`${id}-option-${index}`} role="option" aria-selected={index === highlighted} key={node.node_id} type="button" onMouseDown={event => event.preventDefault()} onClick={() => { onSelect(node); onSearch(''); setOpen(false) }} className="block w-full border-b border-slate-100 px-3 py-2 text-left last:border-0 hover:bg-indigo-50">
              <span className="block text-sm font-medium text-slate-800">{node.name}</span>
              <span className="block text-[11px] text-slate-400">{nodeSubtitle(node)} · {node.board_degree} board link{node.board_degree === 1 ? '' : 's'}</span>
            </button>
          )) : <div className="px-3 py-4 text-center text-xs text-slate-400">No matching entity</div>}
        </div>
      )}
    </div>
  )
}

export function PathFinder() {
  const { query, ready, loading, dbLoading, dbError, retryDB } = useDuckDB()
  const [searchParams, setSearchParams] = useSearchParams()
  const [fromId, setFromId] = useState(searchParams.get('from') ?? '')
  const [toId, setToId] = useState(searchParams.get('to') ?? '')
  const [fromSearch, setFromSearch] = useState('')
  const [toSearch, setToSearch] = useState('')
  const [mode, setMode] = useState<RouteMode>('all')
  const [activeTypes, setActiveTypes] = useState<RelationshipType[]>(MODE_TYPES.all)
  const [niftyOnly, setNiftyOnly] = useState(true)
  const [includeFormer, setIncludeFormer] = useState(false)
  const [maxHops, setMaxHops] = useState(6)
  const [routes, setRoutes] = useState<RouteResult[]>([])
  const [selectedRoute, setSelectedRoute] = useState(0)
  const [searching, setSearching] = useState(false)
  const [notFound, setNotFound] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const requestId = useRef(0)
  const contextKey = JSON.stringify([fromId, toId, activeTypes, niftyOnly, includeFormer, maxHops])
  const contextRef = useRef(contextKey)
  contextRef.current = contextKey

  const load = useCallback(async () => {
        const [nodeRows, edgeRows, sourceRows] = await Promise.all([
          query<EnrichedNode>(
            `SELECT n.*, d.din, d.identity_status, d.is_provisional,
                    u.company_key, u.coverage_status, u.coverage_note, u.source_id AS company_source_id,
                    f.employees, f.revenue_cr, f.book_value_cr, f.total_debt_cr, f.metadata_json,
                    COALESCE(g.degree, 0) AS degree, COALESCE(g.betweenness_centrality, 0) AS betweenness_centrality,
                    COALESCE(g.pagerank, 0) AS pagerank, COALESCE(g.community_id, -1) AS community_id,
                    COALESCE(b.board_degree, 0) AS board_degree,
                    COALESCE(b.board_betweenness_centrality, 0) AS board_betweenness_centrality
             FROM parquet_scan('nodes.parquet') n
             LEFT JOIN parquet_scan('directors.parquet') d ON n.node_id = d.director_key
             LEFT JOIN parquet_scan('company_universe.parquet') u ON n.node_id = u.node_id
             LEFT JOIN parquet_scan('fundamentals.parquet') f ON n.node_id = f.node_id
             LEFT JOIN parquet_scan('graph_metrics.parquet') g ON n.node_id = g.node_id
             LEFT JOIN parquet_scan('board_metrics.parquet') b ON n.node_id = b.node_id
             ORDER BY n.market_cap_cr DESC, n.name`,
            ['nodes.parquet', 'directors.parquet', 'company_universe.parquet', 'fundamentals.parquet', 'graph_metrics.parquet', 'board_metrics.parquet'],
          ),
          query<GraphEdge>(`SELECT * FROM parquet_scan('edges.parquet')`, ['edges.parquet']),
          query<DirectorSourceRow>(`SELECT * FROM parquet_scan('sources.parquet')`, ['sources.parquet']),
        ])
    const nodes = nodeRows.map(node => ({
          ...node, market_cap_cr: node.market_cap_cr == null ? null : Number(node.market_cap_cr), employees: node.employees == null ? undefined : Number(node.employees),
          revenue_cr: node.revenue_cr == null ? undefined : Number(node.revenue_cr), book_value_cr: node.book_value_cr == null ? undefined : Number(node.book_value_cr),
          total_debt_cr: node.total_debt_cr == null ? undefined : Number(node.total_debt_cr), degree: Number(node.degree),
          betweenness_centrality: Number(node.betweenness_centrality), pagerank: Number(node.pagerank), community_id: Number(node.community_id),
          board_degree: Number(node.board_degree), board_betweenness_centrality: Number(node.board_betweenness_centrality),
        }))

    return { nodes, edges: edgeRows.map(edge => ({ ...edge, weight: Number(edge.weight), year: Number(edge.year) })), sources: sourceRows }
  }, [query])
  const resource = useAsyncData(ready, load, { nodes: [] as EnrichedNode[], edges: [] as GraphEdge[], sources: [] as DirectorSourceRow[] })
  const { nodes: allNodes, edges: allEdges, sources } = resource.data
  useEffect(() => { requestId.current += 1; setRoutes([]); setNotFound(false); setSearching(false); setSearchError(null) }, [contextKey, query])
  useEffect(() => () => { requestId.current += 1 }, [])

  const nodeMap = useMemo(() => new Map(allNodes.map(node => [node.node_id, node])), [allNodes])
  const edgeMap = useMemo(() => new Map(allEdges.map(edge => [edge.edge_id, edge])), [allEdges])
  const sourceMap = useMemo(() => new Map(sources.map(source => [source.source_id, source])), [sources])
  const fromNode = nodeMap.get(fromId)
  const toNode = nodeMap.get(toId)

  function matches(search: string) {
    const needle = search.trim().toLocaleLowerCase()
    if (!needle) return []
    return allNodes.filter(node => `${node.name} ${node.node_id} ${node.din ?? ''} ${node.group_name ?? ''}`.toLocaleLowerCase().includes(needle)).slice(0, 10)
  }

  function selectMode(nextMode: Exclude<RouteMode, 'custom'>) {
    setMode(nextMode); setActiveTypes(MODE_TYPES[nextMode]); setRoutes([]); setNotFound(false)
  }

  function toggleType(type: RelationshipType) {
    setMode('custom'); setRoutes([]); setNotFound(false)
    setActiveTypes(current => current.includes(type) ? current.filter(item => item !== type) : [...current, type])
  }

  async function findPath() {
    if (!fromId || !toId || fromId === toId || !activeTypes.length) return
    const id = ++requestId.current
    const startedContext = contextRef.current
    setSearchError(null)
    setSearching(true); setRoutes([]); setSelectedRoute(0); setNotFound(false)
    const typeList = activeTypes.map(sqlLiteral).join(', ')
    const currentBoardClause = includeFormer ? '' : `AND (edge_type <> 'board_member' OR COALESCE(json_extract_string(metadata_json, '$.appointment_status'), 'current') = 'current')`
    const eligibleNodeClause = niftyOnly ? `WHERE node_type NOT IN ('company', 'bank', 'external_company') OR COALESCE(in_nifty100, FALSE)` : ''
    try {
      const results = await query<RouteResult>(
        `WITH RECURSIVE eligible_nodes AS (
           SELECT node_id FROM parquet_scan('nodes.parquet') ${eligibleNodeClause}
         ), ranked_edges AS (
           SELECT e.*, ROW_NUMBER() OVER (
             PARTITION BY LEAST(source_id, target_id), GREATEST(source_id, target_id), edge_type
             ORDER BY year DESC, edge_id
           ) AS edge_rank
           FROM parquet_scan('edges.parquet') e
           JOIN eligible_nodes s ON e.source_id = s.node_id
           JOIN eligible_nodes t ON e.target_id = t.node_id
           WHERE edge_type IN (${typeList}) ${currentBoardClause}
         ), route_edges AS (
           SELECT edge_id, source_id, target_id, edge_type FROM ranked_edges WHERE edge_rank = 1
         ), bfs(current_id, path_ids, edge_ids, edge_types, depth) AS (
           SELECT ${sqlLiteral(fromId)}, [${sqlLiteral(fromId)}], CAST([] AS VARCHAR[]), CAST([] AS VARCHAR[]), 0
           UNION ALL
           SELECT CASE WHEN e.source_id = b.current_id THEN e.target_id ELSE e.source_id END,
                  list_append(b.path_ids, CASE WHEN e.source_id = b.current_id THEN e.target_id ELSE e.source_id END),
                  list_append(b.edge_ids, e.edge_id), list_append(b.edge_types, e.edge_type), b.depth + 1
           FROM bfs b JOIN route_edges e ON e.source_id = b.current_id OR e.target_id = b.current_id
           WHERE b.depth < ${maxHops}
             AND NOT list_contains(b.path_ids, CASE WHEN e.source_id = b.current_id THEN e.target_id ELSE e.source_id END)
         )
         SELECT path_ids, edge_ids, edge_types, depth FROM bfs
         WHERE current_id = ${sqlLiteral(toId)} ORDER BY depth, array_to_string(path_ids, '|') LIMIT 3`,
        ['nodes.parquet', 'edges.parquet'],
      )
      const normalized = results.map(route => ({
        path_ids: Array.from(route.path_ids), edge_ids: Array.from(route.edge_ids),
        edge_types: Array.from(route.edge_types) as RelationshipType[], depth: Number(route.depth),
      }))
      if (id !== requestId.current || startedContext !== contextRef.current) return
      setRoutes(normalized); setNotFound(!normalized.length)
      if (normalized.length) setSearchParams({ from: fromId, to: toId })
    } catch (error) {
      if (id === requestId.current && startedContext === contextRef.current) setSearchError(error instanceof Error ? error.message : String(error))
    } finally { if (id === requestId.current) setSearching(false) }
  }

  function swapEndpoints() {
    setFromId(toId); setToId(fromId); setRoutes([]); setNotFound(false)
  }

  function surpriseMe() {
    const companies = allNodes.filter(node => node.in_nifty100 && ['company', 'bank'].includes(node.node_type))
    if (companies.length < 2) return
    const first = companies[Math.floor(Math.random() * companies.length)]
    let second = companies[Math.floor(Math.random() * companies.length)]
    while (second.node_id === first.node_id) second = companies[Math.floor(Math.random() * companies.length)]
    setFromId(first.node_id); setToId(second.node_id); setRoutes([]); setNotFound(false)
  }

  const activeRoute = routes[selectedRoute]
  const routeEdges = useMemo<PathEdge[]>(() => (activeRoute?.edge_ids ?? []).flatMap(edgeId => {
    const edge = edgeMap.get(edgeId)
    if (!edge) return []
    const metadata = parseMetadata(edge.metadata_json)
    const sourceId = typeof metadata.source_id === 'string' ? metadata.source_id : ''
    return [{ ...edge, metadata, sourceRecord: sourceMap.get(sourceId) }]
  }), [activeRoute, edgeMap, sourceMap])

  const chartOption = useMemo(() => {
    if (!activeRoute) return {}
    const count = activeRoute.path_ids.length
    const data = activeRoute.path_ids.map((id, index) => {
      const node = nodeMap.get(id)
      const isEndpoint = index === 0 || index === count - 1
      return {
        id, name: compactName(node?.name ?? id), fullName: node?.name ?? id,
        subtitle: node ? nodeSubtitle(node) : '', nodeType: node?.node_type ?? '',
        x: count === 1 ? 50 : 8 + index * (84 / (count - 1)), y: 50 + (index > 0 && index < count - 1 ? (index % 2 ? -14 : 14) : 0),
        symbol: node?.node_type === 'director' ? 'circle' : 'roundRect', symbolSize: isEndpoint ? 58 : node?.node_type === 'director' ? 42 : 48,
        itemStyle: { color: NODE_COLORS[node?.node_type ?? ''] ?? '#64748b', borderColor: isEndpoint ? '#f8fafc' : '#cbd5e1', borderWidth: isEndpoint ? 4 : 2, shadowBlur: isEndpoint ? 22 : 10, shadowColor: NODE_COLORS[node?.node_type ?? ''] ?? '#64748b' },
        label: { show: true, position: index % 2 ? 'top' : 'bottom', distance: 10, formatter: `{name|${compactName(node?.name ?? id)}}\n{meta|${node?.node_type === 'director' && node.din ? `DIN ${node.din}` : (node?.node_type ?? '').replaceAll('_', ' ')}}`, rich: { name: { color: '#e2e8f0', fontWeight: 600, fontSize: 11 }, meta: { color: '#94a3b8', fontSize: 9, padding: [3, 0, 0, 0] } } },
      }
    })
    const links = routeEdges.map((edge, index) => ({
      source: activeRoute.path_ids[index], target: activeRoute.path_ids[index + 1],
      edge_type: RELATIONSHIPS[edge.edge_type as RelationshipType]?.label ?? edge.edge_type,
      label: { show: true, formatter: RELATIONSHIPS[edge.edge_type as RelationshipType]?.short ?? edge.edge_type, color: '#cbd5e1', fontSize: 9, backgroundColor: '#0f172a', padding: [3, 5], borderRadius: 4 },
      lineStyle: { color: RELATIONSHIPS[edge.edge_type as RelationshipType]?.color ?? '#64748b', width: 3, curveness: index % 2 ? -0.08 : 0.08, shadowBlur: 8, shadowColor: RELATIONSHIPS[edge.edge_type as RelationshipType]?.color ?? '#64748b' },
    }))
    return {
      backgroundColor: '#05070f', animationDuration: 900, animationEasing: 'cubicOut',
      tooltip: { trigger: 'item', confine: true, backgroundColor: '#0f172a', borderColor: '#334155', textStyle: { color: '#e2e8f0', fontSize: 11 }, formatter: (params: { dataType: string; data: { fullName?: string; subtitle?: string; edge_type?: string } }) => params.dataType === 'node' ? `<b>${escapeHtml(params.data.fullName ?? '')}</b><br/>${escapeHtml(params.data.subtitle ?? '')}` : params.data.edge_type ?? 'Relationship' },
      series: [{ type: 'graph', layout: 'none', roam: true, left: 60, right: 60, top: 85, bottom: 85, data, links, edgeSymbol: ['none', 'none'], edgeSymbolSize: [0, 8], emphasis: { focus: 'adjacency', lineStyle: { width: 5 } } }],
    }
  }, [activeRoute, nodeMap, routeEdges])

  const evidenceCount = new Set(routeEdges.map(edge => edge.sourceRecord?.canonical_url).filter(Boolean)).size
  const fallbackCount = new Set(routeEdges.filter(edge => edge.edge_type === 'board_member' && edge.sourceRecord?.is_fallback).map(edge => edge.target_id)).size

  function relationshipText(edge: PathEdge, index: number) {
    const left = nodeMap.get(activeRoute.path_ids[index])
    const right = nodeMap.get(activeRoute.path_ids[index + 1])
    if (!left || !right) return RELATIONSHIPS[edge.edge_type as RelationshipType]?.label ?? edge.edge_type
    if (edge.edge_type === 'board_member') {
      const director = left.node_type === 'director' ? left : right
      const company = left.node_type === 'director' ? right : left
      const role = typeof edge.metadata.raw_designation === 'string' ? edge.metadata.raw_designation : 'Director'
      return `${director.name} ${edge.metadata.appointment_status === 'former' ? 'served' : 'serves at the source period'} as ${role} at ${company.name}${edge.metadata.appointment_status === 'former' && edge.metadata.cessation_date ? ` (ceased ${String(edge.metadata.cessation_date)})` : ''}`
    }
    if (edge.edge_type === 'subsidiary') return `${left.name} and ${right.name} are connected through a disclosed subsidiary relationship`
    if (edge.edge_type === 'promoter_holding') return `${left.name} and ${right.name} are connected by a disclosed ownership relationship${typeof edge.metadata.value === 'number' && edge.metadata.unit === 'percent' ? ` (${edge.metadata.value.toFixed(1)}%)` : ''}`
    if (edge.edge_type === 'same_auditor') return `${left.name} and ${right.name} are connected through the disclosed audit network`
    return `${left.name} connects to ${right.name}`
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div><h1 className="text-xl font-bold text-slate-800">Path Finder</h1><p className="mt-1 max-w-3xl text-sm text-slate-600">Discover how companies, directors and verified corporate entities connect, with source evidence for each hop. Fallback board rosters do not establish current membership at the cutoff.</p></div>
        <button type="button" onClick={surpriseMe} disabled={!allNodes.length} className="self-start rounded-full border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-medium text-violet-700 hover:bg-violet-100 disabled:opacity-40">✦ Surprise me</button>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-end">
          <EntitySearch id="path-from" label="Start" selected={fromNode} search={fromSearch} onSearch={setFromSearch} onSelect={node => { setFromId(node?.node_id ?? ''); setRoutes([]) }} options={matches(fromSearch)} />
          <button type="button" onClick={swapEndpoints} disabled={!fromId && !toId} aria-label="Swap endpoints" className="mx-auto h-9 w-9 rounded-full border border-slate-200 bg-slate-50 text-lg text-slate-500 hover:border-indigo-300 hover:text-indigo-600 disabled:opacity-30">⇄</button>
          <EntitySearch id="path-to" label="Destination" selected={toNode} search={toSearch} onSearch={setToSearch} onSelect={node => { setToId(node?.node_id ?? ''); setRoutes([]) }} options={matches(toSearch)} />
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
          <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Route mode</span>
          {([['all', 'Everything'], ['board', 'Boardroom only'], ['corporate', 'Corporate links']] as [Exclude<RouteMode, 'custom'>, string][]).map(([key, label]) => <button type="button" aria-pressed={mode === key} key={key} onClick={() => selectMode(key)} className={`rounded-full border px-2.5 py-1 text-xs ${mode === key ? 'border-slate-700 bg-slate-800 text-white' : 'border-slate-200 text-slate-500 hover:bg-slate-50'}`}>{label}</button>)}
          <span className="mx-1 hidden h-5 w-px bg-slate-200 sm:block" />
          {Object.entries(RELATIONSHIPS).map(([key, config]) => { const type = key as RelationshipType; const active = activeTypes.includes(type); return <button type="button" aria-pressed={active} key={key} onClick={() => toggleType(type)} className={`rounded-full border px-2.5 py-1 text-xs ${active ? config.button : 'border-slate-200 bg-white text-slate-400'}`}>{active ? '●' : '○'} {config.short}</button> })}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-slate-500">
          <label className="inline-flex items-center gap-2"><input type="checkbox" checked={niftyOnly} onChange={event => { setNiftyOnly(event.target.checked); setRoutes([]) }} className="accent-indigo-600" />Keep company hops inside NIFTY 100</label>
          <label className="inline-flex items-center gap-2"><input type="checkbox" checked={includeFormer} onChange={event => { setIncludeFormer(event.target.checked); setRoutes([]) }} className="accent-indigo-600" />Include ceased appointments</label>
          <label className="inline-flex items-center gap-2">Maximum hops <select value={maxHops} onChange={event => { setMaxHops(Number(event.target.value)); setRoutes([]) }} className="rounded border border-slate-200 bg-white px-2 py-1">{[3, 4, 5, 6].map(value => <option key={value}>{value}</option>)}</select></label>
          <button type="button" onClick={findPath} disabled={!fromNode || !toNode || fromId === toId || !activeTypes.length || searching || loading || resource.loading} className="ml-auto rounded-lg bg-indigo-600 px-5 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-700 disabled:opacity-40">{searching ? 'Tracing connections…' : 'Find connection →'}</button>
        </div>
      </div>

      <DataStatus loading={dbLoading || resource.loading} error={dbError ?? resource.error} retry={dbError ? retryDB : resource.retry} label="path datasets" />
      <DataStatus loading={false} error={searchError} retry={() => void findPath()} label="connection search" />
      {notFound && <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><b>No route found.</b> Try Everything mode, allow outside-universe company hops, include ceased appointments, or increase the hop limit.</div>}

      {activeRoute && <>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[['Separation', `${activeRoute.depth} hop${activeRoute.depth === 1 ? '' : 's'}`], ['Entities', String(activeRoute.path_ids.length)], ['Primary evidence', String(evidenceCount)], ['Fallback rosters', String(fallbackCount)]].map(([label, value]) => <div key={label} className="rounded-lg border border-slate-200 bg-white p-3"><div className="text-lg font-bold text-slate-800">{value}</div><div className="text-[11px] text-slate-500">{label}</div></div>)}
        </div>

        {routes.length > 1 && <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-slate-500">Alternative routes (fewest hops first):</span>{routes.map((route, index) => <button type="button" aria-pressed={selectedRoute === index} key={`${route.path_ids.join('|')}::${route.edge_ids.join('|')}`} onClick={() => setSelectedRoute(index)} className={`rounded-full border px-2.5 py-1 text-xs ${selectedRoute === index ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-slate-200 bg-white text-slate-500'}`}>Route {index + 1} · {route.depth} hops</button>)}</div>}

        <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#05070f] shadow-xl">
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-800 bg-slate-950 px-4 py-2 text-[10px] text-slate-400"><span className="font-semibold uppercase tracking-widest text-slate-300">Connection trail</span>{Object.entries(NODE_COLORS).filter(([type]) => activeRoute.path_ids.some(id => nodeMap.get(id)?.node_type === type)).map(([type, color]) => <span key={type} className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />{type.replaceAll('_', ' ')}</span>)}</div>
          <ReactECharts option={chartOption} style={{ height: 360, width: '100%' }} notMerge />
          <div className="border-t border-slate-800 px-4 py-2 text-center text-[10px] text-slate-500">Drag to pan · scroll to zoom · hover for details. Connections are traversed in either direction; this trail does not imply ownership direction.</div>
        </div>

        <div className="space-y-3">
          <h2 className="text-sm font-bold text-slate-700">Why each hop exists</h2>
          {routeEdges.map((edge, index) => {
            const relation = RELATIONSHIPS[edge.edge_type as RelationshipType]
            const appointmentDate = typeof edge.metadata.appointment_date === 'string' ? edge.metadata.appointment_date : ''
            const source = edge.sourceRecord
            return <div key={edge.edge_id} className="grid gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-[2.25rem_minmax(0,1fr)_auto] sm:items-start">
              <div className="flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold text-white" style={{ backgroundColor: relation?.color ?? '#64748b' }}>{index + 1}</div>
              <div><div className="text-sm font-semibold text-slate-800">{relationshipText(edge, index)}</div><div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-500"><span>{relation?.label ?? edge.edge_type}</span><span>Relationship year {edge.year}</span>{appointmentDate && <span>Appointed {appointmentDate}</span>}{source?.reporting_period && <span>{source.reporting_period}</span>}{source?.observed_as_of && <span>Observed {source.observed_as_of}</span>}{source?.is_fallback && <span className="text-amber-600">Fallback source</span>}</div></div>
              {source?.canonical_url ? <a href={source.canonical_url} target="_blank" rel="noreferrer" className="text-xs font-medium text-indigo-600 hover:underline">View evidence ↗</a> : <span className="text-[10px] text-amber-700">Source link unavailable</span>}
            </div>
          })}
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {[fromNode, toNode].filter((node): node is EnrichedNode => Boolean(node)).map(node => <div key={node.node_id} className="rounded-lg border border-slate-200 bg-white p-4"><div className="flex items-start justify-between gap-2"><div><h3 className="font-bold text-slate-800">{node.name}</h3><p className="text-xs text-slate-500">{nodeSubtitle(node)}</p></div><span className="rounded bg-slate-100 px-2 py-1 text-[10px] text-slate-500">Combined community #{node.community_id}</span></div><div className="mt-3 grid grid-cols-3 gap-2 text-center"><div><b className="block text-sm text-slate-800">{node.degree}</b><span className="text-[10px] text-slate-400">combined links</span></div><div><b className="block text-sm text-slate-800">{node.board_degree}</b><span className="text-[10px] text-slate-400">board links</span></div><div><b className="block text-sm text-slate-800">{(activeTypes.length === 1 && activeTypes[0] === 'board_member' ? node.board_betweenness_centrality : node.betweenness_centrality).toFixed(3)}</b><span className="text-[10px] text-slate-400">{activeTypes.length === 1 && activeTypes[0] === 'board_member' ? 'board bridge score' : 'combined bridge score'}</span></div></div>{(node.market_cap_cr ?? 0) > 0 && <div className="mt-3 border-t border-slate-100 pt-2 text-xs text-slate-500">Market cap ₹{node.market_cap_cr!.toLocaleString('en-IN', { maximumFractionDigits: 0 })} cr{node.revenue_cr ? ` · Revenue ₹${node.revenue_cr.toLocaleString('en-IN', { maximumFractionDigits: 0 })} cr` : ''}</div>}</div>)}
        </div>
      </>}

      {!activeRoute && !notFound && !resource.error && !dbError && !searchError && <div className="rounded-xl border border-dashed border-slate-300 bg-gradient-to-br from-indigo-50 via-white to-violet-50 px-6 py-12 text-center"><div className="text-4xl">⌁</div><h2 className="mt-2 font-bold text-slate-700">Pick two entities and reveal their connection trail</h2><p className="mx-auto mt-1 max-w-lg text-xs text-slate-500">Search by company, director name, ticker or DIN. The route engine uses appointments current in their cited rosters by default. Fallback source periods remain visible and do not establish membership at the cutoff.</p></div>}
    </div>
  )
}
