// SPDX-License-Identifier: AGPL-3.0-or-later
// Tells the service worker that a PDF left the review (ADR 0049). It sends nothing itself: the app
// page cannot connect anywhere. The message holds one fixed word and no data. Without a service
// worker (first seconds of a first visit, private modes that block it), nothing is counted.

/** The same value as PDF_SAVED in src/offline/pdf-count.ts (a unit test checks it). */
export const PDF_SAVED = 'pdf-saved'

export function countPdf (): void {
  try {
    if ('serviceWorker' in navigator) navigator.serviceWorker.controller?.postMessage({ type: PDF_SAVED })
  } catch {
    // Not counted. The download itself never depends on the count.
  }
}
