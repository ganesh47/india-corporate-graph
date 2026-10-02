import { useCallback, useEffect, useMemo, useState } from 'react'
import { useDuckDB } from '../db/useDuckDB'
import { GraphCanvas, SIZE_BY_OPTIONS, type SizeBy } from '../components/GraphCanvas'
import { NodePanel } from '../components/NodePanel'
import { EdgeFilterBar } from '../components/EdgeFilterBar'
import { useAsyncData } from '../db/useAsyncData'
import { DataStatus } from '../components/DataStatus'
import { currentBoardEdge, isCompany, metricMap as buildMetricMap, numericNode, selectGraph } from '../lib/graph'
import type { GraphNode, GraphEdge, GraphMetric, BoardMetric, EvidenceSource, FilterState } from '../types'

const PRESETS: Record<string, FilterState> = {
  board: {
    edgeTypes: ['board_member'], yearMin: 2026, yearMax: 2026,
    sectors: [], groupNames: [], nodeTypes: ['company', 'bank', 'director'],
  },
  ownership: {
    edgeTypes: ['subsidiary', 'promoter_holding'], yearMin: 2021, yearMax: 2026,
    sectors: [], groupNames: [], nodeTypes: ['company', 'bank', 'promoter_group'],
  },
  assurance: {
    edgeTypes: ['same_auditor'], yearMin: 2025, yearMax: 2025,
    sectors: [], groupNames: [], nodeTypes: ['company', 'bank', 'audit_firm'],
  },
  combined: {
    edgeTypes: ['board_member', 'subsidiary', 'promoter_holding', 'same_auditor'],
    yearMin: 2021, yearMax: 2026, sectors: [], groupNames: [],
    nodeTypes: ['company', 'bank', 'director', 'promoter_group', 'audit_firm'],
  },
}

export function NetworkExplorer() {
  const { query, ready, dbLoading, dbError, retryDB } = useDuckDB()
  const [filters, setFilters] = useState<FilterState>(PRESETS.board)
  const [preset, setPreset] = useState('board')
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [colorBy, setColorBy] = useState<'group' | 'sector' | 'node_type' | 'auditor'>('node_type')
  const [sizeBy, setSizeBy] = useState<SizeBy>('degree')
  const [search, setSearch] = useState('')
  const [niftyOnly, setNiftyOnly] = useState(true)
  const load = useCallback(async () => {
    const [nodes, edges, combined, board, sources] = await Promise.all([
      query<GraphNode>(`SELECT n.*, d.din, f.employees, f.revenue_cr, f.book_value_cr, f.total_debt_cr, f.metadata_json
        FROM parquet_scan('nodes.parquet') n
        LEFT JOIN parquet_scan('directors.parquet') d ON n.node_id = d.director_key
        LEFT JOIN parquet_scan('fundamentals.parquet') f ON n.node_id = f.node_id`, ['nodes.parquet', 'directors.parquet', 'fundamentals.parquet']),
      query<GraphEdge>(`SELECT * FROM parquet_scan('edges.parquet')`, ['edges.parquet']),
      query<GraphMetric>(`SELECT * FROM parquet_scan('graph_metrics.parquet')`, ['graph_metrics.parquet']),
      query<BoardMetric>(`SELECT * FROM parquet_scan('board_metrics.parquet')`, ['board_metrics.parquet']),
      query<EvidenceSource>(`SELECT * FROM parquet_scan('sources.parquet')`, ['sources.parquet']),
    ])
    return { nodes: nodes.map(numericNode), edges: edges.map(edge => ({ ...edge, weight: Number(edge.weight), year: Number(edge.year) })), combined, board, sources }
  }, [query])
  const resource = useAsyncData(ready, load, { nodes: [] as GraphNode[], edges: [] as GraphEdge[], combined: [] as GraphMetric[], board: [] as BoardMetric[], sources: [] as EvidenceSource[] })
  const { nodes: allNodes, edges: allEdges, combined, board, sources } = resource.data
  const scope = filters.edgeTypes.length === 1 && filters.edgeTypes[0] === 'board_member' ? 'board' : 'combined'
  const metricsMap = useMemo(() => buildMetricMap(combined, board, scope), [combined, board, scope])
  const sizeOptions = SIZE_BY_OPTIONS.filter(option => scope !== 'board' || !['pagerank', 'clustering'].includes(option.value))
  useEffect(() => { if (scope === 'board' && ['pagerank', 'clustering'].includes(sizeBy)) setSizeBy('degree') }, [scope, sizeBy])
  const sectors = useMemo(() => [...new Set(allNodes.filter(isCompany).map(node => node.sector).filter(Boolean))].sort(), [allNodes])
  const groups = useMemo(() => [...new Set(allNodes.filter(isCompany).map(node => node.group_name).filter(Boolean))].sort(), [allNodes])
  const { nodes, edges } = useMemo(() => selectGraph(allNodes, allEdges, filters, niftyOnly, search), [allNodes, allEdges, filters, niftyOnly, search])
  const sourceMap = useMemo(() => new Map(sources.map(source => [source.source_id, source])), [sources])
  const nodesMap = useMemo(() => new Map(nodes.map(node => [node.node_id, node])), [nodes])
  const selectedNode = selectedNodeId ? nodesMap.get(selectedNodeId) ?? null : null
  const selectedMetric = selectedNodeId ? metricsMap[selectedNodeId] ?? null : null

  function applyPreset(key: string) {
    setPreset(key)
    setFilters(PRESETS[key])
    setSearch('')
    setSelectedNodeId(null)
    if (key === 'board') { setColorBy('node_type'); setSizeBy('degree') }
    if (key === 'assurance') setColorBy('auditor')
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-800">Network Explorer</h1>
          <p className="text-sm text-slate-600 mt-1">Explore the board dataset pinned to 9 August 2026 alongside source-dated ownership and assurance relationships. Board links include fallback rosters; current in a source does not establish membership at the cutoff.</p>
        </div>
        <div className="flex flex-wrap gap-1">
          {Object.entries({ board: 'Board snapshot', ownership: 'Ownership', assurance: 'Auditors', combined: 'Combined' }).map(([key, label]) => (
            <button aria-pressed={preset === key} key={key} onClick={() => applyPreset(key)} className={`text-xs px-3 py-1.5 rounded border ${preset === key ? 'bg-slate-800 text-white border-slate-800' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <input aria-label="Search network entities" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search company, director, DIN or node ID…" className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" />
        <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
          <input type="checkbox" checked={niftyOnly} onChange={event => setNiftyOnly(event.target.checked)} className="accent-indigo-600" />
          NIFTY 100 companies only
        </label>
      </div>

      <p className="text-xs text-slate-500">Group classification coverage: {allNodes.filter(node => node.in_nifty100 && node.group_name).length}/{allNodes.filter(node => node.in_nifty100).length || 100}. Unclassified companies remain available under All groups.</p>
      <EdgeFilterBar filters={filters} sectors={sectors} groups={groups} onChange={next => { setPreset('custom'); setFilters(next) }} />

      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
        <span className="rounded bg-indigo-50 px-2 py-1 text-indigo-700">{nodes.length.toLocaleString('en-IN')} visible nodes</span>
        <span className="rounded bg-slate-100 px-2 py-1">{edges.length.toLocaleString('en-IN')} relationships</span>
        <span className="ml-auto">Color</span>
        <select aria-label="Color network nodes by" value={colorBy} onChange={event => setColorBy(event.target.value as typeof colorBy)} className="rounded border border-slate-200 bg-white px-2 py-1">
          <option value="node_type">Entity type</option><option value="group">Group</option><option value="sector">Sector</option><option value="auditor">Auditor</option>
        </select>
        <span>Size</span>
        <select aria-label="Size network nodes by" value={sizeBy} onChange={event => setSizeBy(event.target.value as SizeBy)} className="rounded border border-slate-200 bg-white px-2 py-1">
          {sizeOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </div>

      <p className="text-xs text-slate-500">{scope === 'board' ? 'Board snapshot' : 'Combined graph'} metrics use unweighted verified topology across the full scope. Filters change displayed connections, not the reference metrics. Company filters retain adjacent entities. Board relationship years refer to the pinned snapshot; corporate years refer to source observations.</p>
      <DataStatus loading={dbLoading || resource.loading} error={dbError ?? resource.error} retry={dbError ? retryDB : resource.retry} label="graph data" />
      {!dbLoading && !resource.loading && !dbError && !resource.error && edges.length === 0 && <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{filters.edgeTypes.some(type => type !== 'board_member') && !allEdges.some(edge => edge.edge_type !== 'board_member' && currentBoardEdge(edge)) ? 'No verified corporate relationships are available. Unsupported claims are excluded; choose Board snapshot to explore the published boards.' : 'No verified connected relationships match these filters.'}</div>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0 overflow-hidden rounded-lg border border-slate-200 bg-white">
          <GraphCanvas nodes={nodes} edges={edges} metrics={metricsMap} colorBy={colorBy} sizeBy={sizeBy} onNodeClick={setSelectedNodeId} selectedNodeId={selectedNodeId} height={560} />
        </div>
        <NodePanel node={selectedNode} metric={selectedMetric} edges={edges} allNodes={nodesMap} sources={sourceMap} onClose={() => setSelectedNodeId(null)} />
      </div>
    </div>
  )
}
