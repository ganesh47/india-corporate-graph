import { useEffect, useMemo, useState } from 'react'
import { useDuckDB } from '../db/useDuckDB'
import { GraphCanvas, SIZE_BY_OPTIONS, type SizeBy } from '../components/GraphCanvas'
import { NodePanel } from '../components/NodePanel'
import type { GraphNode, GraphEdge, GraphMetric } from '../types'

const GROUPS = ['Tata', 'Reliance', 'Adani', 'Aditya Birla', 'Bajaj', 'HDFC', 'Independent']

interface GroupSummary {
  company_count: number
  total_market_cap: number
  promoter_count: number
}

export function GroupLens() {
  const { query, ready, loading } = useDuckDB()
  const [selectedGroup, setSelectedGroup] = useState('Tata')
  const [nodes, setNodes] = useState<GraphNode[]>([])
  const [edges, setEdges] = useState<GraphEdge[]>([])
  const [metrics, setMetrics] = useState<GraphMetric[]>([])
  const [summary, setSummary] = useState<GroupSummary | null>(null)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [sizeBy, setSizeBy] = useState<SizeBy>('market_cap')

  useEffect(() => {
    if (!ready) return
    setSelectedNodeId(null)
    async function load() {
      const [ns, ms] = await Promise.all([
        query<GraphNode>(
          `SELECT n.*, m.degree, m.betweenness_centrality, m.pagerank, m.clustering_coefficient, m.community_id,
                  f.employees, f.revenue_cr, f.book_value_cr, f.total_debt_cr
           FROM parquet_scan('nodes.parquet') n
           LEFT JOIN parquet_scan('graph_metrics.parquet') m ON n.node_id = m.node_id
           LEFT JOIN parquet_scan('fundamentals.parquet') f ON n.node_id = f.node_id
           WHERE n.group_name = '${selectedGroup}'`,
          ['nodes.parquet', 'graph_metrics.parquet', 'fundamentals.parquet'],
        ),
        query<GraphMetric>(
          `SELECT m.* FROM parquet_scan('graph_metrics.parquet') m
           JOIN parquet_scan('nodes.parquet') n ON m.node_id = n.node_id
           WHERE n.group_name = '${selectedGroup}'`,
          ['graph_metrics.parquet', 'nodes.parquet'],
        ),
      ])

      const nodeIds = new Set(ns.map(n => n.node_id))
      const es = await query<GraphEdge>(
        `SELECT * FROM parquet_scan('edges.parquet') WHERE year = 2025`,
        ['edges.parquet'],
      )
      const filtered = es.filter(e => nodeIds.has(e.source_id) || nodeIds.has(e.target_id))

      // Also pull in external nodes (e.g. audit firms) that connect to this group
      const externalIds = new Set<string>()
      filtered.forEach(e => {
        if (!nodeIds.has(e.source_id)) externalIds.add(e.source_id)
        if (!nodeIds.has(e.target_id)) externalIds.add(e.target_id)
      })

      let extraNodes: GraphNode[] = []
      if (externalIds.size > 0) {
        const ids = Array.from(externalIds).map(id => `'${id}'`).join(',')
        extraNodes = await query<GraphNode>(
          `SELECT n.*, m.degree, m.betweenness_centrality, m.pagerank, m.clustering_coefficient, m.community_id,
                  f.employees, f.revenue_cr, f.book_value_cr, f.total_debt_cr
           FROM parquet_scan('nodes.parquet') n
           LEFT JOIN parquet_scan('graph_metrics.parquet') m ON n.node_id = m.node_id
           LEFT JOIN parquet_scan('fundamentals.parquet') f ON n.node_id = f.node_id
           WHERE n.node_id IN (${ids})`,
          ['nodes.parquet', 'graph_metrics.parquet', 'fundamentals.parquet'],
        )
      }

      const allNodes = [...ns, ...extraNodes].map(n => ({
        ...n,
        market_cap_cr: Number(n.market_cap_cr),
        employees: n.employees != null ? Number(n.employees) : undefined,
        revenue_cr: n.revenue_cr != null ? Number(n.revenue_cr) : undefined,
        book_value_cr: n.book_value_cr != null ? Number(n.book_value_cr) : undefined,
        total_debt_cr: n.total_debt_cr != null ? Number(n.total_debt_cr) : undefined,
      }))

      const companyCount = ns.filter(n => n.node_type === 'company' || n.node_type === 'bank').length
      const totalMcap = ns.reduce((s, n) => s + Number(n.market_cap_cr), 0)
      const promoterCount = allNodes.filter(n => n.node_type === 'promoter_group').length

      setNodes(allNodes)
      setEdges(filtered.map(e => ({ ...e, weight: Number(e.weight), year: Number(e.year) })))
      setMetrics(ms.map(m => ({
        ...m,
        degree: Number(m.degree), in_degree: Number(m.in_degree), out_degree: Number(m.out_degree),
        betweenness_centrality: Number(m.betweenness_centrality),
        pagerank: Number(m.pagerank), clustering_coefficient: Number(m.clustering_coefficient),
        community_id: Number(m.community_id),
      })))
      setSummary({ company_count: companyCount, total_market_cap: totalMcap, promoter_count: promoterCount })
    }
    load()
  }, [ready, query, selectedGroup])

  const metricsMap = useMemo(() => Object.fromEntries(metrics.map(m => [m.node_id, m])), [metrics])
  const nodesMap = useMemo(() => new Map(nodes.map(n => [n.node_id, n])), [nodes])
  const selectedNode = selectedNodeId ? nodesMap.get(selectedNodeId) ?? null : null
  const selectedMetric = selectedNodeId ? metricsMap[selectedNodeId] ?? null : null

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-slate-800">Group Lens</h1>
      <p className="text-sm text-slate-600">Zoom into a single conglomerate to see its internal structure and external connections.</p>

      <div className="flex flex-wrap gap-2">
        {GROUPS.map(g => (
          <button
            key={g}
            onClick={() => setSelectedGroup(g)}
            className={`text-sm px-3 py-1.5 rounded-full border transition-colors ${
              selectedGroup === g
                ? 'bg-indigo-600 text-white border-indigo-600'
                : 'border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {g}
          </button>
        ))}
      </div>

      {summary && (
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="bg-indigo-50 border border-indigo-200 text-indigo-700 px-3 py-1.5 rounded">
            {summary.company_count} companies
          </span>
          {summary.promoter_count > 0 && (
            <span className="bg-violet-50 border border-violet-200 text-violet-700 px-3 py-1.5 rounded">
              Controlling promoter identified
            </span>
          )}
          <span className="bg-emerald-50 border border-emerald-200 text-emerald-700 px-3 py-1.5 rounded">
            ₹{(summary.total_market_cap / 100000).toFixed(1)}L cr total market cap
          </span>
          <span className="ml-auto flex items-center gap-2 text-slate-500">
            Size by:
            <select
              value={sizeBy}
              onChange={e => setSizeBy(e.target.value as SizeBy)}
              className="border border-slate-200 rounded px-2 py-1 text-slate-600 bg-white"
            >
              {SIZE_BY_OPTIONS.map(o => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </span>
        </div>
      )}

      {loading && <p className="text-sm text-slate-400">Loading group data…</p>}

      <div className="flex gap-4">
        <div className="flex-1 min-w-0 border border-slate-200 rounded-lg bg-white">
          <GraphCanvas
            nodes={nodes}
            edges={edges}
            metrics={metricsMap}
            colorBy="node_type"
            sizeBy={sizeBy}
            onNodeClick={setSelectedNodeId}
            selectedNodeId={selectedNodeId}
            height={520}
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
