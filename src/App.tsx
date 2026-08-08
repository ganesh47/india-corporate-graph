import { HashRouter, Routes, Route } from 'react-router-dom'
import { Layout } from './components/Layout'
import { Home } from './pages/Home'
import { NetworkExplorer } from './pages/NetworkExplorer'
import { BoardInterlocks } from './pages/BoardInterlocks'
import { FinancialFlows } from './pages/FinancialFlows'
import { GroupLens } from './pages/GroupLens'
import { CentralityRankings } from './pages/CentralityRankings'
import { CommunityReport } from './pages/CommunityReport'
import { PathFinder } from './pages/PathFinder'

export default function App() {
  return (
    <HashRouter>
      <Layout>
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
      </Layout>
    </HashRouter>
  )
}
