export interface FinancialObservation {
  observation_id: string
  node_id: string
  metric: string
  value: number | null
  unit: string
  currency: string | null
  reporting_period: string | null
  period_end_date: string | null
  as_of_date: string | null
  retrieved_at: string | null
  source_url: string | null
  source_type: string | null
  document_sha256: string | null
  statement_scope: string | null
  value_status: string
  missing_reason: string | null
  fx_rate: number | null
  fx_source_url: string | null
  fx_as_of_date: string | null
}

export const FINANCIAL_FIELDS = [
  ['market_cap_cr', 'Market cap'], ['employees', 'Employees'], ['revenue_cr', 'Revenue'],
  ['book_value_cr', 'Book equity'], ['total_debt_cr', 'Total debt'], ['insider_holding_pct', 'Yahoo insider holding'],
] as const

export function financialCoverage(rows: FinancialObservation[]) {
  return FINANCIAL_FIELDS.map(([metric, label]) => ({ metric, label,
    attempted: new Set(rows.filter(row => row.metric === metric && row.value_status !== 'not_attempted').map(row => row.node_id)).size,
    available: new Set(rows.filter(row => row.metric === metric && row.value_status !== 'not_attempted' && row.value != null && Number.isFinite(row.value)).map(row => row.node_id)).size,
  }))
}

export function comparableStatements(left?: FinancialObservation, right?: FinancialObservation) {
  return Boolean(left?.period_end_date && left.period_end_date === right?.period_end_date && left.statement_scope &&
    left.statement_scope === right.statement_scope && left.currency && left.currency === right.currency)
}

export function observationRatio(numerator?: FinancialObservation, denominator?: FinancialObservation, requireComparable = false): number | null {
  if (numerator?.value == null || denominator?.value == null || !Number.isFinite(numerator.value) || !Number.isFinite(denominator.value) || denominator.value <= 0) return null
  if (requireComparable && !comparableStatements(numerator, denominator)) return null
  return numerator.value / denominator.value
}

export function observationDate(row?: FinancialObservation) {
  if (row?.period_end_date) return `Period ended ${row.period_end_date}`
  if (row?.as_of_date) return `As of ${row.as_of_date}`
  return 'Period unavailable'
}
