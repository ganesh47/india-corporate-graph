import { Component, type ReactNode } from 'react'

interface Props {
  children: ReactNode
  onReload?: () => void
}

/** Keeps navigation available when a stale deployment chunk or view fails. */
export class ViewErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-5 text-sm text-rose-900">
      <h2 className="font-semibold">Could not load this view</h2>
      <p className="mt-2">The app may have updated since this tab was opened. Reload to try again with the latest version.</p>
      <button type="button" onClick={() => this.props.onReload ? this.props.onReload() : window.location.reload()} className="mt-3 rounded bg-slate-800 px-3 py-2 font-medium text-white hover:bg-slate-700">Reload app</button>
    </div>
  }
}
