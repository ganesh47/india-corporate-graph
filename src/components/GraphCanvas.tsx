import { useEffect, useMemo, useRef, useState } from 'react'
import ForceGraph3D, { type ForceGraphMethods } from 'react-force-graph-3d'
import * as THREE from 'three'
import { escapeHtml } from '../lib/graph'
import type { GraphNode, GraphEdge, DisplayMetric } from '../types'
import { logoUrl, PALETTE } from '../lib/logos'

type ColorBy = 'sector' | 'community' | 'node_type' | 'group' | 'auditor'

export type SizeBy =
  | 'market_cap' | 'employees' | 'revenue' | 'book_value' | 'debt'
  | 'pagerank' | 'betweenness' | 'degree' | 'clustering'

export const SIZE_BY_OPTIONS: { value: SizeBy; label: string }[] = [
  { value: 'market_cap', label: 'Market Cap' },
  { value: 'employees', label: 'Employees' },
  { value: 'revenue', label: 'Revenue' },
  { value: 'book_value', label: 'Book Value' },
  { value: 'debt', label: 'Total Debt' },
  { value: 'pagerank', label: 'PageRank' },
  { value: 'betweenness', label: 'Betweenness' },
  { value: 'degree', label: 'Degree' },
  { value: 'clustering', label: 'Clustering' },
]

const FINANCIAL_SIZE_BYS = new Set<SizeBy>(['market_cap', 'employees', 'revenue', 'book_value', 'debt'])

interface GraphCanvasProps {
  nodes: GraphNode[]
  edges: GraphEdge[]
  metrics: Record<string, DisplayMetric>
  colorBy?: ColorBy
  sizeBy?: SizeBy
  onNodeClick?: (nodeId: string) => void
  selectedNodeId?: string | null
  height?: number
}

interface FGNode extends GraphNode {
  id: string
  x?: number
  y?: number
  z?: number
}

interface FGLink {
  source: string
  target: string
  edge_type: GraphEdge['edge_type']
  weight: number
  year: number
}

const EDGE_COLORS: Record<string, string> = {
  board_member: '#818cf8',
  subsidiary: '#fbbf24',
  promoter_holding: '#c4b5fd',
  same_auditor: '#2dd4bf',
}

function getColorByKey(node: GraphNode, colorBy: ColorBy): string {
  if (colorBy === 'sector') return node.sector || 'Other'
  if (colorBy === 'community') return String((node as unknown as Record<string, unknown>).community_id ?? 'unknown')
  if (colorBy === 'group') return node.group_name || 'Other'
  if (colorBy === 'auditor') {
    if (node.node_type === 'audit_firm') return node.name
    return (node as unknown as Record<string, unknown>).auditor as string || 'Unknown'
  }
  return node.node_type || 'Other'
}

function buildCategories(nodes: GraphNode[], colorBy: ColorBy): { name: string }[] {
  const keys = new Set<string>()
  for (const n of nodes) keys.add(getColorByKey(n, colorBy))
  return Array.from(keys).sort().map(name => ({ name }))
}

function rawMeasure(n: GraphNode, metric: DisplayMetric | undefined, sizeBy: SizeBy): number {
  switch (sizeBy) {
    case 'market_cap': return n.market_cap_cr || 0
    case 'employees': return n.employees || 0
    case 'revenue': return n.revenue_cr || 0
    case 'book_value': return n.book_value_cr || 0
    case 'debt': return n.total_debt_cr || 0
    case 'pagerank': return metric?.pagerank || 0
    case 'betweenness': return metric?.betweenness_centrality || 0
    case 'degree': return metric?.degree || 0
    case 'clustering': return metric?.clustering_coefficient || 0
  }
}

// Nodes without a real value for the chosen measure (e.g. a director sized
// by market cap) stay small and readable instead of collapsing to zero.
function computeNodeVal(n: GraphNode, metric: DisplayMetric | undefined, sizeBy: SizeBy, maxValue: number): number {
  const isSmallEntity = n.node_type === 'director' || n.node_type === 'promoter_group' || n.node_type === 'audit_firm'
  if (isSmallEntity && FINANCIAL_SIZE_BYS.has(sizeBy)) return 1.2
  const raw = rawMeasure(n, metric, sizeBy)
  const frac = maxValue > 0 ? raw / maxValue : 0
  return Math.max(2, Math.sqrt(frac) * 26)
}

function buildLogoSprite(texture: THREE.Texture, val: number): THREE.Sprite {
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false })
  const sprite = new THREE.Sprite(material)
  const size = Math.max(7, Math.cbrt(val) * 8)
  sprite.scale.set(size, size, 1)
  return sprite
}

function buildHalo(val: number): THREE.Mesh {
  const geometry = new THREE.SphereGeometry(Math.cbrt(val) * 6, 16, 16)
  const material = new THREE.MeshBasicMaterial({ color: '#facc15', transparent: true, opacity: 0.25, wireframe: true })
  return new THREE.Mesh(geometry, material)
}

function nodeTooltip(node: GraphNode, metric?: DisplayMetric): string {
  const lines = [
    `<div style="font-weight:600">${escapeHtml(node.name)}</div>`,
    `Type: ${node.node_type}`,
    node.sector ? `Sector: ${escapeHtml(node.sector)}` : '',
    node.group_name ? `Group: ${escapeHtml(node.group_name)}` : '',
    (node.market_cap_cr ?? 0) > 0 ? `Market Cap: ₹${node.market_cap_cr!.toLocaleString('en-IN')} cr` : '',
    node.employees ? `Employees: ${node.employees.toLocaleString('en-IN')}` : '',
    node.revenue_cr ? `Revenue: ₹${node.revenue_cr.toLocaleString('en-IN')} cr` : '',
    node.book_value_cr ? `Book Value: ₹${node.book_value_cr.toLocaleString('en-IN')} cr` : '',
    node.total_debt_cr ? `Total Debt: ₹${node.total_debt_cr.toLocaleString('en-IN')} cr` : '',
    metric ? `${metric.scope === 'board' ? 'Full board snapshot' : 'Full combined graph'} degree: ${metric.degree}` : '',
    metric?.pagerank != null ? `PageRank: ${metric.pagerank.toFixed(4)}` : '',
    metric ? `Betweenness: ${metric.betweenness_centrality.toFixed(4)}` : '',
  ].filter(Boolean)
  return `<div style="font-size:11px;line-height:1.5">${lines.join('<br/>')}</div>`
}

function useContainerWidth(ref: React.RefObject<HTMLDivElement | null>) {
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    setWidth(el.clientWidth)
    const ro = new ResizeObserver(entries => {
      const w = entries[0]?.contentRect.width
      if (w) setWidth(w)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return width
}

export function GraphCanvas({
  nodes,
  edges,
  metrics,
  colorBy = 'group',
  sizeBy = 'market_cap',
  onNodeClick,
  selectedNodeId,
  height = 600,
}: GraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const fgRef = useRef<ForceGraphMethods<FGNode, FGLink> | undefined>(undefined)
  const loaderRef = useRef(new THREE.TextureLoader())
  const width = useContainerWidth(containerRef)
  const [logoTextures, setLogoTextures] = useState<Map<string, THREE.Texture>>(new Map())
  const requestedLogoUrls = useRef<Set<string>>(new Set())

  const coloredNodes = useMemo(() => {
    if (colorBy !== 'auditor') return nodes
    const nodeMap = new Map(nodes.map(node => [node.node_id, node]))
    const names = new Map<string, Set<string>>()
    for (const edge of edges) if (edge.edge_type === 'same_auditor') {
      const source = nodeMap.get(edge.source_id), target = nodeMap.get(edge.target_id)
      const firm = source?.node_type === 'audit_firm' ? source : target?.node_type === 'audit_firm' ? target : undefined
      const companyId = firm?.node_id === edge.source_id ? edge.target_id : edge.source_id
      if (firm) { const set = names.get(companyId) ?? new Set<string>(); set.add(firm.name); names.set(companyId, set) }
    }
    return nodes.map(node => ({ ...node, auditor: [...(names.get(node.node_id) ?? [])].sort().join(', ') || 'No verified auditor' }))
  }, [nodes, edges, colorBy])
  const categories = useMemo(() => buildCategories(coloredNodes, colorBy), [coloredNodes, colorBy])
  const colorMap = useMemo(
    () => new Map(categories.map((c, i) => [c.name, PALETTE[i % PALETTE.length]])),
    [categories],
  )

  const graphData = useMemo<{ nodes: FGNode[]; links: FGLink[] }>(() => ({
    nodes: coloredNodes.map(n => ({ ...n, id: n.node_id })),
    links: edges.map(e => ({
      source: e.source_id,
      target: e.target_id,
      edge_type: e.edge_type,
      weight: e.weight,
      year: e.year,
    })),
  }), [coloredNodes, edges])

  const maxSizeValue = useMemo(() => {
    let max = 0
    for (const n of nodes) {
      const v = rawMeasure(n, metrics[n.node_id], sizeBy)
      if (v > max) max = v
    }
    return max
  }, [nodes, metrics, sizeBy])

  const texturesRef = useRef(new Map<string, THREE.Texture>())
  const disposed = useRef(false)
  useEffect(() => {
    disposed.current = false
    return () => { disposed.current = true; for (const texture of texturesRef.current.values()) texture.dispose(); texturesRef.current.clear() }
  }, [])
  useEffect(() => {
    for (const node of nodes) {
      const url = logoUrl(node.node_id)
      if (!url || requestedLogoUrls.current.has(url)) continue
      requestedLogoUrls.current.add(url)
      loaderRef.current.load(url, texture => {
        if (disposed.current) { texture.dispose(); return }
        texturesRef.current.set(url, texture)
        setLogoTextures(previous => new Map(previous).set(url, texture))
      }, undefined, () => requestedLogoUrls.current.delete(url))
    }
  }, [nodes])

  // Gentle auto-rotate that pauses while the user is orbiting/zooming.
  useEffect(() => {
    const fg = fgRef.current
    if (!fg) return
    const controls = fg.controls() as {
      autoRotate: boolean
      autoRotateSpeed: number
      addEventListener: (type: string, cb: () => void) => void
      removeEventListener: (type: string, cb: () => void) => void
    }
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    controls.autoRotate = !reduceMotion
    controls.autoRotateSpeed = 0.35
    let resumeTimer: ReturnType<typeof setTimeout>
    const pause = () => {
      controls.autoRotate = false
      clearTimeout(resumeTimer)
      resumeTimer = setTimeout(() => { controls.autoRotate = !reduceMotion }, 4000)
    }
    controls.addEventListener('start', pause)
    return () => {
      controls.removeEventListener('start', pause)
      clearTimeout(resumeTimer)
    }
  }, [width, nodes.length])

  useEffect(() => {
    const fg = fgRef.current
    if (!fg) return
    fg.cameraPosition({ z: nodes.length > 60 ? 460 : 280 })
  }, [nodes.length])

  // Fly the camera toward the selected node.
  useEffect(() => {
    const fg = fgRef.current
    if (!fg || !selectedNodeId) return
    const node = graphData.nodes.find(n => n.id === selectedNodeId)
    if (node && node.x != null && node.y != null && node.z != null) {
      const dist = Math.hypot(node.x, node.y, node.z) || 1
      const distRatio = 1 + 120 / dist
      fg.cameraPosition(
        { x: node.x * distRatio, y: node.y * distRatio, z: node.z * distRatio },
        { x: node.x, y: node.y, z: node.z },
        1200,
      )
    }
  }, [selectedNodeId, graphData.nodes])

  return (
    <div ref={containerRef} className="relative" style={{ height, width: '100%' }}>
      {!nodes.length && <div role="status" className="flex h-full items-center justify-center bg-slate-50 px-6 text-center text-sm text-slate-500">No verified connections to display.</div>}
      {width > 0 && nodes.length > 0 && (
        <ForceGraph3D<FGNode, FGLink>
          ref={fgRef}
          graphData={graphData}
          width={width}
          height={height}
          backgroundColor="#05070f"
          showNavInfo={false}
          nodeLabel={n => nodeTooltip(n, metrics[n.id])}
          nodeColor={n => n.id === selectedNodeId ? '#facc15' : (colorMap.get(getColorByKey(n, colorBy)) ?? '#94a3b8')}
          nodeVal={n => computeNodeVal(n, metrics[n.id], sizeBy, maxSizeValue)}
          nodeOpacity={0.95}
          nodeResolution={10}
          nodeThreeObjectExtend={n => {
            const url = logoUrl(n.node_id)
            return !(url && logoTextures.has(url))
          }}
          nodeThreeObject={n => {
            const url = logoUrl(n.node_id)
            const texture = url ? logoTextures.get(url) : undefined
            const isSelected = n.id === selectedNodeId
            const val = computeNodeVal(n, metrics[n.id], sizeBy, maxSizeValue)
            if (texture) {
              const group = new THREE.Group()
              group.add(buildLogoSprite(texture, val))
              if (isSelected) group.add(buildHalo(val))
              return group
            }
            if (isSelected) return buildHalo(val)
            return null as unknown as THREE.Object3D
          }}
          linkColor={l => EDGE_COLORS[l.edge_type] ?? '#64748b'}
          linkOpacity={0.35}
          linkWidth={1}
          linkDirectionalParticles={1}
          linkDirectionalParticleWidth={1.6}
          linkDirectionalParticleSpeed={0.006}
          linkDirectionalParticleColor={l => EDGE_COLORS[l.edge_type] ?? '#94a3b8'}
          enableNodeDrag={false}
          onNodeClick={n => onNodeClick?.(n.id)}
        />
      )}

      {nodes.length > 0 && <div className="absolute top-3 right-3 bg-slate-900/70 backdrop-blur rounded-lg px-3 py-2 max-h-[calc(100%-24px)] overflow-y-auto">
        {categories.map((c, i) => (
          <div key={c.name} className="flex items-center gap-1.5 text-[10px] text-slate-200 py-0.5">
            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: PALETTE[i % PALETTE.length] }} />
            <span className="truncate max-w-32">{c.name}</span>
          </div>
        ))}
      </div>}

      <button
        type="button" disabled={!nodes.length}
        onClick={() => fgRef.current?.zoomToFit(800, 60)}
        className="absolute bottom-3 left-3 bg-slate-900/70 backdrop-blur text-slate-200 text-[11px] px-2.5 py-1.5 rounded-lg hover:bg-slate-800/80 transition-colors"
      >
        Reset view
      </button>
    </div>
  )
}
