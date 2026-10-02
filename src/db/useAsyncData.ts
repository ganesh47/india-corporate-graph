import { useCallback, useEffect, useState } from 'react'

/** Owns a complete page/query result; obsolete requests never replace newer data. */
export function useAsyncData<T>(ready: boolean, load: () => Promise<T>, initial: T) {
  const [data, setData] = useState<T>(initial)
  const [loading, setLoading] = useState(ready)
  const [error, setError] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const retry = useCallback(() => setRevision(value => value + 1), [])
  useEffect(() => {
    let cancelled = false
    if (!ready) { setLoading(false); setError(null); return }
    setLoading(true); setError(null)
    load().then(value => { if (!cancelled) setData(value) }).catch(reason => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason))
    }).finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [ready, load, revision])
  return { data, loading, error, retry }
}
