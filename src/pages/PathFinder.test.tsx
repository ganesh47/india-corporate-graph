import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PathFinder } from './PathFinder'

const mocks = vi.hoisted(() => ({ query: vi.fn(), retryDB: vi.fn() }))
vi.mock('../db/useDuckDB', () => ({ useDuckDB: () => ({ query: mocks.query, ready: true, loading: false, dbLoading: false, dbError: null, retryDB: mocks.retryDB }) }))
vi.mock('echarts-for-react', () => ({ default: () => <div aria-label="Connection chart" /> }))
const node = (id: string) => ({ node_id: id, name: id === 'A' ? 'Company Alpha' : 'Company Beta', node_type: 'company', sector: 'Banking', group_name: '', market_cap_cr: null, in_nifty100: true,
  degree: 2, betweenness_centrality: .01, pagerank: .1, community_id: 1, board_degree: 1, board_betweenness_centrality: .01 })
const routes = [{ path_ids: ['A', 'B'], edge_ids: ['AB'], edge_types: ['subsidiary'], depth: 1 }, { path_ids: ['A', 'D', 'B'], edge_ids: ['AD', 'DB'], edge_types: ['board_member', 'board_member'], depth: 2 }]
const edge = { edge_id: 'AB', source_id: 'A', target_id: 'B', edge_type: 'subsidiary', weight: 1, year: 2026, metadata_json: '{"value":50,"unit":"percent","source_id":"S"}' }
function setup(search: () => Promise<unknown>) {
  mocks.query.mockImplementation((sql: string = '') => sql.includes('WITH RECURSIVE') ? search() : sql.includes('SELECT * FROM parquet_scan(\'edges') ? Promise.resolve([edge]) : sql.includes('SELECT * FROM parquet_scan(\'sources') ? Promise.resolve([{ source_id: 'S', canonical_url: 'https://example.com/primary', reporting_period: 'FY2026', is_fallback: false }]) : Promise.resolve([node('A'), node('B')]))
  render(<MemoryRouter initialEntries={['/path-finder?from=A&to=B']}><PathFinder /></MemoryRouter>)
}
beforeEach(() => mocks.query.mockReset())

describe('path results', () => {
  it('labels longer options as alternative routes and joins primary evidence', async () => {
    setup(() => Promise.resolve(routes))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Find connection →' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Find connection →' }))
    expect(await screen.findByText('Alternative routes (fewest hops first):')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Route 2 · 2 hops' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View evidence ↗' })).toHaveAttribute('href', 'https://example.com/primary')
    expect(screen.queryByText('Alternative shortest routes:')).not.toBeInTheDocument()
  })
  it('does not turn query failure into no-route evidence and retries', async () => {
    const search = vi.fn().mockRejectedValueOnce(new Error('Query failed')).mockResolvedValueOnce(routes)
    setup(search)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Find connection →' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Find connection →' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Query failed')
    expect(screen.queryByText('No route found.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Alternative routes (fewest hops first):')).toBeInTheDocument()
  })
  it('does not restore obsolete results after controls change', async () => {
    let resolve!: (value: unknown) => void
    setup(() => new Promise(yes => { resolve = yes }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Find connection →' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Find connection →' }))
    fireEvent.click(screen.getByRole('button', { name: 'Boardroom only' }))
    await act(async () => resolve(routes))
    expect(screen.queryByText('Alternative routes (fewest hops first):')).not.toBeInTheDocument()
  })
})
