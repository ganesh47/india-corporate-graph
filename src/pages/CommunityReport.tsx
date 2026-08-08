import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useDuckDB } from '../db/useDuckDB'
import ReactECharts from 'echarts-for-react'

interface CommunityRow {
  community_id: number
  community_name: string
  member_count: number
  total_market_cap_cr: number
  dominant_sector: string
  algorithm: string
}

interface MemberRow {
  name: string
  node_type: string
  market_cap_cr: number
  sector: string
}

export function CommunityReport() {
  const { query, ready, loading } = useDuckDB()
  const [communities, setCommunities] = useState<CommunityRow[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [members, setMembers] = useState<MemberRow[]>([])
  const navigate = useNavigate()

  useEffect(() => {
    if (!ready) return
    async function load() {
      const data = await query<CommunityRow>(
        `SELECT * FROM parquet_scan('communities.parquet') ORDER BY total_market_cap_cr DESC`,
        ['communities.parquet'],
      )
      setCommunities(data.map(c => ({
        ...c,
        community_id: Number(c.community_id),
        member_count: Number(c.member_count),
        total_market_cap_cr: Number(c.total_market_cap_cr),
      })))
      if (data.length > 0) setSelectedId(Number(data[0].community_id))
    }
    load()
  }, [ready, query])

  useEffect(() => {
    if (!ready || selectedId === null) return
    async function loadMembers() {
      const data = await query<MemberRow>(
        `SELECT n.name, n.node_type, n.market_cap_cr, n.sector
         FROM parquet_scan('nodes.parquet') n
         JOIN parquet_scan('graph_metrics.parquet') m ON n.node_id = m.node_id
         WHERE m.community_id = ${selectedId}
         ORDER BY n.market_cap_cr DESC`,
        ['nodes.parquet', 'graph_metrics.parquet'],
      )
      setMembers(data.map(r => ({ ...r, market_cap_cr: Number(r.market_cap_cr) })))
    }
    loadMembers()
  }, [ready, query, selectedId])

  const selected = communities.find(c => c.community_id === selectedId)

  // Sector pie for selected community
  const sectorCounts: Record<string, number> = {}
  members.forEach(m => { if (m.sector) sectorCounts[m.sector] = (sectorCounts[m.sector] ?? 0) + 1 })
  const pieOption = {
    tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
    series: [{
      type: 'pie',
      radius: ['40%', '70%'],
      data: Object.entries(sectorCounts).map(([name, value]) => ({ name, value })),
      label: { fontSize: 10 },
    }],
  }

  const maxMcap = Math.max(...communities.map(c => c.total_market_cap_cr), 1)

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-slate-800">Community Report</h1>
      <p className="text-sm text-slate-600">
        Louvain community detection runs on the undirected corporate graph and finds clusters of densely
        connected entities. Compare algorithmic communities to the known group structures.
      </p>

      {loading && <p className="text-sm text-slate-400">Loading…</p>}

      <div className="flex gap-4">
        {/* Community list */}
        <div className="w-72 shrink-0 space-y-2">
          {communities.map(c => (
            <div
              key={c.community_id}
              onClick={() => setSelectedId(c.community_id)}
              className={`border rounded-lg p-3 cursor-pointer transition-colors ${
                selectedId === c.community_id
                  ? 'border-indigo-400 bg-indigo-50'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="font-semibold text-sm text-slate-800">{c.community_name}</span>
                <span className="text-xs text-slate-400">{c.member_count} members</span>
              </div>
              <div className="text-xs text-slate-500 mb-1.5">{c.dominant_sector}</div>
              <div className="bg-slate-200 rounded-full h-1.5">
                <div
                  className="bg-indigo-500 h-1.5 rounded-full"
                  style={{ width: `${(c.total_market_cap_cr / maxMcap) * 100}%` }}
                />
              </div>
              <div className="text-xs text-slate-400 mt-1">
                ₹{(c.total_market_cap_cr / 100000).toFixed(1)}L cr market cap
              </div>
            </div>
          ))}
        </div>

        {/* Detail panel */}
        {selected && (
          <div className="flex-1 space-y-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <h2 className="font-bold text-slate-800 text-lg">{selected.community_name}</h2>
              <p className="text-sm text-slate-500 mt-1">
                {selected.member_count} members · {selected.dominant_sector} dominant ·
                ₹{(selected.total_market_cap_cr / 100000).toFixed(1)}L cr combined market cap ·
                Algorithm: {selected.algorithm}
              </p>
              <button
                onClick={() => navigate(`/groups`)}
                className="mt-2 text-xs text-indigo-600 hover:underline"
              >
                View in Group Lens →
              </button>
            </div>

            <div className="flex gap-4">
              <div className="flex-1 border border-slate-200 rounded-lg bg-white">
                <ReactECharts option={pieOption} style={{ height: 220 }} notMerge />
              </div>
              <div className="flex-1 border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold">Name</th>
                      <th className="text-left px-3 py-2 font-semibold">Type</th>
                      <th className="text-right px-3 py-2 font-semibold">Mcap (cr)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {members.slice(0, 12).map((m, i) => (
                      <tr key={i} className="hover:bg-slate-50">
                        <td className="px-3 py-1.5 font-medium text-slate-800 truncate max-w-36">{m.name}</td>
                        <td className="px-3 py-1.5 text-slate-500">{m.node_type}</td>
                        <td className="px-3 py-1.5 text-right text-slate-600">
                          {m.market_cap_cr > 0 ? m.market_cap_cr.toLocaleString('en-IN') : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
