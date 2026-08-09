export interface GraphNode {
  node_id: string
  node_type: 'company' | 'director' | 'bank' | 'promoter_group' | 'fund' | 'audit_firm'
  name: string
  sector: string
  market_cap_cr: number
  exchange: string
  listing_status: string
  group_name: string
  description: string
  employees?: number
  revenue_cr?: number
  book_value_cr?: number
  total_debt_cr?: number
}

export interface GraphEdge {
  edge_id: string
  source_id: string
  target_id: string
  edge_type: 'board_member' | 'subsidiary' | 'lending' | 'equity_investment' | 'promoter_holding' | 'same_auditor' | 'insider_trade'
  weight: number
  year: number
  metadata_json: string
}

export interface GraphMetric {
  node_id: string
  degree: number
  in_degree: number
  out_degree: number
  betweenness_centrality: number
  pagerank: number
  clustering_coefficient: number
  community_id: number
}

export interface Community {
  community_id: number
  community_name: string
  member_count: number
  total_market_cap_cr: number
  dominant_sector: string
  algorithm: string
}

export interface FilterState {
  edgeTypes: string[]
  yearMin: number
  yearMax: number
  sectors: string[]
  groupNames: string[]
  nodeTypes: string[]
}
