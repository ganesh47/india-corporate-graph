import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useDuckDB } from '../db/useDuckDB'

interface RankRow {
  node_id: string
  name: string
  node_type: string
  group_name: string
  sector: string
  degree: number
  betweenness_centrality: number
  pagerank: number
  clustering_coefficient: number
  community_id: number
}

type SortKey = 'degree' | 'betweenness_centrality' | 'pagerank'

const SORT_LABELS: Record<SortKey, string> = {
  degree: 'Degree (connections)',
  betweenness_centrality: 'Betweenness (bridge score)',
  pagerank: 'PageRank (influence)',
}

export function CentralityRankings() {
  const { query, ready, loading } = useDuckDB()
  const [rows, setRows] = useState<RankRow[]>([])
  const [sortBy, setSortBy] = useState<SortKey>('degree')
  const [nodeTypeFilter, setNodeTypeFilter] = useState<string>('all')
  const navigate = useNavigate()

  useEffect(() => {
    if (!ready) return
    async function load() {
      const data = await query<RankRow>(
        `SELECT n.node_id, n.name, n.node_type, n.group_name, n.sector,
                m.degree, m.betweenness_centrality, m.pagerank, m.clustering_coefficient, m.community_id
         FROM parquet_scan('nodes.parquet') n
         JOIN parquet_scan('graph_metrics.parquet') m ON n.node_id = m.node_id
         ORDER BY m.${sortBy} DESC`,
        ['nodes.parquet', 'graph_metrics.parquet'],
      )
      setRows(data.map(r => ({
        ...r,
        degree: Number(r.degree),
        betweenness_centrality: Number(r.betweenness_centrality),
        pagerank: Number(r.pagerank),
        clustering_coefficient: Number(r.clustering_coefficient),
        community_id: Number(r.community_id),
      })))
    }
    load()
  }, [ready, query, sortBy])

  const filtered = nodeTypeFilter === 'all' ? rows : rows.filter(r => r.node_type === nodeTypeFilter)

  const maxDeg = Math.max(...rows.map(r => r.degree), 1)
  const maxBtwn = Math.max(...rows.map(r => r.betweenness_centrality), 0.001)
  const maxPr = Math.max(...rows.map(r => r.pagerank), 0.001)

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-slate-800">Centrality Rankings</h1>
      <p className="text-sm text-slate-600">
        Three perspectives on network importance. Degree counts raw connections.
        Betweenness identifies bridges between clusters. PageRank measures recursive influence.
      </p>

      <div className="flex flex-wrap gap-3">
        <div>
          <p className="text-xs font-semibold text-slate-500 mb-1">Sort by</p>
          <div className="flex gap-1">
            {(Object.entries(SORT_LABELS) as [SortKey, string][]).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setSortBy(key)}
                className={`text-xs px-3 py-1.5 rounded border transition-colors ${
                  sortBy === key ? 'bg-indigo-600 text-white border-indigo-600' : 'border-slate-200 text-slate-500 hover:bg-slate-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="text-xs font-semibold text-slate-500 mb-1">Filter by type</p>
          <div className="flex gap-1">
            {['all', 'company', 'bank', 'promoter_group', 'audit_firm'].map(t => (
              <button
                key={t}
                onClick={() => setNodeTypeFilter(t)}
                className={`text-xs px-2 py-1.5 rounded border transition-colors ${
                  nodeTypeFilter === t ? 'bg-slate-700 text-white border-slate-700' : 'border-slate-200 text-slate-500 hover:bg-slate-50'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading && <p className="text-sm text-slate-400">Loading…</p>}

      <div className="border border-slate-200 rounded-lg overflow-hidden">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-500 sticky top-0">
            <tr>
              <th className="text-left px-3 py-2 font-semibold">#</th>
              <th className="text-left px-3 py-2 font-semibold">Entity</th>
              <th className="text-left px-3 py-2 font-semibold">Type</th>
              <th className="text-left px-3 py-2 font-semibold">Group</th>
              <th className="text-right px-3 py-2 font-semibold">Degree</th>
              <th className="text-right px-3 py-2 font-semibold">Betweenness</th>
              <th className="text-right px-3 py-2 font-semibold">PageRank</th>
              <th className="text-right px-3 py-2 font-semibold">Clustering</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.slice(0, 50).map((r, i) => (
              <tr
                key={r.node_id}
                className="hover:bg-indigo-50 cursor-pointer transition-colors"
                onClick={() => navigate(`/network`)}
              >
                <td className="px-3 py-2 text-slate-400">{i + 1}</td>
                <td className="px-3 py-2 font-medium text-slate-800">{r.name}</td>
                <td className="px-3 py-2">
                  <span className={`px-1.5 py-0.5 rounded text-xs ${
                    r.node_type === 'company' ? 'bg-indigo-100 text-indigo-700'
                    : r.node_type === 'promoter_group' ? 'bg-violet-100 text-violet-700'
                    : r.node_type === 'bank' ? 'bg-rose-100 text-rose-700'
                    : 'bg-amber-100 text-amber-700'
                  }`}>
                    {r.node_type}
                  </span>
                </td>
                <td className="px-3 py-2 text-slate-500">{r.group_name}</td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2 justify-end">
                    <div className="bg-indigo-200 h-1.5 rounded" style={{ width: `${(r.degree / maxDeg) * 60}px` }} />
                    <span className="text-slate-700 w-6 text-right">{r.degree}</span>
                  </div>
                </td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2 justify-end">
                    <div className="bg-amber-200 h-1.5 rounded" style={{ width: `${(r.betweenness_centrality / maxBtwn) * 60}px` }} />
                    <span className="text-slate-700 w-14 text-right">{r.betweenness_centrality.toFixed(4)}</span>
                  </div>
                </td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2 justify-end">
                    <div className="bg-emerald-200 h-1.5 rounded" style={{ width: `${(r.pagerank / maxPr) * 60}px` }} />
                    <span className="text-slate-700 w-14 text-right">{r.pagerank.toFixed(4)}</span>
                  </div>
                </td>
                <td className="px-3 py-2 text-right text-slate-500">{r.clustering_coefficient.toFixed(3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
