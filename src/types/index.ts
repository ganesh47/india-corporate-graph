export interface GraphNode {
  node_id: string
  node_type: 'company' | 'external_company' | 'director' | 'bank' | 'promoter_group' | 'fund' | 'audit_firm'
  name: string
  sector: string
  market_cap_cr: number | null
  exchange: string
  listing_status: string
  group_name: string
  description: string
  in_nifty100?: boolean
  employees?: number
  revenue_cr?: number
  book_value_cr?: number
  total_debt_cr?: number
  metadata_json?: string
  classification_metadata_json?: string
  din?: string
}

export interface CompanyUniverseRow {
  company_key: string
  cin: string
  nse_symbol: string
  bse_code: string
  isin: string
  legal_name: string
  display_name: string
  aliases_json: string
  node_id: string
  in_nifty100: boolean
  is_external: boolean
  snapshot_date: string
  coverage_status: string
  coverage_note: string
  source_id: string
}

export interface DirectorRecord {
  director_key: string
  din: string
  canonical_name: string
  aliases_json: string
  identity_status: string
  is_provisional: boolean
  snapshot_date: string
}

export interface BoardAppointment {
  appointment_key: string
  company_key: string
  director_key: string
  raw_designation: string
  is_executive: boolean
  is_independent: boolean
  is_promoter: boolean
  is_chairperson: boolean
  appointment_status: string
  appointment_date: string | null
  appointment_date_reason: string | null
  reappointment_date: string | null
  reappointment_date_reason: string | null
  cessation_date: string | null
  cessation_date_reason: string | null
  snapshot_date: string
  source_id: string
  evidence_locator: string
  verification_status: string
}

export interface BoardCommitteeMembership {
  committee_membership_key: string
  company_key: string
  director_key: string
  committee_name: string
  committee_role: string
  appointment_date: string | null
  appointment_date_reason: string | null
  cessation_date: string | null
  cessation_date_reason: string | null
  source_id: string
  evidence_locator: string
  verification_status: string
}

export interface DirectorSource {
  source_id: string
  company_key: string
  canonical_url: string
  reporting_period: string
  retrieved_at: string
  verified_at: string
  source_type: string
  period_end_date: string
  evidence_locator: string
  document_sha256: string
  review_status: string
  is_fallback: boolean
  staleness_reason: string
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

export interface BoardMetric {
  node_id: string
  board_degree: number
  board_betweenness_centrality: number
}

export interface DisplayMetric {
  node_id: string
  scope: 'board' | 'combined'
  degree: number
  betweenness_centrality: number
  pagerank?: number
  clustering_coefficient?: number
  community_id?: number
}

export interface EvidenceSource extends DirectorSource {
  publication_date?: string | null
  observed_as_of?: string | null
  archive_status?: string
  archive_path?: string | null
}

export interface OwnershipSummary {
  ownership_summary_key: string
  company_node_id: string
  category: string
  holding_pct: number
  observed_as_of: string
  source_id: string
  evidence_locator: string
  verification_status: string
}

export interface Community {
  community_id: number
  community_name: string
  member_count: number
  company_count: number
  director_count: number
  connector_count: number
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
