import { lazy, Suspense } from 'react'
import { HashRouter, Routes, Route, useLocation } from 'react-router-dom'
import { Layout } from './components/Layout'
import { ViewErrorBoundary } from './components/ViewErrorBoundary'
import { Home } from './pages/Home'
const NetworkExplorer = lazy(() => import('./pages/NetworkExplorer').then(module => ({ default: module.NetworkExplorer })))
const BoardInterlocks = lazy(() => import('./pages/BoardInterlocks').then(module => ({ default: module.BoardInterlocks })))
const FinancialFlows = lazy(() => import('./pages/FinancialFlows').then(module => ({ default: module.FinancialFlows })))
const GroupLens = lazy(() => import('./pages/GroupLens').then(module => ({ default: module.GroupLens })))
const CentralityRankings = lazy(() => import('./pages/CentralityRankings').then(module => ({ default: module.CentralityRankings })))
const CommunityReport = lazy(() => import('./pages/CommunityReport').then(module => ({ default: module.CommunityReport })))
const PathFinder = lazy(() => import('./pages/PathFinder').then(module => ({ default: module.PathFinder })))

function RoutedViews() {
  const { pathname } = useLocation()
  return (
    <ViewErrorBoundary key={pathname}>
      <Suspense fallback={<p role="status" className="py-8 text-center text-sm text-slate-500">Loading view…</p>}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/network" element={<NetworkExplorer />} />
          <Route path="/board-interlocks" element={<BoardInterlocks />} />
          <Route path="/financial-flows" element={<FinancialFlows />} />
          <Route path="/groups" element={<GroupLens />} />
          <Route path="/centrality" element={<CentralityRankings />} />
          <Route path="/communities" element={<CommunityReport />} />
          <Route path="/path-finder" element={<PathFinder />} />
        </Routes>
      </Suspense>
    </ViewErrorBoundary>
  )
}

export default function App() {
  return (
    <HashRouter>
      <Layout>
        <RoutedViews />
      </Layout>
    </HashRouter>
  )
}
