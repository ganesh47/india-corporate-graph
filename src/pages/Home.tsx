import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useDuckDB } from '../db/useDuckDB'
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
    desc: "Compare FY2025 bank health, promoter holdings and leverage while seeing each company's current board size and cross-board directors.",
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
  const { query, ready } = useDuckDB()
  const [stats, setStats] = useState<NetStats | null>(null)

  useEffect(() => {
    if (!ready) return
    async function load() {
      try {
        const [nc, ec, cc] = await Promise.all([
          query<{ node_count: number; promoter_group_count: number; company_count: number }>(
            `SELECT COUNT(*) AS node_count,
                    COUNT(*) FILTER (WHERE node_type = 'promoter_group') AS promoter_group_count,
                    COUNT(*) FILTER (WHERE node_type = 'company' OR node_type = 'bank') AS company_count
             FROM parquet_scan('nodes.parquet')`,
            ['nodes.parquet'],
          ),
          query<{ edge_count: number }>(
            `SELECT COUNT(*) AS edge_count FROM parquet_scan('edges.parquet')`,
            ['edges.parquet'],
          ),
          query<{ community_count: number }>(
            `SELECT COUNT(DISTINCT community_id) AS community_count FROM parquet_scan('communities.parquet')`,
            ['communities.parquet'],
          ),
        ])
        let director_count = 0
        let covered_board_count = 0
        let nifty_company_count = 0
        try {
          const [directors, coverage] = await Promise.all([
            query<{ count: number }>(`SELECT COUNT(*) AS count FROM parquet_scan('directors.parquet')`, ['directors.parquet']),
            query<{ total: number; complete: number }>(
              `SELECT COUNT(*) FILTER (WHERE in_nifty100) AS total,
                      COUNT(*) FILTER (WHERE in_nifty100 AND lower(coverage_status) IN ('reviewed_complete', 'reviewed_current', 'reviewed_fallback')) AS complete
               FROM parquet_scan('company_universe.parquet')`,
              ['company_universe.parquet'],
            ),
          ])
          director_count = Number(directors[0]?.count ?? 0)
          covered_board_count = Number(coverage[0]?.complete ?? 0)
          nifty_company_count = Number(coverage[0]?.total ?? 0)
        } catch {
          // The graph remains usable with the legacy board datasets.
        }
        setStats({
          node_count: Number(nc[0]?.node_count ?? 0),
          promoter_group_count: Number(nc[0]?.promoter_group_count ?? 0),
          company_count: nifty_company_count || Number(nc[0]?.company_count ?? 0),
          edge_count: Number(ec[0]?.edge_count ?? 0),
          community_count: Number(cc[0]?.community_count ?? 0),
          director_count,
          covered_board_count,
          nifty_company_count,
        })
      } catch {
        // stats are non-critical; page still loads
      }
    }
    load()
  }, [ready, query])

  return (
    <div className="space-y-8">
      {/* Hero */}
      <div className="bg-gradient-to-br from-slate-900 to-indigo-900 rounded-xl p-8 text-white">
        <h1 className="text-3xl font-bold mb-2">India Corporate Graph</h1>
        <p className="text-slate-300 max-w-2xl">
          The pinned NIFTY 100 companies are connected through reviewed board rosters, subsidiary structures,
          disclosed audit firms, and promoter holdings. Every analytical view now separates the 2026 board snapshot
          from older financial and corporate evidence instead of blending unlike dates or metrics.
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

      {/* Stats */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <StatsCard label="Total Entities" value={stats.node_count} color="indigo" />
          <StatsCard label="NIFTY 100 Companies" value={stats.company_count} color="emerald" />
          <StatsCard label="Promoter Groups" value={stats.promoter_group_count} color="violet" />
          <StatsCard label="Relationships" value={stats.edge_count} color="amber" />
          <StatsCard label="Communities" value={stats.community_count} sub="Louvain-detected" color="rose" />
        </div>
      )}

      {stats && stats.director_count > 0 && (
        <div className="rounded-lg border border-violet-200 bg-violet-50 p-4 text-sm text-violet-900">
          The directors database currently contains <strong>{stats.director_count.toLocaleString('en-IN')} directors</strong>{' '}
          with <strong>{stats.covered_board_count}/{stats.nifty_company_count || 100} published primary-source NIFTY 100 boards</strong>. Current-quarter and fallback sources are labeled separately. Open Board Interlocks to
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
        <strong>Real data:</strong> Company financials, employee counts, and promoter/insider holding % come from
        Yahoo Finance. Bank advances and NPA ratios come from each bank's own FY2025 results. Subsidiary structure
        and disclosed audit firm assignments come from public filings. Board membership is a reviewed snapshot built
        from company disclosures and official governance filings; each published appointment carries a source link
        and review status on the Board Interlocks page.
      </div>
    </div>
  )
}
