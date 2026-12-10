# Evidence

Every number here comes from a test in this repo, measured on 9 Dec 2026 (round 3) on an Apple Silicon Mac with Chrome via Playwright 1.65.

## Commands

```sh
pnpm build                       # builds packages/mini-editor
pnpm --filter @qbeka/mini-editor test   # vitest: 235 tests in 16 files
pnpm e2e                                # playwright: 70 tests (vite, pick, plain, r3f, next, expo, port, fresh vite, init --demo, security, tunnel, demo HMR, film, fps)
node scripts/record-flow.mjs            # records docs/flow.mp4 and docs/flow.gif, the README loop, in a fresh temp Vite app
node scripts/record-loop.mjs            # records docs/loop.mp4 and docs/loop.gif from the running demo
pnpm check:name                         # the npm name is free or points at this repo
```

## Only the dev page on this machine can save

| Attack | Test | Result |
| --- | --- | --- |
| Reach the save server from the LAN (the r2 write over the LAN IP) | test/security.test.ts, tests/next.spec.ts | refused: every server binds 127.0.0.1; Expo phones need `{ devices: true }` and still need the token |
| A foreign site posts a save, with or without a preflight, or a no-cors simple request | test/security.test.ts, tests/security.spec.ts (Chrome maps evil.test to 127.0.0.1) | 403, no CORS header, the token is never readable |
| Missing or wrong `x-mini-editor-token` | test/security.test.ts, tests/fresh-vite.spec.ts, tests/next.spec.ts | 403 |
| DNS rebinding: a non-loopback Host header | test/security.test.ts, tests/security.spec.ts | 403, and `serve` will not even serve the page |
| A tunnel: Vite `server.allowedHosts: ['.trycloudflare.com']`, the request arrives on loopback with the public Host (the r3 write) | test/security.test.ts, tests/tunnel.spec.ts (Chrome maps the tunnel name to 127.0.0.1) | /ping hands out no token, /save is 403 even with a valid token; the panel says saving only works on localhost. Vite logs once that saving stays localhost-only |
| The opt-in `miniEditor({ allowRemote })` / `serve --allow-remote <hosts>` | test/security.test.ts, tests/tunnel.spec.ts | saves through the tunnel, a list narrows it to those hosts, a loud warning on every start |
| A LAN client spoofing `Host: localhost` | test/security.test.ts | 403: the peer must be loopback too |
| Another local dev server's page (localhost on a different port) talks to the Next/Metro sidecar | test/security.test.ts, tests/security.spec.ts, tests/next.spec.ts (real `next dev --port 3010`) | refused: the sidecar is pinned to the app's port (`appPort`, `PORT`, `--port`, 3000 / 8081) on localhost, 127.0.0.1 and [::1]; React Native requests with no Origin still work |
| `serve` asked for `/.env`, `/.git/config`, `%2e` variants, or a symlink out of the root | test/security.test.ts, tests/security.spec.ts | 404 |
| Any response carrying `access-control-allow-origin: *` | test/security.test.ts | none; only an allowed origin is echoed, with `Vary: Origin` |
| `loc` with `..`, an absolute path, a NUL, a symlink out of the root, a `.txt` file, a file without the `tune('<id>'` call | test/security.test.ts | refused before anything is read or written |
| The r2 payload `spring({ stiffness: '1 })); …', mass: undefined })` and 23 other malformed shapes | test/security.test.ts | refused with a one-line reason; nothing written |
| The token in served JS (so Vite's own CORS cannot leak it) | tests/fresh-vite.spec.ts | absent from App.tsx, the demo file and the runtime module |

`/ping` returns a 12-hex hash of the root instead of the path. Not covered: other processes on this machine (they can write the files anyway). The `exports` map points `./next`, `./metro` and `./overlay` types at the `.d.cts` files tsup emits; checked with `tsc` under node16, nodenext and bundler.

## Save writes exact bytes

| Claim | Test | Result |
| --- | --- | --- |
| AST rewrite keeps formatting across code styles (quotes, semicolons, trailing commas, multiline arrays, JSX, TS generics, `<script>` in HTML, aliases, constants like `Math.PI`) | packages/mini-editor/test/rewrite.test.ts | 27 tests incl. 50 randomised round-trips, all pass |
| Drag a bezier handle, Save, file equals expected bytes | tests/vite.spec.ts | pass |
| Scrub a number row, Save | tests/vite.spec.ts | pass |
| A click (or a 2 px wobble) on a number never moves it; a click on the value types: Enter commits, Esc reverts, blur commits, clamped to min/max, junk ignored; a label double-click resets to the saved literal (rows, vec fields, path X/Y/Z, camera) | tests/vite.spec.ts, tests/r3f.spec.ts, test/strip.test.ts (`parseNumber`) | pass |
| Cmd/Ctrl+Z after a scrub with no editor open and focus on the page restores the value; redo works; a page input keeps its own undo | tests/vite.spec.ts | pass |
| Keyboard and screen readers: rows are buttons with `aria-expanded`, bars are sliders (arrows, Shift x10, Home/End, Enter types), the colour plane, hue, bezier handles, spring graph, path point dots and camera handles take arrows; the pill is inert while the panel is open | tests/vite.spec.ts, tests/r3f.spec.ts | pass |
| No 1 px fill edge through labels; the colour plane knob and hue thumb sit whole inside their tracks; number-row labels line up with the other rows | tests/vite.spec.ts (knob inside the plane), docs/*.png | pass, checked by eye |
| Drag the width handle drawn on the element itself, Save | tests/vite.spec.ts | pass (420 to 460, exact) |
| Spring graph drag + OKLCH colour plane, Save | tests/vite.spec.ts | pass |
| Undo, redo, A/B flip leave the file untouched | tests/vite.spec.ts | pass |
| A/B never drops an edit: Save writes the side showing, the other take stays and saves later | tests/vite.spec.ts, test/store.test.ts | pass (review steps reproduced) |
| Save strip: only the changed tokens, rolling digits, never clipped at 390 px, never over the panel | tests/vite.spec.ts | pass |
| Save strip keeps `[7, 3.2, -16]` spacing; only numbers sit under the underline | test/store.test.ts, tests/vite.spec.ts | pass |
| Save strip starts on a token boundary (`carousel.path', path([`), folds newlines (no `[ [` or `, ]`), stays on one line at 1440, 390 and 1.5x, trimming to the changed values with context | test/strip.test.ts, tests/vite.spec.ts | pass |
| After saving B, A shows no unsaved dot when it equals what is on disk | test/store.test.ts, tests/vite.spec.ts | pass |
| A failed save reads as one line with no raw JSON; a taken port is named | tests/vite.spec.ts, tests/port.spec.ts | pass |
| Drag a path anchor drawn on its own element on a plain HTML page, Save into the inline `<script type="module">` | tests/plain.spec.ts | pass |
| Pull a 2D tangent handle on the element, Save writes `[x, y, hx, hy]`; double-click resets | tests/plain.spec.ts | pass |
| Edit in scene: panel hidden, drag an anchor and a tangent handle in the live R3F scene, Save writes `[x, y, z, hx, hy, hz]` | tests/r3f.spec.ts | pass |
| No duplicate editors: a path drawn on its element or in the R3F scene has no mini view in the drawer, only a point stepper; box drops its diagram when its element is tagged | tests/plain.spec.ts, tests/r3f.spec.ts, tests/vite.spec.ts | pass, fallbacks kept and tested |
| An open path's first and last anchors show one handle each | test/path.test.ts, tests/plain.spec.ts | pass |
| Camera: frustum, eye and target drawn in the drawer; drag the eye across the ground, Save | tests/r3f.spec.ts | pass, height and target unchanged |
| Box drags follow the cursor: a 40 px width drag is +40, 12 px padding is +12, the radius handle stays within 1 px of the pointer | tests/vite.spec.ts | pass |
| `clean` keeps the file's JS quote style (JSX attributes ignored) | cli.test.ts | pass |
| Path sampling: passes through anchors, automatic and explicit tangents, closed wrap; rewrite grows a point from 3 to 6 numbers and back | packages/mini-editor/test/path.test.ts | 7 tests pass |
| Drag the R3F translate gizmo's X arrow in the scene, Save | tests/r3f.spec.ts | pass |
| The gizmo draws on top of the mesh it sits in (depthTest off): its red X arrow shows over the black logo | tests/r3f.spec.ts | pass; both gizmo tests wait on the arrow's pixels instead of fixed sleeps, and passed twice with 24 busy loops saturating the CPU |
| Shader uniforms and a closed 3D path save exactly | tests/r3f.spec.ts | pass |
| Next 16 (Turbopack and `--webpack`): Save from the shadow-root panel writes card.tsx exactly | tests/next.spec.ts | pass on both |
| Port 5199 held by another server: the sidecar moves to the next port, the page finds it, Save writes exact bytes | tests/port.spec.ts, test/sidecar.test.ts, test/endpoint.test.ts | pass |
| Expo: Save from the remote panel writes App.tsx exactly (native runtime in Node against the sidecar) | tests/expo-remote.spec.ts | pass |

## Production ships zero editor bytes

| Build | Test | Result |
| --- | --- | --- |
| Vite + React example, built as written vs the same app after `mini-editor clean` (no mini-editor at all) | packages/mini-editor/test/bundle.test.ts | 220,608 B vs 220,240 B; delta 368 B (149 B gzip), which is the three helpers the app calls (`spring`, `bezier`, `box`). 0 editor markers |
| Next 16 `next build`, Turbopack | tests/next.spec.ts | 0 markers in client and server chunks, 730,268 B client JS (235,538 B gzip), no `tune(` calls left |
| Next 16 `next build --webpack` | tests/next.spec.ts | 0 markers, 1,084,114 B (341,461 B gzip) |
| Expo `expo export --platform ios` | tests/expo-export.spec.ts | 0 markers in the JS bundle (960,492 B) and Hermes bytecode (1,498,966 B); literals inlined |
| Plain HTML vendored stub | packages/mini-editor/test/cli.test.ts | `mini-editor.js` under 2,500 B (1,792 B built) |

Markers checked: `__MINI_EDITOR__`, `attachShadow`, `__useTune`, `/__mini-editor`, `mini-editor:theme`, the overlay's element name and UI strings.

## Motion and frame timing

| Measurement | Test | Result |
| --- | --- | --- |
| Panel spring open over the WebGL carousel (64 textured cards) | tests/fps.spec.ts | 60.0 fps, p95 16.8 ms, 0 frames over 20 ms |
| Live 3D path drag in the scene with the panel open (120 pointer moves), the carousel re-rendering every frame | tests/fps.spec.ts | 60.0 fps, p95 16.7 ms, max 16.8 ms, 0 frames over 20 ms |
| The same drag in scene mode: ground grid, drop lines, 2px curve, posters dimmed | tests/fps.spec.ts | 60.0 fps, p95 16.8 ms, 0 frames over 20 ms |
| Overlay at `--me-scale: 1.5`: drags in bezier, rows, spring and colour land under the cursor | tests/vite.spec.ts | pass |
| OKLCH hue drag with the gamut plane at 2x DPR | tests/vite.spec.ts | 60 fps, p95 16.8 ms |
| Bezier handle drag in the Vite example | tests/vite.spec.ts | 60.0 fps, p95 16.8 ms |
| All overlay transitions | src/overlay/motion.ts, styles.ts | springs (520/42 and 380/30) compiled to CSS `linear()`, all under 300 ms; `prefers-reduced-motion` turns them off |

## CLI

| Claim | Test | Result |
| --- | --- | --- |
| `init` wires Vite, Next and Metro configs, writes an AGENTS.md section (62 lines max); `clean` restores every config byte for byte and inlines every `tune()` | packages/mini-editor/test/cli.test.ts | pass |
| `clean` keeps a user's own AGENTS.md content and removes only its section | cli.test.ts | pass |
| `clean` on plain HTML removes the stub and import map | cli.test.ts | pass |
| Metro resolver maps `@qbeka/mini-editor` to the native runtime only in dev, keeps a user's resolveRequest | packages/mini-editor/test/metro.test.ts | pass |
| Fresh Vite app from the packed tarball, cold cache: one load, no optimize reload, no Invalid hook call, 0 console errors | tests/fresh-vite.spec.ts, test/vite-prebundle.test.ts | pass |
| `init --demo` adds a working badge in Vite, Next and plain HTML; `clean` removes it byte for byte | tests/demo.spec.ts, tests/fresh-vite.spec.ts, cli.test.ts | pass |
| `clean` turns a bezier used in a template string, concatenation or CSS style key into valid `cubic-bezier(...)` | cli.test.ts, tests/fresh-vite.spec.ts (computed style after preview) | pass |

## Pick and the install path

Checked by hand on 10 Dec 2026 in apps scaffolded that day, installed from the README's raw tarball URL.

| Claim | How | Result |
| --- | --- | --- |
| Pick saves into the rule that sets the value in a fresh create-vite react-ts app, not the `&:hover` rule nested in App.css | Alt+P on the h1, drag line-height and letter-spacing, Cmd+S | index.css `h1` rewritten, 0 console errors |
| Pick saves in a fresh create-next-app 16.5 (Turbopack, CSS modules served from /_next/) into the top-level `.intro h1`, not its copy inside `@media` | same, font-size | page.module.css rewritten, HMR applies it, 0 console errors |
| `init` then `clean` on create-next-app's own next.config.ts (double quotes, semicolons) | cmp | byte for byte; instrumentation-client.ts created, then removed |
| A plain folder with an index.html and a style.css (`npm init -y`, install, `init`, `serve`) | Alt+P on a heading, drag font-size, Cmd+S | style.css rule rewritten with rem kept, index.html untouched, `clean` restores, 0 console errors |
| A fresh create-vite React app with React Three Fiber, drei and `<mesh {...tune('scene.box', transform({ position, rotation }))}>` | drag the gizmo's Y arrow, Cmd+S | the cube follows the gizmo (it stood still before the snapshot fix), App.tsx gains only the new position, no `scale: [1, 1, 1]`; `vite build` has no editor code |
| A fresh create-expo-app (SDK 58, blank TypeScript) on web | `init`, `expo start --web`, Alt+T, nudge a radius, Cmd+S | the panel opens in the page (it went to the native runtime before), App.tsx rewritten, 0 console errors; `expo export --platform web` has no editor code |
| Production builds of both apps carry no editor code | grep dist and .next/static for `__MINI_EDITOR`, `data-me-src`, `mini-editor` | 0 matches |
| The script tag on a static page with no dev server starts in pick mode, and Copy puts the prompt on the clipboard | Playwright with clipboard permission | prompt names the element, prop and old and new value, 0 console errors |
| Saved CSS rules, CSS modules from Vite, Turbopack and webpack, `@media` copies, units, JSX style props and copy text | packages/mini-editor/test/style.test.ts, pick.test.ts | pass |

## Demo

| Claim | How | Result |
| --- | --- | --- |
| `/demo/?film=1` at 1920x1080: the clock waits for the first drawn frame (frame 0 is the posters), 6.7 s of scene edit (six anchors and a tangent handle), Save shown as an end card of real source (one row per point, changed numbers underlined, no wrapping), a 2.5 s before/after split that keeps moving, `window.__filmDone` at 15.0 s | tests/film.spec.ts | pass: scene edit over 6 s, 8 whole unwrapped end-card rows, split under 2.7 s, frames differ in the hold, 0 console errors |
| README loop: npm i, init and dev in a terminal, then Alt+P, pick the title, tune font size and letter spacing, Cmd+S, and grep showing the saved line; every output is real, from a fresh temp copy of scripts/flow/app | scripts/record-flow.mjs | docs/flow.mp4 0.37 MB, docs/flow.gif 1.0 MB (15 fps, 800 px), 20.8 s, saved `font-size: 40px; letter-spacing: -0.028em` in style.css, 0 console errors, mean pixel difference first vs last frame 0.27 of 255 |
| Demo film loop: the film plus a 5 s compare sweep, 20 s at 30 fps, the last 0.6 s crossfading into the first frame | scripts/record-loop.mjs | docs/loop.mp4 4.3 MB (H.264), docs/loop.gif 2.5 MB (the film alone, same crossfade, 8 fps, 480 px). Mean pixel difference first vs last frame: 3.8 (mp4), 3.0 (gif) of 255. The GIF links to the mp4's GitHub page, which plays it |
| A hand edit of tuned.ts while the demo is open (the AGENTS.md workflow) | tests/demo-hmr.spec.ts | adopted in under 5 s on / and /demo/, 30 frames in under 2 s straight after, no second-root error: one React root per page is reused across HMR |
| The /demo/ code card never wraps mid-tuple | tests/demo-hmr.spec.ts | every line one row high; long lines run under a fade |
| The "after" values in demo/src/tuned.ts were written by the tool's own Save, including the tangent handle on point 5 (pulled in scene mode) | dogfooded through the overlay | file diff vs demo/src/code/tuned.before.ts.txt |
| Poster backs read the right way round (mirrored texture on a back-face mesh) | docs/path-editor.png, docs/scene-edit.png | checked by eye |
| Every editor state, light and dark | docs/*.png | 14 screenshots, 0 console errors, checked by eye |

## Prior art compared

DialKit (Josh Puckett), leva, Tweakpane, lil-gui, Theatre.js, drei's controls and gizmos, react-three-editor, Onlook, Figma and Framer's easing and spring editors. None of the panel libraries write values back into source; Theatre.js saves to a JSON state file instead of the call site; Onlook rewrites JSX styles but has no tuning editors for springs, paths or 3D. mini-editor writes the literal at the exact `tune()` call site and strips to a literal in production. See docs/PLAN.md for the full comparison.
