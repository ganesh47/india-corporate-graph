import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAsyncData } from '../db/useAsyncData'
import { DataStatus } from '../components/DataStatus'
import { Pagination } from '../components/Pagination'
import { useDuckDB } from '../db/useDuckDB'

interface RankRow {
  node_id: string
  name: string
  node_type: string
  group_name: string
  sector: string
  in_nifty100: boolean
  degree: number
  betweenness_centrality: number
  pagerank: number
  clustering_coefficient: number
  community_id: number
  board_degree: number
  board_betweenness_centrality: number
}

type Scope = 'board' | 'combined'
type SortKey = 'connections' | 'betweenness' | 'pagerank'

export function CentralityRankings() {
  const { query, ready, dbLoading, dbError, retryDB } = useDuckDB()
  const [page, setPage] = useState(0)
  const [scope, setScope] = useState<Scope>('board')
  const [sortBy, setSortBy] = useState<SortKey>('connections')
  const [nodeTypeFilter, setNodeTypeFilter] = useState('all')
  const [search, setSearch] = useState('')
  const navigate = useNavigate()

  const load = useCallback(async () => {
    const data = await query<RankRow>(
        `SELECT n.node_id, n.name, n.node_type, n.group_name, n.sector, n.in_nifty100,
                m.degree, m.betweenness_centrality, m.pagerank, m.clustering_coefficient, m.community_id,
                COALESCE(b.board_degree, 0) AS board_degree,
                COALESCE(b.board_betweenness_centrality, 0) AS board_betweenness_centrality
         FROM parquet_scan('nodes.parquet') n
         JOIN parquet_scan('graph_metrics.parquet') m ON n.node_id = m.node_id
         LEFT JOIN parquet_scan('board_metrics.parquet') b ON n.node_id = b.node_id`,
        ['nodes.parquet', 'graph_metrics.parquet', 'board_metrics.parquet'],
      )
    return data.map(row => ({
        ...row,
        degree: Number(row.degree), betweenness_centrality: Number(row.betweenness_centrality),
        pagerank: Number(row.pagerank), clustering_coefficient: Number(row.clustering_coefficient),
        community_id: Number(row.community_id), board_degree: Number(row.board_degree),
        board_betweenness_centrality: Number(row.board_betweenness_centrality),
      }))
  }, [query])
  const resource = useAsyncData(ready, load, [] as RankRow[])
  const rows = resource.data

  useEffect(() => { setNodeTypeFilter('all') }, [scope])
  useEffect(() => { if (scope === 'board' && sortBy === 'pagerank') setSortBy('connections') }, [scope, sortBy])
  useEffect(() => setPage(0), [scope, sortBy, nodeTypeFilter, search])

  const visibleRows = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase()
    const scoped = rows.filter(row => {
      if (scope === 'board' && (!['company', 'bank', 'director'].includes(row.node_type) || row.board_degree <= 0)) return false
      if (nodeTypeFilter !== 'all' && row.node_type !== nodeTypeFilter) return false
      return !needle || `${row.name} ${row.node_id} ${row.group_name}`.toLocaleLowerCase().includes(needle)
    })
    const metric = (row: RankRow) => {
      if (sortBy === 'connections') return scope === 'board' ? row.board_degree : row.degree
      if (sortBy === 'betweenness') return scope === 'board' ? row.board_betweenness_centrality : row.betweenness_centrality
      return row.pagerank
    }
    return scoped.sort((a, b) => metric(b) - metric(a) || a.name.localeCompare(b.name))
  }, [rows, scope, sortBy, nodeTypeFilter, search])

  const maxConnections = Math.max(...visibleRows.map(row => scope === 'board' ? row.board_degree : row.degree), 1)
  const maxBetweenness = Math.max(...visibleRows.map(row => scope === 'board' ? row.board_betweenness_centrality : row.betweenness_centrality), 0.001)
  const nodeTypes = scope === 'board' ? ['all', 'director', 'company', 'bank'] : ['all', 'director', 'company', 'bank', 'promoter_group', 'audit_firm']

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-800">Centrality</h1>
        <p className="mt-1 text-sm text-slate-600">Rank entities in either the published 9 August 2026 board snapshot or the full mixed relationship graph. Each scope uses unweighted verified topology; percentages describe holdings separately and do not act as path costs.</p>
      </div>

      <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-3 lg:flex-row lg:items-end">
        <div>
          <p className="mb-1 text-xs font-semibold text-slate-500">Network scope</p>
          <div className="flex gap-1">
            {([['board', 'Board snapshot'], ['combined', 'Combined graph']] as [Scope, string][]).map(([key, label]) => (
              <button aria-pressed={scope === key} key={key} onClick={() => setScope(key)} className={`rounded border px-3 py-1.5 text-xs ${scope === key ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-200 text-slate-600'}`}>{label}</button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-1 text-xs font-semibold text-slate-500">Rank by</p>
          <div className="flex flex-wrap gap-1">
            {([['connections', scope === 'board' ? 'Board connections' : 'Degree'], ['betweenness', 'Bridge score'], ...(scope === 'combined' ? [['pagerank', 'PageRank'] as [SortKey, string]] : [])] as [SortKey, string][]).map(([key, label]) => (
              <button aria-pressed={sortBy === key} key={key} onClick={() => setSortBy(key)} className={`rounded border px-3 py-1.5 text-xs ${sortBy === key ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-200 text-slate-600'}`}>{label}</button>
            ))}
          </div>
        </div>
        <label className="min-w-44 flex-1 text-xs font-semibold text-slate-500">Search
          <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Name, DIN or group…" className="mt-1 block w-full rounded border border-slate-200 px-3 py-1.5 text-sm font-normal" />
        </label>
      </div>

      <div className="flex flex-wrap gap-1">
        {nodeTypes.map(type => <button aria-pressed={nodeTypeFilter === type} key={type} onClick={() => setNodeTypeFilter(type)} className={`rounded-full border px-2.5 py-1 text-xs ${nodeTypeFilter === type ? 'border-indigo-300 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-500'}`}>{type.replace('_', ' ')}</button>)}
        <span className="ml-auto self-center text-xs text-slate-400">{visibleRows.length.toLocaleString('en-IN')} ranked entities</span>
      </div>

      {scope === 'board' && <div className="rounded-lg border border-indigo-100 bg-indigo-50 p-3 text-xs text-indigo-800">For a director, board connections means boards held at the cited source period. For a company, it means published roster size. Fallback evidence does not establish current membership at the cutoff. Bridge score is calculated on the director–company bipartite network.</div>}
      <DataStatus loading={dbLoading || resource.loading} error={dbError ?? resource.error} retry={dbError ? retryDB : resource.retry} label="rankings" />

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="min-w-[760px] w-full text-xs">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="px-3 py-2 text-left font-semibold">#</th><th className="px-3 py-2 text-left font-semibold">Entity</th>
              <th className="px-3 py-2 text-left font-semibold">Type</th><th className="px-3 py-2 text-left font-semibold">Group / sector</th>
              <th className="px-3 py-2 text-right font-semibold">{scope === 'board' ? 'Board connections' : 'Degree'}</th>
              <th className="px-3 py-2 text-right font-semibold">Betweenness</th>
              {scope === 'combined' && <><th className="px-3 py-2 text-right font-semibold">PageRank</th><th className="px-3 py-2 text-right font-semibold">Clustering</th></>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visibleRows.slice(page * 50, (page + 1) * 50).map((row, index) => {
              const connections = scope === 'board' ? row.board_degree : row.degree
              const betweenness = scope === 'board' ? row.board_betweenness_centrality : row.betweenness_centrality
              return (
                <tr key={row.node_id} className="cursor-pointer hover:bg-indigo-50" >
                  <td className="px-3 py-2 text-slate-400">{page * 50 + index + 1}</td>
                  <td className="px-3 py-2 font-medium text-slate-800"><button type="button" onClick={() => navigate(scope === 'board' || row.node_type === 'director' ? '/board-interlocks' : '/network')} className="text-left hover:underline">{row.name}</button><div className="font-mono text-[10px] font-normal text-slate-400">{row.node_id.startsWith('PROV_') ? 'Provisional identity' : row.node_id.replace(/^DIN_/, 'DIN ')}</div></td>
                  <td className="px-3 py-2"><span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-600">{row.node_type.replace('_', ' ')}</span></td>
                  <td className="px-3 py-2 text-slate-500">{row.group_name || row.sector || '—'}</td>
                  <td className="px-3 py-2"><div className="flex items-center justify-end gap-2"><div className="h-1.5 rounded bg-indigo-300" style={{ width: `${connections / maxConnections * 64}px` }} /><span className="w-7 text-right">{connections}</span></div></td>
                  <td className="px-3 py-2"><div className="flex items-center justify-end gap-2"><div className="h-1.5 rounded bg-amber-300" style={{ width: `${betweenness / maxBetweenness * 64}px` }} /><span className="w-16 text-right">{betweenness.toFixed(4)}</span></div></td>
                  {scope === 'combined' && <><td className="px-3 py-2 text-right">{row.pagerank.toFixed(4)}</td><td className="px-3 py-2 text-right text-slate-500">{row.clustering_coefficient.toFixed(3)}</td></>}
                </tr>
              )
            })}
          </tbody>
        </table>
        <Pagination page={page} count={visibleRows.length} pageSize={50} onChange={setPage} label="ranked entities" />
      </div>
    </div>
  )
}
