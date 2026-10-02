import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import * as duckdb from '@duckdb/duckdb-wasm'
import mvpModule from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url'
import mvpWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url'
import ehModule from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url'
import ehWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url'

interface DuckDBContextValue {
  db: duckdb.AsyncDuckDB | null
  loading: boolean
  error: string | null
  retry: () => void
  registerParquet: (name: string) => Promise<void>
}

const DuckDBContext = createContext<DuckDBContextValue | null>(null)
const LOCAL_BUNDLES: duckdb.DuckDBBundles = {
  mvp: { mainModule: mvpModule, mainWorker: mvpWorker },
  eh: { mainModule: ehModule, mainWorker: ehWorker },
}

export function DuckDBProvider({ children }: { children: React.ReactNode }) {
  const [db, setDb] = useState<duckdb.AsyncDuckDB | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const registrations = useRef(new WeakMap<duckdb.AsyncDuckDB, Map<string, Promise<void>>>())
  const retry = useCallback(() => setRevision(value => value + 1), [])

  useEffect(() => {
    let cancelled = false
    let instance: duckdb.AsyncDuckDB | undefined
    let worker: Worker | undefined
    setDb(null); setLoading(true); setError(null)
    async function init() {
      try {
        const bundle = await duckdb.selectBundle(LOCAL_BUNDLES)
        if (cancelled) return
        worker = new Worker(bundle.mainWorker!)
        instance = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), worker)
        await instance.instantiate(bundle.mainModule)
        if (cancelled) return
        registrations.current.set(instance, new Map())
        setDb(instance); setLoading(false)
      } catch (reason) {
        if (!cancelled) { setError(String(reason)); setLoading(false) }
        if (instance) void instance.terminate().catch(() => worker?.terminate())
        else worker?.terminate()
      }
    }
    void init()
    return () => {
      cancelled = true
      if (instance) void instance.terminate().catch(() => worker?.terminate())
      else worker?.terminate()
    }
  }, [revision])

  const registerParquet = useCallback(async (name: string) => {
    if (!db) throw new Error('The data engine is not ready.')
    let cache = registrations.current.get(db)
    if (!cache) { cache = new Map(); registrations.current.set(db, cache) }
    const existing = cache.get(name)
    if (existing) return existing
    const url = new URL(`${import.meta.env.BASE_URL}data/${name}`, window.location.origin).href
    const promise = db.registerFileURL(name, url, duckdb.DuckDBDataProtocol.HTTP, false).catch(reason => {
      cache!.delete(name)
      throw reason
    })
    cache.set(name, promise)
    return promise
  }, [db])

  return <DuckDBContext.Provider value={{ db, loading, error, retry, registerParquet }}>{children}</DuckDBContext.Provider>
}

export function useDuckDBContext() {
  const ctx = useContext(DuckDBContext)
  if (!ctx) throw new Error('useDuckDBContext must be used inside DuckDBProvider')
  return ctx
}
