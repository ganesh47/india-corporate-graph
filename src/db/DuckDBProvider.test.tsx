import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DuckDBProvider, useDuckDBContext } from './DuckDBProvider'

const mocks = vi.hoisted(() => ({ instances: [] as { instantiate: ReturnType<typeof vi.fn>; registerFileURL: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn> }[], selectBundle: vi.fn() }))
vi.mock('@duckdb/duckdb-wasm', () => ({
  selectBundle: mocks.selectBundle,
  ConsoleLogger: class {}, LogLevel: { WARNING: 1 }, DuckDBDataProtocol: { HTTP: 1 },
  AsyncDuckDB: class {
    instantiate = vi.fn().mockResolvedValue(undefined)
    registerFileURL = vi.fn().mockResolvedValue(undefined)
    terminate = vi.fn().mockResolvedValue(undefined)
    constructor() { mocks.instances.push(this) }
  },
}))
const wrapper = ({ children }: { children: React.ReactNode }) => <DuckDBProvider>{children}</DuckDBProvider>
beforeEach(() => {
  mocks.instances.length = 0
  mocks.selectBundle.mockReset().mockResolvedValue({ mainModule: '/local.wasm', mainWorker: '/local.worker.js' })
  vi.stubGlobal('Worker', class { terminate = vi.fn() })
})
afterEach(() => vi.unstubAllGlobals())

it('bundles local assets, shares in-flight registrations and allows failed registration retries', async () => {
  const { result } = renderHook(useDuckDBContext, { wrapper })
  await waitFor(() => expect(result.current.db).not.toBeNull())
  const instance = mocks.instances[0]
  await act(async () => { await Promise.all([result.current.registerParquet('nodes.parquet'), result.current.registerParquet('nodes.parquet')]) })
  expect(instance.registerFileURL).toHaveBeenCalledTimes(1)
  const bundles = mocks.selectBundle.mock.calls[0][0]
  expect(bundles.mvp.mainModule).not.toContain('jsdelivr')
  expect(bundles.eh.mainWorker).not.toContain('http')
  instance.registerFileURL.mockRejectedValueOnce(new Error('Temporary failure'))
  await expect(result.current.registerParquet('edges.parquet')).rejects.toThrow('Temporary failure')
  await result.current.registerParquet('edges.parquet')
  expect(instance.registerFileURL).toHaveBeenCalledTimes(3)
})

it('disposes the engine and registers files afresh in a new provider instance', async () => {
  const one = renderHook(useDuckDBContext, { wrapper })
  await waitFor(() => expect(one.result.current.db).not.toBeNull())
  await one.result.current.registerParquet('nodes.parquet')
  one.unmount()
  expect(mocks.instances[0].terminate).toHaveBeenCalledOnce()
  const two = renderHook(useDuckDBContext, { wrapper })
  await waitFor(() => expect(two.result.current.db).not.toBeNull())
  await two.result.current.registerParquet('nodes.parquet')
  expect(mocks.instances[1].registerFileURL).toHaveBeenCalledOnce()
})

it('reports an initialization failure and retries without a page reload', async () => {
  mocks.selectBundle.mockRejectedValueOnce(new Error('Engine unavailable')).mockResolvedValueOnce({ mainModule: '/local.wasm', mainWorker: '/local.worker.js' })
  const { result } = renderHook(useDuckDBContext, { wrapper })
  await waitFor(() => expect(result.current.error).toContain('Engine unavailable'))
  act(() => result.current.retry())
  await waitFor(() => expect(result.current.db).not.toBeNull())
  expect(result.current.error).toBeNull()
  expect(result.current.loading).toBe(false)
})
