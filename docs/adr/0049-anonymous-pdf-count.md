<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# 0049. Anonymous PDF count, sent by the service worker

- Status: accepted
- Date: 2026-12-17
- Decided by: Alexis (wants to know how many PDFs people make, with the no-cookies notice kept
  true; chose "Service worker sends the count")
- Amends: [ADR 0027](0027-security-headers-from-the-host.md) (no analytics code) and
  [ADR 0029](0029-opt-in-usage-stats.md) (the only send was the opt-in stats)

## Context

The host counts visits on the server ([ADR 0027](0027-security-headers-from-the-host.md)). It never
sees a PDF: the app builds it on the device and saves it from a `blob:` URL. The only figure so far
comes from the opt-in stats ([ADR 0029](0029-opt-in-usage-stats.md)), which few people send.

Alexis wants the number of PDFs made. It must not need a cookie or an ID, and it must not carry
anything from the document.

The page that holds the photos refuses every connection (`connect-src 'none'`,
[ADR 0023](0023-no-third-party-script-with-photos.md), [ADR 0025](0025-intake-lockdown.md)).
Options considered:

1. **The service worker sends the count.** The page sends the service worker one fixed message;
   the service worker sends the request. Chosen.
2. **The app page sends a beacon:** `connect-src` for `./count` on the app page. It counts every
   PDF, but the page with the photos could reach the network again, and the auditor's simple check
   ("this page can connect nowhere") is gone.
3. **Count visits to the thanks page:** no change, but only people who tap **Send anonymous data**
   are counted.

## Decision

1. **Page.** When the PDF first leaves the review (Download or Share), `Review.svelte` calls
   `countPdf()` (`src/stats/count.ts`). It posts `{ type: 'pdf-saved' }` to the service worker that
   controls the page. Nothing else. The page's CSP does not change.
2. **Service worker** (`src/sw.ts`, helpers in `src/offline/pdf-count.ts`). It reads only the
   message's `type`. It counts only when the sender is a window showing the app (`index.html` or a
   language page), at most once per window per minute (`CountGate`). The gate lives in the worker's
   memory, so each count keeps the worker alive for that whole minute (`countTask()` in the
   message event's `waitUntil()`): a restart cannot empty the gate early. It then sends one request:
   `POST ./count` with no body, no cookie, no referrer, no cache and no redirect. Its own CSP is
   already `connect-src 'self'`. `route()` still refuses a POST to `count` made by any page.
3. **Server** (`handleCount()` in `src/stats/endpoint.ts`, `worker/index.ts`, `wrangler.jsonc`). The
   Worker now runs for `/stats` and `/count`. `/count` accepts only a same-origin POST with an empty
   body, uses the rate limit with its own key (`count`, 60 per minute per location), and writes one
   fixed row to the Workers Analytics Engine dataset `dnitapado_pdf`: index `pdf`, value 1. No
   country, no header, no IP address. It sets no cookie and answers 204.
4. **Wording.** The no-cookies notice does not change: it stays exactly true. The README describes
   the count.

## Consequences

- The app page still cannot connect anywhere. The only data that crosses from the page to the
  service worker is "one PDF left", and the request carries no data at all.
- The once-a-minute gate means code that should never run in the page could signal at most one
  event a minute through the count's timing. It cannot send content.
- After a count, the service worker stays running for one minute. Browsers allow a message event
  at least five minutes, so they do not stop it earlier. It does no work in that time.
- The count is lower than the real number: without a service worker (the first seconds of a first
  visit, browsers or private modes that block it), offline, or a second PDF from the same window
  within a minute, nothing is counted. Treat it as a floor.
- The count is not authenticated. A script outside a browser can add rows; the rate limit caps how
  many.
- Cloudflare still sees the request's IP address and user agent at its edge, as for every file; the
  Worker stores neither.
- Grafana and SQL read the dataset `dnitapado_pdf`: `SELECT count() FROM dnitapado_pdf WHERE
  timestamp > NOW() - INTERVAL '30' DAY`. The dataset is created on its first row.
- CLAUDE.md rule 1 lists the count as the second exception, next to the opt-in stats.
