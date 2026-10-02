import { LOGO_TICKERS } from '../generated/logoManifest'

export const PALETTE = [
  '#6366f1', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6',
  '#0ea5e9', '#f97316', '#14b8a6', '#ec4899', '#84cc16',
  '#a78bfa', '#34d399', '#fbbf24', '#f87171', '#60a5fa',
]

export function logoUrl(nodeId: string): string | null {
  const ticker = nodeId.replace(/\.NS$/, '')
  if (!LOGO_TICKERS.has(ticker)) return null
  return `${import.meta.env.BASE_URL}logos/${ticker}.png`
}
