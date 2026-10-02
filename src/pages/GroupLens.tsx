import { useCallback, useEffect, useMemo, useState } from 'react'
import { useDuckDB } from '../db/useDuckDB'
import { GraphCanvas, SIZE_BY_OPTIONS, type SizeBy } from '../components/GraphCanvas'
import { NodePanel } from '../components/NodePanel'
import { useAsyncData } from '../db/useAsyncData'
import { DataStatus } from '../components/DataStatus'
import { currentBoardEdge, metricMap as buildMetricMap, numericNode } from '../lib/graph'
import type { GraphNode, GraphEdge, GraphMetric, BoardMetric, EvidenceSource } from '../types'

interface GroupSummary {
  companyCount: number
  directorCount: number
  bridgeDirectorCount: number
  connectedCompanyCount: number
  totalMarketCap: number
  marketCapKnownCount: number
}

export function GroupLens() {
  const { query, ready, dbLoading, dbError, retryDB } = useDuckDB()
  const [selectedGroup, setSelectedGroup] = useState('Tata')
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [sizeBy, setSizeBy] = useState<SizeBy>('degree')
  const [showCorporate, setShowCorporate] = useState(true)

  const load = useCallback(async () => {
    const [nodes, edges, combined, board, sources] = await Promise.all([
      query<GraphNode>(`SELECT n.*, f.employees, f.revenue_cr, f.book_value_cr, f.total_debt_cr, f.metadata_json
        FROM parquet_scan('nodes.parquet') n LEFT JOIN parquet_scan('fundamentals.parquet') f ON n.node_id = f.node_id`, ['nodes.parquet', 'fundamentals.parquet']),
      query<GraphEdge>(`SELECT * FROM parquet_scan('edges.parquet')`, ['edges.parquet']),
      query<GraphMetric>(`SELECT * FROM parquet_scan('graph_metrics.parquet')`, ['graph_metrics.parquet']),
      query<BoardMetric>(`SELECT * FROM parquet_scan('board_metrics.parquet')`, ['board_metrics.parquet']),
      query<EvidenceSource>(`SELECT * FROM parquet_scan('sources.parquet')`, ['sources.parquet']),
    ])
    return { nodes: nodes.map(numericNode), edges: edges.map(edge => ({ ...edge, weight: Number(edge.weight), year: Number(edge.year) })).filter(currentBoardEdge), combined, board, sources }
  }, [query])
  const resource = useAsyncData(ready, load, { nodes: [] as GraphNode[], edges: [] as GraphEdge[], combined: [] as GraphMetric[], board: [] as BoardMetric[], sources: [] as EvidenceSource[] })
  const { nodes: allNodes, edges: allEdges, combined, board, sources } = resource.data
  const scope = showCorporate ? 'combined' : 'board'
  const sizeOptions = SIZE_BY_OPTIONS.filter(option => scope !== 'board' || !['pagerank', 'clustering'].includes(option.value))
  useEffect(() => { if (scope === 'board' && ['pagerank', 'clustering'].includes(sizeBy)) setSizeBy('degree') }, [scope, sizeBy])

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
      marketCapKnownCount: groupCompanies.filter(node => node.market_cap_cr != null).length,
      totalMarketCap: groupCompanies.reduce((sum, node) => sum + (node.market_cap_cr ?? 0), 0),
    }
    return { nodes, edges, summary }
  }, [allNodes, allEdges, selectedGroup, showCorporate])

  const metricsMap = useMemo(() => buildMetricMap(combined, board, scope), [combined, board, scope])
  const sourceMap = useMemo(() => new Map(sources.map(source => [source.source_id, source])), [sources])
  const nodesMap = useMemo(() => new Map(view.nodes.map(node => [node.node_id, node])), [view.nodes])
  const selectedNode = selectedNodeId ? nodesMap.get(selectedNodeId) ?? null : null
  const selectedMetric = selectedNodeId ? metricsMap[selectedNodeId] ?? null : null

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-800">Group Lens</h1>
        <p className="mt-1 text-sm text-slate-600">Follow a business group’s NIFTY 100 companies through reviewed roster directors, cross-board bridges, ownership and auditors. Dated or undated fallback rosters do not establish current membership at the cutoff.</p>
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
            {sizeOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
      </div>

      <p className="text-xs text-slate-500">{allNodes.filter(node => node.in_nifty100 && node.group_name).length}/{allNodes.filter(node => node.in_nifty100).length || 100} companies have published group classifications. An unclassified company has not been resolved here; it is not evidence of independence.</p>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
        {[
          ['In-scope companies', view.summary.companyCount.toLocaleString('en-IN')],
          ['Roster directors', view.summary.directorCount.toLocaleString('en-IN')],
          ['Cross-board directors', view.summary.bridgeDirectorCount.toLocaleString('en-IN')],
          ['Connected companies', view.summary.connectedCompanyCount.toLocaleString('en-IN')],
          ['Known market cap', view.summary.marketCapKnownCount ? `₹${(view.summary.totalMarketCap / 100000).toFixed(1)}L cr (${view.summary.marketCapKnownCount}/${view.summary.companyCount})` : 'Unavailable'],
        ].map(([label, value]) => <div key={label} className="rounded-lg border border-slate-200 bg-white p-3"><div className="text-lg font-bold text-slate-800">{value}</div><div className="text-[11px] text-slate-500">{label}</div></div>)}
      </div>

      <p className="text-xs text-slate-500">{scope === 'board' ? 'Board snapshot' : 'Combined graph'} metrics use the full verified unweighted topology; displayed group connections are a subset. Market cap coverage is shown separately and observations retain their own dates.</p>
      {showCorporate && !allEdges.some(edge => edge.edge_type !== 'board_member') && !dbLoading && !dbError && !resource.loading && !resource.error && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">No verified ownership or auditor relationships are published. This view currently uses the reviewed board connections.</p>}
      <DataStatus loading={dbLoading || resource.loading} error={dbError ?? resource.error} retry={dbError ? retryDB : resource.retry} label="group data" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0 overflow-hidden rounded-lg border border-slate-200 bg-white">
          <GraphCanvas nodes={view.nodes} edges={view.edges} metrics={metricsMap} colorBy="node_type" sizeBy={sizeBy} onNodeClick={setSelectedNodeId} selectedNodeId={selectedNodeId} height={540} />
        </div>
        <NodePanel node={selectedNode} metric={selectedMetric} edges={view.edges} allNodes={nodesMap} sources={sourceMap} onClose={() => setSelectedNodeId(null)} />
      </div>
    </div>
  )
}
