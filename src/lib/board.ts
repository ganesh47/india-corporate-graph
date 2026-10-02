export function displayRole(designation: string, labels: string[] = []): string {
  return designation.trim() || labels.filter(Boolean).join(' · ') || 'Director'
}

export function displayDate(value?: string | null, reason?: string | null): string {
  if (!value) return reason?.startsWith('not_disclosed') ? 'Not disclosed in the reviewed source' : '—'
  const parsed = new Date(value)
  return Number.isNaN(parsed.valueOf()) ? 'Date unavailable' : parsed.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

export function cessationLabel(status: string, date?: string | null): string | null {
  if (status.toLowerCase() !== 'former') return null
  return date ? displayDate(date) : 'Date not disclosed'
}
