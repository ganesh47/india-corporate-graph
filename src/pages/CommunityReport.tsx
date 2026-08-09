import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useDuckDB } from '../db/useDuckDB'
import ReactECharts from 'echarts-for-react'

interface CommunityRow {
  community_id: number
  community_name: string
  member_count: number
  company_count: number
  director_count: number
  connector_count: number
  total_market_cap_cr: number
  dominant_sector: string
  algorithm: string
}

interface MemberRow {
  node_id: string
  name: string
  node_type: string
  market_cap_cr: number
  sector: string
  group_name: string
  in_nifty100: boolean
  degree: number
  board_degree: number
}

export function CommunityReport() {
  const { query, ready, loading } = useDuckDB()
  const [communities, setCommunities] = useState<CommunityRow[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [members, setMembers] = useState<MemberRow[]>([])
  const [search, setSearch] = useState('')
  const [substantiveOnly, setSubstantiveOnly] = useState(true)
  const navigate = useNavigate()

  useEffect(() => {
    if (!ready) return
    async function load() {
      const data = await query<CommunityRow>(`SELECT * FROM parquet_scan('communities.parquet') ORDER BY total_market_cap_cr DESC`, ['communities.parquet'])
      const normalized = data.map(row => ({
        ...row, community_id: Number(row.community_id), member_count: Number(row.member_count),
        company_count: Number(row.company_count), director_count: Number(row.director_count),
        connector_count: Number(row.connector_count), total_market_cap_cr: Number(row.total_market_cap_cr),
      }))
      setCommunities(normalized)
      if (normalized.length) setSelectedId(normalized[0].community_id)
    }
    load()
  }, [ready, query])

  useEffect(() => {
    if (!ready || selectedId === null) return
    async function loadMembers() {
      const data = await query<MemberRow>(
        `SELECT n.node_id, n.name, n.node_type, n.market_cap_cr, n.sector, n.group_name, n.in_nifty100,
                m.degree, COALESCE(b.board_degree, 0) AS board_degree
         FROM parquet_scan('nodes.parquet') n
         JOIN parquet_scan('graph_metrics.parquet') m ON n.node_id = m.node_id
         LEFT JOIN parquet_scan('board_metrics.parquet') b ON n.node_id = b.node_id
         WHERE m.community_id = ${selectedId}`,
        ['nodes.parquet', 'graph_metrics.parquet', 'board_metrics.parquet'],
      )
      setMembers(data.map(row => ({ ...row, market_cap_cr: Number(row.market_cap_cr), degree: Number(row.degree), board_degree: Number(row.board_degree) })))
    }
    loadMembers()
  }, [ready, query, selectedId])

  const visibleCommunities = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase()
    return communities.filter(row => (!substantiveOnly || row.company_count > 1 || row.director_count > 1) && (!needle || `${row.community_name} ${row.dominant_sector}`.toLocaleLowerCase().includes(needle)))
  }, [communities, search, substantiveOnly])
  const selected = communities.find(row => row.community_id === selectedId)

  const sectorCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const member of members) if (member.sector) counts.set(member.sector, (counts.get(member.sector) ?? 0) + 1)
    return [...counts].map(([name, value]) => ({ name, value }))
  }, [members])
  const groupCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const member of members) if (member.group_name && ['company', 'bank'].includes(member.node_type)) counts.set(member.group_name, (counts.get(member.group_name) ?? 0) + 1)
    return [...counts].sort((a, b) => b[1] - a[1])
  }, [members])
  const sortedMembers = useMemo(() => [...members].sort((a, b) => b.board_degree - a.board_degree || b.degree - a.degree || b.market_cap_cr - a.market_cap_cr), [members])
  const maxMarketCap = Math.max(...visibleCommunities.map(row => row.total_market_cap_cr), 1)
  const pieOption = { tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' }, series: [{ type: 'pie', radius: ['42%', '72%'], data: sectorCounts, label: { fontSize: 10 } }] }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-800">Communities</h1>
        <p className="mt-1 text-sm text-slate-600">Louvain clusters recomputed from all 100 published board rosters plus the latest available ownership, promoter and auditor relationships.</p>
      </div>

      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search community or dominant sector…" className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" />
        <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600"><input type="checkbox" checked={substantiveOnly} onChange={event => setSubstantiveOnly(event.target.checked)} className="accent-indigo-600" />Hide singleton clusters</label>
      </div>
      <div className="rounded-lg border border-amber-100 bg-amber-50 p-3 text-xs text-amber-900">Community membership is descriptive, not evidence of control or coordination. A shared director, auditor, or ownership edge can place otherwise unrelated companies in the same algorithmic cluster. Board coverage is 100/100, with 40 current and 60 explicitly labeled fallback sources.</div>
      {loading && <p className="py-6 text-center text-sm text-slate-400">Loading communities…</p>}

      <div className="grid gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <div className="max-h-[720px] space-y-2 overflow-y-auto pr-1">
          {visibleCommunities.map(row => (
            <button key={row.community_id} onClick={() => setSelectedId(row.community_id)} className={`block w-full rounded-lg border p-3 text-left ${selectedId === row.community_id ? 'border-indigo-400 bg-indigo-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
              <div className="flex items-start justify-between gap-2"><span className="font-semibold text-sm text-slate-800">{row.community_name}</span><span className="shrink-0 text-[10px] text-slate-400">#{row.community_id}</span></div>
              <div className="mt-1 text-xs text-slate-500">{row.company_count} companies · {row.director_count} directors · {row.connector_count} connectors</div>
              <div className="mt-2 h-1.5 rounded-full bg-slate-200"><div className="h-1.5 rounded-full bg-indigo-500" style={{ width: `${row.total_market_cap_cr / maxMarketCap * 100}%` }} /></div>
              <div className="mt-1 flex justify-between text-[10px] text-slate-400"><span>{row.dominant_sector}</span><span>₹{(row.total_market_cap_cr / 100000).toFixed(1)}L cr</span></div>
            </button>
          ))}
        </div>

        {selected && <div className="min-w-0 space-y-4">
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between"><div><h2 className="text-lg font-bold text-slate-800">{selected.community_name}</h2><p className="mt-1 text-sm text-slate-500">{selected.member_count} entities · {selected.company_count} companies · {selected.director_count} directors · {selected.dominant_sector} dominant</p></div><button onClick={() => navigate('/network')} className="text-xs text-indigo-600 hover:underline">Explore full graph →</button></div>
            {groupCounts.length > 0 && <div className="mt-3 flex flex-wrap gap-1">{groupCounts.slice(0, 8).map(([group, count]) => <span key={group} className="rounded-full bg-slate-100 px-2 py-1 text-[11px] text-slate-600">{group} · {count}</span>)}</div>}
          </div>

          <div className="grid gap-4 xl:grid-cols-[17rem_minmax(0,1fr)]">
            <div className="rounded-lg border border-slate-200 bg-white p-2"><div className="px-2 pt-1 text-xs font-semibold text-slate-500">Company sectors</div>{sectorCounts.length ? <ReactECharts option={pieOption} style={{ height: 250 }} notMerge /> : <p className="p-6 text-center text-xs text-slate-400">No classified companies</p>}</div>
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
              <table className="min-w-[520px] w-full text-xs"><thead className="bg-slate-50 text-slate-500"><tr><th className="px-3 py-2 text-left">Member</th><th className="px-3 py-2 text-left">Type</th><th className="px-3 py-2 text-left">Group</th><th className="px-3 py-2 text-right">Board links</th><th className="px-3 py-2 text-right">All links</th></tr></thead>
                <tbody className="divide-y divide-slate-100">{sortedMembers.slice(0, 50).map(member => <tr key={member.node_id} className="hover:bg-slate-50"><td className="px-3 py-2 font-medium text-slate-800">{member.name}{member.in_nifty100 && <span className="ml-1 rounded bg-indigo-50 px-1 text-[9px] text-indigo-600">N100</span>}</td><td className="px-3 py-2 text-slate-500">{member.node_type.replace('_', ' ')}</td><td className="px-3 py-2 text-slate-500">{member.group_name || '—'}</td><td className="px-3 py-2 text-right">{member.board_degree}</td><td className="px-3 py-2 text-right">{member.degree}</td></tr>)}</tbody>
              </table>
            </div>
          </div>
        </div>}
      </div>
    </div>
  )
}
