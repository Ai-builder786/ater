// Shared API client for ATERS portals.
// All requests are same-origin (Vite dev proxies /api to :3000; production
// serves API + frontend from the same origin). Cookies (session + CSRF) are
// sent with credentials. State-changing requests echo the CSRF token from the
// double-submit cookie in the X-CSRF-Token header.

function cookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined
  const match = document.cookie.match(
    new RegExp('(?:^|; )' + encodeURIComponent(name) + '=([^;]*)')
  )
  return match ? decodeURIComponent(match[1]) : undefined
}

export async function api<T = any>(
  url: string,
  init: RequestInit = {}
): Promise<T> {
  const isStateChanging =
    init.method && !['GET', 'HEAD'].includes(init.method.toUpperCase())
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(init.headers as Record<string, string> || {})
  }
  if (!(init.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json'
  }
  if (isStateChanging) {
    const csrf = cookie('aters_csrf') || cookie('__Host-aters_csrf')
    if (csrf) headers['X-CSRF-Token'] = csrf
  }
  const res = await fetch(url, {
    ...init,
    credentials: 'same-origin',
    headers
  })
  let data: any = {}
  try {
    data = await res.json()
  } catch {
    // ignore non-JSON bodies
  }
  if (!res.ok) {
    const err: any = new Error(data.error || `Request failed (${res.status})`)
    err.status = res.status
    err.data = data
    throw err
  }
  return data as T
}

export { cookie }
