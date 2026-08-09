export function BoardInterlocks() {
  return (
    <div className="space-y-4 max-w-2xl">
      <h1 className="text-xl font-bold text-slate-800">Board Interlocks</h1>
      <div className="bg-amber-50 border border-amber-200 rounded-lg p-5 text-sm text-amber-900 space-y-3">
        <p className="font-semibold">Temporarily removed pending real data.</p>
        <p>
          This page previously showed director-to-board relationships, but that data was
          randomly generated rather than sourced from real filings — director names were real
          people, but which boards each one sat on was assigned by a random number generator,
          which misrepresents actual board composition.
        </p>
        <p>
          Real board membership data exists via MCA (Ministry of Corporate Affairs) and BSE
          Corporate Governance filings, but both are unreachable from this app's build
          environment (MCA blocks automated requests; NSE/BSE filing portals require a
          residential IP). This page will return once that data is fetched locally and
          integrated — see <code className="bg-amber-100 px-1 rounded">data-pipeline/fetch_mca_directors.py</code> and{' '}
          <code className="bg-amber-100 px-1 rounded">data-pipeline/fetch_sebi_shp.py</code>.
        </p>
      </div>
    </div>
  )
}
