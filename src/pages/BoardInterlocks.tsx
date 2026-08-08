import { useEffect, useMemo, useState } from 'react'
import { useDuckDB } from '../db/useDuckDB'
import ReactECharts from 'echarts-for-react'
import type { GraphNode, GraphEdge } from '../types'

interface DirectorRow {
  node_id: string
  name: string
  degree: number
  betweenness_centrality: number
  pagerank: number
  community_id: number
}

export function BoardInterlocks() {
  const { query, ready, loading } = useDuckDB()
  const [directors, setDirectors] = useState<DirectorRow[]>([])
  const [companyNodes, setCompanyNodes] = useState<GraphNode[]>([])
  const [boardEdges, setBoardEdges] = useState<GraphEdge[]>([])
  const [selectedDirector, setSelectedDirector] = useState<string | null>(null)

  useEffect(() => {
    if (!ready) return
    async function load() {
      const [dirs, comps, edges] = await Promise.all([
        query<DirectorRow>(
          `SELECT n.node_id, n.name, m.degree, m.betweenness_centrality, m.pagerank, m.community_id
           FROM parquet_scan('nodes.parquet') n
           JOIN parquet_scan('graph_metrics.parquet') m ON n.node_id = m.node_id
           WHERE n.node_type = 'director'
           ORDER BY m.degree DESC, m.betweenness_centrality DESC`,
          ['nodes.parquet', 'graph_metrics.parquet'],
        ),
        query<GraphNode>(
          `SELECT * FROM parquet_scan('nodes.parquet') WHERE node_type IN ('company','bank')`,
          ['nodes.parquet'],
        ),
        query<GraphEdge>(
          `SELECT * FROM parquet_scan('edges.parquet') WHERE edge_type = 'board_member'`,
          ['edges.parquet'],
        ),
      ])
      setDirectors(dirs.map(d => ({
        ...d,
        degree: Number(d.degree),
        betweenness_centrality: Number(d.betweenness_centrality),
        pagerank: Number(d.pagerank),
        community_id: Number(d.community_id),
      })))
      setCompanyNodes(comps.map(c => ({ ...c, market_cap_cr: Number(c.market_cap_cr) })))
      setBoardEdges(edges.map(e => ({ ...e, weight: Number(e.weight), year: Number(e.year) })))
    }
    load()
  }, [ready, query])

  const companyMap = useMemo(() => new Map(companyNodes.map(c => [c.node_id, c])), [companyNodes])

  // Build bipartite graph option
  const graphOption = useMemo(() => {
    const shownDirs = selectedDirector
      ? directors.filter(d => d.node_id === selectedDirector)
      : directors.slice(0, 20)

    const relevantEdges = boardEdges.filter(e => shownDirs.some(d => d.node_id === e.source_id))
    const connectedCompanyIds = new Set(relevantEdges.map(e => e.target_id))
    const shownCompanies = companyNodes.filter(c => connectedCompanyIds.has(c.node_id))

    const SPACING_D = 600 / Math.max(shownDirs.length, 1)
    const SPACING_C = 600 / Math.max(shownCompanies.length, 1)

    const eNodes = [
      ...shownDirs.map((d, i) => ({
        id: d.node_id,
        name: d.name,
        x: 80,
        y: 40 + i * SPACING_D,
        symbolSize: 14 + Math.min(20, d.degree * 2),
        itemStyle: { color: '#8b5cf6' },
        label: { show: true, position: 'left', fontSize: 10, color: '#4c1d95' },
      })),
      ...shownCompanies.map((c, i) => ({
        id: c.node_id,
        name: c.name,
        x: 520,
        y: 40 + i * SPACING_C,
        symbolSize: 12,
        itemStyle: { color: '#6366f1' },
        label: { show: true, position: 'right', fontSize: 10, color: '#1e1b4b' },
      })),
    ]

    const eEdges = relevantEdges.map(e => ({
      source: e.source_id,
      target: e.target_id,
      lineStyle: { color: '#c4b5fd', width: 1.5, opacity: 0.7 },
    }))

    return {
      tooltip: { trigger: 'item' },
      series: [{
        type: 'graph',
        layout: 'none',
        roam: true,
        nodes: eNodes,
        edges: eEdges,
        emphasis: { focus: 'adjacency' },
      }],
    }
  }, [directors, boardEdges, companyNodes, companyMap, selectedDirector])

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-slate-800">Board Interlocks</h1>
      <p className="text-sm text-slate-600">
        Directors who sit on multiple company boards create invisible bridges between otherwise separate firms.
        The most central directors — those with the highest betweenness centrality — are the key connectors
        in India's corporate power network.
      </p>

      <div className="flex gap-4">
        {/* Director table */}
        <div className="w-80 shrink-0">
          <p className="text-xs font-semibold text-slate-500 mb-2">Top Directors by Board Membership</p>
          {loading && <p className="text-sm text-slate-400">Loading…</p>}
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold">Director</th>
                  <th className="text-right px-3 py-2 font-semibold">Boards</th>
                  <th className="text-right px-3 py-2 font-semibold">Btwn</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {directors.map(d => (
                  <tr
                    key={d.node_id}
                    onClick={() => setSelectedDirector(selectedDirector === d.node_id ? null : d.node_id)}
                    className={`cursor-pointer transition-colors ${selectedDirector === d.node_id ? 'bg-violet-50' : 'hover:bg-slate-50'}`}
                  >
                    <td className="px-3 py-2 text-slate-800 font-medium truncate max-w-32">{d.name}</td>
                    <td className="px-3 py-2 text-right text-slate-600">{d.degree}</td>
                    <td className="px-3 py-2 text-right text-slate-400">{d.betweenness_centrality.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {selectedDirector && (
            <button
              onClick={() => setSelectedDirector(null)}
              className="mt-2 text-xs text-violet-600 hover:underline"
            >
              ← Show top 20 directors
            </button>
          )}
        </div>

        {/* Bipartite graph */}
        <div className="flex-1 min-w-0 border border-slate-200 rounded-lg bg-slate-50">
          <ReactECharts option={graphOption} style={{ height: 560, width: '100%' }} notMerge />
        </div>
      </div>

      <div className="bg-violet-50 border border-violet-200 rounded-lg p-4 text-sm text-violet-800">
        <strong>Why it matters:</strong> When a single director sits on 5–7 boards, a governance failure at one company
        (a missed red flag, a related-party transaction not scrutinised) can propagate across the entire cluster.
        The IL&FS crisis saw its board members collectively serving on 14+ IL&FS group entities.
      </div>
    </div>
  )
}
