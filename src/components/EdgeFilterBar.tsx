import type { FilterState } from '../types'

const EDGE_TYPES = [
  { value: 'board_member', label: 'Board Member', color: 'bg-indigo-400' },
  { value: 'subsidiary', label: 'Subsidiary', color: 'bg-amber-400' },
  { value: 'promoter_holding', label: 'Promoter', color: 'bg-violet-400' },
  { value: 'same_auditor', label: 'Auditor', color: 'bg-teal-400' },
]

const NODE_TYPES = ['company', 'bank', 'external_company', 'director', 'promoter_group', 'audit_firm']

interface EdgeFilterBarProps {
  filters: FilterState
  sectors: string[]
  groups: string[]
  onChange: (f: FilterState) => void
}

function toggleArr(arr: string[], val: string): string[] {
  return arr.includes(val) ? arr.filter(x => x !== val) : [...arr, val]
}

export function EdgeFilterBar({ filters, sectors, groups, onChange }: EdgeFilterBarProps) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-3 mb-4 space-y-3">
      <div className="flex flex-wrap gap-4 items-start">
        {/* Edge types */}
        <div>
          <p className="text-xs font-semibold text-slate-500 mb-1.5">Edge Types</p>
          <div className="flex flex-wrap gap-1.5">
            {EDGE_TYPES.map(({ value, label, color }) => {
              const active = filters.edgeTypes.includes(value)
              return (
                <button
                  key={value}
                  aria-pressed={active}
                  onClick={() => onChange({ ...filters, edgeTypes: toggleArr(filters.edgeTypes, value) })}
                  className={`flex items-center gap-1 text-xs px-2 py-1 rounded-full border transition-colors ${
                    active ? 'border-transparent text-white bg-slate-700' : 'border-slate-200 text-slate-500 bg-slate-50 hover:bg-slate-100'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${color}`} />
                  {label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Year range */}
        <div>
          <p className="text-xs font-semibold text-slate-500 mb-1.5">Relationship year: {filters.yearMin}–{filters.yearMax}</p>
          <div className="flex items-center gap-2">
            <input
              aria-label="Earliest relationship year" type="range" min={2021} max={2026} value={filters.yearMin}
              onChange={e => onChange({ ...filters, yearMin: Math.min(Number(e.target.value), filters.yearMax) })}
              className="w-24 accent-indigo-600"
            />
            <input
              aria-label="Latest relationship year" type="range" min={2021} max={2026} value={filters.yearMax}
              onChange={e => onChange({ ...filters, yearMax: Math.max(Number(e.target.value), filters.yearMin) })}
              className="w-24 accent-indigo-600"
            />
          </div>
        </div>

        {/* Node types */}
        <div>
          <p className="text-xs font-semibold text-slate-500 mb-1.5">Node Types</p>
          <div className="flex flex-wrap gap-1">
            {NODE_TYPES.map(nt => {
              const active = filters.nodeTypes.includes(nt)
              return (
                <button
                  key={nt}
                  aria-pressed={active}
                  onClick={() => onChange({ ...filters, nodeTypes: toggleArr(filters.nodeTypes, nt) })}
                  className={`text-xs px-2 py-0.5 rounded border transition-colors ${
                    active ? 'border-indigo-400 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-400 hover:bg-slate-50'
                  }`}
                >
                  {nt}
                </button>
              )
            })}
          </div>
        </div>

        {/* Group filter */}
        {groups.length > 0 && (
          <div>
            <p className="text-xs font-semibold text-slate-500 mb-1.5">Company group</p>
            <select
              aria-label="Company group" value={filters.groupNames[0] ?? ''}
              onChange={e => onChange({ ...filters, groupNames: e.target.value ? [e.target.value] : [] })}
              className="text-xs border border-slate-200 rounded px-2 py-1 text-slate-600"
            >
              <option value="">All groups</option>
              {groups.map(g => <option key={g} value={g}>{g}</option>)}
            </select>
          </div>
        )}

        {/* Sector filter */}
        {sectors.length > 0 && (
          <div>
            <p className="text-xs font-semibold text-slate-500 mb-1.5">Company sector</p>
            <select
              aria-label="Company sector" value={filters.sectors[0] ?? ''}
              onChange={e => onChange({ ...filters, sectors: e.target.value ? [e.target.value] : [] })}
              className="text-xs border border-slate-200 rounded px-2 py-1 text-slate-600"
            >
              <option value="">All sectors</option>
              {sectors.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
        )}

        <button
          onClick={() => onChange({
            edgeTypes: EDGE_TYPES.map(e => e.value),
            yearMin: 2021, yearMax: 2026,
            sectors: [], groupNames: [],
            nodeTypes: [...NODE_TYPES],
          })}
          className="text-xs text-slate-400 hover:text-slate-600 underline self-end"
        >
          Reset
        </button>
      </div>
    </div>
  )
}
