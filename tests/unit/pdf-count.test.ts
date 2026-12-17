// SPDX-License-Identifier: AGPL-3.0-or-later
// The anonymous PDF count (ADR 0049): the Worker's checks, the service worker's gate and sender
// check, and the one request it sends.

import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { COUNT_INTERVAL_MS, COUNT_ENDPOINT, CountGate, PDF_SAVED, countRequest, countTask, isAppPage } from '../../src/offline/pdf-count.ts'
import { PDF_SAVED as PAGE_PDF_SAVED, countPdf } from '../../src/stats/count.ts'
import { route } from '../../src/offline/precache.ts'
import { COUNT_LIMIT_KEY, COUNT_PATH, COUNT_POINT, RATE_LIMIT_KEY, handleCount, type AnalyticsDataset, type RateLimit } from '../../src/stats/endpoint.ts'
import worker from '../../worker/index.ts'

const sink = (): { rows: unknown[], env: { COUNTS: AnalyticsDataset } } => {
  const rows: unknown[] = []
  return { rows, env: { COUNTS: { writeDataPoint: (p) => { rows.push(p) } } } }
}
const post = (body: string | null = null, headers: Record<string, string> = { 'Sec-Fetch-Site': 'same-origin' }, method = 'POST'): Request =>
  new Request(`https://dnitapado.es${COUNT_PATH}`, { method, headers, body })

describe('Worker count endpoint', () => {
  it('writes one fixed row for an empty same-origin POST, with no cookie', async () => {
    const { rows, env } = sink()
    const res = await handleCount(post(), env)
    expect(res.status).toBe(204)
    expect(res.headers.get('Set-Cookie')).toBeNull()
    expect(rows).toEqual([COUNT_POINT])
    // One PDF, nothing else: no country, no field, no text from the request.
    expect(COUNT_POINT).toEqual({ indexes: ['pdf'], blobs: ['pdf'], doubles: [1] })
  })
  it('writes the same row whatever the request carries in its headers', async () => {
    const { rows, env } = sink()
    await handleCount(post(null, { 'Sec-Fetch-Site': 'same-origin', 'User-Agent': 'Ana', Cookie: 'id=1' }), env)
    expect(JSON.stringify(rows)).not.toMatch(/Ana|id=1/)
  })
  it.each([
    ['a GET', post(null, { 'Sec-Fetch-Site': 'same-origin' }, 'GET'), 405],
    ['another site', post(null, { 'Sec-Fetch-Site': 'cross-site' }), 403],
    ['no Sec-Fetch-Site', post(null, {}), 403],
    ['a body', post('x', { 'Sec-Fetch-Site': 'same-origin' }), 413],
  ])('refuses %s and stores nothing', async (_name, req, status) => {
    const { rows, env } = sink()
    expect((await handleCount(req, env)).status).toBe(status)
    expect(rows).toEqual([])
  })
  it('refuses a chunked body with no Content-Length', async () => {
    const { rows, env } = sink()
    const body = new ReadableStream({ start (c) { c.enqueue(new TextEncoder().encode('x')); c.close() } })
    const req = new Request(`https://dnitapado.es${COUNT_PATH}`, { method: 'POST', headers: { 'Sec-Fetch-Site': 'same-origin' }, body, duplex: 'half' } as RequestInit)
    expect((await handleCount(req, env)).status).toBe(413)
    expect(rows).toEqual([])
  })
  it('answers 429 above the rate limit, with its own key', async () => {
    const { rows, env } = sink()
    const keys: string[] = []
    let left = 1
    const STATS_LIMIT: RateLimit = { limit: async ({ key }) => { keys.push(key); return await Promise.resolve({ success: left-- > 0 }) } }
    expect((await handleCount(post(), { ...env, STATS_LIMIT })).status).toBe(204)
    expect((await handleCount(post(), { ...env, STATS_LIMIT })).status).toBe(429)
    expect(rows).toHaveLength(1)
    expect(keys).toEqual([COUNT_LIMIT_KEY, COUNT_LIMIT_KEY])
    expect(COUNT_LIMIT_KEY).not.toBe(RATE_LIMIT_KEY)
  })
  it('the Worker runs it for /count, and wrangler.jsonc routes /count to the Worker with its dataset', async () => {
    const { rows, env } = sink()
    expect((await worker.fetch(post(), env)).status).toBe(204)
    expect(rows).toHaveLength(1)
    const config = readFileSync(new URL('../../wrangler.jsonc', import.meta.url), 'utf8')
    expect(config).toMatch(/"run_worker_first": \["\/stats", "\/count"\]/)
    expect(config).toMatch(/\{ "binding": "COUNTS", "dataset": "dnitapado_pdf" \}/)
  })
})

describe('service worker side of the count', () => {
  const scope = 'https://dnitapado.es/'
  const known = { files: new Set([`${scope}index.html`, `${scope}thanks.html`, `${scope}en.html`, `${scope}guia-tie.html`]), onDemand: new Set<string>() }
  it('uses the same message on the page and in the worker', () => {
    expect(PAGE_PDF_SAVED).toBe(PDF_SAVED)
  })
  it('accepts the message only from the app page', () => {
    expect(isAppPage(scope, scope, known)).toBe(true)
    expect(isAppPage(`${scope}index.html`, scope, known)).toBe(true)
    expect(isAppPage(`${scope}en`, scope, known)).toBe(true)
    expect(isAppPage(`${scope}thanks.html`, scope, known)).toBe(false)
    expect(isAppPage(`${scope}guia-tie.html`, scope, known)).toBe(false)
    expect(isAppPage('https://evil.example/', scope, known)).toBe(false)
    expect(isAppPage('', scope, known)).toBe(false)
  })
  it('lets one count per window through each minute', () => {
    const gate = new CountGate()
    expect(gate.allow('a', 0)).toBe(true)
    expect(gate.allow('a', 1000)).toBe(false)
    expect(gate.allow('b', 1000)).toBe(true)
    expect(gate.allow('a', COUNT_INTERVAL_MS - 1)).toBe(false)
    expect(gate.allow('a', COUNT_INTERVAL_MS)).toBe(true)
    expect(gate.allow('', 0)).toBe(false)
  })
  it('keeps the worker alive for the whole interval after a count, even when the request is quick or fails', async () => {
    vi.useFakeTimers()
    try {
      for (const send of [async () => await Promise.resolve('sent'), async () => await Promise.reject(new Error('offline'))]) {
        let done = false
        const task = countTask(send).then(() => { done = true })
        await vi.advanceTimersByTimeAsync(COUNT_INTERVAL_MS - 1)
        // Still running: the browser may not stop the worker, so the gate keeps its memory.
        expect(done).toBe(false)
        await vi.advanceTimersByTimeAsync(1)
        await task
        expect(done).toBe(true)
      }
    } finally {
      vi.useRealTimers()
    }
  })
  it('a worker that keeps its gate refuses the same window until the interval ends', async () => {
    vi.useFakeTimers()
    try {
      const gate = new CountGate()
      let alive = true
      expect(gate.allow('w', Date.now())).toBe(true)
      void countTask(async () => { await Promise.resolve() }).then(() => { alive = false })
      await vi.advanceTimersByTimeAsync(COUNT_INTERVAL_MS / 2)
      expect(alive).toBe(true)
      expect(gate.allow('w', Date.now())).toBe(false)
      await vi.advanceTimersByTimeAsync(COUNT_INTERVAL_MS / 2)
      expect(alive).toBe(false)
      expect(gate.allow('w', Date.now())).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
  it('sends one POST with no body, cookie, referrer, cache or redirect', () => {
    const [url, init] = countRequest(scope)
    expect(url).toBe(`${scope}${COUNT_ENDPOINT}`)
    expect(`/${COUNT_ENDPOINT}`).toBe(COUNT_PATH)
    expect(init).toEqual({ method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error', keepalive: true })
    expect(init.body).toBeUndefined()
  })
  it('a page cannot send the count itself through the worker', () => {
    expect(route('POST', `${scope}${COUNT_ENDPOINT}`, 'cors', scope, known, scope)).toEqual({ kind: 'deny' })
    expect(route('POST', `${scope}${COUNT_ENDPOINT}`, 'cors', scope, known, `${scope}thanks.html`)).toEqual({ kind: 'deny' })
  })
})

describe('page side of the count', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  it('posts one fixed message to the service worker and nothing else', () => {
    const sent: unknown[] = []
    vi.stubGlobal('navigator', { serviceWorker: { controller: { postMessage: (m: unknown) => { sent.push(m) } } } })
    countPdf()
    expect(sent).toEqual([{ type: PDF_SAVED }])
  })
  it('does nothing, and never throws, without a service worker', () => {
    vi.stubGlobal('navigator', {})
    expect(() => { countPdf() }).not.toThrow()
    vi.stubGlobal('navigator', { serviceWorker: { controller: null } })
    expect(() => { countPdf() }).not.toThrow()
    vi.stubGlobal('navigator', { serviceWorker: { controller: { postMessage: () => { throw new Error('gone') } } } })
    expect(() => { countPdf() }).not.toThrow()
  })
})
