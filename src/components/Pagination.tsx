export function Pagination({ page, count, pageSize, onChange, label = 'results' }: {
  page: number; count: number; pageSize: number; onChange: (page: number) => void; label?: string
}) {
  const pages = Math.max(1, Math.ceil(count / pageSize))
  const safePage = Math.min(page, pages - 1)
  return <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-3 py-2 text-xs text-slate-500" aria-label={`${label} pagination`}>
    <span>{count ? `${safePage * pageSize + 1}–${Math.min((safePage + 1) * pageSize, count)} of ${count}` : '0'} {label}</span>
    {pages > 1 && <div className="flex items-center gap-2"><button type="button" disabled={safePage === 0} onClick={() => onChange(safePage - 1)} className="rounded border px-2 py-1 disabled:opacity-40">Previous</button><span>Page {safePage + 1} of {pages}</span><button type="button" disabled={safePage >= pages - 1} onClick={() => onChange(safePage + 1)} className="rounded border px-2 py-1 disabled:opacity-40">Next</button></div>}
  </div>
}
