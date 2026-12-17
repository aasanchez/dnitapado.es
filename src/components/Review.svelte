<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Review before download (spec §17): final sanitised images, summary, warning, explicit confirmation.
     Then Download, or Share where the browser can share files: the system share sheet gets the PDF
     on the device, and the user picks the app (WhatsApp, Telegram, Gmail, Mail…) and the person.
     The app never sends the PDF. The person stays on the review. Once the PDF has left, a small link
     offers the optional anonymous stats: it opens the photo-free stats page (onFinish, ADR 0029). -->
<script lang="ts">
  import { saveFile } from '../engine/render.ts'
  import { loadExport } from '../engine/load-export.ts'
  import { normaliseWatermark } from '../engine/watermark.ts'
  import { shrink } from '../engine/wipe.ts'
  import { t, tf, type Lang } from '../i18n/index.ts'
  import { countPdf } from '../stats/count.ts'
  import type { Side } from '../zones/dni.ts'
  import type { DocChoice } from '../zones/documents.ts'

  const { lang, choice, secure, sides, hiddenCount, boxCount, watermark, greyscale, onReset, onFinish }: {
    lang: Lang
    /** The document type: names the PDF `redacted-dni.pdf` or `redacted-tie.pdf`. */
    choice: DocChoice
    secure: Readonly<Record<Side, HTMLCanvasElement>>
    /** The sides to show and export, front first, all on one PDF page. The back is optional. */
    sides: readonly Side[]
    hiddenCount: number
    boxCount: number
    watermark: string
    greyscale: boolean
    onReset: () => void
    /** "Send anonymous data", once the PDF has left: clears the photos and opens the stats page (ADR 0029). */
    onFinish: () => void
  } = $props()

  let confirmed = $state(false)
  let busy = $state(false)
  /** How the PDF left the review: saved to the downloads folder or handed to the share sheet. */
  let status = $state<'idle' | 'downloaded' | 'shared' | 'error'>('idle')
  let shareStatus = $state<'idle' | 'error'>('idle')
  /** The PDF, kept in memory only for this review; dropped when the review closes. */
  let pdf: File | null = null
  /** The PDF was downloaded or shared at least once: the stats link appears. */
  let left = $state(false)
  let pending: Promise<File> | null = null

  /** The PDF left the review. The first time, the anonymous count goes up by one (ADR 0049). */
  function leave (): void {
    if (!left) countPdf()
    left = true
  }
  const mark = $derived(normaliseWatermark(watermark))
  /** The back photo was skipped: the copy has the front only. */
  const oneSide = $derived(!sides.includes('back'))
  const sideName = (s: Side): string => t(lang, s === 'front' ? 'tabFront' : 'tabBack')

  /** Web Share with files: most phones, Safari on macOS, Chrome on Windows and ChromeOS. */
  const shareable = typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [new File([], 'redacted-dni.pdf', { type: 'application/pdf' })] })

  /** Shows a copy of the sanitised raster: the same pixels that go into the PDF. */
  const copyOf = (s: Side) => (node: HTMLCanvasElement): () => void => {
    const src = secure[s]
    node.width = src.width
    node.height = src.height
    node.getContext('2d')?.drawImage(src, 0, 0)
    return () => { shrink(node) }
  }

  // Leaving the review (Reset, Back, leaving the page): drop the PDF. Download URLs still open are
  // revoked by the shell's reset (downloads.ts).
  let mounted = true
  $effect(() => () => {
    mounted = false
    pdf = null
    pending = null
  })

  /** Builds the PDF once. Failure is not kept: the next click tries again. */
  function makePdf (): Promise<File> {
    pending ??= (async () => {
      const { exportPdf, pdfFileName } = await loadExport()
      const blob = await exportPdf(sides.map((s) => secure[s]))
      const file = new File([blob], pdfFileName(choice), { type: 'application/pdf' })
      if (mounted) pdf = file
      return file
    })().catch((e: unknown) => {
      pending = null
      throw e
    })
    return pending
  }

  // Once the user confirms, build the PDF ahead. The share sheet must open within the click's user
  // activation, and building the PDF can take longer than that on a slow phone.
  $effect(() => {
    if (confirmed && shareable) makePdf().catch(() => { /* the click shows the error */ })
  })

  async function download (): Promise<void> {
    if (!confirmed || busy) return
    busy = true
    status = 'idle'
    try {
      const file = pdf ?? await makePdf()
      // Left meanwhile (Reset, leaving the page): the PDF is not saved.
      if (!mounted) return
      saveFile(file, file.name)
      status = 'downloaded'
      leave()
    } catch {
      status = 'error'
    } finally {
      busy = false
    }
  }

  /** Opens the system share sheet with the PDF. Only the file and a title: no text, no link. */
  async function share (): Promise<void> {
    if (!confirmed || busy) return
    busy = true
    status = 'idle'
    shareStatus = 'idle'
    try {
      // When the PDF is ready, share() runs in the click itself, with no await before it.
      const file = pdf ?? await makePdf()
      if (!mounted) return
      await navigator.share({ files: [file], title: t(lang, 'shareSubject') })
      status = 'shared'
      leave()
    } catch (e) {
      // Closing the share sheet is not an error.
      if (!(e instanceof DOMException && e.name === 'AbortError')) shareStatus = 'error'
    } finally {
      busy = false
    }
  }
</script>

<section class="step review split flex-1">
  <div class="area-head">
    <p class="kicker">{t(lang, 'reviewKicker')}</p>
    <h2 id="review-title">{t(lang, 'reviewTitle')}</h2>
    <p class="lead">{t(lang, 'reviewLead')}</p>
  </div>
  <div class="area-stage flex flex-col gap-4">
    {#each sides as s (s)}
      <figure class="panel m-0">
        <figcaption class="panel-caption">{sideName(s)}</figcaption>
        <!-- The covered copy is an image: a named img role, so a screen reader announces it. -->
        <div class="panel-body" role="img" aria-label={tf(lang, 'previewLabel', { side: sideName(s) })}><canvas class="block h-auto w-full rounded-md" id="review-{s}" aria-hidden="true" {@attach copyOf(s)}></canvas></div>
      </figure>
    {/each}
  </div>
  <div class="area-side flex flex-col gap-4">
    <ul class="summary" id="review-summary">
      {#if oneSide}<li id="summary-front-only"><span class="tick" aria-hidden="true">✓</span> {t(lang, 'frontOnly')}</li>{/if}
      <li><span class="tick" aria-hidden="true">✓</span> {tf(lang, 'summaryHidden', { n: hiddenCount })}</li>
      <li><span class="tick" aria-hidden="true">✓</span> {tf(lang, 'summaryBoxes', { n: boxCount })}</li>
      <li><span class="tick" aria-hidden="true">✓</span> {mark === '' ? t(lang, 'summaryNoWatermark') : tf(lang, 'summaryWatermark', { text: mark })}</li>
      <li><span class="tick" aria-hidden="true">✓</span> {t(lang, greyscale ? 'summaryGreyscale' : 'summaryColour')}</li>
    </ul>
    <p class="notice-warn" id="review-warning">{t(lang, oneSide ? 'reviewWarningFront' : 'reviewWarning')}</p>
    <label class="flex min-h-14.5 items-center gap-3 rounded-lg border-2 border-ink bg-surface px-3.5 py-2.5 has-checked:bg-sunk"><input type="checkbox" class="check" id="review-confirm" bind:checked={confirmed} /> {t(lang, oneSide ? 'reviewConfirmFront' : 'reviewConfirm')}</label>
    <p class={status === 'error' ? 'notice-warn' : 'lead empty:hidden'} id="download-status" role={status === 'error' ? 'alert' : 'status'}>{status === 'error' ? t(lang, 'errExport') : status === 'downloaded' ? t(lang, 'downloaded') : status === 'shared' ? t(lang, 'shared') : ''}</p>
    <button type="button" class="link-button" id="reset-review" onclick={onReset}>{t(lang, 'reset')}</button>
  </div>

  <div class="actionbar">
    {#if shareStatus === 'error'}<p class="notice-warn" id="share-error" role="alert">{t(lang, 'errShare')}</p>{/if}
    <div class="flex flex-col gap-2.5 lg:flex-row lg:*:flex-1">
      {#if shareable}
        <button type="button" class="button primary" id="share-file" disabled={!confirmed} aria-busy={busy} onclick={share}>{@render shareIcon()}{t(lang, 'shareFile')}</button>
      {/if}
      <button type="button" class={shareable ? 'button' : 'button primary'} id="download" disabled={!confirmed} aria-busy={busy} onclick={download}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>
        {t(lang, 'downloadPdf')}
      </button>
    </div>
    {#if left}
      <!-- Optional, small, only once the PDF has left: opening the stats page clears the photos. -->
      <button type="button" class="link-button -mb-2" id="stats-link" onclick={onFinish}>{t(lang, 'statsLink')}</button>
      <p class="hint" id="stats-link-hint">{t(lang, 'statsLinkHint')}</p>
    {/if}
  </div>
</section>

{#snippet shareIcon ()}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V4M8 8l4-4 4 4" /><path d="M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7" /></svg>
{/snippet}
