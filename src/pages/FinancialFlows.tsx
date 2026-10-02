import { useCallback, useEffect, useMemo, useState } from 'react'
import { useDuckDB } from '../db/useDuckDB'
import { useAsyncData } from '../db/useAsyncData'
import { DataStatus } from '../components/DataStatus'
import { Pagination } from '../components/Pagination'
import ReactECharts from 'echarts-for-react'
import { logoUrl } from '../lib/logos'
import { financialCoverage, FINANCIAL_FIELDS, observationDate, observationRatio, type FinancialObservation } from '../lib/financial'
import { escapeHtml } from '../lib/graph'
import type { EvidenceSource, OwnershipSummary } from '../types'

interface CompanyRow {
  node_id: string; name: string; sector: string; node_type: string; group_name: string
  board_size: number; interlocked_directors: number; board_betweenness_centrality: number
}
interface BankRow {
  node_id: string; bank_name: string; advances_cr: number | null; gross_npa_pct: number | null; net_npa_pct: number | null
  source_url: string; as_of: string; period_end_date: string; currency: string; advances_basis: string; evidence_locator: string
}
interface OwnershipRow extends OwnershipSummary { company_name: string }
const BOARD_STATS_CTE = `WITH current_appointments AS (
  SELECT DISTINCT company_key, director_key FROM parquet_scan('board_appointments.parquet') WHERE appointment_status = 'current'
), director_counts AS (
  SELECT director_key, COUNT(DISTINCT company_key) AS board_count FROM current_appointments GROUP BY director_key
), board_stats AS (
  SELECT a.company_key, COUNT(DISTINCT a.director_key) AS board_size,
    COUNT(DISTINCT CASE WHEN d.board_count > 1 THEN a.director_key END) AS interlocked_directors
  FROM current_appointments a JOIN director_counts d USING (director_key) GROUP BY a.company_key
)`

function NameCell({ nodeId, name }: { nodeId: string; name: string }) {
  const logo = logoUrl(nodeId)
  return <span className="inline-flex items-center gap-1.5">{logo && <img src={logo} alt="" className="h-4 w-4 shrink-0 object-contain" />}{name}</span>
}
function Amount({ observation }: { observation?: FinancialObservation }) {
  return <span title={observation?.reporting_period || undefined}>{observation?.value == null ? '—' : observation.value.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
    <span className="block text-[9px] font-normal text-slate-500">{observationDate(observation)}</span></span>
}
function ObservationDetails({ row, label }: { row?: FinancialObservation; label: string }) {
  return <div className="rounded border border-slate-200 p-3 text-xs">
    <div className="flex flex-wrap justify-between gap-2"><strong className="text-slate-700">{label}</strong><span>{row?.value == null ? 'Unavailable' : row.value.toLocaleString('en-IN', { maximumFractionDigits: 2 })} {row?.value != null ? row.unit : ''}</span></div>
    <p className="mt-1 text-slate-500">{observationDate(row)}{row?.statement_scope ? ` · ${row.statement_scope.replaceAll('_', ' ')}` : ''}{row?.currency ? ` · ${row.currency}` : ''}</p>
    {row?.reporting_period && <p className="mt-1 text-slate-500">{row.reporting_period}</p>}
    <p className="mt-1 text-slate-500">{row?.value_status.replaceAll('_', ' ') || 'No observation'}{row?.missing_reason ? ` · ${row.missing_reason.replaceAll('_', ' ')}` : ''}{row?.retrieved_at ? ` · Retrieved ${row.retrieved_at}` : ''}</p>
    {row?.source_url && <a href={row.source_url} target="_blank" rel="noreferrer" className="mt-1 inline-block text-indigo-600 hover:underline">Observation source ↗</a>}
    {row?.fx_rate != null && <p className="mt-1 text-slate-500">Currency conversion: {row.fx_rate} · {row.fx_as_of_date || 'date unavailable'}{row.fx_source_url && <> · <a href={row.fx_source_url} target="_blank" rel="noreferrer" className="text-indigo-600 hover:underline">FX source ↗</a></>}</p>}
  </div>
}

export function FinancialFlows() {
  const { query, ready, dbLoading, dbError, retryDB } = useDuckDB()
  const [tab, setTab] = useState<'banks' | 'promoters' | 'valuation'>('banks')
  const [page, setPage] = useState(0)
  const [inspectionId, setInspectionId] = useState('')
  const load = useCallback(async () => {
    const [companies, banks, observations, ownership, sources] = await Promise.all([
      query<CompanyRow>(`${BOARD_STATS_CTE} SELECT n.node_id, n.name, n.sector, n.node_type, n.group_name,
        COALESCE(bs.board_size, 0) AS board_size, COALESCE(bs.interlocked_directors, 0) AS interlocked_directors,
        COALESCE(bm.board_betweenness_centrality, 0) AS board_betweenness_centrality
        FROM parquet_scan('nodes.parquet') n JOIN parquet_scan('company_universe.parquet') u ON n.node_id = u.node_id AND u.in_nifty100
        LEFT JOIN board_stats bs ON u.company_key = bs.company_key LEFT JOIN parquet_scan('board_metrics.parquet') bm ON n.node_id = bm.node_id
        ORDER BY n.name`, ['nodes.parquet', 'company_universe.parquet', 'board_appointments.parquet', 'board_metrics.parquet']),
      query<BankRow>(`SELECT b.*, n.name AS bank_name FROM parquet_scan('bank_aggregates.parquet') b
        JOIN parquet_scan('nodes.parquet') n ON b.node_id = n.node_id
        JOIN parquet_scan('company_universe.parquet') u ON b.node_id = u.node_id AND u.in_nifty100 ORDER BY b.advances_cr DESC`, ['bank_aggregates.parquet', 'nodes.parquet', 'company_universe.parquet']),
      query<FinancialObservation>(`SELECT * FROM parquet_scan('financial_observations.parquet')`, ['financial_observations.parquet']),
      query<OwnershipRow>(`SELECT o.*, n.name AS company_name FROM parquet_scan('ownership_summaries.parquet') o
        JOIN parquet_scan('nodes.parquet') n ON o.company_node_id = n.node_id JOIN parquet_scan('company_universe.parquet') u ON n.node_id = u.node_id AND u.in_nifty100 ORDER BY o.holding_pct DESC`, ['ownership_summaries.parquet', 'nodes.parquet', 'company_universe.parquet']),
      query<EvidenceSource>(`SELECT * FROM parquet_scan('sources.parquet')`, ['sources.parquet']),
    ])
    return { companies: companies.map(row => ({ ...row, board_size: Number(row.board_size), interlocked_directors: Number(row.interlocked_directors), board_betweenness_centrality: Number(row.board_betweenness_centrality) })),
      banks: banks.map(row => ({ ...row, advances_cr: row.advances_cr == null ? null : Number(row.advances_cr), gross_npa_pct: row.gross_npa_pct == null ? null : Number(row.gross_npa_pct), net_npa_pct: row.net_npa_pct == null ? null : Number(row.net_npa_pct) })),
      observations: observations.map(row => ({ ...row, value: row.value == null ? null : Number(row.value), fx_rate: row.fx_rate == null ? null : Number(row.fx_rate) })),
      ownership: ownership.map(row => ({ ...row, holding_pct: Number(row.holding_pct) })), sources }
  }, [query])
  const resource = useAsyncData(ready, load, { companies: [] as CompanyRow[], banks: [] as BankRow[], observations: [] as FinancialObservation[], ownership: [] as OwnershipRow[], sources: [] as EvidenceSource[] })
  const { companies, banks, observations, ownership, sources } = resource.data
  const observationMap = useMemo(() => new Map(observations.map(row => [`${row.node_id}:${row.metric}`, row])), [observations])
  const companyMap = useMemo(() => new Map(companies.map(row => [row.node_id, row])), [companies])
  const sourceMap = useMemo(() => new Map(sources.map(row => [row.source_id, row])), [sources])
  const coverage = useMemo(() => financialCoverage(observations), [observations])
  const obs = (id: string, metric: string) => observationMap.get(`${id}:${metric}`)
  const valuation = companies.map(company => ({ ...company, ratio: observationRatio(obs(company.node_id, 'market_cap_cr'), obs(company.node_id, 'book_value_cr')),
    salesRatio: observationRatio(obs(company.node_id, 'market_cap_cr'), obs(company.node_id, 'revenue_cr')) })).filter(row => row.ratio != null).sort((a, b) => b.ratio! - a.ratio!)
  const leverage = companies.map(company => ({ ...company, ratio: observationRatio(obs(company.node_id, 'total_debt_cr'), obs(company.node_id, 'book_value_cr'), true) }))
    .filter(row => obs(row.node_id, 'total_debt_cr')?.value != null).sort((a, b) => (b.ratio ?? -1) - (a.ratio ?? -1) || (obs(b.node_id, 'total_debt_cr')?.value ?? 0) - (obs(a.node_id, 'total_debt_cr')?.value ?? 0)).slice(0, 10)
  useEffect(() => setPage(0), [tab])
  useEffect(() => { if (!inspectionId && companies.length) setInspectionId(companies[0].node_id) }, [companies, inspectionId])
  const bankChart = { tooltip: { trigger: 'axis' }, legend: { top: 0, data: ['Gross NPA %', 'Net NPA %'], textStyle: { fontSize: 11 } },
    grid: { left: 8, right: 35, top: 40, bottom: 25, containLabel: true }, xAxis: { type: 'value', name: '%' },
    yAxis: { type: 'category', data: banks.map(row => row.bank_name).reverse(), axisLabel: { fontSize: 10, width: 125, overflow: 'truncate' } },
    series: [{ name: 'Gross NPA %', type: 'bar', data: banks.map(row => row.gross_npa_pct).reverse(), itemStyle: { color: '#f87171' } },
      { name: 'Net NPA %', type: 'bar', data: banks.map(row => row.net_npa_pct).reverse(), itemStyle: { color: '#fbbf24' } }] }
  const ownershipChart = { tooltip: { trigger: 'axis', formatter: (items: { name: string; value: number }[]) => items.map(item => `${escapeHtml(item.name)}: ${item.value.toFixed(2)}%`).join('<br/>') },
    grid: { left: 8, right: 40, top: 20, bottom: 25, containLabel: true }, xAxis: { type: 'value', max: 100, name: '%' },
    yAxis: { type: 'category', data: ownership.map(row => row.company_name).reverse(), axisLabel: { fontSize: 10, width: 145, overflow: 'truncate' } },
    series: [{ type: 'bar', data: ownership.map(row => row.holding_pct).reverse(), itemStyle: { color: '#a78bfa' } }] }
  const unavailable = !dbLoading && !resource.loading && !dbError && !resource.error

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-xl font-bold text-slate-800">Financial Flows</h1><div className="flex flex-wrap gap-1">
      {(['banks', 'valuation', 'promoters'] as const).map(key => <button type="button" key={key} aria-pressed={tab === key} onClick={() => setTab(key)} className={`rounded border px-3 py-1.5 text-xs ${tab === key ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-200 text-slate-500 hover:bg-slate-50'}`}>{key === 'banks' ? 'Bank Health' : key === 'valuation' ? 'Valuation' : 'Promoter Holdings'}</button>)}
    </div></div>
    <p className="text-sm text-slate-600">{tab === 'banks' ? 'Source-dated asset quality and reported advances. Loan-book basis differs by bank; counterparty exposures are not inferred.' : tab === 'valuation' ? 'Price-to-book and price-to-sales use the dated market observation and the available accounting observation shown beside each value. Provider snapshots and inferred or unavailable reporting periods must be assessed in the observation details.' : 'Regulatory promoter and promoter-group category totals, supported by primary shareholding disclosures. These totals are not attributed to a named family.'}</p>
    <DataStatus loading={dbLoading || resource.loading} error={dbError ?? resource.error} retry={dbError ? retryDB : resource.retry} label="financial observations" />
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3"><div className="rounded-lg border border-slate-200 bg-white p-3"><div className="text-lg font-bold text-slate-800">{companies.filter(row => row.board_size > 0).length}/{companies.length || 100}</div><div className="text-[11px] text-slate-500">boards linked · cutoff 9 Aug 2026</div></div><div className="rounded-lg border border-slate-200 bg-white p-3"><div className="text-lg font-bold text-slate-800">{new Set(observations.filter(row => row.value != null && row.value_status !== 'not_attempted').map(row => row.node_id)).size}/{companies.length || 100}</div><div className="text-[11px] text-slate-500">companies with at least one available financial field</div></div><div className="col-span-2 rounded-lg border border-amber-100 bg-amber-50 p-3 text-[11px] text-amber-900 sm:col-span-1">Board cutoff and financial dates are separate. Missing values remain unavailable; observation coverage below counts values, not attempted rows.</div></div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">{coverage.map(field => <div key={field.metric} className="rounded border border-slate-200 bg-white p-2 text-xs"><strong>{field.available}/{field.attempted || 100}</strong><p className="text-[10px] text-slate-500">{field.label} available</p></div>)}</div>

    {tab === 'banks' && <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-white p-3"><p className="mb-2 text-xs font-semibold text-slate-600">Gross vs Net NPA by Bank · dates in source table</p>{banks.length > 0 ? <ReactECharts option={bankChart} style={{ height: Math.max(280, banks.length * 32 + 90) }} notMerge /> : unavailable && <p className="p-6 text-sm text-slate-500">No verified bank observations are available.</p>}</div>
      <div className="grid gap-4 xl:grid-cols-2"><div className="overflow-x-auto rounded-lg border border-slate-200 bg-white"><p className="px-3 pt-3 text-xs font-semibold text-slate-600">Reported advances and provider book equity</p><table className="w-full min-w-[550px] text-xs"><thead className="bg-slate-50 text-slate-500"><tr><th className="px-3 py-2 text-left">Bank / basis</th><th className="px-3 py-2 text-right">Advances (cr)</th><th className="px-3 py-2 text-right">Provider book equity (cr)</th><th className="px-3 py-2 text-right">Board</th></tr></thead><tbody className="divide-y divide-slate-100">{banks.map(bank => <tr key={bank.node_id}><td className="px-3 py-2"><a href={bank.source_url} target="_blank" rel="noreferrer" className="font-medium text-indigo-700 hover:underline"><NameCell nodeId={bank.node_id} name={bank.bank_name} /></a><span className="block text-[9px] text-slate-500">{bank.advances_basis || 'Basis unavailable'} · {bank.period_end_date || bank.as_of}</span></td><td className="px-3 py-2 text-right">{bank.advances_cr?.toLocaleString('en-IN') ?? '—'}<span className="block text-[9px] text-slate-500">{bank.currency || 'INR'}</span></td><td className="px-3 py-2 text-right"><Amount observation={obs(bank.node_id, 'book_value_cr')} /></td><td className="px-3 py-2 text-right">{companyMap.get(bank.node_id)?.board_size ?? '—'}<span className="block text-[9px] text-indigo-500">{companyMap.get(bank.node_id)?.interlocked_directors ?? 0} bridges</span></td></tr>)}</tbody></table><p className="px-3 py-2 text-[10px] text-slate-500">Advances and provider book equity can have different or unknown periods and accounting bases. A ratio between them is withheld. Click a bank for its primary disclosure.</p></div>
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white"><p className="px-3 pt-3 text-xs font-semibold text-slate-600">Borrower leverage and board network (Debt ÷ Book Equity)</p><table className="w-full min-w-[530px] text-xs"><thead className="bg-slate-50 text-slate-500"><tr><th className="px-3 py-2 text-left">Company</th><th className="px-3 py-2 text-right">Revenue (cr)</th><th className="px-3 py-2 text-right">Debt (cr)</th><th className="px-3 py-2 text-right">Leverage</th><th className="px-3 py-2 text-right">Board network</th></tr></thead><tbody className="divide-y divide-slate-100">{leverage.map(row => <tr key={row.node_id}><td className="px-3 py-2 font-medium"><NameCell nodeId={row.node_id} name={row.name} /></td><td className="px-3 py-2 text-right"><Amount observation={obs(row.node_id, 'revenue_cr')} /></td><td className="px-3 py-2 text-right"><Amount observation={obs(row.node_id, 'total_debt_cr')} /></td><td className="px-3 py-2 text-right">{row.ratio == null ? '—' : `${row.ratio.toFixed(2)}×`}</td><td className="px-3 py-2 text-right">{row.board_size}<span className="block text-[9px] text-indigo-500">{row.interlocked_directors} bridges · btwn {row.board_betweenness_centrality.toFixed(4)}</span></td></tr>)}</tbody></table>{!leverage.length && unavailable && <p className="p-4 text-xs text-slate-500">No comparable debt/equity observations are available.</p>}<p className="px-3 py-2 text-[10px] text-slate-500">Up to 10 debt observations; comparable ratios rank first, then debt amount. Ratios are withheld unless debt and equity share a known period, currency and statement scope. Provider book equity may be derived from per-share book value multiplied by shares and may have no reported period. Board size, interlocks and unweighted board betweenness describe governance connections; they are not a risk score.</p></div></div>
    </div>}

    {tab === 'valuation' && <div className="space-y-4"><p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">Indicative provider-derived comparisons: quote dates and accounting periods can differ or be unknown. Provider book equity may be derived from book value per share × shares; these multiples are not audited period-matched valuations. Inspect dates, value status and statement scope below.</p>{valuation.length > 0 && <div className="grid grid-cols-2 gap-3 sm:grid-cols-4"><div className="rounded-lg border border-slate-200 bg-white p-3"><p className="text-[10px] text-slate-500">Highest P/B</p><p className="text-sm font-semibold">{valuation[0].name}</p><strong className="text-lg text-rose-600">{valuation[0].ratio!.toFixed(2)}×</strong></div><div className="rounded-lg border border-slate-200 bg-white p-3"><p className="text-[10px] text-slate-500">Lowest P/B</p><p className="text-sm font-semibold">{valuation.at(-1)!.name}</p><strong className="text-lg text-emerald-600">{valuation.at(-1)!.ratio!.toFixed(2)}×</strong></div><div className="col-span-2 rounded-lg border border-indigo-100 bg-indigo-50 p-3 text-[11px] text-indigo-900">P/B compares market value with accounting equity. Compare companies within a sector and inspect each observation’s period and statement scope. <a href="https://ganesh47.github.io/blog/bank-nbfc-valuation-pbv-excess-returns/" target="_blank" rel="noreferrer" className="underline">What Is a Bank Worth? ↗</a></div></div>}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white"><table className="w-full min-w-[700px] text-xs"><thead className="bg-slate-50 text-slate-500"><tr><th className="px-3 py-2 text-left">Company</th><th className="px-3 py-2 text-left">Sector</th><th className="px-3 py-2 text-right">Market cap (cr)</th><th className="px-3 py-2 text-right">Book equity (cr)</th><th className="px-3 py-2 text-right">P/B</th><th className="px-3 py-2 text-right">P/S</th></tr></thead><tbody className="divide-y divide-slate-100">{valuation.slice(page * 25, (page + 1) * 25).map(row => <tr key={row.node_id}><td className="px-3 py-2 font-medium"><NameCell nodeId={row.node_id} name={row.name} /></td><td className="px-3 py-2 text-slate-500">{row.sector}</td><td className="px-3 py-2 text-right"><Amount observation={obs(row.node_id, 'market_cap_cr')} /></td><td className="px-3 py-2 text-right"><Amount observation={obs(row.node_id, 'book_value_cr')} /></td><td className="px-3 py-2 text-right">{row.ratio!.toFixed(2)}×</td><td className="px-3 py-2 text-right">{row.salesRatio == null ? '—' : `${row.salesRatio.toFixed(2)}×`}<span className="block text-[9px] text-slate-500">{observationDate(obs(row.node_id, 'revenue_cr'))}</span></td></tr>)}</tbody></table><Pagination page={page} count={valuation.length} pageSize={25} onChange={setPage} label="valuation observations" />{!valuation.length && unavailable && <p className="p-4 text-sm text-slate-500">No market-cap / positive-book-equity pairs are available.</p>}</div>
    </div>}

    {tab === 'promoters' && <div className="space-y-4">{ownership.length > 0 ? <><div className="rounded-lg border border-slate-200 bg-white p-3"><p className="mb-2 text-xs font-semibold text-slate-600">Disclosed promoter and promoter-group category</p><ReactECharts option={ownershipChart} style={{ height: Math.max(280, ownership.length * 28 + 60) }} notMerge /></div><div className="overflow-x-auto rounded-lg border border-slate-200 bg-white"><table className="w-full min-w-[550px] text-xs"><thead className="bg-slate-50 text-slate-500"><tr><th className="px-3 py-2 text-left">Company</th><th className="px-3 py-2 text-right">Category holding</th><th className="px-3 py-2 text-left">Observation / evidence</th><th className="px-3 py-2 text-right">Board / bridges</th></tr></thead><tbody className="divide-y divide-slate-100">{ownership.map(row => <tr key={row.ownership_summary_key}><td className="px-3 py-2 font-medium"><NameCell nodeId={row.company_node_id} name={row.company_name} /></td><td className="px-3 py-2 text-right">{row.holding_pct.toFixed(2)}%</td><td className="px-3 py-2"><span>{row.observed_as_of}</span>{sourceMap.get(row.source_id)?.canonical_url && <a href={sourceMap.get(row.source_id)!.canonical_url} target="_blank" rel="noreferrer" className="block text-[10px] text-indigo-600 hover:underline">Primary source ↗</a>}<span className="block text-[9px] text-slate-500">{row.evidence_locator}</span></td><td className="px-3 py-2 text-right">{companyMap.get(row.company_node_id)?.board_size ?? '—'} / {companyMap.get(row.company_node_id)?.interlocked_directors ?? '—'}</td></tr>)}</tbody></table><p className="px-3 py-2 text-[10px] text-slate-500">{ownership.length}/{companies.length || 100} company category summaries. Missing summaries mean evidence has not been published here. Yahoo insider holdings are a separate observation field and are not regulatory promoter totals.</p></div></> : unavailable && <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">No verified regulatory promoter-category summaries are published. Unsupported family attribution is excluded.</div>}</div>}

    <details className="rounded-lg border border-slate-200 bg-white p-4"><summary className="cursor-pointer text-sm font-semibold text-slate-700">Inspect financial dates, sources and missing values</summary><label className="mt-3 block text-xs text-slate-500">Company<select value={inspectionId} onChange={event => setInspectionId(event.target.value)} className="mt-1 block w-full rounded border border-slate-200 px-3 py-2 text-sm">{companies.map(row => <option key={row.node_id} value={row.node_id}>{row.name}</option>)}</select></label><div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{FINANCIAL_FIELDS.map(([metric, label]) => <ObservationDetails key={metric} label={label} row={obs(inspectionId, metric)} />)}</div></details>
  </div>
}
