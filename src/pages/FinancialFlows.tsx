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
}

interface LeverageRow {
  node_id: string
  name: string
  group_name: string
  total_debt_cr: number
  book_value_cr: number
  leverage: number
}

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
  const [tab, setTab] = useState<'banks' | 'promoters'>('banks')

  useEffect(() => {
    if (!ready) return
    async function load() {
      const [promoters, banks, lev] = await Promise.all([
        query<PromoterFlowRow>(
          `SELECT e.source_id, ns.name AS promoter_name, e.target_id, nt.name AS company_name,
                  e.weight AS holding_pct
           FROM parquet_scan('edges.parquet') e
           JOIN parquet_scan('nodes.parquet') ns ON e.source_id = ns.node_id
           JOIN parquet_scan('nodes.parquet') nt ON e.target_id = nt.node_id
           WHERE e.edge_type = 'promoter_holding'
           ORDER BY e.weight DESC`,
          ['edges.parquet', 'nodes.parquet'],
        ),
        query<BankAggRow>(
          `SELECT b.node_id, n.name AS bank_name, b.advances_cr, b.gross_npa_pct, b.net_npa_pct,
                  f.book_value_cr, b.source_url, b.as_of
           FROM parquet_scan('bank_aggregates.parquet') b
           JOIN parquet_scan('nodes.parquet') n ON b.node_id = n.node_id
           LEFT JOIN parquet_scan('fundamentals.parquet') f ON b.node_id = f.node_id
           ORDER BY b.advances_cr DESC`,
          ['bank_aggregates.parquet', 'nodes.parquet', 'fundamentals.parquet'],
        ),
        query<LeverageRow>(
          `SELECT n.node_id, n.name, n.group_name, f.total_debt_cr, f.book_value_cr,
                  (f.total_debt_cr / NULLIF(f.book_value_cr, 0)) AS leverage
           FROM parquet_scan('fundamentals.parquet') f
           JOIN parquet_scan('nodes.parquet') n ON f.node_id = n.node_id
           WHERE n.node_type IN ('company','bank') AND f.total_debt_cr IS NOT NULL AND f.book_value_cr IS NOT NULL
           ORDER BY leverage DESC
           LIMIT 10`,
          ['fundamentals.parquet', 'nodes.parquet'],
        ),
      ])
      setPromoterFlows(promoters.map(r => ({ ...r, holding_pct: Number(r.holding_pct) })))
      setBankAgg(banks.map(r => ({
        ...r,
        advances_cr: Number(r.advances_cr),
        gross_npa_pct: Number(r.gross_npa_pct),
        net_npa_pct: Number(r.net_npa_pct),
        book_value_cr: r.book_value_cr != null ? Number(r.book_value_cr) : 0,
      })))
      setLeverage(lev.map(r => ({
        ...r,
        total_debt_cr: Number(r.total_debt_cr),
        book_value_cr: Number(r.book_value_cr),
        leverage: Number(r.leverage),
      })))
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
          {(['banks', 'promoters'] as const).map(t => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`text-xs px-3 py-1.5 rounded border transition-colors ${
                tab === t ? 'bg-slate-800 text-white border-slate-800' : 'border-slate-200 text-slate-500 hover:bg-slate-50'
              }`}
            >
              {t === 'banks' ? 'Bank Health' : 'Promoter Holdings'}
            </button>
          ))}
        </div>
      </div>

      <p className="text-sm text-slate-600">
        {tab === 'banks'
          ? "Each bank's own disclosed FY2025 asset quality — real figures, not counterparty-level lending amounts. " +
            'Bank-to-specific-company loan exposure is not published anywhere in structured form, so it is not shown here.'
          : 'Real aggregate promoter/insider holding % per company, from Yahoo Finance shareholding data.'}
      </p>

      {loading && <p className="text-sm text-slate-400 text-center py-8">Loading…</p>}

      {tab === 'banks' && (
        <div className="space-y-4">
          <div className="border border-slate-200 rounded-lg bg-white p-3">
            <p className="text-xs font-semibold text-slate-600 mb-2">Gross vs Net NPA by Bank (FY2025)</p>
            {bankAgg.length > 0 && <ReactECharts option={bankChartOption} style={{ height: 260, width: '100%' }} notMerge />}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <p className="text-xs font-semibold text-slate-600 px-3 pt-3 pb-1">Advances vs Own Net Worth</p>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Bank</th>
                    <th className="text-right px-3 py-2 font-semibold">Advances (cr)</th>
                    <th className="text-right px-3 py-2 font-semibold">% of Net Worth</th>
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
                    <th className="text-right px-3 py-2 font-semibold">Debt (cr)</th>
                    <th className="text-right px-3 py-2 font-semibold">Leverage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {leverage.map(r => (
                    <tr key={r.node_id}>
                      <td className="px-3 py-2 font-medium text-slate-800"><NameCell nodeId={r.node_id} name={r.name} /></td>
                      <td className="px-3 py-2 text-right text-slate-600">{r.total_debt_cr.toLocaleString('en-IN')}</td>
                      <td className={`px-3 py-2 text-right font-medium ${r.leverage >= 5 ? 'text-rose-600' : 'text-slate-600'}`}>
                        {r.leverage.toFixed(2)}×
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
                post for why that's structural, not necessarily alarming. Source: Yahoo Finance.
              </p>
            </div>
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
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {promoterFlows.map((f, i) => (
                  <tr key={i} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-medium text-slate-800">{f.promoter_name}</td>
                    <td className="px-3 py-2 text-slate-600"><NameCell nodeId={f.target_id} name={f.company_name} /></td>
                    <td className="px-3 py-2 text-right text-slate-700">{f.holding_pct.toFixed(1)}%</td>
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
