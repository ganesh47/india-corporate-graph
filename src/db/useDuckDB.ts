import { useCallback, useState } from 'react'
import { useDuckDBContext } from './DuckDBProvider'

export function useDuckDB() {
  const { db, loading: dbLoading, error: dbError, retry, registerParquet } = useDuckDBContext()
  const [pending, setPending] = useState(0)
  const [queryError, setQueryError] = useState<string | null>(null)

  const query = useCallback(
    async <T = Record<string, unknown>>(
      sql: string,
      parquets: string[] = [],
    ): Promise<T[]> => {
      if (!db) throw new Error('DuckDB not ready')
      setPending(value => value + 1)
      setQueryError(null)
      try {
        await Promise.all(parquets.map(registerParquet))
        const conn = await db.connect()
        try {
          const result = await conn.query(sql)
          return result.toArray().map((row) => row.toJSON()) as T[]
        } finally {
          await conn.close()
        }
      } catch (e) {
        const msg = String(e)
        setQueryError(msg)
        throw new Error(msg)
      } finally {
        setPending(value => value - 1)
      }
    },
    [db, registerParquet],
  )

  return {
    query,
    loading: dbLoading || pending > 0,
    dbLoading,
    dbError,
    retryDB: retry,
    error: dbError ?? queryError,
    ready: !dbLoading && !dbError && db !== null,
  }
}
