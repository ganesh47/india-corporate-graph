import ReactECharts from 'echarts-for-react'
import type { GraphNode, GraphEdge, GraphMetric } from '../types'

type ColorBy = 'sector' | 'community' | 'node_type' | 'group' | 'auditor'

interface GraphCanvasProps {
  nodes: GraphNode[]
  edges: GraphEdge[]
  metrics: Record<string, GraphMetric>
  colorBy?: ColorBy
  onNodeClick?: (nodeId: string) => void
  selectedNodeId?: string | null
  height?: number
}

const EDGE_COLORS: Record<string, string> = {
  board_member: '#6366f1',
  subsidiary: '#f59e0b',
  lending: '#ef4444',
  equity_investment: '#10b981',
  promoter_holding: '#8b5cf6',
  same_auditor: '#14b8a6',
  insider_trade: '#f97316',
}

const PALETTE = [
  '#6366f1', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6',
  '#0ea5e9', '#f97316', '#14b8a6', '#ec4899', '#84cc16',
  '#a78bfa', '#34d399', '#fbbf24', '#f87171', '#60a5fa',
]

function getColorByKey(node: GraphNode, colorBy: ColorBy): string {
  if (colorBy === 'sector') return node.sector || 'Other'
  if (colorBy === 'community') return String((node as unknown as Record<string, unknown>).community_id ?? 'unknown')
  if (colorBy === 'group') return node.group_name || 'Other'
  if (colorBy === 'auditor') {
    // Audit firm nodes: use their own name. Company nodes: look for auditor in metadata (set externally)
    if (node.node_type === 'audit_firm') return node.name
    return (node as unknown as Record<string, unknown>).auditor as string || 'Unknown'
  }
  return node.node_type || 'Other'
}

function buildCategories(nodes: GraphNode[], colorBy: ColorBy): { name: string }[] {
  const keys = new Set<string>()
  for (const n of nodes) keys.add(getColorByKey(n, colorBy))
  return Array.from(keys).sort().map(name => ({ name }))
}

function getCategoryIndex(node: GraphNode, colorBy: ColorBy, cats: { name: string }[]): number {
  const key = getColorByKey(node, colorBy)
  return Math.max(0, cats.findIndex(c => c.name === key))
}

function nodeTooltip(node: GraphNode, metric?: GraphMetric): string {
  const lines = [
    `<b>${node.name}</b>`,
    `Type: ${node.node_type}`,
    node.sector ? `Sector: ${node.sector}` : '',
    node.group_name ? `Group: ${node.group_name}` : '',
    node.market_cap_cr > 0 ? `Market Cap: ₹${node.market_cap_cr.toLocaleString('en-IN')} cr` : '',
    metric ? `Degree: ${metric.degree}` : '',
    metric ? `PageRank: ${metric.pagerank.toFixed(4)}` : '',
    metric ? `Betweenness: ${metric.betweenness_centrality.toFixed(4)}` : '',
  ].filter(Boolean)
  return lines.join('<br/>')
}

export function GraphCanvas({
  nodes,
  edges,
  metrics,
  colorBy = 'group',
  onNodeClick,
  selectedNodeId,
  height = 600,
}: GraphCanvasProps) {
  const categories = buildCategories(nodes, colorBy)

  const eNodes = nodes.map(n => ({
    id: n.node_id,
    name: n.name,
    category: getCategoryIndex(n, colorBy, categories),
    symbolSize: n.node_type === 'director' || n.node_type === 'promoter_group'
      ? 12
      : n.node_type === 'audit_firm'
      ? 22
      : Math.min(60, Math.max(16, Math.sqrt(n.market_cap_cr / 4000))),
    value: metrics[n.node_id]?.pagerank ?? 0,
    itemStyle: selectedNodeId === n.node_id
      ? { borderColor: '#1e293b', borderWidth: 3 }
      : undefined,
    label: {
      show: (metrics[n.node_id]?.degree ?? 0) > 4,
      formatter: n.name.split(' ')[0],
      fontSize: 10,
    },
    tooltip: {
      formatter: () => nodeTooltip(n, metrics[n.node_id]),
    },
  }))

  const eEdges = edges.map(e => ({
    source: e.source_id,
    target: e.target_id,
    lineStyle: {
      color: EDGE_COLORS[e.edge_type] ?? '#94a3b8',
      width: Math.min(5, Math.max(1, e.weight / 15)),
      opacity: 0.55,
    },
    tooltip: {
      formatter: () => `<b>${e.edge_type.replace(/_/g, ' ')}</b><br/>Weight: ${e.weight.toFixed(1)}<br/>FY${e.year}`,
    },
  }))

  const option = {
    backgroundColor: '#f8fafc',
    tooltip: { trigger: 'item', enterable: false },
    legend: {
      data: categories.map((c, i) => ({
        name: c.name,
        itemStyle: { color: PALETTE[i % PALETTE.length] },
      })),
      orient: 'vertical',
      right: 8,
      top: 'middle',
      textStyle: { fontSize: 10, color: '#475569' },
      type: 'scroll',
    },
    series: [{
      type: 'graph',
      layout: 'force',
      roam: true,
      draggable: true,
      categories: categories.map((c, i) => ({
        name: c.name,
        itemStyle: { color: PALETTE[i % PALETTE.length] },
      })),
      nodes: eNodes,
      edges: eEdges,
      force: {
        repulsion: nodes.length > 150 ? 450 : 300,
        edgeLength: [60, 220],
        gravity: 0.06,
        layoutAnimation: nodes.length <= 200,
        friction: 0.65,
      },
      emphasis: { focus: 'adjacency', blurScope: 'global' },
      progressive: 200,
      progressiveThreshold: 500,
    }],
  }

  const onEvents: Record<string, (params: { dataType: string; data: { id: string } }) => void> = {}
  if (onNodeClick) {
    onEvents['click'] = (params) => {
      if (params.dataType === 'node') onNodeClick(params.data.id)
    }
  }

  return (
    <ReactECharts
      option={option}
      style={{ height, width: '100%' }}
      onEvents={onEvents}
      notMerge
    />
  )
}
