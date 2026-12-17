// SPDX-License-Identifier: AGPL-3.0-or-later
// Anonymous PDF count (ADR 0049). When the PDF leaves the review, the app page tells the service
// worker, and the service worker sends one POST with an empty body to ./count: no cookie, no
// referrer, nothing from the document. The app page itself still cannot connect anywhere.
import { expect, test, type Page, type Request } from '@playwright/test'
import { controlled, toEditor } from './helpers.ts'

test.use({ locale: 'es-ES', serviceWorkers: 'allow' })

/** Every request in the context that is not a GET: the page's and the service worker's own. */
function watchSends (page: Page): Request[] {
  const sent: Request[] = []
  page.context().on('request', (r) => { if (r.method() !== 'GET') sent.push(r) })
  return sent
}

async function toReview (page: Page): Promise<void> {
  await controlled(page)
  await toEditor(page)
  await page.locator('#review').click()
  await page.locator('#review-confirm').check()
}

test('a downloaded PDF adds one empty, cookie-free count, sent by the service worker', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', "Playwright reports a service worker's own requests only in Chromium.")
  await page.context().addCookies([{ name: 'probe', value: '1', url: 'http://localhost:4173' }])
  const sent = watchSends(page)
  await toReview(page)
  expect(sent).toEqual([])

  const [count] = await Promise.all([
    page.context().waitForEvent('request', (r) => r.url().endsWith('/count')),
    Promise.all([page.waitForEvent('download'), page.locator('#download').click()]),
  ])
  expect(count.method()).toBe('POST')
  expect(count.url()).toBe('http://localhost:4173/count')
  expect(count.postData()).toBeNull()
  expect(count.headers()['cookie']).toBeUndefined()
  expect(count.headers()['referer'] ?? '').toBe('')
  // Sent by the service worker, not by the page.
  expect(count.serviceWorker()).not.toBeNull()
  expect((await count.response())?.status()).toBe(204)

  // A second download of the same PDF is not a second count.
  await Promise.all([page.waitForEvent('download'), page.locator('#download').click()])
  await page.waitForTimeout(1000)
  expect(sent.map((r) => `${r.method()} ${new URL(r.url()).pathname}`)).toEqual(['POST /count'])
})

test('the app page cannot send the count itself, and the worker ignores the message from other pages', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', "Playwright reports a service worker's own requests only in Chromium.")
  const sent = watchSends(page)
  await controlled(page)
  // The page's own request: refused by its CSP (connect-src 'none') and by the worker's route().
  const fromApp = await page.evaluate(async () => await fetch('./count', { method: 'POST' }).then(() => 'sent', () => 'blocked'))
  expect(fromApp).toBe('blocked')
  // A message with data in it still sends only the fixed empty count, once a minute per window.
  await page.evaluate(() => {
    for (let i = 0; i < 5; i++) navigator.serviceWorker.controller?.postMessage({ type: 'pdf-saved', name: 'ANA' })
  })
  await page.waitForTimeout(1000)
  const counts = sent.filter((r) => r.url().endsWith('/count'))
  expect(counts).toHaveLength(1)
  expect(counts[0]?.postData()).toBeNull()
  // The thanks page is not the app: its message is ignored.
  await page.goto('/thanks.html')
  await page.evaluate(() => { navigator.serviceWorker.controller?.postMessage({ type: 'pdf-saved' }) })
  await page.waitForTimeout(1000)
  expect(sent.filter((r) => r.url().endsWith('/count'))).toHaveLength(1)
})
