import { useEffect, useState } from 'react'
import { useDuckDB } from '../db/useDuckDB'
import ReactECharts from 'echarts-for-react'

interface FlowRow {
  source_id: string
  lender_name: string
  target_id: string
  borrower_name: string
  total_weight: number
  edge_type: string
}

export function FinancialFlows() {
  const { query, ready, loading } = useDuckDB()
  const [lendingFlows, setLendingFlows] = useState<FlowRow[]>([])
  const [equityFlows, setEquityFlows] = useState<FlowRow[]>([])
  const [tab, setTab] = useState<'lending' | 'equity'>('lending')
  const [year, setYear] = useState(2025)

  useEffect(() => {
    if (!ready) return
    async function load() {
      const [lending, equity] = await Promise.all([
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
      ])
      setLendingFlows(lending.map(r => ({ ...r, total_weight: Number(r.total_weight) })))
      setEquityFlows(equity.map(r => ({ ...r, total_weight: Number(r.total_weight) })))
    }
    load()
  }, [ready, query, year])

  const flows = tab === 'lending' ? lendingFlows : equityFlows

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

      {flows.length > 0 && (
        <div className="border border-slate-200 rounded-lg bg-white">
          <ReactECharts option={sankeyOption} style={{ height: 500, width: '100%' }} notMerge />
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
                <td className="px-3 py-2 font-medium text-slate-800">{f.lender_name}</td>
                <td className="px-3 py-2 text-slate-600">{f.borrower_name}</td>
                <td className="px-3 py-2 text-right text-slate-700">{f.total_weight.toLocaleString('en-IN', { maximumFractionDigits: 1 })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
