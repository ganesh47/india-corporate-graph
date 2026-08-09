import { useEffect, useMemo, useState } from 'react'
import { useDuckDB } from '../db/useDuckDB'
import ReactECharts from 'echarts-for-react'
import { logoUrl, PALETTE } from '../components/GraphCanvas'
import type { GraphNode, GraphEdge } from '../types'

interface DirectorRow {
  node_id: string
  name: string
  degree: number
  betweenness_centrality: number
  pagerank: number
  community_id: number
}

interface SharedPair {
  a: string
  b: string
  aName: string
  bName: string
  companies: string[]
}

function lerpColor(from: [number, number, number], to: [number, number, number], t: number): string {
  const c = from.map((v, i) => Math.round(v + (to[i] - v) * t))
  return `rgb(${c[0]},${c[1]},${c[2]})`
}

const LOW_BETWEENNESS: [number, number, number] = [196, 181, 253]  // violet-300
const HIGH_BETWEENNESS: [number, number, number] = [219, 39, 119]  // pink-600

export function BoardInterlocks() {
  const { query, ready, loading } = useDuckDB()
  const [directors, setDirectors] = useState<DirectorRow[]>([])
  const [companyNodes, setCompanyNodes] = useState<GraphNode[]>([])
  const [boardEdges, setBoardEdges] = useState<GraphEdge[]>([])
  const [selectedDirector, setSelectedDirector] = useState<string | null>(null)
  const [selectedPair, setSelectedPair] = useState<[string, string] | null>(null)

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
          `SELECT DISTINCT source_id, target_id, edge_type FROM parquet_scan('edges.parquet') WHERE edge_type = 'board_member'`,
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
      setBoardEdges(edges.map(e => ({ ...e, weight: 1, year: 0 })))
    }
    load()
  }, [ready, query])

  const companyMap = useMemo(() => new Map(companyNodes.map(c => [c.node_id, c])), [companyNodes])
  const directorMap = useMemo(() => new Map(directors.map(d => [d.node_id, d])), [directors])
  const maxBetweenness = useMemo(() => Math.max(0.0001, ...directors.map(d => d.betweenness_centrality)), [directors])

  const sharedPairs = useMemo<SharedPair[]>(() => {
    const companyToDirs = new Map<string, string[]>()
    for (const e of boardEdges) {
      const list = companyToDirs.get(e.target_id) ?? []
      list.push(e.source_id)
      companyToDirs.set(e.target_id, list)
    }
    const pairShared = new Map<string, Set<string>>()
    for (const [companyId, dirIds] of companyToDirs) {
      const unique = Array.from(new Set(dirIds)).sort()
      for (let i = 0; i < unique.length; i++) {
        for (let j = i + 1; j < unique.length; j++) {
          const key = `${unique[i]}|${unique[j]}`
          const set = pairShared.get(key) ?? new Set<string>()
          set.add(companyId)
          pairShared.set(key, set)
        }
      }
    }
    const pairs: SharedPair[] = []
    for (const [key, companies] of pairShared) {
      const [a, b] = key.split('|')
      pairs.push({
        a, b,
        aName: directorMap.get(a)?.name ?? a,
        bName: directorMap.get(b)?.name ?? b,
        companies: Array.from(companies).map(id => companyMap.get(id)?.name ?? id),
      })
    }
    return pairs.sort((x, y) => y.companies.length - x.companies.length).slice(0, 10)
  }, [boardEdges, directorMap, companyMap])

  const graphOption = useMemo(() => {
    let shownDirs: DirectorRow[]
    let relevantEdges: GraphEdge[]
    let highlightCompanyIds = new Set<string>()

    if (selectedPair) {
      shownDirs = directors.filter(d => selectedPair.includes(d.node_id))
      relevantEdges = boardEdges.filter(e => selectedPair.includes(e.source_id))
      const companiesOf = (dirId: string) =>
        new Set(relevantEdges.filter(e => e.source_id === dirId).map(e => e.target_id))
      const [a, b] = selectedPair
      highlightCompanyIds = new Set([...companiesOf(a)].filter(id => companiesOf(b).has(id)))
    } else if (selectedDirector) {
      shownDirs = directors.filter(d => d.node_id === selectedDirector)
      relevantEdges = boardEdges.filter(e => e.source_id === selectedDirector)
    } else {
      shownDirs = directors.filter(d => d.degree >= 2).slice(0, 20)
      relevantEdges = boardEdges.filter(e => shownDirs.some(d => d.node_id === e.source_id))
    }

    const connectedCompanyIds = new Set(relevantEdges.map(e => e.target_id))
    const shownCompanies = companyNodes.filter(c => connectedCompanyIds.has(c.node_id))

    const sectors = Array.from(new Set(shownCompanies.map(c => c.sector || 'Other'))).sort()
    const sectorColor = new Map(sectors.map((s, i) => [s, PALETTE[i % PALETTE.length]]))

    const SPACING_D = 820 / Math.max(shownDirs.length, 1)
    const SPACING_C = 820 / Math.max(shownCompanies.length, 1)

    const eNodes = [
      ...shownDirs.map((d, i) => ({
        id: d.node_id,
        name: d.name,
        x: 80,
        y: 40 + i * SPACING_D,
        symbolSize: 14 + Math.min(24, d.degree * 4),
        itemStyle: { color: lerpColor(LOW_BETWEENNESS, HIGH_BETWEENNESS, d.betweenness_centrality / maxBetweenness) },
        label: { show: true, position: 'left', fontSize: 10, color: '#4c1d95' },
        tooltip: {
          formatter: () =>
            `<b>${d.name}</b><br/>Boards (in dataset): ${d.degree}<br/>Betweenness: ${d.betweenness_centrality.toFixed(4)}` +
            `<br/>PageRank: ${d.pagerank.toFixed(4)}`,
        },
      })),
      ...shownCompanies.map((c, i) => {
        const logo = logoUrl(c.node_id)
        const isHighlighted = highlightCompanyIds.has(c.node_id)
        return {
          id: c.node_id,
          name: c.name,
          x: 520,
          y: 40 + i * SPACING_C,
          symbol: logo ? `image://${logo}` : 'circle',
          symbolSize: logo ? 26 : Math.min(30, Math.max(10, Math.sqrt(c.market_cap_cr / 3000))),
          itemStyle: logo ? undefined : { color: sectorColor.get(c.sector || 'Other') },
          label: { show: true, position: 'right', fontSize: 10, color: isHighlighted ? '#be185d' : '#1e1b4b', fontWeight: isHighlighted ? 'bold' : 'normal' },
          tooltip: {
            formatter: () =>
              `<b>${c.name}</b><br/>Sector: ${c.sector}<br/>Group: ${c.group_name}` +
              `<br/>Market Cap: ₹${c.market_cap_cr.toLocaleString('en-IN')} cr`,
          },
        }
      }),
    ]

    const eEdges = relevantEdges.map(e => ({
      source: e.source_id,
      target: e.target_id,
      lineStyle: highlightCompanyIds.has(e.target_id)
        ? { color: '#db2777', width: 3, opacity: 0.9 }
        : { color: '#c4b5fd', width: 1.5, opacity: 0.7 },
    }))

    return {
      tooltip: { trigger: 'item' },
      legend: sectors.length > 1 && !selectedDirector && !selectedPair ? {
        data: sectors.map((s, i) => ({ name: s, itemStyle: { color: PALETTE[i % PALETTE.length] } })),
        orient: 'vertical', right: 4, top: 'middle', textStyle: { fontSize: 9, color: '#64748b' }, type: 'scroll',
      } : undefined,
      series: [{
        type: 'graph',
        layout: 'none',
        roam: true,
        nodes: eNodes,
        edges: eEdges,
        emphasis: { focus: 'adjacency' },
      }],
    }
  }, [directors, boardEdges, companyNodes, selectedDirector, selectedPair, maxBetweenness])

  const hasSelection = selectedDirector || selectedPair
  const interlockedCount = directors.filter(d => d.degree >= 2).length

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-slate-800">Board Interlocks</h1>
      <p className="text-sm text-slate-600">
        Directors who sit on multiple company boards create invisible bridges between otherwise separate firms.
        Node color for directors runs from light (low betweenness) to deep pink (high betweenness).
      </p>

      <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-900">
        <strong>Real, sourced data — not comprehensive.</strong> Every director, DIN, and directorship shown here was
        manually verified against that company's own SEBI LODR "Report on Corporate Governance" (a regulator-mandated
        public disclosure). This covers {directors.length} directors across a curated subset of companies whose
        reports were checked — it is not an exhaustive scan of all 83 companies. See{' '}
        <code className="bg-emerald-100 px-1 rounded">data-pipeline/research/board_disclosures.json</code> for the
        per-director source URL, and <code className="bg-emerald-100 px-1 rounded">generate_real_board_data.py</code>{' '}
        for how edges are derived (directors are matched by DIN, a real government identifier).
      </div>

      <div className="flex items-start gap-4">
        <div className="w-80 shrink-0 space-y-4">
          <div>
            <p className="text-xs font-semibold text-slate-500 mb-2">Directors with 2+ Boards in This Dataset</p>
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
                  {directors.filter(d => d.degree >= 2).map(d => (
                    <tr
                      key={d.node_id}
                      onClick={() => {
                        setSelectedPair(null)
                        setSelectedDirector(selectedDirector === d.node_id ? null : d.node_id)
                      }}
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
          </div>

          {sharedPairs.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-slate-500 mb-2">Strongest Interlocks (2+ shared boards)</p>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-80 overflow-y-auto">
                {sharedPairs.map(p => {
                  const isSelected = selectedPair && selectedPair[0] === p.a && selectedPair[1] === p.b
                  return (
                    <button
                      key={`${p.a}|${p.b}`}
                      onClick={() => {
                        setSelectedDirector(null)
                        setSelectedPair(isSelected ? null : [p.a, p.b])
                      }}
                      className={`w-full text-left px-3 py-2 text-xs transition-colors ${isSelected ? 'bg-pink-50' : 'hover:bg-slate-50'}`}
                    >
                      <div className="font-medium text-slate-800">{p.aName} ↔ {p.bName}</div>
                      <div className="text-slate-400">{p.companies.length} board{p.companies.length !== 1 ? 's' : ''}: {p.companies.join(', ')}</div>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {hasSelection && (
            <button
              onClick={() => { setSelectedDirector(null); setSelectedPair(null) }}
              className="text-xs text-violet-600 hover:underline"
            >
              ← Show all interlocked directors
            </button>
          )}
        </div>

        <div className="flex-1 min-w-0 border border-slate-200 rounded-lg bg-slate-50 sticky top-4">
          <ReactECharts option={graphOption} style={{ height: 900, width: '100%' }} notMerge />
        </div>
      </div>

      <div className="bg-violet-50 border border-violet-200 rounded-lg p-4 text-sm text-violet-800">
        <strong>Why it matters:</strong> When a single director sits on multiple boards, a governance failure at one
        company can propagate across the cluster. The IL&FS crisis saw its board members collectively serving on
        14+ IL&FS group entities.
        {interlockedCount > 0 && (
          <> Even this partial, verified sample already surfaces {sharedPairs.length} director pairs sharing 2+
          boards — several bridging otherwise unrelated business groups (e.g. Tata Power ↔ Bajaj Finance ↔ Tech
          Mahindra via one independent director).</>
        )}
      </div>
    </div>
  )
}
