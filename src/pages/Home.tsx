import { useCallback } from 'react'
import { Link } from 'react-router-dom'
import { useDuckDB } from '../db/useDuckDB'
import { useAsyncData } from '../db/useAsyncData'
import { DataStatus } from '../components/DataStatus'
import { StatsCard } from '../components/StatsCard'

interface NetStats {
  node_count: number
  edge_count: number
  community_count: number
  promoter_group_count: number
  company_count: number
  director_count: number
  covered_board_count: number
  nifty_company_count: number
  current_board_count: number
  fallback_board_count: number
}

const TOOLS = [
  {
    to: '/network',
    title: 'Network Explorer',
    desc: 'Explore current board, ownership, promoter and auditor networks with NIFTY 100 scope, search, evidence-year filters and relationship presets.',
    color: 'indigo',
    icon: '⬡',
  },
  {
    to: '/board-interlocks',
    title: 'Board Interlocks',
    desc: 'Search the reviewed NIFTY 100 director snapshot, inspect company rosters and evidence, and trace shared-board relationships.',
    color: 'violet',
    icon: '⛏',
  },
  {
    to: '/financial-flows',
    title: 'Financial Flows',
    desc: "Compare source-dated bank health, regulatory promoter holdings and leverage while seeing each company's current board size and cross-board directors.",
    color: 'rose',
    icon: '⟶',
  },
  {
    to: '/groups',
    title: 'Group Lens',
    desc: 'Select any represented business group and follow its NIFTY 100 companies through directors, cross-board bridges, ownership and auditors.',
    color: 'amber',
    icon: '◎',
  },
  {
    to: '/centrality',
    title: 'Centrality Rankings',
    desc: 'Switch between board-only and combined-network rankings so board counts and mixed-graph influence are never conflated.',
    color: 'emerald',
    icon: '↑',
  },
  {
    to: '/communities',
    title: 'Community Report',
    desc: 'Inspect recomputed Louvain clusters with company, director and connector composition plus sector and group breakdowns.',
    color: 'teal',
    icon: '◫',
  },
  {
    to: '/path-finder',
    title: 'Path Finder',
    desc: 'Trace evidence-rich routes between companies, directors, promoters and auditors with alternative paths, relationship modes and an interactive connection trail.',
    color: 'sky',
    icon: '⤳',
  },
]

const COLOR_MAP: Record<string, string> = {
  indigo: 'border-indigo-200 hover:border-indigo-400 bg-indigo-50',
  violet: 'border-violet-200 hover:border-violet-400 bg-violet-50',
  rose: 'border-rose-200 hover:border-rose-400 bg-rose-50',
  amber: 'border-amber-200 hover:border-amber-400 bg-amber-50',
  emerald: 'border-emerald-200 hover:border-emerald-400 bg-emerald-50',
  teal: 'border-teal-200 hover:border-teal-400 bg-teal-50',
  sky: 'border-sky-200 hover:border-sky-400 bg-sky-50',
}

export function Home() {
  const { query, ready, dbLoading, dbError, retryDB } = useDuckDB()
  const load = useCallback(async (): Promise<NetStats> => {
    const [nodes, edges, communities, directors, coverage] = await Promise.all([
      query<{ node_count: number; promoter_group_count: number; company_count: number }>(`SELECT COUNT(*) AS node_count,
        COUNT(*) FILTER (WHERE node_type = 'promoter_group') AS promoter_group_count,
        COUNT(*) FILTER (WHERE in_nifty100) AS company_count FROM parquet_scan('nodes.parquet')`, ['nodes.parquet']),
      query<{ edge_count: number }>(`SELECT COUNT(*) AS edge_count FROM parquet_scan('edges.parquet')`, ['edges.parquet']),
      query<{ community_count: number }>(`SELECT COUNT(DISTINCT community_id) AS community_count FROM parquet_scan('communities.parquet')`, ['communities.parquet']),
      query<{ count: number }>(`SELECT COUNT(*) AS count FROM parquet_scan('directors.parquet')`, ['directors.parquet']),
      query<{ total: number; complete: number; current_count: number; fallback_count: number }>(`SELECT COUNT(*) FILTER (WHERE in_nifty100) AS total,
        COUNT(*) FILTER (WHERE in_nifty100 AND coverage_status IN ('reviewed_complete', 'reviewed_current', 'reviewed_fallback')) AS complete,
        COUNT(*) FILTER (WHERE in_nifty100 AND coverage_status IN ('reviewed_complete', 'reviewed_current')) AS current_count,
        COUNT(*) FILTER (WHERE in_nifty100 AND coverage_status = 'reviewed_fallback') AS fallback_count
        FROM parquet_scan('company_universe.parquet')`, ['company_universe.parquet']),
    ])
    return { node_count: Number(nodes[0].node_count), promoter_group_count: Number(nodes[0].promoter_group_count), company_count: Number(nodes[0].company_count),
      edge_count: Number(edges[0].edge_count), community_count: Number(communities[0].community_count), director_count: Number(directors[0].count),
      covered_board_count: Number(coverage[0].complete), nifty_company_count: Number(coverage[0].total), current_board_count: Number(coverage[0].current_count), fallback_board_count: Number(coverage[0].fallback_count) }
  }, [query])
  const resource = useAsyncData<NetStats | null>(ready, load, null)
  const stats = resource.data

  return (
    <div className="space-y-8">
      {/* Hero */}
      <div className="bg-gradient-to-br from-slate-900 to-indigo-900 rounded-xl p-8 text-white">
        <h1 className="text-3xl font-bold mb-2">India Corporate Graph</h1>
        <p className="text-slate-300 max-w-2xl">
          Explore the pinned 9 August 2026 NIFTY 100 universe through reviewed board rosters and verified corporate relationships.
          Unsupported ownership and audit claims are withheld. Financial observations show their own evidence dates,
          separately from the board cutoff.
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <a
            href="https://ganesh47.github.io/blog/connected-machine-board-interlocks-india-corporate/"
            target="_blank" rel="noopener noreferrer"
            className="text-sm bg-indigo-500 hover:bg-indigo-400 text-white px-4 py-2 rounded transition-colors"
          >
            Read: Board Interlocks (Part 1) →
          </a>
          <a
            href="https://ganesh47.github.io/blog/follow-the-money-lending-networks-india/"
            target="_blank" rel="noopener noreferrer"
            className="text-sm bg-slate-700 hover:bg-slate-600 text-white px-4 py-2 rounded transition-colors"
          >
            Read: Lending Networks (Part 2) →
          </a>
          <a
            href="https://ganesh47.github.io/india-dcf-explorer/"
            target="_blank" rel="noopener noreferrer"
            className="text-sm bg-slate-700 hover:bg-slate-600 text-white px-4 py-2 rounded transition-colors"
          >
            DCF Explorer →
          </a>
        </div>
      </div>

      <DataStatus loading={dbLoading || resource.loading} error={dbError ?? resource.error} retry={dbError ? retryDB : resource.retry} label="network summary" />

      {/* Stats */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <StatsCard label="Total Entities" value={stats.node_count} color="indigo" />
          <StatsCard label="NIFTY 100 Companies" value={stats.company_count} color="emerald" />
          <StatsCard label="Promoter Groups" value={stats.promoter_group_count} color="violet" />
          <StatsCard label="Relationships" value={stats.edge_count} color="amber" />
          <StatsCard label="Communities" value={stats.community_count} sub="Topology clusters" color="rose" />
        </div>
      )}

      {stats && stats.director_count > 0 && (
        <div className="rounded-lg border border-violet-200 bg-violet-50 p-4 text-sm text-violet-900">
          The directors database currently contains <strong>{stats.director_count.toLocaleString('en-IN')} directors</strong>{' '}
          with <strong>{stats.covered_board_count}/{stats.nifty_company_count || 100} published primary-source NIFTY 100 board rosters</strong>. {stats.current_board_count} current-period and {stats.fallback_board_count} fallback rosters are labeled separately. Current in a cited roster does not establish membership at the cutoff. Open Board Interlocks to
          search by name or DIN and inspect the primary evidence behind each appointment.
        </div>
      )}

      {/* Tool cards */}
      <div>
        <h2 className="text-base font-semibold text-slate-700 mb-3">Explore the network</h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {TOOLS.map(({ to, title, desc, color, icon }) => (
            <Link
              key={to}
              to={to}
              className={`border rounded-lg p-4 transition-colors group ${COLOR_MAP[color] ?? 'border-slate-200 bg-slate-50 hover:border-slate-400'}`}
            >
              <div className="flex items-center gap-2 mb-2">
                <span className="text-xl">{icon}</span>
                <h3 className="font-semibold text-slate-800 group-hover:text-indigo-700">{title}</h3>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">{desc}</p>
            </Link>
          ))}
        </div>
      </div>

      {/* Data note */}
      <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-4 text-xs text-emerald-900">
        <strong>Evidence and scope:</strong> Board appointments carry source and review information. Corporate graph
        edges are published only when supported by primary-source evidence; missing relationships do not imply that
        none exist. Financial values retain their own period, retrieval date and source, and unavailable values stay
        missing. Aggregate regulatory promoter holdings describe the company’s disclosed promoter category, without
        attributing that entire category to a family or individual.
      </div>
    </div>
  )
}
