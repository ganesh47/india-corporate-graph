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
        NIFTY 100 universe and board cutoff: 9 August 2026. Reviewed board sources distinguish current-period
        filings from fallback evidence. “Current” means current in the cited roster; dated or undated fallback sources do not establish membership at the cutoff. Corporate relationships require primary evidence; unsupported claims are
        withheld. Financial observations retain separate source dates and missing values. Aggregate promoter
        categories are shown separately from named ownership relationships. ·{' '}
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
