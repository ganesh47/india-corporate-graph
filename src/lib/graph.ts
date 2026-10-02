import type { BoardMetric, DisplayMetric, FilterState, GraphEdge, GraphMetric, GraphNode } from '../types'

export const isCompany = (node: Pick<GraphNode, 'node_type'>) => ['company', 'bank', 'external_company'].includes(node.node_type)

export function parseMetadata(value?: string | null): Record<string, unknown> {
  try { return JSON.parse(value || '{}') as Record<string, unknown> } catch { return {} }
}

export function currentBoardEdge(edge: GraphEdge): boolean {
  return edge.edge_type !== 'board_member' || parseMetadata(edge.metadata_json).appointment_status === 'current'
}

export function numericNode(node: GraphNode): GraphNode {
  return {
    ...node, market_cap_cr: node.market_cap_cr == null ? null : Number(node.market_cap_cr),
    employees: node.employees == null ? undefined : Number(node.employees),
    revenue_cr: node.revenue_cr == null ? undefined : Number(node.revenue_cr),
    book_value_cr: node.book_value_cr == null ? undefined : Number(node.book_value_cr),
    total_debt_cr: node.total_debt_cr == null ? undefined : Number(node.total_debt_cr),
  }
}

export function selectGraph(nodes: GraphNode[], edges: GraphEdge[], filters: FilterState, niftyOnly: boolean, search = '') {
  const eligible = nodes.filter(node => filters.nodeTypes.includes(node.node_type) && (!niftyOnly || !isCompany(node) || node.in_nifty100 === true))
  const eligibleIds = new Set(eligible.map(node => node.node_id))
  const focused = filters.sectors.length > 0 || filters.groupNames.length > 0
  const anchors = new Set(eligible.filter(node => isCompany(node) &&
    (!filters.sectors.length || filters.sectors.includes(node.sector)) &&
    (!filters.groupNames.length || filters.groupNames.includes(node.group_name)),
  ).map(node => node.node_id))
  let selected = edges.filter(edge => filters.edgeTypes.includes(edge.edge_type) && edge.year >= filters.yearMin && edge.year <= filters.yearMax &&
    eligibleIds.has(edge.source_id) && eligibleIds.has(edge.target_id) && currentBoardEdge(edge) &&
    (!focused || anchors.has(edge.source_id) || anchors.has(edge.target_id)))
  let visibleIds = new Set(selected.flatMap(edge => [edge.source_id, edge.target_id]))
  const needle = search.trim().toLocaleLowerCase()
  if (needle) {
    const matches = new Set(eligible.filter(node => (!focused || visibleIds.has(node.node_id) || anchors.has(node.node_id)) &&
      `${node.name} ${node.node_id} ${node.din ?? ''}`.toLocaleLowerCase().includes(needle)).map(node => node.node_id))
    selected = selected.filter(edge => matches.has(edge.source_id) || matches.has(edge.target_id))
    visibleIds = new Set([...matches, ...selected.flatMap(edge => [edge.source_id, edge.target_id])])
  }
  return { nodes: nodes.filter(node => visibleIds.has(node.node_id)), edges: selected }
}

export function metricMap(combined: GraphMetric[], board: BoardMetric[], scope: 'board' | 'combined'): Record<string, DisplayMetric> {
  const rows: DisplayMetric[] = scope === 'board' ? board.map(row => ({
    node_id: row.node_id, scope, degree: Number(row.board_degree), betweenness_centrality: Number(row.board_betweenness_centrality),
  })) : combined.map(row => ({
    node_id: row.node_id, scope, degree: Number(row.degree), betweenness_centrality: Number(row.betweenness_centrality),
    pagerank: Number(row.pagerank), clustering_coefficient: Number(row.clustering_coefficient), community_id: Number(row.community_id),
  }))
  return Object.fromEntries(rows.map(row => [row.node_id, row]))
}

export function companySectorCounts(nodes: Pick<GraphNode, 'node_type' | 'sector'>[]) {
  const counts = new Map<string, number>()
  for (const node of nodes) if (isCompany(node) && node.sector) counts.set(node.sector, (counts.get(node.sector) ?? 0) + 1)
  return [...counts].map(([name, value]) => ({ name, value }))
}

export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
}
