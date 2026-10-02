import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useAsyncData } from './useAsyncData'
import { DataStatus } from '../components/DataStatus'

const deferred = <T,>() => { let resolve!: (value: T) => void; let reject!: (reason: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }

describe('async data lifecycle', () => {
  it('ignores stale results when the selected query changes', async () => {
    const first = deferred<string>(), second = deferred<string>()
    const one = () => first.promise, two = () => second.promise
    const { result, rerender } = renderHook(({ load }) => useAsyncData(true, load, ''), { initialProps: { load: one } })
    rerender({ load: two })
    await act(async () => second.resolve('new community'))
    expect(result.current.data).toBe('new community')
    await act(async () => first.resolve('old community'))
    expect(result.current.data).toBe('new community')
    expect(result.current.loading).toBe(false)
  })
  it('shows an explicit failure and retries successfully', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('Dataset unavailable')).mockResolvedValueOnce('ready')
    function View() { const resource = useAsyncData(true, load, ''); return <><DataStatus loading={resource.loading} error={resource.error} retry={resource.retry} label="test data" /><span>{resource.data}</span></> }
    render(<View />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Dataset unavailable')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(await screen.findByText('ready')).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(2)
  })
})
