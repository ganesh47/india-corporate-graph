import { useEffect, useMemo, useState } from 'react'
import { useDuckDB } from '../db/useDuckDB'
import { GraphCanvas, SIZE_BY_OPTIONS, type SizeBy } from '../components/GraphCanvas'
import { NodePanel } from '../components/NodePanel'
import type { GraphNode, GraphEdge, GraphMetric } from '../types'

interface GroupSummary {
  companyCount: number
  directorCount: number
  bridgeDirectorCount: number
  connectedCompanyCount: number
  totalMarketCap: number
}

function currentBoardEdge(edge: GraphEdge) {
  return edge.edge_type !== 'board_member' || edge.metadata_json.includes('"appointment_status": "current"')
}

export function GroupLens() {
  const { query, ready, loading } = useDuckDB()
  const [selectedGroup, setSelectedGroup] = useState('Tata')
  const [allNodes, setAllNodes] = useState<GraphNode[]>([])
  const [allEdges, setAllEdges] = useState<GraphEdge[]>([])
  const [metrics, setMetrics] = useState<GraphMetric[]>([])
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [sizeBy, setSizeBy] = useState<SizeBy>('degree')
  const [showCorporate, setShowCorporate] = useState(true)

  useEffect(() => {
    if (!ready) return
    let cancelled = false
    async function load() {
      const [nodes, edges, metricRows] = await Promise.all([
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
      setAllNodes(nodes.map(node => ({
        ...node, market_cap_cr: Number(node.market_cap_cr),
        employees: node.employees != null ? Number(node.employees) : undefined,
        revenue_cr: node.revenue_cr != null ? Number(node.revenue_cr) : undefined,
        book_value_cr: node.book_value_cr != null ? Number(node.book_value_cr) : undefined,
        total_debt_cr: node.total_debt_cr != null ? Number(node.total_debt_cr) : undefined,
      })))
      setAllEdges(edges.map(edge => ({ ...edge, weight: Number(edge.weight), year: Number(edge.year) })).filter(currentBoardEdge))
      setMetrics(metricRows.map(metric => ({
        ...metric, degree: Number(metric.degree), in_degree: Number(metric.in_degree), out_degree: Number(metric.out_degree),
        betweenness_centrality: Number(metric.betweenness_centrality), pagerank: Number(metric.pagerank),
        clustering_coefficient: Number(metric.clustering_coefficient), community_id: Number(metric.community_id),
      })))
    }
    load()
    return () => { cancelled = true }
  }, [ready, query])

  const groupOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const node of allNodes) {
      if (node.in_nifty100 && ['company', 'bank'].includes(node.node_type) && node.group_name) {
        counts.set(node.group_name, (counts.get(node.group_name) ?? 0) + 1)
      }
    }
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }, [allNodes])

  useEffect(() => {
    if (groupOptions.length && !groupOptions.some(([name]) => name === selectedGroup)) setSelectedGroup(groupOptions[0][0])
  }, [groupOptions, selectedGroup])

  const view = useMemo(() => {
    const groupCompanies = allNodes.filter(node => node.in_nifty100 && ['company', 'bank'].includes(node.node_type) && node.group_name === selectedGroup)
    const groupIds = new Set(groupCompanies.map(node => node.node_id))
    const directBoardEdges = allEdges.filter(edge => edge.edge_type === 'board_member' && (groupIds.has(edge.source_id) || groupIds.has(edge.target_id)))
    const directorIds = new Set<string>()
    directBoardEdges.forEach(edge => {
      const source = allNodes.find(node => node.node_id === edge.source_id)
      const target = allNodes.find(node => node.node_id === edge.target_id)
      if (source?.node_type === 'director') directorIds.add(source.node_id)
      if (target?.node_type === 'director') directorIds.add(target.node_id)
    })
    const bridgeEdges = allEdges.filter(edge => edge.edge_type === 'board_member' && (directorIds.has(edge.source_id) || directorIds.has(edge.target_id)))

    const latestCorporate = new Map<string, GraphEdge>()
    if (showCorporate) {
      for (const edge of allEdges) {
        if (edge.edge_type === 'board_member' || (!groupIds.has(edge.source_id) && !groupIds.has(edge.target_id))) continue
        const key = `${edge.edge_type}\u001f${edge.source_id}\u001f${edge.target_id}`
        const prior = latestCorporate.get(key)
        if (!prior || edge.year > prior.year) latestCorporate.set(key, edge)
      }
    }
    const edges = [...bridgeEdges, ...latestCorporate.values()]
    const visibleIds = new Set([...groupIds, ...edges.flatMap(edge => [edge.source_id, edge.target_id])])
    const nodes = allNodes.filter(node => visibleIds.has(node.node_id))
    const outsideCompanyIds = new Set(nodes.filter(node => ['company', 'bank'].includes(node.node_type) && !groupIds.has(node.node_id)).map(node => node.node_id))
    const boardCounts = new Map<string, number>()
    bridgeEdges.forEach(edge => {
      const directorId = directorIds.has(edge.source_id) ? edge.source_id : edge.target_id
      boardCounts.set(directorId, (boardCounts.get(directorId) ?? 0) + 1)
    })
    const summary: GroupSummary = {
      companyCount: groupCompanies.length,
      directorCount: directorIds.size,
      bridgeDirectorCount: [...boardCounts.values()].filter(count => count > 1).length,
      connectedCompanyCount: outsideCompanyIds.size,
      totalMarketCap: groupCompanies.reduce((sum, node) => sum + node.market_cap_cr, 0),
    }
    return { nodes, edges, summary }
  }, [allNodes, allEdges, selectedGroup, showCorporate])

  const metricsMap = useMemo(() => Object.fromEntries(metrics.map(metric => [metric.node_id, metric])), [metrics])
  const nodesMap = useMemo(() => new Map(view.nodes.map(node => [node.node_id, node])), [view.nodes])
  const selectedNode = selectedNodeId ? nodesMap.get(selectedNodeId) ?? null : null
  const selectedMetric = selectedNodeId ? metricsMap[selectedNodeId] ?? null : null

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-800">Group Lens</h1>
        <p className="mt-1 text-sm text-slate-600">Follow a business group’s NIFTY 100 companies through their current directors, cross-board bridges, ownership and auditors.</p>
      </div>

      <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-3 sm:flex-row sm:items-end">
        <label className="flex-1 text-xs font-semibold text-slate-500">Business group
          <select value={selectedGroup} onChange={event => { setSelectedGroup(event.target.value); setSelectedNodeId(null) }} className="mt-1 block w-full rounded border border-slate-200 px-3 py-2 text-sm font-normal text-slate-700">
            {groupOptions.map(([name, count]) => <option key={name} value={name}>{name} · {count} {count === 1 ? 'company' : 'companies'}</option>)}
          </select>
        </label>
        <label className="inline-flex items-center gap-2 py-2 text-xs text-slate-600">
          <input type="checkbox" checked={showCorporate} onChange={event => setShowCorporate(event.target.checked)} className="accent-indigo-600" />
          Include ownership and auditor links
        </label>
        <label className="text-xs text-slate-500">Size nodes by
          <select value={sizeBy} onChange={event => setSizeBy(event.target.value as SizeBy)} className="mt-1 block rounded border border-slate-200 bg-white px-2 py-2 text-slate-600">
            {SIZE_BY_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
        {[
          ['In-scope companies', view.summary.companyCount.toLocaleString('en-IN')],
          ['Current directors', view.summary.directorCount.toLocaleString('en-IN')],
          ['Cross-board directors', view.summary.bridgeDirectorCount.toLocaleString('en-IN')],
          ['Connected companies', view.summary.connectedCompanyCount.toLocaleString('en-IN')],
          ['Combined market cap', `₹${(view.summary.totalMarketCap / 100000).toFixed(1)}L cr`],
        ].map(([label, value]) => <div key={label} className="rounded-lg border border-slate-200 bg-white p-3"><div className="text-lg font-bold text-slate-800">{value}</div><div className="text-[11px] text-slate-500">{label}</div></div>)}
      </div>

      {loading && <p className="py-6 text-center text-sm text-slate-400">Loading group data…</p>}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0 overflow-hidden rounded-lg border border-slate-200 bg-white">
          <GraphCanvas nodes={view.nodes} edges={view.edges} metrics={metricsMap} colorBy="node_type" sizeBy={sizeBy} onNodeClick={setSelectedNodeId} selectedNodeId={selectedNodeId} height={540} />
        </div>
        <NodePanel node={selectedNode} metric={selectedMetric} edges={view.edges} allNodes={nodesMap} onClose={() => setSelectedNodeId(null)} />
      </div>
    </div>
  )
}
