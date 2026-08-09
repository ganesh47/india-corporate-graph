import { useEffect, useMemo, useState } from 'react'
import { useDuckDB } from '../db/useDuckDB'
import ReactECharts from 'echarts-for-react'
import { logoUrl } from '../components/GraphCanvas'

interface FlowRow {
  source_id: string
  lender_name: string
  target_id: string
  borrower_name: string
  total_weight: number
  edge_type: string
}

interface GroupExposureRow {
  lender: string
  borrower_group: string
  total: number
}

interface LenderRiskRow {
  lender_id: string
  lender: string
  exposure: number
  book_value_cr: number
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
  const [lendingFlows, setLendingFlows] = useState<FlowRow[]>([])
  const [equityFlows, setEquityFlows] = useState<FlowRow[]>([])
  const [groupExposure, setGroupExposure] = useState<GroupExposureRow[]>([])
  const [lenderRisk, setLenderRisk] = useState<LenderRiskRow[]>([])
  const [leverage, setLeverage] = useState<LeverageRow[]>([])
  const [tab, setTab] = useState<'lending' | 'equity'>('lending')
  const [year, setYear] = useState(2025)

  useEffect(() => {
    if (!ready) return
    async function load() {
      const [lending, equity, exposure, risk] = await Promise.all([
        query<FlowRow>(
          `SELECT e.source_id, ns.name AS lender_name, e.target_id, nt.name AS borrower_name,
                  SUM(e.weight) AS total_weight, 'lending' AS edge_type
           FROM parquet_scan('edges.parquet') e
           JOIN parquet_scan('nodes.parquet') ns ON e.source_id = ns.node_id
           JOIN parquet_scan('nodes.parquet') nt ON e.target_id = nt.node_id
           WHERE e.edge_type = 'lending' AND e.year = ${year}
           GROUP BY e.source_id, ns.name, e.target_id, nt.name
           ORDER BY total_weight DESC LIMIT 40`,
          ['edges.parquet', 'nodes.parquet'],
        ),
        query<FlowRow>(
          `SELECT e.source_id, ns.name AS lender_name, e.target_id, nt.name AS borrower_name,
                  SUM(e.weight) AS total_weight, 'equity_investment' AS edge_type
           FROM parquet_scan('edges.parquet') e
           JOIN parquet_scan('nodes.parquet') ns ON e.source_id = ns.node_id
           JOIN parquet_scan('nodes.parquet') nt ON e.target_id = nt.node_id
           WHERE e.edge_type IN ('equity_investment','promoter_holding') AND e.year = ${year}
           GROUP BY e.source_id, ns.name, e.target_id, nt.name
           ORDER BY total_weight DESC LIMIT 40`,
          ['edges.parquet', 'nodes.parquet'],
        ),
        query<GroupExposureRow>(
          `SELECT ns.name AS lender, nt.group_name AS borrower_group, SUM(e.weight) AS total
           FROM parquet_scan('edges.parquet') e
           JOIN parquet_scan('nodes.parquet') ns ON e.source_id = ns.node_id
           JOIN parquet_scan('nodes.parquet') nt ON e.target_id = nt.node_id
           WHERE e.edge_type = 'lending' AND e.year = ${year} AND ns.node_type = 'bank'
           GROUP BY ns.name, nt.group_name`,
          ['edges.parquet', 'nodes.parquet'],
        ),
        query<LenderRiskRow>(
          `SELECT ns.node_id AS lender_id, ns.name AS lender, SUM(e.weight) AS exposure, f.book_value_cr
           FROM parquet_scan('edges.parquet') e
           JOIN parquet_scan('nodes.parquet') ns ON e.source_id = ns.node_id
           JOIN parquet_scan('fundamentals.parquet') f ON ns.node_id = f.node_id
           WHERE e.edge_type = 'lending' AND e.year = ${year} AND ns.node_type = 'bank'
           GROUP BY ns.node_id, ns.name, f.book_value_cr
           ORDER BY exposure DESC`,
          ['edges.parquet', 'nodes.parquet', 'fundamentals.parquet'],
        ),
      ])
      setLendingFlows(lending.map(r => ({ ...r, total_weight: Number(r.total_weight) })))
      setEquityFlows(equity.map(r => ({ ...r, total_weight: Number(r.total_weight) })))
      setGroupExposure(exposure.map(r => ({ ...r, total: Number(r.total) })))
      setLenderRisk(risk.map(r => ({ ...r, exposure: Number(r.exposure), book_value_cr: Number(r.book_value_cr) })))
    }
    load()
  }, [ready, query, year])

  // Leverage is a fundamentals property, not year-dependent — fetch once.
  useEffect(() => {
    if (!ready) return
    async function load() {
      const rows = await query<LeverageRow>(
        `SELECT n.node_id, n.name, n.group_name, f.total_debt_cr, f.book_value_cr,
                (f.total_debt_cr / NULLIF(f.book_value_cr, 0)) AS leverage
         FROM parquet_scan('fundamentals.parquet') f
         JOIN parquet_scan('nodes.parquet') n ON f.node_id = n.node_id
         WHERE n.node_type IN ('company','bank')
         ORDER BY leverage DESC
         LIMIT 10`,
        ['fundamentals.parquet', 'nodes.parquet'],
      )
      setLeverage(rows.map(r => ({
        ...r,
        total_debt_cr: Number(r.total_debt_cr),
        book_value_cr: Number(r.book_value_cr),
        leverage: Number(r.leverage),
      })))
    }
    load()
  }, [ready, query])

  const flows = tab === 'lending' ? lendingFlows : equityFlows

  const kpis = useMemo(() => {
    if (flows.length === 0) return null
    const totalValue = flows.reduce((s, f) => s + f.total_weight, 0)
    const avgValue = totalValue / flows.length
    const uniqueLenders = new Set(flows.map(f => f.lender_name)).size
    const uniqueBorrowers = new Set(flows.map(f => f.borrower_name)).size
    return { totalValue, avgValue, count: flows.length, uniqueLenders, uniqueBorrowers, largest: flows[0] }
  }, [flows])

  const sankeyOption = {
    tooltip: { trigger: 'item', formatter: (p: { name: string; value: number; data: { source: string; target: string } }) =>
      p.data?.source
        ? `${p.data.source} → ${p.data.target}<br/>₹${Number(p.value).toLocaleString('en-IN')} ${tab === 'lending' ? 'cr' : '%'}`
        : p.name
    },
    series: [{
      type: 'sankey',
      layout: 'none',
      emphasis: { focus: 'adjacency' },
      data: (() => {
        const names = new Set<string>()
        flows.forEach(f => { names.add(f.lender_name); names.add(f.borrower_name) })
        return Array.from(names).map(name => ({ name }))
      })(),
      links: flows.map(f => ({
        source: f.lender_name,
        target: f.borrower_name,
        value: f.total_weight,
      })),
      lineStyle: { color: 'gradient', curveness: 0.5, opacity: 0.45 },
      label: { fontSize: 11 },
    }],
  }

  const heatmapOption = useMemo(() => {
    const banks = Array.from(new Set(groupExposure.map(r => r.lender))).sort()
    const groups = Array.from(new Set(groupExposure.map(r => r.borrower_group))).sort()
    const maxVal = Math.max(1, ...groupExposure.map(r => r.total))
    return {
      tooltip: {
        formatter: (p: { data: [number, number, number] }) =>
          `${banks[p.data[0]]} → ${groups[p.data[1]]}<br/>₹${p.data[2].toLocaleString('en-IN')} cr`,
      },
      grid: { left: 110, right: 20, top: 10, bottom: 60 },
      xAxis: { type: 'category', data: banks, axisLabel: { fontSize: 10, rotate: 30, color: '#475569' } },
      yAxis: { type: 'category', data: groups, axisLabel: { fontSize: 10, color: '#475569' } },
      visualMap: {
        min: 0, max: maxVal, show: false,
        inRange: { color: ['#fef2f2', '#fca5a5', '#b91c1c'] },
      },
      series: [{
        type: 'heatmap',
        data: groupExposure.map(r => [banks.indexOf(r.lender), groups.indexOf(r.borrower_group), r.total]),
        label: {
          show: true,
          fontSize: 9,
          formatter: (p: { data: [number, number, number] }) => p.data[2] >= 1000 ? `${(p.data[2] / 1000).toFixed(0)}k` : `${p.data[2]}`,
        },
      }],
    }
  }, [groupExposure])

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-800">Financial Flows</h1>
        <div className="flex items-center gap-3">
          <div className="flex gap-1">
            {(['lending', 'equity'] as const).map(t => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`text-xs px-3 py-1.5 rounded border transition-colors ${
                  tab === t ? 'bg-slate-800 text-white border-slate-800' : 'border-slate-200 text-slate-500 hover:bg-slate-50'
                }`}
              >
                {t === 'lending' ? 'Lending Flows' : 'Equity / Promoter Holdings'}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1 text-xs text-slate-500">
            FY
            <input
              type="range" min={2021} max={2025} value={year}
              onChange={e => setYear(Number(e.target.value))}
              className="w-24 accent-rose-600"
            />
            {year}
          </div>
        </div>
      </div>

      <p className="text-sm text-slate-600">
        {tab === 'lending'
          ? 'Bank lending to corporate groups. Line width = total loan exposure (₹ cr).'
          : 'Promoter and cross-holdings. Line width = holding percentage.'}
      </p>

      {loading && <p className="text-sm text-slate-400 text-center py-8">Loading flows…</p>}

      {kpis && (
        <div className="grid grid-cols-4 gap-3 text-xs">
          <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded">
            <div className="text-[10px] text-rose-500 uppercase tracking-wide">{tab === 'lending' ? 'Total Exposure' : 'Avg Holding'}</div>
            <div className="text-base font-semibold">
              {tab === 'lending'
                ? `₹${kpis.totalValue.toLocaleString('en-IN', { maximumFractionDigits: 0 })} cr`
                : `${kpis.avgValue.toFixed(1)}%`}
            </div>
          </div>
          <div className="bg-indigo-50 border border-indigo-200 text-indigo-700 px-3 py-2 rounded">
            <div className="text-[10px] text-indigo-500 uppercase tracking-wide">Relationships</div>
            <div className="text-base font-semibold">{kpis.count}</div>
          </div>
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-700 px-3 py-2 rounded">
            <div className="text-[10px] text-emerald-500 uppercase tracking-wide">{tab === 'lending' ? 'Lenders' : 'Investors'} / Borrowers</div>
            <div className="text-base font-semibold">{kpis.uniqueLenders} / {kpis.uniqueBorrowers}</div>
          </div>
          <div className="bg-amber-50 border border-amber-200 text-amber-700 px-3 py-2 rounded">
            <div className="text-[10px] text-amber-500 uppercase tracking-wide">Largest Single Flow</div>
            <div className="text-sm font-semibold truncate">{kpis.largest.lender_name} → {kpis.largest.borrower_name}</div>
          </div>
        </div>
      )}

      {flows.length > 0 && (
        <div className="border border-slate-200 rounded-lg bg-white">
          <ReactECharts option={sankeyOption} style={{ height: 500, width: '100%' }} notMerge />
        </div>
      )}

      {tab === 'lending' && (
        <div className="grid grid-cols-2 gap-4">
          <div className="border border-slate-200 rounded-lg bg-white p-3">
            <p className="text-xs font-semibold text-slate-600 mb-2">Bank × Group Exposure Concentration (FY{year})</p>
            {groupExposure.length > 0
              ? <ReactECharts option={heatmapOption} style={{ height: 280, width: '100%' }} notMerge />
              : <p className="text-xs text-slate-400 py-8 text-center">No bank lending data for this year.</p>}
          </div>

          <div className="space-y-4">
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <p className="text-xs font-semibold text-slate-600 px-3 pt-3 pb-1">Lender Exposure vs Own Net Worth</p>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Bank</th>
                    <th className="text-right px-3 py-2 font-semibold">Exposure (cr)</th>
                    <th className="text-right px-3 py-2 font-semibold">% of Net Worth</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lenderRisk
                    .map(r => ({ ...r, pct: r.book_value_cr > 0 ? (r.exposure / r.book_value_cr) * 100 : 0 }))
                    .sort((a, b) => b.pct - a.pct)
                    .map(r => (
                      <tr key={r.lender}>
                        <td className="px-3 py-2 font-medium text-slate-800"><NameCell nodeId={r.lender_id} name={r.lender} /></td>
                        <td className="px-3 py-2 text-right text-slate-600">{r.exposure.toLocaleString('en-IN')}</td>
                        <td className={`px-3 py-2 text-right font-medium ${r.pct >= 75 ? 'text-rose-600' : 'text-slate-600'}`}>
                          {r.pct.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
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
                Housing financiers and NBFCs top this list by design — see the <a href="https://ganesh47.github.io/blog/nbfc-liquidity-risk-ilfs-indusind-india/" className="underline hover:text-slate-600" target="_blank" rel="noreferrer">NBFC Liquidity Risk</a> post for why that's structural, not necessarily alarming.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="border border-slate-200 rounded-lg overflow-hidden">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="text-left px-3 py-2 font-semibold">From</th>
              <th className="text-left px-3 py-2 font-semibold">To</th>
              <th className="text-right px-3 py-2 font-semibold">
                {tab === 'lending' ? '₹ cr' : 'Holding %'}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {flows.slice(0, 20).map((f, i) => (
              <tr key={i} className="hover:bg-slate-50">
                <td className="px-3 py-2 font-medium text-slate-800"><NameCell nodeId={f.source_id} name={f.lender_name} /></td>
                <td className="px-3 py-2 text-slate-600"><NameCell nodeId={f.target_id} name={f.borrower_name} /></td>
                <td className="px-3 py-2 text-right text-slate-700">{f.total_weight.toLocaleString('en-IN', { maximumFractionDigits: 1 })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
