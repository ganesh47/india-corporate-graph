import { useEffect, useMemo, useState } from 'react'
import { useDuckDB } from '../db/useDuckDB'
import ReactECharts from 'echarts-for-react'
import { logoUrl } from '../components/GraphCanvas'

interface PromoterFlowRow {
  source_id: string
  promoter_name: string
  target_id: string
  company_name: string
  holding_pct: number
  board_size: number
  interlocked_directors: number
}

interface BankAggRow {
  node_id: string
  bank_name: string
  advances_cr: number
  gross_npa_pct: number
  net_npa_pct: number
  book_value_cr: number
  source_url: string
  as_of: string
  board_size: number
  interlocked_directors: number
}

interface LeverageRow {
  node_id: string
  name: string
  group_name: string
  total_debt_cr: number
  book_value_cr: number
  revenue_cr: number
  leverage: number
  board_size: number
  interlocked_directors: number
  board_betweenness_centrality: number | null
}

interface ValuationRow {
  node_id: string
  name: string
  sector: string
  market_cap_cr: number
  book_value_cr: number
  revenue_cr: number
  price_to_book: number
  price_to_sales: number
}

interface CoverageRow { fundamentals_count: number; board_company_count: number; snapshot_date: string }

const BOARD_STATS_CTE = `
  WITH current_appointments AS (
    SELECT DISTINCT company_key, director_key
    FROM parquet_scan('board_appointments.parquet')
    WHERE appointment_status = 'current'
  ), director_counts AS (
    SELECT director_key, COUNT(DISTINCT company_key) AS board_count
    FROM current_appointments GROUP BY director_key
  ), board_stats AS (
    SELECT a.company_key, COUNT(DISTINCT a.director_key) AS board_size,
           COUNT(DISTINCT CASE WHEN d.board_count > 1 THEN a.director_key END) AS interlocked_directors
    FROM current_appointments a JOIN director_counts d USING (director_key)
    GROUP BY a.company_key
  )`

function NameCell({ nodeId, name }: { nodeId: string; name: string }) {
  const logo = logoUrl(nodeId)
  return (
    <span className="inline-flex items-center gap-1.5">
      {logo && <img src={logo} alt="" className="w-4 h-4 object-contain shrink-0" />}
      {name}
    </span>
  )
}

export function FinancialFlows() {
  const { query, ready, loading } = useDuckDB()
  const [promoterFlows, setPromoterFlows] = useState<PromoterFlowRow[]>([])
  const [bankAgg, setBankAgg] = useState<BankAggRow[]>([])
  const [leverage, setLeverage] = useState<LeverageRow[]>([])
  const [coverage, setCoverage] = useState<CoverageRow | null>(null)
  const [valuation, setValuation] = useState<ValuationRow[]>([])
  const [tab, setTab] = useState<'banks' | 'promoters' | 'valuation'>('banks')

  useEffect(() => {
    if (!ready) return
    async function load() {
      const [promoters, banks, lev, valuationRows, coverageRows] = await Promise.all([
        query<PromoterFlowRow>(
          `${BOARD_STATS_CTE}
           SELECT e.source_id, ns.name AS promoter_name, e.target_id, nt.name AS company_name,
                  e.weight AS holding_pct, COALESCE(bs.board_size, 0) AS board_size,
                  COALESCE(bs.interlocked_directors, 0) AS interlocked_directors
           FROM parquet_scan('edges.parquet') e
           JOIN parquet_scan('nodes.parquet') ns ON e.source_id = ns.node_id
           JOIN parquet_scan('nodes.parquet') nt ON e.target_id = nt.node_id
           JOIN parquet_scan('company_universe.parquet') u ON e.target_id = u.node_id AND u.in_nifty100
           LEFT JOIN board_stats bs ON u.company_key = bs.company_key
           WHERE e.edge_type = 'promoter_holding'
           ORDER BY e.weight DESC`,
          ['edges.parquet', 'nodes.parquet', 'company_universe.parquet', 'board_appointments.parquet'],
        ),
        query<BankAggRow>(
          `${BOARD_STATS_CTE}
           SELECT b.node_id, n.name AS bank_name, b.advances_cr, b.gross_npa_pct, b.net_npa_pct,
                  f.book_value_cr, b.source_url, b.as_of, COALESCE(bs.board_size, 0) AS board_size,
                  COALESCE(bs.interlocked_directors, 0) AS interlocked_directors
           FROM parquet_scan('bank_aggregates.parquet') b
           JOIN parquet_scan('nodes.parquet') n ON b.node_id = n.node_id
           JOIN parquet_scan('company_universe.parquet') u ON b.node_id = u.node_id AND u.in_nifty100
           LEFT JOIN parquet_scan('fundamentals.parquet') f ON b.node_id = f.node_id
           LEFT JOIN board_stats bs ON u.company_key = bs.company_key
           ORDER BY b.advances_cr DESC`,
          ['bank_aggregates.parquet', 'nodes.parquet', 'fundamentals.parquet', 'company_universe.parquet', 'board_appointments.parquet'],
        ),
        query<LeverageRow>(
          `${BOARD_STATS_CTE}
           SELECT n.node_id, n.name, n.group_name, f.total_debt_cr, f.book_value_cr, f.revenue_cr,
                  (f.total_debt_cr / NULLIF(f.book_value_cr, 0)) AS leverage,
                  COALESCE(bs.board_size, 0) AS board_size,
                  COALESCE(bs.interlocked_directors, 0) AS interlocked_directors,
                  bm.board_betweenness_centrality
           FROM parquet_scan('fundamentals.parquet') f
           JOIN parquet_scan('nodes.parquet') n ON f.node_id = n.node_id
           JOIN parquet_scan('company_universe.parquet') u ON n.node_id = u.node_id AND u.in_nifty100
           LEFT JOIN board_stats bs ON u.company_key = bs.company_key
           LEFT JOIN parquet_scan('board_metrics.parquet') bm ON n.node_id = bm.node_id
           WHERE n.node_type IN ('company','bank') AND f.total_debt_cr IS NOT NULL AND f.book_value_cr IS NOT NULL
           ORDER BY leverage DESC
           LIMIT 10`,
          ['fundamentals.parquet', 'nodes.parquet', 'company_universe.parquet', 'board_appointments.parquet', 'board_metrics.parquet'],
        ),
        query<ValuationRow>(
          `SELECT n.node_id, n.name, n.sector, n.market_cap_cr, f.book_value_cr, f.revenue_cr,
                  (n.market_cap_cr / NULLIF(f.book_value_cr, 0)) AS price_to_book,
                  (n.market_cap_cr / NULLIF(f.revenue_cr, 0)) AS price_to_sales
           FROM parquet_scan('nodes.parquet') n
           JOIN parquet_scan('fundamentals.parquet') f ON n.node_id = f.node_id
           JOIN parquet_scan('company_universe.parquet') u ON n.node_id = u.node_id AND u.in_nifty100
           WHERE n.node_type IN ('company','bank') AND n.market_cap_cr > 0
             AND f.book_value_cr IS NOT NULL AND f.book_value_cr > 0
           ORDER BY price_to_book DESC`,
          ['nodes.parquet', 'fundamentals.parquet', 'company_universe.parquet'],
        ),
        query<CoverageRow>(
          `SELECT COUNT(DISTINCT f.node_id) AS fundamentals_count,
                  COUNT(DISTINCT a.company_key) AS board_company_count,
                  MAX(u.snapshot_date) AS snapshot_date
           FROM parquet_scan('company_universe.parquet') u
           LEFT JOIN parquet_scan('fundamentals.parquet') f ON u.node_id = f.node_id
           LEFT JOIN parquet_scan('board_appointments.parquet') a ON u.company_key = a.company_key AND a.appointment_status = 'current'
           WHERE u.in_nifty100`,
          ['company_universe.parquet', 'fundamentals.parquet', 'board_appointments.parquet'],
        ),
      ])
      setPromoterFlows(promoters.map(r => ({ ...r, holding_pct: Number(r.holding_pct), board_size: Number(r.board_size), interlocked_directors: Number(r.interlocked_directors) })))
      setBankAgg(banks.map(r => ({
        ...r,
        advances_cr: Number(r.advances_cr),
        gross_npa_pct: Number(r.gross_npa_pct),
        net_npa_pct: Number(r.net_npa_pct),
        book_value_cr: r.book_value_cr != null ? Number(r.book_value_cr) : 0,
        board_size: Number(r.board_size), interlocked_directors: Number(r.interlocked_directors),
      })))
      setLeverage(lev.map(r => ({
        ...r,
        total_debt_cr: Number(r.total_debt_cr),
        book_value_cr: Number(r.book_value_cr),
        revenue_cr: r.revenue_cr != null ? Number(r.revenue_cr) : 0,
        leverage: Number(r.leverage),
        board_size: Number(r.board_size), interlocked_directors: Number(r.interlocked_directors),
        board_betweenness_centrality: r.board_betweenness_centrality != null ? Number(r.board_betweenness_centrality) : null,
      })))
      setValuation(valuationRows.map(r => ({
        ...r,
        market_cap_cr: Number(r.market_cap_cr),
        book_value_cr: Number(r.book_value_cr),
        revenue_cr: r.revenue_cr != null ? Number(r.revenue_cr) : 0,
        price_to_book: Number(r.price_to_book),
        price_to_sales: r.price_to_sales != null ? Number(r.price_to_sales) : 0,
      })))
      if (coverageRows[0]) setCoverage({ ...coverageRows[0], fundamentals_count: Number(coverageRows[0].fundamentals_count), board_company_count: Number(coverageRows[0].board_company_count) })
    }
    load()
  }, [ready, query])

  const promoterSankeyOption = useMemo(() => ({
    tooltip: {
      trigger: 'item',
      formatter: (p: { name: string; value: number; data: { source: string; target: string } }) =>
        p.data?.source
          ? `${p.data.source} → ${p.data.target}<br/>${Number(p.value).toFixed(1)}% held`
          : p.name,
    },
    series: [{
      type: 'sankey',
      layout: 'none',
      emphasis: { focus: 'adjacency' },
      data: (() => {
        const names = new Set<string>()
        promoterFlows.forEach(f => { names.add(f.promoter_name); names.add(f.company_name) })
        return Array.from(names).map(name => ({ name }))
      })(),
      links: promoterFlows.map(f => ({
        source: f.promoter_name,
        target: f.company_name,
        value: f.holding_pct,
      })),
      lineStyle: { color: 'gradient', curveness: 0.5, opacity: 0.45 },
      label: { fontSize: 11 },
    }],
  }), [promoterFlows])

  const bankChartOption = useMemo(() => ({
    tooltip: { trigger: 'axis' },
    legend: { data: ['Gross NPA %', 'Net NPA %'], textStyle: { fontSize: 11 } },
    grid: { left: 100, right: 30, top: 40, bottom: 30 },
    xAxis: { type: 'value', name: '%' },
    yAxis: { type: 'category', data: bankAgg.map(b => b.bank_name).reverse(), axisLabel: { fontSize: 11 } },
    series: [
      {
        name: 'Gross NPA %', type: 'bar', data: bankAgg.map(b => b.gross_npa_pct).reverse(),
        itemStyle: { color: '#f87171' },
      },
      {
        name: 'Net NPA %', type: 'bar', data: bankAgg.map(b => b.net_npa_pct).reverse(),
        itemStyle: { color: '#fbbf24' },
      },
    ],
  }), [bankAgg])

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-800">Financial Flows</h1>
        <div className="flex gap-1">
          {(['banks', 'valuation', 'promoters'] as const).map(t => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`text-xs px-3 py-1.5 rounded border transition-colors ${
                tab === t ? 'bg-slate-800 text-white border-slate-800' : 'border-slate-200 text-slate-500 hover:bg-slate-50'
              }`}
            >
              {t === 'banks' ? 'Bank Health' : t === 'valuation' ? 'Valuation' : 'Promoter Holdings'}
            </button>
          ))}
        </div>
      </div>

      <p className="text-sm text-slate-600">
        {tab === 'banks'
          ? "Each bank's own disclosed FY2025 asset quality — real figures, not counterparty-level lending amounts. " +
            'Bank-to-specific-company loan exposure is not published anywhere in structured form, so it is not shown here.'
          : tab === 'valuation'
          ? 'Price-to-Book and Price-to-Sales from real market cap (nodes) and fundamentals (Yahoo Finance) — the same P/BV framework used in the Bank Worth valuation post.'
          : 'Real aggregate promoter/insider holding % per company, from Yahoo Finance shareholding data.'}
      </p>

      {coverage && <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-3"><div className="text-lg font-bold text-slate-800">{coverage.board_company_count}/100</div><div className="text-[11px] text-slate-500">boards linked · {coverage.snapshot_date}</div></div>
        <div className="rounded-lg border border-slate-200 bg-white p-3"><div className="text-lg font-bold text-slate-800">{coverage.fundamentals_count}/100</div><div className="text-[11px] text-slate-500">companies with financial fundamentals</div></div>
        <div className="col-span-2 rounded-lg border border-amber-100 bg-amber-50 p-3 text-[11px] text-amber-900 sm:col-span-1">Financial and shareholding observations have their own source dates; they are not silently treated as 2026 values.</div>
      </div>}

      {loading && <p className="text-sm text-slate-400 text-center py-8">Loading…</p>}

      {tab === 'banks' && (
        <div className="space-y-4">
          <div className="border border-slate-200 rounded-lg bg-white p-3">
            <p className="text-xs font-semibold text-slate-600 mb-2">Gross vs Net NPA by Bank (FY2025)</p>
            {bankAgg.length > 0 && <ReactECharts option={bankChartOption} style={{ height: 260, width: '100%' }} notMerge />}
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <p className="text-xs font-semibold text-slate-600 px-3 pt-3 pb-1">Advances vs Own Net Worth</p>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Bank</th>
                    <th className="text-right px-3 py-2 font-semibold">Advances (cr)</th>
                    <th className="text-right px-3 py-2 font-semibold">% of Net Worth</th>
                    <th className="text-right px-3 py-2 font-semibold">Board</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {bankAgg.map(b => {
                    const pct = b.book_value_cr > 0 ? (b.advances_cr / b.book_value_cr) * 100 : 0
                    return (
                      <tr key={b.node_id}>
                        <td className="px-3 py-2 font-medium text-slate-800">
                          <a href={b.source_url} target="_blank" rel="noreferrer" className="hover:underline">
                            <NameCell nodeId={b.node_id} name={b.bank_name} />
                          </a>
                        </td>
                        <td className="px-3 py-2 text-right text-slate-600">{b.advances_cr.toLocaleString('en-IN')}</td>
                        <td className={`px-3 py-2 text-right font-medium ${pct >= 500 ? 'text-rose-600' : 'text-slate-600'}`}>
                          {pct.toFixed(0)}%
                        </td>
                        <td className="px-3 py-2 text-right text-slate-600">{b.board_size} <span className="text-[9px] text-indigo-500">({b.interlocked_directors} bridges)</span></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              <p className="text-[10px] text-slate-400 px-3 pb-2 pt-1">
                Advances are gross loan books, not risk-weighted — a bank can safely carry advances well above its net
                worth. Source: each bank's own FY2025 results (click a bank name).
              </p>
            </div>

            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <p className="text-xs font-semibold text-slate-600 px-3 pt-3 pb-1">Most Leveraged Borrowers (Debt ÷ Book Value)</p>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Company</th>
                    <th className="text-right px-3 py-2 font-semibold">Revenue (cr)</th>
                    <th className="text-right px-3 py-2 font-semibold">Debt (cr)</th>
                    <th className="text-right px-3 py-2 font-semibold">Leverage</th>
                    <th className="text-right px-3 py-2 font-semibold">Board Risk</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {leverage.map(r => (
                    <tr key={r.node_id}>
                      <td className="px-3 py-2 font-medium text-slate-800"><NameCell nodeId={r.node_id} name={r.name} /></td>
                      <td className="px-3 py-2 text-right text-slate-500">{r.revenue_cr ? r.revenue_cr.toLocaleString('en-IN') : '—'}</td>
                      <td className="px-3 py-2 text-right text-slate-600">{r.total_debt_cr.toLocaleString('en-IN')}</td>
                      <td className={`px-3 py-2 text-right font-medium ${r.leverage >= 5 ? 'text-rose-600' : 'text-slate-600'}`}>
                        {r.leverage.toFixed(2)}×
                      </td>
                      <td className="px-3 py-2 text-right text-slate-600">
                        {r.board_size}
                        {r.interlocked_directors > 0 && (
                          <span className="text-[9px] text-indigo-500"> ({r.interlocked_directors} bridge{r.interlocked_directors !== 1 ? 's' : ''})</span>
                        )}
                        {r.board_betweenness_centrality != null && r.board_betweenness_centrality > 0 && (
                          <span className="block text-[9px] text-slate-400">btwn {r.board_betweenness_centrality.toFixed(4)}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-[10px] text-slate-400 px-3 pb-2 pt-1">
                Housing financiers and NBFCs top this list by design — see the{' '}
                <a href="https://ganesh47.github.io/blog/nbfc-liquidity-risk-ilfs-indusind-india/" className="underline hover:text-slate-600" target="_blank" rel="noreferrer">
                  NBFC Liquidity Risk
                </a>{' '}
                post for why that's structural, not necessarily alarming. "Board Risk" combines board size, real
                interlocks (directors also sitting on other boards in this dataset), and network betweenness
                centrality — a governance-network view layered on top of the financial one. Source: Yahoo Finance.
              </p>
            </div>
          </div>
        </div>
      )}

      {tab === 'valuation' && valuation.length > 0 && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="text-[10px] text-slate-500 uppercase tracking-wide">Highest P/B</div>
              <div className="text-sm font-semibold text-slate-800">{valuation[0]?.name}</div>
              <div className="text-lg font-bold text-rose-600">{valuation[0]?.price_to_book.toFixed(2)}×</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="text-[10px] text-slate-500 uppercase tracking-wide">Lowest P/B</div>
              <div className="text-sm font-semibold text-slate-800">{valuation[valuation.length - 1]?.name}</div>
              <div className="text-lg font-bold text-emerald-600">{valuation[valuation.length - 1]?.price_to_book.toFixed(2)}×</div>
            </div>
            <div className="col-span-2 rounded-lg border border-indigo-100 bg-indigo-50 p-3 text-[11px] text-indigo-900 flex items-center">
              A price-to-book above 1× means the market values the company above its accounting net worth — see{' '}
              <a href="https://ganesh47.github.io/blog/bank-nbfc-valuation-pbv-excess-returns/" target="_blank" rel="noreferrer" className="underline ml-1">
                What Is a Bank Worth?
              </a>
              &nbsp;for the excess-returns framework behind why.
            </div>
          </div>

          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="max-h-[560px] overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 sticky top-0">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Company</th>
                    <th className="text-left px-3 py-2 font-semibold">Sector</th>
                    <th className="text-right px-3 py-2 font-semibold">Market Cap (cr)</th>
                    <th className="text-right px-3 py-2 font-semibold">Book Value (cr)</th>
                    <th className="text-right px-3 py-2 font-semibold">P/B</th>
                    <th className="text-right px-3 py-2 font-semibold">P/S</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {valuation.map(r => (
                    <tr key={r.node_id} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-medium text-slate-800"><NameCell nodeId={r.node_id} name={r.name} /></td>
                      <td className="px-3 py-2 text-slate-500">{r.sector}</td>
                      <td className="px-3 py-2 text-right text-slate-600">{r.market_cap_cr.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</td>
                      <td className="px-3 py-2 text-right text-slate-600">{r.book_value_cr.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</td>
                      <td className={`px-3 py-2 text-right font-medium ${r.price_to_book >= 5 ? 'text-rose-600' : 'text-slate-700'}`}>{r.price_to_book.toFixed(2)}×</td>
                      <td className="px-3 py-2 text-right text-slate-600">{r.price_to_sales ? `${r.price_to_sales.toFixed(2)}×` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[10px] text-slate-400 px-3 py-2">
              {valuation.length} of 100 NIFTY 100 companies with a valid market cap and book value. Market cap:
              live NSE quote (nodes.parquet); book value and revenue: Yahoo Finance fundamentals. P/B is most
              directly comparable within a sector (a bank's book value means something different from an IT
              services company's).
            </p>
          </div>
        </div>
      )}

      {tab === 'promoters' && promoterFlows.length > 0 && (
        <div className="space-y-4">
          <div className="border border-slate-200 rounded-lg bg-white">
            <ReactECharts option={promoterSankeyOption} style={{ height: 500, width: '100%' }} notMerge />
          </div>

          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold">Promoter Group</th>
                  <th className="text-left px-3 py-2 font-semibold">Company</th>
                  <th className="text-right px-3 py-2 font-semibold">Holding %</th>
                  <th className="text-right px-3 py-2 font-semibold">Board / bridges</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {promoterFlows.map((f, i) => (
                  <tr key={i} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-medium text-slate-800">{f.promoter_name}</td>
                    <td className="px-3 py-2 text-slate-600"><NameCell nodeId={f.target_id} name={f.company_name} /></td>
                    <td className="px-3 py-2 text-right text-slate-700">{f.holding_pct.toFixed(1)}%</td>
                    <td className="px-3 py-2 text-right text-slate-600">{f.board_size} / {f.interlocked_directors}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-[10px] text-slate-400 px-3 pb-2 pt-2">
              Aggregate promoter/insider holding per company, from Yahoo Finance shareholding data — attributed to
              each group's controlling promoter entity, not to individual directors/executives. Only the five
              family-controlled groups with a single identifiable promoter are shown; widely-held and PSU companies
              have no equivalent single entity to attribute to.
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
