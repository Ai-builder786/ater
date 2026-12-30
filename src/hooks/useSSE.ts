import { useEffect, useRef, useCallback } from 'react'
import { api } from '../api'

// Hook that subscribes to role-scoped SSE events with an automatic
// 5-second polling fallback if the EventSource disconnects.
// `onEvent` receives parsed SSE messages. `poll` is an optional function that
// fetches the latest snapshot when the SSE stream is down.
export function useSSE({
  onEvent,
  poll,
  enabled = true
}: {
  onEvent: (data: any) => void
  poll?: () => void | Promise<void>
  enabled?: boolean
}) {
  const esRef = useRef<EventSource | null>(null)
  const pollTimer = useRef<number | null>(null)
  const onEventRef = useRef(onEvent)
  onEventRef.current = onEvent

  const startPolling = useCallback(() => {
    if (!poll) return
    pollTimer.current = window.setInterval(() => {
      void poll()
    }, 5000)
  }, [poll])

  const stopPolling = useCallback(() => {
    if (pollTimer.current !== null) {
      window.clearInterval(pollTimer.current)
      pollTimer.current = null
    }
  }, [])

  useEffect(() => {
    if (!enabled) {
      stopPolling()
      if (esRef.current) {
        esRef.current.close()
        esRef.current = null
      }
      return
    }

    let es: EventSource
    try {
      es = new EventSource('/api/stream', { withCredentials: true })
    } catch {
      // EventSource not supported (rare); fall straight to polling
      startPolling()
      return
    }
    esRef.current = es

    es.onopen = () => {
      // Stream connected: stop polling fallback
      stopPolling()
    }

    es.onmessage = (evt) => {
      try {
        const data = JSON.parse(evt.data)
        onEventRef.current(data)
      } catch {
        // ignore unparseable messages
      }
    }

    es.onerror = () => {
      // Stream disconnected or failed: start polling fallback
      es.close()
      esRef.current = null
      startPolling()
    }

    return () => {
      es.close()
      esRef.current = null
      stopPolling()
    }
  }, [enabled, startPolling, stopPolling])

  return { stopPolling, startPolling }
}
