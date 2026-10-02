import { describe, expect, it } from 'vitest'
import { companySectorCounts, currentBoardEdge, metricMap, selectGraph } from './graph'
import { cessationLabel, displayDate, displayRole } from './board'
import { financialCoverage, observationRatio, type FinancialObservation } from './financial'
import type { FilterState, GraphEdge, GraphMetric, GraphNode } from '../types'

const node = (id: string, type: GraphNode['node_type'], extra: Partial<GraphNode> = {}): GraphNode => ({ node_id: id, node_type: type, name: id, sector: '', group_name: '', market_cap_cr: null, exchange: '', listing_status: '', description: '', in_nifty100: type === 'company', ...extra })
const edge = (source: string, target: string, type: GraphEdge['edge_type'] = 'board_member'): GraphEdge => ({ edge_id: `${source}:${target}`, source_id: source, target_id: target, edge_type: type, weight: 1, year: 2026, metadata_json: '{"appointment_status":"current"}' })
const filters: FilterState = { edgeTypes: ['board_member'], yearMin: 2026, yearMax: 2026, sectors: ['Banking'], groupNames: ['Tata'], nodeTypes: ['company', 'director', 'audit_firm'] }

describe('company-focused graph', () => {
  const nodes = [node('A', 'company', { sector: 'Banking', group_name: 'Tata' }), node('B', 'company', { sector: 'IT', group_name: 'Tata' }), node('D', 'director'), node('OUT', 'company', { in_nifty100: false }), node('AUDIT', 'audit_firm', { sector: 'Professional Services' })]
  it('retains directors with blank sector and group without expanding their unrelated boards', () => {
    const result = selectGraph(nodes, [edge('D', 'A'), edge('D', 'B')], filters, true)
    expect(result.nodes.map(row => row.node_id)).toEqual(['A', 'D'])
    expect(result.edges).toHaveLength(1)
  })
  it('honors the node-type and NIFTY restrictions while retaining contextual corporate endpoints', () => {
    expect(selectGraph(nodes, [edge('D', 'A')], { ...filters, nodeTypes: ['company'] }, true).edges).toHaveLength(0)
    const corporate = { ...filters, edgeTypes: ['subsidiary'] }
    expect(selectGraph(nodes, [edge('A', 'OUT', 'subsidiary')], corporate, true).edges).toHaveLength(0)
    expect(selectGraph(nodes, [edge('A', 'OUT', 'subsidiary')], corporate, false).nodes.map(row => row.node_id)).toEqual(['A', 'OUT'])
  })
  it('parses board status independently of JSON spacing and rejects former appointments', () => {
    expect(currentBoardEdge(edge('D', 'A'))).toBe(true)
    expect(currentBoardEdge({ ...edge('D', 'A'), metadata_json: '{"appointment_status": "former"}' })).toBe(false)
  })
  it('excludes auditors and directors from company-sector composition', () => {
    expect(companySectorCounts(nodes)).toEqual([{ name: 'Banking', value: 1 }, { name: 'IT', value: 1 }])
  })
})

it('uses board metrics without introducing combined-only values', () => {
  const combined: GraphMetric[] = [{ node_id: 'A', degree: 11, in_degree: 1, out_degree: 10, betweenness_centrality: .3, pagerank: .1, clustering_coefficient: .5, community_id: 2 }]
  const board = [{ node_id: 'A', board_degree: 8, board_betweenness_centrality: .05 }]
  expect(metricMap(combined, board, 'board').A).toEqual({ node_id: 'A', scope: 'board', degree: 8, betweenness_centrality: .05 })
  expect(metricMap(combined, board, 'combined').A).toMatchObject({ degree: 11, pagerank: .1 })
})

it('preserves source role negation and does not render current cessation reasons as dates', () => {
  expect(displayRole('Non-Independent Director', ['Independent'])).toBe('Non-Independent Director')
  expect(displayRole('Government Nominee Director', ['Non-executive'])).toBe('Government Nominee Director')
  expect(cessationLabel('current', null)).toBeNull()
  expect(cessationLabel('former', null)).toBe('Date not disclosed')
  expect(displayDate(null, 'not_disclosed_in_reviewed_source')).toBe('Not disclosed in the reviewed source')
})

const observation = (extra: Partial<FinancialObservation>): FinancialObservation => ({ observation_id: 'O', node_id: 'A', metric: 'book_value_cr', value: null, unit: 'INR crore', currency: 'INR', reporting_period: 'FY2026', period_end_date: '2026-03-31', as_of_date: '2026-10-02', retrieved_at: '2026-10-02', source_url: 'https://example.com', source_type: 'provider', document_sha256: null, statement_scope: 'consolidated', value_status: 'missing', missing_reason: 'not_reported', fx_rate: null, fx_source_url: null, fx_as_of_date: null, ...extra })
it('counts available observations rather than attempted projection rows and preserves real zero', () => {
  const fields = financialCoverage([observation({ node_id: 'A', value: null }), observation({ node_id: 'B', value: 0 }), observation({ node_id: 'C', value: null, value_status: 'not_attempted' })])
  expect(fields.find(row => row.metric === 'book_value_cr')).toMatchObject({ attempted: 2, available: 1 })
})
it('withholds debt/equity ratios with mismatched periods or missing denominators', () => {
  const debt = observation({ metric: 'total_debt_cr', value: 100 })
  const equity = observation({ value: 20 })
  expect(observationRatio(debt, equity, true)).toBe(5)
  expect(observationRatio(debt, { ...equity, period_end_date: '2025-03-31' }, true)).toBeNull()
  expect(observationRatio(debt, { ...equity, value: null }, true)).toBeNull()
})
