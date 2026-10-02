export function DataStatus({ loading, error, retry, label = 'data' }: {
  loading: boolean; error?: string | null; retry?: () => void; label?: string
}) {
  if (error) return <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
    <p>Could not load {label}. {error}</p>
    {retry && <button type="button" onClick={retry} className="mt-2 rounded border border-rose-300 px-3 py-1 font-medium hover:bg-rose-100">Retry</button>}
  </div>
  if (loading) return <p role="status" className="py-6 text-center text-sm text-slate-500">Loading {label}…</p>
  return null
}
