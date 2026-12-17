// SPDX-License-Identifier: AGPL-3.0-or-later
// The Cloudflare Worker of dnitapado.es (ADR 0029, 0049). It runs for two paths only, POST /stats
// and POST /count (`run_worker_first` in wrangler.jsonc); every other request goes straight to the
// static files and runs no code. The checks are in src/stats/endpoint.ts. A Worker module may export only handlers.

import { COUNT_PATH, STATS_PATH, handleCount, handleStats, type Env } from '../src/stats/endpoint.ts'

export default {
  async fetch (req: Request, env: Env): Promise<Response> {
    const path = new URL(req.url).pathname
    if (path === STATS_PATH) return await handleStats(req, env)
    if (path === COUNT_PATH) return await handleCount(req, env)
    // Not reached with run_worker_first limited to these paths; kept so a config change fails safe.
    return env.ASSETS ? await env.ASSETS.fetch(req) : new Response(null, { status: 404 })
  },
}
