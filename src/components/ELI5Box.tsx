interface ELI5BoxProps {
  title?: string
  children: React.ReactNode
}

export function ELI5Box({ title = 'In plain English', children }: ELI5BoxProps) {
  return (
    <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 my-4">
      <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">{title}</p>
      <div className="text-sm text-slate-700 space-y-2">{children}</div>
    </div>
  )
}
