// SPDX-License-Identifier: AGPL-3.0-or-later
// The anonymous PDF count (ADR 0049). When a PDF leaves the review (downloaded or shared), the app
// page tells the service worker with one fixed message. The page itself still cannot connect
// anywhere (`connect-src 'none'`). The service worker sends one POST with an empty body to
// COUNT_ENDPOINT: no cookie, no referrer, no ID, nothing from the document. Pure helpers, tested in Node.

import { LANGUAGE_SEGMENTS, languagePage, route, type KnownFiles } from './precache.ts'

/** Where the service worker sends the count (worker/index.ts), relative to the app's folder. */
export const COUNT_ENDPOINT = 'count'

/**
 * The one message the app page sends. The same value as PDF_SAVED in src/stats/count.ts (a unit test
 * checks it); not imported, so the app's code shares no module with the service worker.
 */
export const PDF_SAVED = 'pdf-saved'

/**
 * At most one count per window in this time. A page can then signal at most one event a minute, so
 * the count can never carry data in its timing, even from code that should not be in the page.
 */
export const COUNT_INTERVAL_MS = 60_000

/** Whether a window shows the app itself (index.html or a language page): the only sender allowed. */
export function isAppPage (url: string, scope: string, known: KnownFiles): boolean {
  if (url === '') return false
  const to = route('GET', url, 'navigate', scope, known)
  if (to.kind === 'index') return true
  if (to.kind !== 'page') return false
  const file = to.url.slice(scope.length)
  return (LANGUAGE_SEGMENTS as readonly string[]).some((s) => languagePage(s) === file)
}

/**
 * Lets one count per window through every COUNT_INTERVAL_MS; forgets windows older than that.
 * It lives in the worker's memory, which a restart would empty. So each count keeps the worker
 * alive for the whole interval (countTask()): the gate cannot be reset by a restart within it.
 */
export class CountGate {
  readonly #last = new Map<string, number>()

  allow (clientId: string, now: number): boolean {
    for (const [id, at] of this.#last) if (now - at >= COUNT_INTERVAL_MS) this.#last.delete(id)
    if (clientId === '' || this.#last.has(clientId)) return false
    this.#last.set(clientId, now)
    return true
  }
}

/** The one request: a POST with no body, no cookie, no referrer, no cache, no redirect. */
export const countRequest = (scope: string): [string, RequestInit] => [`${scope}${COUNT_ENDPOINT}`, {
  method: 'POST',
  credentials: 'omit',
  cache: 'no-store',
  referrerPolicy: 'no-referrer',
  redirect: 'error',
  keepalive: true,
}]

/**
 * The work of one count, for the message event's waitUntil(): the request, and the whole
 * COUNT_INTERVAL_MS. It settles only after both, so the browser keeps the worker, and the gate's
 * memory, alive until the window may count again. Browsers allow a message event at least five
 * minutes. A failed request is not retried and does not end the wait.
 */
export async function countTask (send: () => Promise<unknown>, wait: (ms: number) => Promise<void> = async (ms) => { await new Promise((resolve) => setTimeout(resolve, ms)) }): Promise<void> {
  await Promise.all([send().catch(() => undefined), wait(COUNT_INTERVAL_MS)])
}
