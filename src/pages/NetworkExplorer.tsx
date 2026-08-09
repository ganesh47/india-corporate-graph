import { useEffect, useMemo, useState } from 'react'
import { useDuckDB } from '../db/useDuckDB'
import { GraphCanvas, SIZE_BY_OPTIONS, type SizeBy } from '../components/GraphCanvas'
import { NodePanel } from '../components/NodePanel'
import { EdgeFilterBar } from '../components/EdgeFilterBar'
import type { GraphNode, GraphEdge, GraphMetric, FilterState } from '../types'

const DEFAULT_FILTERS: FilterState = {
  edgeTypes: ['board_member', 'subsidiary', 'lending', 'equity_investment', 'promoter_holding'],
  yearMin: 2021,
  yearMax: 2025,
  sectors: [],
  groupNames: [],
  nodeTypes: ['company', 'director', 'bank', 'promoter_group', 'fund'],
}

const AUDIT_FILTERS: FilterState = {
  edgeTypes: ['same_auditor'],
  yearMin: 2021,
  yearMax: 2025,
  sectors: [],
  groupNames: [],
  nodeTypes: ['company', 'audit_firm'],
}

export function NetworkExplorer() {
  const { query, ready, loading } = useDuckDB()
  const [nodes, setNodes] = useState<GraphNode[]>([])
  const [edges, setEdges] = useState<GraphEdge[]>([])
  const [metricsArr, setMetricsArr] = useState<GraphMetric[]>([])
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [colorBy, setColorBy] = useState<'group' | 'sector' | 'node_type' | 'auditor'>('group')
  const [sizeBy, setSizeBy] = useState<SizeBy>('market_cap')

  const metricsMap = useMemo(
    () => Object.fromEntries(metricsArr.map(m => [m.node_id, m])),
    [metricsArr],
  )
  const nodesMap = useMemo(
    () => new Map(nodes.map(n => [n.node_id, n])),
    [nodes],
  )

  const sectors = useMemo(() => [...new Set(nodes.map(n => n.sector).filter(Boolean))].sort(), [nodes])
  const groups = useMemo(() => [...new Set(nodes.map(n => n.group_name).filter(Boolean))].sort(), [nodes])

  useEffect(() => {
    if (!ready) return
    let cancelled = false
    async function load() {
      try {
        const ntInClause = filters.nodeTypes.map(t => `'${t}'`).join(',')
        const etInClause = filters.edgeTypes.map(t => `'${t}'`).join(',')

        const [ns, ms] = await Promise.all([
          query<GraphNode>(
            `SELECT n.*, m.degree, m.betweenness_centrality, m.pagerank, m.clustering_coefficient, m.community_id,
                    f.employees, f.revenue_cr, f.book_value_cr, f.total_debt_cr
             FROM parquet_scan('nodes.parquet') n
             LEFT JOIN parquet_scan('graph_metrics.parquet') m ON n.node_id = m.node_id
             LEFT JOIN parquet_scan('fundamentals.parquet') f ON n.node_id = f.node_id
             WHERE n.node_type IN (${ntInClause})
               ${filters.sectors.length ? `AND n.sector IN (${filters.sectors.map(s => `'${s}'`).join(',')})` : ''}
               ${filters.groupNames.length ? `AND n.group_name IN (${filters.groupNames.map(g => `'${g}'`).join(',')})` : ''}`,
            ['nodes.parquet', 'graph_metrics.parquet', 'fundamentals.parquet'],
          ),
          query<GraphMetric>(
            `SELECT * FROM parquet_scan('graph_metrics.parquet')`,
            ['graph_metrics.parquet'],
          ),
        ])

        const nodeIds = new Set(ns.map(n => n.node_id))

        const es = await query<GraphEdge>(
          `SELECT * FROM parquet_scan('edges.parquet')
           WHERE edge_type IN (${etInClause})
             AND year >= ${filters.yearMin} AND year <= ${filters.yearMax}`,
          ['edges.parquet'],
        )

        const filteredEdges = es.filter(
          e => nodeIds.has(e.source_id) && nodeIds.has(e.target_id),
        )

        if (!cancelled) {
          setNodes(ns.map(n => ({
            ...n,
            market_cap_cr: Number(n.market_cap_cr),
            employees: n.employees != null ? Number(n.employees) : undefined,
            revenue_cr: n.revenue_cr != null ? Number(n.revenue_cr) : undefined,
            book_value_cr: n.book_value_cr != null ? Number(n.book_value_cr) : undefined,
            total_debt_cr: n.total_debt_cr != null ? Number(n.total_debt_cr) : undefined,
          })))
          setEdges(filteredEdges.map(e => ({ ...e, weight: Number(e.weight), year: Number(e.year) })))
          setMetricsArr(ms.map(m => ({
            ...m,
            degree: Number(m.degree),
            in_degree: Number(m.in_degree),
            out_degree: Number(m.out_degree),
            betweenness_centrality: Number(m.betweenness_centrality),
            pagerank: Number(m.pagerank),
            clustering_coefficient: Number(m.clustering_coefficient),
            community_id: Number(m.community_id),
          })))
        }
      } catch (e) {
        console.error(e)
      }
    }
    load()
    return () => { cancelled = true }
  }, [ready, query, filters])

  const selectedNode = selectedNodeId ? nodesMap.get(selectedNodeId) ?? null : null
  const selectedMetric = selectedNodeId ? metricsMap[selectedNodeId] ?? null : null

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-800">Network Explorer</h1>
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span>Color by:</span>
          {(['group', 'sector', 'node_type', 'auditor'] as const).map(c => (
            <button
              key={c}
              onClick={() => {
                setColorBy(c)
                if (c === 'auditor') setFilters(AUDIT_FILTERS)
              }}
              className={`px-2 py-1 rounded border transition-colors ${
                colorBy === c ? 'bg-indigo-600 text-white border-indigo-600' : 'border-slate-200 text-slate-500 hover:bg-slate-50'
              }`}
            >
              {c.replace('_', ' ')}
            </button>
          ))}
          <span className="ml-3">Size by:</span>
          <select
            value={sizeBy}
            onChange={e => setSizeBy(e.target.value as SizeBy)}
            className="border border-slate-200 rounded px-2 py-1 text-slate-600 bg-white"
          >
            {SIZE_BY_OPTIONS.map(o => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          <span className="ml-2 text-slate-400">{nodes.length} nodes · {edges.length} edges</span>
        </div>
      </div>

      <EdgeFilterBar filters={filters} sectors={sectors} groups={groups} onChange={setFilters} />

      {loading && (
        <div className="flex items-center justify-center h-32 text-slate-400 text-sm">Loading graph data…</div>
      )}

      <div className="flex gap-4">
        <div className="flex-1 min-w-0 border border-slate-200 rounded-lg overflow-hidden bg-white">
          <GraphCanvas
            nodes={nodes}
            edges={edges}
            metrics={metricsMap}
            colorBy={colorBy}
            sizeBy={sizeBy}
            onNodeClick={setSelectedNodeId}
            selectedNodeId={selectedNodeId}
            height={560}
          />
        </div>
        <div className="w-64 shrink-0">
          <NodePanel
            node={selectedNode}
            metric={selectedMetric}
            edges={edges}
            allNodes={nodesMap}
            onClose={() => setSelectedNodeId(null)}
          />
        </div>
      </div>
    </div>
  )
}
