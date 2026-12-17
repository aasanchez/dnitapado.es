// SPDX-License-Identifier: AGPL-3.0-or-later
// The stats endpoint of the Cloudflare Worker (worker/index.ts, ADR 0029). Plain code with no
// Worker globals, so unit tests and `vite preview` run the same checks as the host.
// It accepts the opt-in usage stats of the thanks page in their one fixed shape (src/stats/schema.ts),
// writes one row to Workers Analytics Engine and answers 204. It stores no IP address, sets no cookie
// and keeps no log of the request. Anything else gets an error and is not stored.

import { FIELDS, MAX_STATS_LENGTH, STATS_VERSION, movedText, parseStats, type UsageStats } from './schema.ts'

/** The part of the Workers Analytics Engine binding used here. */
export interface AnalyticsDataset {
  writeDataPoint: (point: { indexes?: string[], blobs?: string[], doubles?: number[] }) => void
}

export interface Env {
  /** Workers Analytics Engine dataset (wrangler.jsonc, analytics_engine_datasets). */
  readonly STATS?: AnalyticsDataset
  /** The static files (wrangler.jsonc, assets.binding). */
  readonly ASSETS?: { fetch: (req: Request) => Promise<Response> }
  /** Workers Analytics Engine dataset of the PDF count (wrangler.jsonc, ADR 0049). */
  readonly COUNTS?: AnalyticsDataset
  /** Workers rate-limit binding (wrangler.jsonc, ratelimits). */
  readonly STATS_LIMIT?: RateLimit
}

/** The part of the Workers rate-limit binding used here. */
export interface RateLimit {
  limit: (options: { key: string }) => Promise<{ success: boolean }>
}

/**
 * The one key of the rate limit: every send shares it, so the limit caps the rows a Cloudflare
 * location accepts per minute (wrangler.jsonc). No IP address or other detail of the sender is
 * used, so the limit cannot tell senders apart, and a flood can make real sends fail for a minute.
 */
export const RATE_LIMIT_KEY = 'stats'

export const STATS_PATH = '/stats'

/** The anonymous PDF count (ADR 0049): one POST with an empty body, sent by the service worker. */
export const COUNT_PATH = '/count'
/** The rate-limit key of the count: its own, so counts and opt-in stats do not crowd each other out. */
export const COUNT_LIMIT_KEY = 'count'
/** The one row of a count: one PDF, nothing else. No country, no time other than the dataset's own. */
export const COUNT_POINT = { indexes: ['pdf'], blobs: ['pdf'], doubles: [1] }

/**
 * One row. blobs: text columns, doubles: number columns, in a fixed order that SQL queries rely on
 * (README, "Usage stats"). Append only. blob12 and double20 are the hand-moved boxes (ADR 0047). The country is Cloudflare's own lookup of the request; the
 * IP address it comes from is not written.
 */
export function dataPoint (s: UsageStats, country: string): { indexes: string[], blobs: string[], doubles: number[] } {
  const n = (b: boolean): number => (b ? 1 : 0)
  return {
    indexes: [s.doc],
    blobs: [String(STATS_VERSION), s.doc, s.ai, s.lang, s.app, s.src, s.device, s.os, s.browser, country, s.fields.join(','), movedText(s.moved)],
    doubles: [n(s.back), s.boxes, n(s.mark), n(s.grey), n(s.ocr), s.bv, n(s.pwa), s.fields.length, ...FIELDS.map((f) => n(s.fields.includes(f))), s.moved.length],
  }
}

const reply = (status: number): Response => new Response(null, {
  status,
  headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
})

/** A two-letter country code from Cloudflare, or XX. */
function countryOf (req: Request): string {
  const c = (req as Request & { cf?: { country?: unknown } }).cf?.country
  return typeof c === 'string' && /^[A-Z]{2}$/.test(c) ? c : 'XX'
}

/**
 * The body as text, or undefined once it passes `max` bytes. It reads the stream and stops at the
 * cap, so a body with no Content-Length (chunked) or a false one is never read in full.
 */
export async function readCapped (req: Request, max: number): Promise<string | undefined> {
  if (req.body === null) return ''
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel()
      return undefined
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const c of chunks) { bytes.set(c, at); at += c.byteLength }
  return new TextDecoder().decode(bytes)
}

export async function handleStats (req: Request, env: Env): Promise<Response> {
  if (req.method !== 'POST') return reply(405)
  // Blocks cross-site requests from browsers only: a browser marks a request from another site, and a
  // page elsewhere cannot set this header. A script outside a browser (curl) can send any value, so
  // this is no proof of origin; the rate limit below caps how many such rows are stored.
  if (req.headers.get('Sec-Fetch-Site') !== 'same-origin') return reply(403)
  if (Number(req.headers.get('Content-Length') ?? '0') > MAX_STATS_LENGTH) return reply(413)
  const text = await readCapped(req, MAX_STATS_LENGTH)
  if (text === undefined) return reply(413)
  const stats = parseStats(text)
  if (stats === undefined) return reply(400)
  // Checked last, so only valid rows count. No binding (a local run): no limit.
  if (env.STATS_LIMIT && !(await env.STATS_LIMIT.limit({ key: RATE_LIMIT_KEY })).success) return reply(429)
  // No dataset (a local run without the binding): accepted, not stored.
  env.STATS?.writeDataPoint(dataPoint(stats, countryOf(req)))
  return reply(204)
}

/**
 * The anonymous PDF count (ADR 0049). It accepts only a same-origin POST with an empty body, and
 * writes one fixed row: no country, no field, nothing of the request. Anything else gets an error.
 */
export async function handleCount (req: Request, env: Env): Promise<Response> {
  if (req.method !== 'POST') return reply(405)
  // The service worker's own request is same-origin. As for the stats, this blocks other sites'
  // pages only; the rate limit caps what a script outside a browser can add.
  if (req.headers.get('Sec-Fetch-Site') !== 'same-origin') return reply(403)
  if (Number(req.headers.get('Content-Length') ?? '0') > 0) return reply(413)
  const text = await readCapped(req, 0)
  if (text !== '') return reply(413)
  if (env.STATS_LIMIT && !(await env.STATS_LIMIT.limit({ key: COUNT_LIMIT_KEY })).success) return reply(429)
  env.COUNTS?.writeDataPoint(COUNT_POINT)
  return reply(204)
}
