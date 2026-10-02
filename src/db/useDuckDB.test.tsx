import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useDuckDB } from './useDuckDB'

const context = vi.hoisted(() => ({ db: { connect: vi.fn() }, loading: false, error: null, retry: vi.fn(), registerParquet: vi.fn().mockResolvedValue(undefined) }))
vi.mock('./DuckDBProvider', () => ({ useDuckDBContext: () => context }))
const deferred = () => { let resolve!: (value: { toArray: () => never[] }) => void; const promise = new Promise<{ toArray: () => never[] }>(yes => { resolve = yes }); return { promise, resolve } }

it('keeps loading active until every concurrent query has completed', async () => {
  const first = deferred(), second = deferred()
  const close = vi.fn().mockResolvedValue(undefined)
  context.db.connect.mockResolvedValueOnce({ query: () => first.promise, close }).mockResolvedValueOnce({ query: () => second.promise, close })
  const { result } = renderHook(useDuckDB)
  let queryOne!: Promise<unknown>, queryTwo!: Promise<unknown>
  act(() => { queryOne = result.current.query('SELECT 1'); queryTwo = result.current.query('SELECT 2') })
  expect(result.current.loading).toBe(true)
  await act(async () => { first.resolve({ toArray: () => [] }); await queryOne })
  expect(result.current.loading).toBe(true)
  await act(async () => { second.resolve({ toArray: () => [] }); await queryTwo })
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(close).toHaveBeenCalledTimes(2)
})
