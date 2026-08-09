import { NavLink } from 'react-router-dom'

const NAV = [
  { to: '/', label: 'Home' },
  { to: '/network', label: 'Network Explorer' },
  { to: '/board-interlocks', label: 'Board Interlocks' },
  { to: '/financial-flows', label: 'Financial Flows' },
  { to: '/groups', label: 'Group Lens' },
  { to: '/centrality', label: 'Centrality' },
  { to: '/communities', label: 'Communities' },
  { to: '/path-finder', label: 'Path Finder' },
]

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-slate-900 text-white shadow-md">
        <div className="max-w-screen-xl mx-auto px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-2">
          <NavLink to="/" className="text-lg font-bold text-indigo-400 hover:text-indigo-300 shrink-0">
            India Corporate Graph
          </NavLink>
          <nav className="flex flex-wrap gap-x-1 gap-y-1 sm:ml-6">
            {NAV.slice(1).map(({ to, label }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) =>
                  `px-2 py-1 rounded text-xs font-medium transition-colors ${
                    isActive
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-300 hover:bg-slate-700 hover:text-white'
                  }`
                }
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="sm:ml-auto flex gap-2 text-xs text-slate-400">
            <a
              href="https://ganesh47.github.io/india-dcf-explorer/"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-indigo-300 transition-colors"
            >
              DCF Explorer ↗
            </a>
            <a
              href="https://ganesh47.github.io/blog/discounted-cash-flows-the-math-part-1/"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-indigo-300 transition-colors"
            >
              Blog ↗
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-screen-xl mx-auto w-full px-4 py-6">
        {children}
      </main>

      <footer className="bg-slate-900 text-slate-400 text-xs py-3 text-center px-4 leading-relaxed">
        NIFTY 100 universe · Real data: financials, employee counts, and promoter/insider
        holding % from{' '}
        <a href="https://finance.yahoo.com/" target="_blank" rel="noopener noreferrer" className="hover:text-indigo-300 underline">
          Yahoo Finance
        </a>
        ; bank advances/NPA figures from each bank's own FY2025 results; company logos from
        each company's own site; subsidiary structure and disclosed audit firm assignments
        from public filings. The directors database pins the official 9 Aug 2026 NIFTY 100
        universe and publishes only evidence-backed appointments. All 100 boards have reviewed
        rosters; 60 older sources remain explicitly labeled fallback rather than current (see{' '}
        <a href="https://github.com/ganesh47/india-corporate-graph" target="_blank" rel="noopener noreferrer" className="hover:text-indigo-300 underline">
          GitHub
        </a>
        {' '}for the reviewed source manifest) — no inferred appointments. ·{' '}
        <a
          href="https://ganesh47.github.io/blog/"
          target="_blank"
          rel="noopener noreferrer"
          className="hover:text-indigo-300"
        >
          Indian Corporate Networks series
        </a>
      </footer>
    </div>
  )
}
