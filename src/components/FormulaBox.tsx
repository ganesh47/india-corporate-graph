interface FormulaBoxProps {
  formula: string
  caption?: string
}

export function FormulaBox({ formula, caption }: FormulaBoxProps) {
  return (
    <div className="bg-slate-900 rounded-lg p-4 my-4 font-mono">
      <p className="text-emerald-400 text-sm whitespace-pre-wrap">{formula}</p>
      {caption && <p className="text-slate-400 text-xs mt-2">{caption}</p>}
    </div>
  )
}
