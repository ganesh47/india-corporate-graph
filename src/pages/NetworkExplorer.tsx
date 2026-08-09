import { useEffect, useMemo, useState } from 'react'
import { useDuckDB } from '../db/useDuckDB'
import { GraphCanvas, SIZE_BY_OPTIONS, type SizeBy } from '../components/GraphCanvas'
import { NodePanel } from '../components/NodePanel'
import { EdgeFilterBar } from '../components/EdgeFilterBar'
import type { GraphNode, GraphEdge, GraphMetric, FilterState } from '../types'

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

function numericNode(node: GraphNode): GraphNode {
  return {
    ...node,
    market_cap_cr: Number(node.market_cap_cr),
    employees: node.employees != null ? Number(node.employees) : undefined,
    revenue_cr: node.revenue_cr != null ? Number(node.revenue_cr) : undefined,
    book_value_cr: node.book_value_cr != null ? Number(node.book_value_cr) : undefined,
    total_debt_cr: node.total_debt_cr != null ? Number(node.total_debt_cr) : undefined,
  }
}

function currentBoardEdge(edge: GraphEdge) {
  return edge.edge_type !== 'board_member' || edge.metadata_json.includes('"appointment_status": "current"')
}

export function NetworkExplorer() {
  const { query, ready, loading } = useDuckDB()
  const [allNodes, setAllNodes] = useState<GraphNode[]>([])
  const [allEdges, setAllEdges] = useState<GraphEdge[]>([])
  const [metricsArr, setMetricsArr] = useState<GraphMetric[]>([])
  const [filters, setFilters] = useState<FilterState>(PRESETS.board)
  const [preset, setPreset] = useState('board')
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [colorBy, setColorBy] = useState<'group' | 'sector' | 'node_type' | 'auditor'>('node_type')
  const [sizeBy, setSizeBy] = useState<SizeBy>('degree')
  const [search, setSearch] = useState('')
  const [niftyOnly, setNiftyOnly] = useState(true)
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    if (!ready) return
    let cancelled = false
    async function load() {
      try {
        const [nodes, edges, metrics] = await Promise.all([
          query<GraphNode>(
            `SELECT n.*, f.employees, f.revenue_cr, f.book_value_cr, f.total_debt_cr
             FROM parquet_scan('nodes.parquet') n
             LEFT JOIN parquet_scan('fundamentals.parquet') f ON n.node_id = f.node_id`,
            ['nodes.parquet', 'fundamentals.parquet'],
          ),
          query<GraphEdge>(`SELECT * FROM parquet_scan('edges.parquet')`, ['edges.parquet']),
          query<GraphMetric>(`SELECT * FROM parquet_scan('graph_metrics.parquet')`, ['graph_metrics.parquet']),
        ])
        if (cancelled) return
        setAllNodes(nodes.map(numericNode))
        setAllEdges(edges.map(edge => ({ ...edge, weight: Number(edge.weight), year: Number(edge.year) })))
        setMetricsArr(metrics.map(metric => ({
          ...metric,
          degree: Number(metric.degree), in_degree: Number(metric.in_degree), out_degree: Number(metric.out_degree),
          betweenness_centrality: Number(metric.betweenness_centrality), pagerank: Number(metric.pagerank),
          clustering_coefficient: Number(metric.clustering_coefficient), community_id: Number(metric.community_id),
        })))
      } catch (error) {
        console.error(error)
        if (!cancelled) setLoadError('The graph datasets could not be loaded. Please refresh and try again.')
      }
    }
    load()
    return () => { cancelled = true }
  }, [ready, query])

  const metricsMap = useMemo(() => Object.fromEntries(metricsArr.map(metric => [metric.node_id, metric])), [metricsArr])
  const sectors = useMemo(() => [...new Set(allNodes.map(node => node.sector).filter(Boolean))].sort(), [allNodes])
  const groups = useMemo(() => [...new Set(allNodes.map(node => node.group_name).filter(Boolean))].sort(), [allNodes])

  const { nodes, edges } = useMemo(() => {
    if (!filters.edgeTypes.length || !filters.nodeTypes.length) return { nodes: [], edges: [] }
    const candidateIds = new Set(
      allNodes.filter(node =>
        filters.nodeTypes.includes(node.node_type) &&
        (!filters.sectors.length || filters.sectors.includes(node.sector)) &&
        (!filters.groupNames.length || filters.groupNames.includes(node.group_name)) &&
        (!niftyOnly || !['company', 'bank', 'external_company'].includes(node.node_type) || node.in_nifty100 === true),
      ).map(node => node.node_id),
    )
    let filteredEdges = allEdges.filter(edge =>
      filters.edgeTypes.includes(edge.edge_type) && edge.year >= filters.yearMin && edge.year <= filters.yearMax &&
      candidateIds.has(edge.source_id) && candidateIds.has(edge.target_id) && currentBoardEdge(edge),
    )
    let visibleIds = new Set(filteredEdges.flatMap(edge => [edge.source_id, edge.target_id]))

    const needle = search.trim().toLocaleLowerCase()
    if (needle) {
      const matches = new Set(allNodes.filter(node =>
        candidateIds.has(node.node_id) && (`${node.name} ${node.node_id}`).toLocaleLowerCase().includes(needle),
      ).map(node => node.node_id))
      const neighborhood = new Set(matches)
      for (const edge of filteredEdges) {
        if (matches.has(edge.source_id) || matches.has(edge.target_id)) {
          neighborhood.add(edge.source_id); neighborhood.add(edge.target_id)
        }
      }
      filteredEdges = filteredEdges.filter(edge => neighborhood.has(edge.source_id) && neighborhood.has(edge.target_id))
      visibleIds = neighborhood
    }
    return {
      nodes: allNodes.filter(node => visibleIds.has(node.node_id)),
      edges: filteredEdges,
    }
  }, [allNodes, allEdges, filters, niftyOnly, search])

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
          <p className="text-sm text-slate-600 mt-1">Explore the 9 August 2026 board snapshot alongside ownership and assurance relationships.</p>
        </div>
        <div className="flex flex-wrap gap-1">
          {Object.entries({ board: 'Board snapshot', ownership: 'Ownership', assurance: 'Auditors', combined: 'Combined' }).map(([key, label]) => (
            <button key={key} onClick={() => applyPreset(key)} className={`text-xs px-3 py-1.5 rounded border ${preset === key ? 'bg-slate-800 text-white border-slate-800' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search company, director, DIN or node ID…" className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" />
        <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
          <input type="checkbox" checked={niftyOnly} onChange={event => setNiftyOnly(event.target.checked)} className="accent-indigo-600" />
          NIFTY 100 companies only
        </label>
      </div>

      <EdgeFilterBar filters={filters} sectors={sectors} groups={groups} onChange={next => { setPreset('custom'); setFilters(next) }} />

      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
        <span className="rounded bg-indigo-50 px-2 py-1 text-indigo-700">{nodes.length.toLocaleString('en-IN')} visible nodes</span>
        <span className="rounded bg-slate-100 px-2 py-1">{edges.length.toLocaleString('en-IN')} relationships</span>
        <span className="ml-auto">Color</span>
        <select value={colorBy} onChange={event => setColorBy(event.target.value as typeof colorBy)} className="rounded border border-slate-200 bg-white px-2 py-1">
          <option value="node_type">Entity type</option><option value="group">Group</option><option value="sector">Sector</option><option value="auditor">Auditor</option>
        </select>
        <span>Size</span>
        <select value={sizeBy} onChange={event => setSizeBy(event.target.value as SizeBy)} className="rounded border border-slate-200 bg-white px-2 py-1">
          {SIZE_BY_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </div>

      {loading && <div className="py-8 text-center text-sm text-slate-400">Loading graph data…</div>}
      {loadError && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{loadError}</div>}
      {!loading && !loadError && edges.length === 0 && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">No connected relationships match these filters.</div>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0 overflow-hidden rounded-lg border border-slate-200 bg-white">
          <GraphCanvas nodes={nodes} edges={edges} metrics={metricsMap} colorBy={colorBy} sizeBy={sizeBy} onNodeClick={setSelectedNodeId} selectedNodeId={selectedNodeId} height={560} />
        </div>
        <NodePanel node={selectedNode} metric={selectedMetric} edges={edges} allNodes={nodesMap} onClose={() => setSelectedNodeId(null)} />
      </div>
    </div>
  )
}
