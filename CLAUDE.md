# CLAUDE.md

Instructions for AI coding agents working in this repository. `AGENTS.md` is a symlink to this
file. For how the app works, read [`README.md`](README.md); for why it works that way, read the
decision records in [`docs/adr/`](docs/adr/README.md). This file holds only what an agent needs to
change the code safely. Do not copy README content here; link to it.

## The product

**DNI Tapado.es** (short mark **DT.es**) hides sensitive data on a photo of a Spanish identity
document (DNI or TIE) and exports a redacted PDF. Everything runs in the browser, on the device.
The promise to users is: **document processing runs on your device, the app does not upload your
document, no cookies, and nothing from the document is stored.** Every rule below protects that
promise. Public wording states only what is exactly true: the browser does keep the app's files and
AI models (Cache Storage) and the notice's closing date, and the host sees each request. Say so;
never write "nothing stored" or "never leaves" without that context.

- Live site: <https://dnitapado.es> (Cloudflare Workers static assets, `wrangler.jsonc`, ADR 0027;
  Worker code for `POST /stats` and `POST /count` only, ADR 0029 and 0049).
  It is the only host. The address <https://aasanchez.github.io/dnitapado.es/> only redirects
  there; CI deploys nothing to GitHub Pages. The build must still work under a subpath (rule 6).
- The repository is `aasanchez/dnitapado.es` (renamed from `aasanchez/dnilimpio.es` on
  2026-11-28; GitHub redirects the old URLs). Link to the new name. Do not rename the cache prefix
  `dnilimpio-` or the storage key `dnilimpio.noticeDismissedAt`: renaming them orphans caches and
  shows the notice again to returning users.
- The brand is the constant `BRAND` in `src/seo/site.ts`, not a translated string. Use
  "DNI Tapado.es" in new user-facing text.
- Owner: Alexis (`aasanchez`). Licence: AGPL-3.0-or-later, with exceptions listed in the README.

## Stack

Svelte 5 (runes) + Vite + strict TypeScript, pnpm, Tailwind CSS v4 compiled at build time only.
On-device AI runs in WebAssembly through `onnxruntime-web`: PP-OCRv6 tiny for OCR (in a worker,
`src/ocr/`) and DocCornerNet for card corners (`src/detect/`). PDF export uses `@cantoo/pdf-lib`.
The app is an installable PWA with a service worker that verifies every file by hash.
Versions are pinned exactly: Node.js in `.nvmrc`, pnpm in `package.json` `packageManager`.

## Commands

Run from the repository root. These match `package.json` and what CI runs.

```bash
pnpm install --frozen-lockfile       # install; lockfile is authoritative, install scripts are off
pnpm exec playwright install chromium   # once, before the first e2e run
pnpm exec playwright install firefox webkit   # once, for test:e2e:browsers
pnpm dev                             # dev server, http://localhost:5173 — NO CSP, not for security checks
pnpm typecheck                       # svelte-check, strict; warnings fail
pnpm lint                            # ESLint (neostandard, typescript-eslint strict, security bans)
pnpm format                          # ESLint --fix
pnpm test                            # unit tests (Vitest), tests/unit/
pnpm test:coverage                   # unit tests + coverage floor (vitest.config.ts), as CI runs them
pnpm build                           # production build in dist/ (CSP, SRI, import map, SW manifest)
pnpm test:e2e                        # Playwright in Chromium against `pnpm preview` of dist/ (build first)
pnpm test:e2e:browsers               # the cross-browser specs in Firefox and WebKit (CI runs them too)
pnpm test:visual                     # screenshot tests in the pinned Playwright container (Docker)
pnpm test:visual:update              # rewrite the screenshot baselines after an intended UI change
pnpm size                            # bundle size against budgets (after build)
pnpm verify                          # typecheck + lint + unit + build + e2e: run before every PR
```

Narrow runs while iterating:

```bash
pnpm test tests/unit/zones.test.ts
pnpm build && pnpm test:e2e tests/e2e/privacy.spec.ts
pnpm test:e2e -g "tampered"          # by test title
```

- e2e tests run against `dist/`, never the dev server. Rebuild after every source change, or the
  tests check stale code. Locally Playwright reuses a running preview server on port 4173; stop a
  stale one.
- Re-run only the tests that failed while you fix them; run `pnpm verify` once at the end.
- The specs in `CROSS_BROWSER_SPECS` (`playwright.config.ts`) also run in Firefox and WebKit. A
  test there that a browser cannot run gets `test.skip(condition, reason)`, never a silent skip; a
  known app bug in one browser gets `test.fail(condition, reason)`, removed with the fix.
  Privacy- and security-relevant specs belong in that list.
- Screenshot tests (`tests/e2e/visual.spec.ts`, ADR 0036) run only in the Playwright image pinned in
  `scripts/visual.sh` and the CI job `visual`; `pnpm test:e2e` and `pnpm verify` skip them. A change
  to the start screen, editor, review or stats page fails that job: run `pnpm test:visual:update`,
  look at each changed PNG, and commit it with the change. Never make baselines outside the container.
  Bumping `@playwright/test` means a new image tag and digest in both places and new baselines.

## Non-negotiable rules

Breaking one of these breaks the product's promise or its security model. If a task seems to
require breaking one, stop and ask Alexis instead of finding a workaround.

1. **Photos and card data never leave the device.** Add no network request, upload, telemetry or
   remote API. ESLint bans `fetch`, `XMLHttpRequest`, `WebSocket`, `RTCPeerConnection` and storage
   APIs outside the service worker; do not disable those rules. No third-party script may run in the
   page that holds the photos (ADR 0023): `connect-src` is `'none'` and `tests/e2e/third-party.spec.ts`
   fails otherwise. The site has no analytics code: no script, frame, pixel or cookie. Visit counts
   come only from the host's own request statistics (ADR 0027). Never add Google Analytics, GTM, a
   counter frame or any cookie-based tool. The first exception (ADR 0029): the opt-in usage stats,
   sent by one `fetch` in `src/stats/send.ts` from the photo-free `thanks.html`, only on a tap, with
   the fixed list of `src/stats/schema.ts`. Never send them from the app page, never add a field
   that can carry text, an image, a position on the photo or an identifier, and never send without
   the tap. The one position is `moved` (ADR 0047): boxes moved by hand, on the card, in 0.5% steps.
   The second exception (ADR 0049): the anonymous PDF count. The app page posts the fixed message
   `pdf-saved` to its service worker (`src/stats/count.ts`); the service worker sends one `POST
   ./count` with an empty body (`src/offline/pdf-count.ts`). Never add a body, a field, a cookie or
   an ID to it, never send it from the page, and never relax the once-a-minute gate.
2. **Nothing of the user's persists.** No cookies, no `localStorage`/`sessionStorage`/IndexedDB, except the
   notice's closing date in `src/ui/notice-memory.ts`. Photos are cleared on `pagehide`.
3. **Strict CSP, single source.** The policy lives in `scripts/csp.ts`; the e2e test asserts the
   built page carries exactly that value. The host sends the same policy as a header, plus
   `frame-ancestors` and the other security headers, all generated by `scripts/headers.ts`; never
   write a header by hand in `wrangler.jsonc` or the Cloudflare dashboard. No inline scripts or
   styles (the one exception is the build's JSON-LD data blocks on the start and guide pages, which
   the browser never runs, ADR 0046 and 0048), no `style` attributes with dynamic values, no
   `eval`/`new Function`, no `innerHTML` or `{@html}`. The only Trusted Types policy is `default` (`src/security/trusted-types.ts`). From the photo step on, a second, stricter
   policy is added (`src/security/intake-lockdown.ts`, ADR 0025): after the start screen the page
   cannot load any image except `blob:`/`data:`, any font, stylesheet or connection. Load such files
   before intake. Any CSP change needs an ADR and Alexis's approval.
4. **Self-hosted assets with integrity.** Every script, style, font, model and WebAssembly file is
   bundled and served from this site, checked by SHA-384 (`scripts/vite-plugins.ts`). No CDNs, no
   Google Fonts, no runtime downloads from third parties, no third-party scripts.
5. **Online first, offline optional.** Every feature works in both modes. When an AI feature cannot
   run (offline before its files are cached, an old browser, a model error), disable it visibly and
   fall back to the manual path. Never show a random error and never block the flow. Large AI
   files load on demand: `ocr/` and `assets/ml/` (`isOnDemand` in `src/offline/precache.ts`).
6. **Relative URLs only.** The same `dist/` must work at the domain root and under a subpath
   (`base: './'` in `vite.config.ts`). Never write a root-absolute path such as `/icons/x.png`.
7. **New static files need two updates.** The service worker serves only files listed in the
   build's manifest and denies everything else (`route()` in `src/offline/precache.ts`). When you
   add a file to `public/` or a new kind of served file, check it passes `route()`, and add it to
   the allowlist regex of cached paths in `tests/e2e/privacy.spec.ts`.
8. **Every user-facing string in all 13 locales.** Dictionaries are `src/i18n/locales/*.json`
   (`LANGS` in `src/i18n/index.ts`); `es.json` is the source. Card guide text is in
   `src/guide/locales/*.json`. Add each new key to every file with the same placeholders, and
   translate it; `tests/unit/i18n.test.ts` fails on missing keys, extra keys or empty strings.
   `ar` is right-to-left: check the layout.
9. **Card guide facts come only from cited official sources.** BOE, dnielectronico.es, PRADO,
   ICAO Doc 9303, EU regulations. Never guess a fact about a document. If no official source
   exists, the entry says so. Sources are in `src/guide/sources.ts` and
   [`docs/GUIDE-SOURCES.md`](docs/GUIDE-SOURCES.md); `tests/unit/guide.test.ts` fails on an
   uncited element. Field positions come from official specimens ([`docs/ZONES.md`](docs/ZONES.md)).
10. **No real documents in the repository.** Test images and screenshots use synthetic cards
    (`tests/fixtures/`, `scripts/make-fixtures.ts`) or official specimens only.
11. **Dependencies are pinned and few.** Exact versions, no install scripts
    (`pnpm-workspace.yaml`). Do not add a runtime dependency without asking Alexis first.

## Code conventions

- The build renders the start screen in Node (`scripts/prerender.ts`, ADR 0041). Code that runs while
  App.svelte renders the start screen must not touch `window`, `document` or storage outside
  `$effect`, or the build fails.
- Image, geometry, redaction and PDF logic are plain TypeScript modules with no Svelte import, so
  unit tests run them in Node. Svelte components stay thin.
- Masked pixels must be opaque black in the exported raster, also under the watermark:
  `sealMasks()` in `src/engine/raster.ts` paints them again after it and checks them. Exported JPEG
  and PDF carry no metadata and no text (`src/engine/`, covered by `raster`, `jpeg` and `pdf` tests).
- AI results never act on their own: they become ordinary, undoable boxes or a preselection the
  user can change (ADR 0010, 0011).
- Styles: Tailwind utilities in markup, shared pieces as `@layer components` classes in
  `src/ui/styles.css`. Put the base style of a stateful piece in its component class, because
  utilities on the element beat component state rules. Phone layout first, then `lg:`.
- Links that leave the app open in a new tab, because leaving the page clears the photos.
- Every new file carries an SPDX licence header (copy the first line of a neighbouring file), or is
  listed in [`REUSE.toml`](REUSE.toml) if it cannot hold a comment (JSON, images). CI runs
  `reuse lint`, which also parses SPDX tags quoted in prose, so do not write one inside Markdown.
- Raise a bundle budget in `scripts/bundle-size.ts` only on purpose, and say why in the PR.
- Never lower a coverage threshold in `vitest.config.ts`. When your change raises coverage, raise
  the threshold to 1 point below the new value.
- Write documentation and UI text in plain language (ISO 24495-1): short sentences, active voice,
  concrete words. Match the tone of the README.

## Where things are

| Path | What |
|---|---|
| `src/App.svelte`, `src/main.ts` | Screen flow and brand; boot, lockdown, SW registration |
| `src/components/` | One Svelte component per screen or control |
| `src/capture/` | File input, drag and drop, paste, decoding, live camera, capture coach |
| `src/detect/` | Corner model, classic edge detection, straightening, document type detection |
| `src/ocr/` | PP-OCRv6 worker, MRZ reader, smart field finding |
| `src/zones/` | Field positions per document; `documents.ts` lists the documents |
| `src/geometry/`, `src/redact/` | Homography, perspective warp, corner editing; normalised zones to pixels |
| `src/engine/` | Fields, masks, secure raster, watermark, JPEG filter, PDF export, undo history |
| `src/guide/` | Card guide: sources, cited entries, text per language |
| `src/offline/`, `src/sw.ts` | Service worker, precache manifest and `route()`, update of idle tabs, worker check |
| `src/stats/`, `src/thanks/`, `thanks.html`, `worker/` | Opt-in usage stats (ADR 0029): fixed list, thanks page, the Cloudflare Worker for `/stats` |
| `src/security/` | Trusted Types policy, WebRTC and framing lockdown, photo-step CSP (intake lockdown), audit prompt |
| `src/i18n/` | Dictionaries, language choice |
| `scripts/` | CSP, Vite plugins (SRI, import map, SW manifest, prerendered start screen), smoke test, size, icons, fixtures |
| `tests/unit/`, `tests/e2e/` | Vitest and Playwright; the README lists what each file checks |
| `docs/adr/` | Architecture decision records, with an index |
| `.github/workflows/ci.yml` | CI; `ci-ok` is the single required check; deploy runs from `master` only |

## Workflow

- **One pull request per feature.** Keep unrelated changes out of it. Merges use **Rebase and
  merge**: every commit of the branch lands on `master` as it is. So each commit is one logical
  step with a conventional subject (`feat(scope): …`, `fix(scope): …`, `docs(scope): …`), and each
  one builds and passes `pnpm typecheck` and `pnpm test`; check with
  `git rebase --exec 'pnpm typecheck && pnpm test' origin/master`. Fold review fixes into the commit
  they fix (`git commit --fixup=<sha>`, then
  `GIT_SEQUENCE_EDITOR=true git rebase --autosquash origin/master`); do not leave "fix review" or
  "wip" commits. Write the PR title in the same form; for a one-commit PR it is that commit's
  subject. Use **Squash and merge** only when the commits cannot be made clean, or the branch
  contains a merge commit, and say so in the PR.
- **Give the branch a real name before you push it.** A tool may create a branch with a generated
  name, such as `claude/project-thread-xxxx`. Before the first push to GitHub, rename it to say
  what the work does: `git branch -m <type>/<summary>`. The type is the commit type of the PR
  title (`feat`, `fix`, `docs`, `refactor`, `test`, `ci`, `chore`). The summary is two to five
  lowercase words in kebab case, without the scope or an issue number. Examples:
  `feat/pdf-real-size`, `fix/sw-update-multi-window`, `docs/branch-naming-rule`. If your tooling
  allows pushes only to its assigned branch and refuses the new name, push the assigned branch
  and say so in the PR. Do not rename a branch that already has an open PR: the PR stays on the
  old name.
- **Update a branch by rebasing it onto `master`.** When asked to update a branch or fix its
  merge conflicts, run `git fetch origin master` and `git rebase origin/master`. Resolve each
  conflict in the commit that causes it, so every commit still builds; run the checks the
  conflicted files touch; then push with `git push --force-with-lease`, never a plain `--force`.
  If a rebase goes wrong, `git rebase --abort` restores the branch. Merge instead
  (`git merge origin/master`, then a normal push) when any of these holds:
  someone else pushes to the branch, or another PR is based on it, because a rebase rewrites the
  commits they build on; the same conflict comes back in commit after commit, so one merge solves
  it once; review comments point at commits a rewrite would detach; or the remote refuses the
  force-push. A branch with a merge commit cannot keep a linear history, so it goes in with
  Squash and merge (see above). Say in the PR which method you used and why.
- **Tests for every change.** Unit tests for logic, an e2e spec for user-visible behaviour. A
  privacy- or security-relevant change also needs a test that would fail if the protection broke.
- **An ADR for every architectural decision**: anything costly to reverse, such as a new
  dependency, CSP or service worker change, new storage, a new AI model or a change to the
  privacy promise. Use the next free number in `docs/adr/` (check the index, and open PRs, for
  numbers already taken), follow the format of the existing records (Status, Date, Decided by;
  Context, Decision, Consequences), and add a row to `docs/adr/README.md` and to the
  "Design decisions" list in `README.md`. When a decision changes an older one, update the older
  record's status line.
- **Keep the README in sync** in the same PR: the Status table, the Tests tables, the ADR list and
  any privacy wording you change.
- **Before you open the PR**, run `pnpm verify` and confirm it passes. Report failures honestly;
  never skip, disable or loosen a test, lint rule or budget to get green.
- **CI and deploy.** PRs run every check and never deploy. `master` builds, deploys to Cloudflare
  (dnitapado.es), smoke-tests the live site (files, headers, no cookies) and runs Lighthouse. To
  redeploy, run the "CI" workflow on `master`; never re-run the legacy "pages build and deployment" workflow, because it publishes unbuilt source. Actions
  are pinned to commit SHAs; keep them pinned.
- **Releases** (ADR 0032). Each deploy from `master` is tagged `vMAJOR.MINOR.PATCH` and gets a
  GitHub Release, after the deploy succeeds. The patch is automatic (`scripts/release-version.ts`);
  major and minor only change when Alexis pushes a tag. Never create or move a version tag yourself.

## When in doubt

Ask before you change the privacy promise, the CSP, the service worker's rules, the licence, the
brand or a decision recorded in an ADR. For anything else, follow the nearest existing pattern in
the code, and say in the PR which reading of the task you chose.
