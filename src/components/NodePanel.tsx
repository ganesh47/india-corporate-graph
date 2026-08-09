import type { GraphNode, GraphEdge, GraphMetric } from '../types'
import { useNavigate } from 'react-router-dom'

interface NodePanelProps {
  node: GraphNode | null
  metric: GraphMetric | null
  edges: GraphEdge[]
  allNodes: Map<string, GraphNode>
  onClose: () => void
}

export function NodePanel({ node, metric, edges, allNodes, onClose }: NodePanelProps) {
  const navigate = useNavigate()

  if (!node) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-4 text-slate-400 text-sm text-center flex items-center justify-center min-h-48">
        Click a node to explore
      </div>
    )
  }

  const connected = edges
    .filter(e => e.source_id === node.node_id || e.target_id === node.node_id)
    .slice(0, 15)

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 overflow-y-auto max-h-[600px]">
      <div className="flex items-start justify-between">
        <div>
          <h3 className="font-bold text-slate-900 text-base leading-tight">{node.name}</h3>
          <span className={`inline-block mt-1 text-xs px-2 py-0.5 rounded-full font-medium ${
            node.node_type === 'company' ? 'bg-indigo-100 text-indigo-700'
            : node.node_type === 'external_company' ? 'bg-slate-100 text-slate-700'
            : node.node_type === 'promoter_group' ? 'bg-violet-100 text-violet-700'
            : node.node_type === 'bank' ? 'bg-rose-100 text-rose-700'
            : node.node_type === 'audit_firm' ? 'bg-teal-100 text-teal-700'
            : 'bg-amber-100 text-amber-700'
          }`}>
            {node.node_type}
          </span>
        </div>
        <button onClick={onClose} className="text-slate-400 hover:text-slate-600 text-lg leading-none">×</button>
      </div>

      <div className="text-xs space-y-1 text-slate-600">
        {node.sector && <div><span className="text-slate-400">Sector:</span> {node.sector}</div>}
        {node.group_name && <div><span className="text-slate-400">Group:</span> {node.group_name}</div>}
        {node.exchange && <div><span className="text-slate-400">Exchange:</span> {node.exchange}</div>}
        {(node.node_type === 'company' || node.node_type === 'bank') && (
          <div><span className="text-slate-400">Universe:</span> {node.in_nifty100 ? 'NIFTY 100' : 'Outside snapshot'}</div>
        )}
        {node.market_cap_cr > 0 && (
          <div><span className="text-slate-400">Market Cap:</span> ₹{node.market_cap_cr.toLocaleString('en-IN')} cr</div>
        )}
        {node.description && <p className="text-slate-500 italic pt-1">{node.description}</p>}
      </div>

      {(node.employees || node.revenue_cr || node.book_value_cr || node.total_debt_cr) && (
        <div className="bg-slate-50 rounded p-3 text-xs space-y-1">
          <p className="font-semibold text-slate-600 mb-1">Fundamentals</p>
          <div className="grid grid-cols-2 gap-1">
            {node.employees ? <><span className="text-slate-400">Employees</span><span className="font-medium">{node.employees.toLocaleString('en-IN')}</span></> : null}
            {node.revenue_cr ? <><span className="text-slate-400">Revenue</span><span className="font-medium">₹{node.revenue_cr.toLocaleString('en-IN')} cr</span></> : null}
            {node.book_value_cr ? <><span className="text-slate-400">Book Value</span><span className="font-medium">₹{node.book_value_cr.toLocaleString('en-IN')} cr</span></> : null}
            {node.total_debt_cr ? <><span className="text-slate-400">Total Debt</span><span className="font-medium">₹{node.total_debt_cr.toLocaleString('en-IN')} cr</span></> : null}
          </div>
        </div>
      )}

      {metric && (
        <div className="bg-slate-50 rounded p-3 text-xs space-y-1">
          <p className="font-semibold text-slate-600 mb-1">Network Metrics</p>
          <div className="grid grid-cols-2 gap-1">
            <span className="text-slate-400">Degree</span><span className="font-medium">{metric.degree}</span>
            <span className="text-slate-400">Betweenness</span><span className="font-medium">{metric.betweenness_centrality.toFixed(4)}</span>
            <span className="text-slate-400">PageRank</span><span className="font-medium">{metric.pagerank.toFixed(4)}</span>
            <span className="text-slate-400">Clustering</span><span className="font-medium">{metric.clustering_coefficient.toFixed(3)}</span>
            <span className="text-slate-400">Community</span><span className="font-medium">#{metric.community_id}</span>
          </div>
        </div>
      )}

      {connected.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-slate-500 mb-1">Connections ({connected.length})</p>
          <ul className="space-y-1">
            {connected.map(e => {
              const otherId = e.source_id === node.node_id ? e.target_id : e.source_id
              const other = allNodes.get(otherId)
              return (
                <li key={e.edge_id} className="text-xs flex items-center gap-2">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${
                    e.edge_type === 'subsidiary' ? 'bg-amber-400'
                    : e.edge_type === 'same_auditor' ? 'bg-teal-400'
                    : e.edge_type === 'board_member' ? 'bg-indigo-400'
                    : 'bg-violet-400'
                  }`} />
                  <span className="text-slate-600 truncate">{other?.name ?? otherId}</span>
                  <span className="text-slate-400 shrink-0">{e.edge_type.replace(/_/g, ' ')}</span>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      <button
        onClick={() => navigate(node.node_type === 'director' ? '/board-interlocks' : `/path-finder?from=${node.node_id}`)}
        className="w-full text-xs bg-indigo-600 text-white rounded px-3 py-2 hover:bg-indigo-700 transition-colors"
      >
        {node.node_type === 'director' ? 'Open director records' : 'Find paths from this node'}
      </button>
    </div>
  )
}
