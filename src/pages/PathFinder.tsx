import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useDuckDB } from '../db/useDuckDB'
import type { GraphNode } from '../types'

export function PathFinder() {
  const { query, ready, loading } = useDuckDB()
  const [searchParams] = useSearchParams()
  const [allNodes, setAllNodes] = useState<GraphNode[]>([])
  const [fromId, setFromId] = useState(searchParams.get('from') ?? '')
  const [toId, setToId] = useState('')
  const [pathNodes, setPathNodes] = useState<string[]>([])
  const [pathEdgeTypes, setPathEdgeTypes] = useState<string[]>([])
  const [searching, setSearching] = useState(false)
  const [notFound, setNotFound] = useState(false)
  const [fromSearch, setFromSearch] = useState('')
  const [toSearch, setToSearch] = useState('')
  const [showFromDrop, setShowFromDrop] = useState(false)
  const [showToDrop, setShowToDrop] = useState(false)
  useEffect(() => {
    if (!ready) return
    async function load() {
      const data = await query<GraphNode>(
        `SELECT node_id, name, node_type, sector, group_name, market_cap_cr
         FROM parquet_scan('nodes.parquet') ORDER BY market_cap_cr DESC`,
        ['nodes.parquet'],
      )
      setAllNodes(data.map(n => ({ ...n, market_cap_cr: Number(n.market_cap_cr) })))
    }
    load()
  }, [ready, query])

  async function findPath() {
    if (!fromId || !toId || fromId === toId) return
    setSearching(true)
    setPathNodes([])
    setPathEdgeTypes([])
    setNotFound(false)
    try {
      // DuckDB recursive CTE BFS, traversed as an undirected graph over deduplicated edges
      const results = await query<{ path_ids: string; depth: number }>(
        `WITH RECURSIVE edges AS (
           SELECT DISTINCT source_id, target_id, edge_type
           FROM parquet_scan('edges.parquet')
         ),
         bfs(current_id, path_ids, edge_types, depth) AS (
           SELECT '${fromId}', ['${fromId}'], CAST([] AS VARCHAR[]), 0
           UNION ALL
           SELECT
                  CASE WHEN e.source_id = b.current_id THEN e.target_id ELSE e.source_id END,
                  list_append(b.path_ids, CASE WHEN e.source_id = b.current_id THEN e.target_id ELSE e.source_id END),
                  list_append(b.edge_types, e.edge_type),
                  b.depth + 1
           FROM bfs b
           JOIN edges e ON (e.source_id = b.current_id OR e.target_id = b.current_id)
           WHERE b.depth < 6
             AND NOT list_contains(b.path_ids, CASE WHEN e.source_id = b.current_id THEN e.target_id ELSE e.source_id END)
         )
         SELECT path_ids, edge_types, depth FROM bfs
         WHERE current_id = '${toId}'
         ORDER BY depth
         LIMIT 1`,
        ['edges.parquet'],
      )
      if (results.length > 0) {
        const r = results[0] as unknown as { path_ids: string[]; edge_types: string[]; depth: number }
        setPathNodes(Array.from(r.path_ids))
        setPathEdgeTypes(Array.from(r.edge_types))
      } else {
        setNotFound(true)
      }
    } catch {
      setNotFound(true)
    } finally {
      setSearching(false)
    }
  }

  const nodeMap = new Map(allNodes.map(n => [n.node_id, n]))

  const filteredFrom = allNodes.filter(n =>
    n.name.toLowerCase().includes(fromSearch.toLowerCase()) ||
    n.node_id.toLowerCase().includes(fromSearch.toLowerCase())
  ).slice(0, 8)

  const filteredTo = allNodes.filter(n =>
    n.name.toLowerCase().includes(toSearch.toLowerCase()) ||
    n.node_id.toLowerCase().includes(toSearch.toLowerCase())
  ).slice(0, 8)

  function EntitySearch({ label, value, search, onSearch, onSelect, drop, setDrop, options }: {
    label: string; value: string; search: string; onSearch: (s: string) => void
    onSelect: (id: string, name: string) => void; drop: boolean; setDrop: (b: boolean) => void
    options: GraphNode[]
  }) {
    return (
      <div className="relative">
        <label className="text-xs font-semibold text-slate-500 block mb-1">{label}</label>
        <input
          type="text"
          value={value ? (nodeMap.get(value)?.name ?? value) : search}
          onChange={e => { onSearch(e.target.value); onSelect('', ''); setDrop(true) }}
          onFocus={() => setDrop(true)}
          placeholder="Type to search…"
          className="w-full border border-slate-200 rounded px-3 py-2 text-sm text-slate-700 focus:outline-none focus:border-indigo-400"
        />
        {drop && options.length > 0 && (
          <div className="absolute z-10 w-full bg-white border border-slate-200 rounded-lg shadow-lg mt-1 max-h-48 overflow-y-auto">
            {options.map(n => (
              <div
                key={n.node_id}
                onMouseDown={() => { onSelect(n.node_id, n.name); onSearch(''); setDrop(false) }}
                className="px-3 py-2 hover:bg-indigo-50 cursor-pointer"
              >
                <div className="text-sm font-medium text-slate-800">{n.name}</div>
                <div className="text-xs text-slate-400">{n.node_type} · {n.group_name}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  const EDGE_COLOR: Record<string, string> = {
    board_member: 'text-indigo-600',
    subsidiary: 'text-amber-600',
    lending: 'text-rose-600',
    equity_investment: 'text-emerald-600',
    promoter_holding: 'text-violet-600',
  }

  return (
    <div className="space-y-6 max-w-2xl">
      <h1 className="text-xl font-bold text-slate-800">Path Finder</h1>
      <p className="text-sm text-slate-600">
        Find the shortest connection between any two entities in the Indian corporate network.
        Every Indian company is connected to every other within roughly 4–5 hops via shared directors,
        subsidiaries, or lending relationships.
      </p>

      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="grid sm:grid-cols-2 gap-4">
          <EntitySearch
            label="From entity"
            value={fromId}
            search={fromSearch}
            onSearch={setFromSearch}
            onSelect={(id) => setFromId(id)}
            drop={showFromDrop}
            setDrop={setShowFromDrop}
            options={filteredFrom}
          />
          <EntitySearch
            label="To entity"
            value={toId}
            search={toSearch}
            onSearch={setToSearch}
            onSelect={(id) => setToId(id)}
            drop={showToDrop}
            setDrop={setShowToDrop}
            options={filteredTo}
          />
        </div>

        <button
          onClick={findPath}
          disabled={!fromId || !toId || searching || loading}
          className="w-full bg-indigo-600 text-white rounded px-4 py-2 text-sm font-medium hover:bg-indigo-700 disabled:opacity-40 transition-colors"
        >
          {searching ? 'Searching…' : 'Find Connection'}
        </button>
      </div>

      {notFound && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-sm text-amber-800">
          No path found within 6 hops between these entities.
        </div>
      )}

      {pathNodes.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-sm font-semibold text-slate-700 mb-4">
            {pathNodes.length - 1} degree{pathNodes.length - 1 !== 1 ? 's' : ''} of separation
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {pathNodes.map((id, i) => {
              const node = nodeMap.get(id)
              const edgeType = pathEdgeTypes[i - 1]
              return (
                <div key={i} className="flex items-center gap-2">
                  {i > 0 && (
                    <div className="flex flex-col items-center">
                      <span className={`text-xs font-medium ${EDGE_COLOR[edgeType] ?? 'text-slate-500'}`}>
                        ——— {edgeType?.replace(/_/g, ' ')} ———
                      </span>
                    </div>
                  )}
                  <div className={`border rounded-lg px-3 py-2 text-center min-w-24 ${
                    i === 0 ? 'border-indigo-400 bg-indigo-50' :
                    i === pathNodes.length - 1 ? 'border-emerald-400 bg-emerald-50' :
                    'border-slate-200 bg-slate-50'
                  }`}>
                    <p className="text-sm font-semibold text-slate-800">{node?.name ?? id}</p>
                    <p className="text-xs text-slate-400">{node?.node_type}</p>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs text-slate-600">
        <strong>How it works:</strong> A DuckDB recursive CTE performs breadth-first search across
        the edge table in-browser, stopping at the first path to the target within 6 hops.
        Edge direction is ignored (undirected search). For large graphs, DuckDB handles this
        in milliseconds thanks to its columnar execution engine.
      </div>
    </div>
  )
}
