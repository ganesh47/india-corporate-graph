import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Layout } from './Layout'
import { ViewErrorBoundary } from './ViewErrorBoundary'

const expectedFailure = 'Failed to fetch dynamically imported module: old-chunk.js'
const suppressExpectedWindowError = (event: ErrorEvent) => {
  if (event.error instanceof Error && event.error.message === expectedFailure) event.preventDefault()
}
beforeEach(() => window.addEventListener('error', suppressExpectedWindowError))
afterEach(() => {
  window.removeEventListener('error', suppressExpectedWindowError)
  vi.restoreAllMocks()
})

function FailedView(): never {
  throw new Error(expectedFailure)
}

it('keeps navigation visible and offers an explicit reload after a view fails', () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const reload = vi.fn()
  render(<MemoryRouter><Layout><ViewErrorBoundary onReload={reload}><FailedView /></ViewErrorBoundary></Layout></MemoryRouter>)
  expect(screen.getByRole('alert')).toHaveTextContent('Could not load this view')
  expect(screen.getByRole('navigation')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Network Explorer' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Reload app' }))
  expect(reload).toHaveBeenCalledOnce()
})

it('can recover when navigation mounts a different view boundary', () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const { rerender } = render(<ViewErrorBoundary key="old"><FailedView /></ViewErrorBoundary>)
  expect(screen.getByRole('alert')).toBeInTheDocument()
  rerender(<ViewErrorBoundary key="new"><p>Available view</p></ViewErrorBoundary>)
  expect(screen.getByText('Available view')).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})
