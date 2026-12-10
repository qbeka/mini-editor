# mini-editor plan

## Goal
Petho's "little editors / disposable tools" idea, generalised. Any value that is annoying to tune in code or by prompt gets a purpose-built editor in dev, and Save writes the literal back into the exact call site. Production ships the plain literal.

## Research (inspiration)
- Petho's carousel editor (insp/mini/v.mp4, frames in scratchpad): white ground, light grey orthographic-ish grid, thin grey spline, cyan circle anchors and square tangent handles, RGB translate gizmo with plane squares, a live preview inset top left, and a compact settings panel on the right. The panel rows are full-width fill bars with the label left and a monospace value right, Off/On segmented toggles, and a "Version 1" picker with a copy button. Export is a copy button, not a write-back to source.
- Prior art (researched 9 Dec 2026, sources in EVIDENCE.md):
  - DialKit (Josh Puckett, MIT): closest. `useDialKit('Card', {...})` + `<DialRoot/>`, sliders, colour, spring (time and physics modes), easing, versions, a Vite helper that saves values into the declaring file. React/Solid/Svelte/Vue/vanilla. No paths, no 3D, no gizmos, no React Native; values are grouped per panel object rather than per call site.
  - leva (pmndrs): React panel, many inputs, bezier plugin, no write-back, React 19 friction, 100+ open issues.
  - Tweakpane + essentials: vanilla, cubic bezier blade, no spring, JSON export only.
  - lil-gui: tiny, numbers/colours only, save() to an object.
  - Theatre.js: keyframe studio with R3F bindings, saves a JSON state file, studio must be removed by hand before deploy.
  - drei TransformControls/PivotControls: gizmos only, you serialise yourself.
  - Tangent (small, magicast write-back, number/colour/easing), react-three-editor (archived 2023, ts-morph patches, the best precedent for scene write-back), Onlook (full visual editor).
  - Motion springs: duration+bounce or stiffness/damping/mass.
  - Petho's post replies could not be fetched (X returns 402), so nothing about his implementation is assumed.
- Where mini-editor goes further: one `tune()` per call site that works outside React (plain pages, frame loops, R3F, RN), editors for the shapes nobody covers (3D paths with a gizmo, in-scene transforms and cameras, springs you drag on the graph), token-level rewrites that keep comments and number style, the wrapper compiled out so the editor is provably zero bytes in prod, a remote panel for React Native, and `clean` to remove every trace.

## API (one function, typed helpers)
```ts
import { tune, spring, bezier, path } from '@qbeka/mini-editor'
const p    = tune('carousel.path', path([[0,0,0],[2,1,-1],[4,0,-3]]))
const s    = tune('card.spring', spring({ stiffness: 300, damping: 30 }))
const e    = tune('card.ease', bezier(0.2, 0.8, 0.2, 1))
const r    = tune('card.radius', 16, { min: 0, max: 40 })
const bg   = tune('hero.bg', '#f4f1ea')                       // colour inferred from the string
const g    = tune('hero.fade', 'linear-gradient(in oklab 90deg, #f6d5c8, #c9d8f0)')
```
- Kinds are inferred where unambiguous: number, boolean, colour string, gradient string, vec2/vec3, array of vecs = path. Helpers only where a shape is ambiguous: `spring`, `bezier`, `path` (options), `box`, `transform`, `camera`, `uniforms`.
- Helper results are directly usable values: `spring()` is a Motion transition object, `bezier()` is a Motion ease array whose `toString()` is `cubic-bezier(...)`, `transform()` spreads onto an R3F mesh, `box()` is a React style object, `uniforms()` is a three.js uniforms map mutated in place.
- `samplePath(p, t)` returns point and tangent along the Catmull-Rom curve (tiny, ships in prod because user code calls it).

## Runtime
- `@qbeka/mini-editor` resolves through export conditions: `development` gets the dev runtime, everything else gets a ~1 KB stub where `tune(id, v) => v`. The build plugins also strip the `tune()` wrapper so nothing of the store is referenced.
- Dev store: registry of tunables keyed by id, history (undo/redo, coalesced per drag), snapshots (A/B), dirty set, subscribe.
- Liveness: object/array values are mutated in place, so frame loops and module-level values update with no re-render. Inside React components the dev transform rewrites `tune(` to a hook (`useSyncExternalStore`) that returns a fresh copy per version, so props-diffing renderers (React DOM, R3F) see the change. Callbacks and module scope keep plain `tune`, which always returns the latest value.
- The overlay is loaded lazily with a dynamic import on the first `tune()` call in a browser, renders with Preact inside a shadow root (no style leakage, works on any page).

## Save (write-back)
- The client POSTs `{ id, value, kind, file? }` to `/__mini-editor/save`.
- The server locates the call by id (the dev transform injects the file as a hint, otherwise it scans the project for the id string, skipping node_modules), parses with @babel/parser (TS + JSX, and inline `<script>` blocks in .html), and walks the existing AST next to the new value. Only literal tokens that changed are replaced. When structure changes (a path point added), only that subtree is reprinted in the file's detected style (quotes, `.2` vs `0.2`, trailing commas, indent). Comments and formatting elsewhere are untouched by construction.
- Number precision per kind (positions 3 dp, stiffness integers, bezier 3 dp), trailing zeros trimmed.
- One handler serves every stack: Vite middleware, `mini-editor serve`, and a sidecar on port 5199 for Next and Metro.

## Adapters
- Vite: `miniEditor()` plugin. Dev: middleware + transform (file hint + React hook). Build: strip transform.
- Next: `withMiniEditor(config)`. Adds a webpack/turbopack loader (dev transform or strip) and starts the sidecar in dev.
- Expo/Metro: `withMiniEditor(metroConfig)` starts the sidecar in dev, Babel plugin strips in prod. React Native has no DOM, so the panel opens in a desktop browser (`http://localhost:5199`) and values stream to the device over a WebSocket. Same UI, remote mode.
- Plain HTML: `npx @qbeka/mini-editor serve` serves the folder, injects the runtime through the import map, handles save. `init` adds an import map pointing `@qbeka/mini-editor` at a vendored 1 KB stub so the page still works when hosted statically.
- R3F: `<TuneGizmos />` inside the Canvas draws in-scene editing: path anchors with a translate gizmo, transform gizmo, "use this view" for cameras.

## Overlay UI
- Floating panel bottom right, 300 px, collapses to a pill. Light and dark (follows `prefers-color-scheme`, toggle in panel). Inter for labels, Geist Mono for values. 1px hairlines, no shadows beyond one soft elevation, springs under 300 ms, reduced motion respected.
- Rows grouped by id prefix. Each row shows a glyph preview of its value (curve, spring sparkline, swatch, number). Click to open its editor inline. Path editors can expand into a larger stage.
- Editors: number (fill-bar scrub, Petho style), vec (scrub fields), bezier (handles + ball preview), spring (response graph you can drag, play), colour (OKLCH plane + hue strip), gradient (stops on a bar, Oklab preview), path (projected 3D viewport with grid, orbit, axis gizmo, add/delete points, top/front/side views), box (box-model diagram + handles drawn on the element tagged `data-tune`), transform/camera (vec fields + in-scene gizmo with R3F), uniforms (per-uniform rows).
- Keys: Alt+T toggle, Cmd+Z / Cmd+Shift+Z, Cmd+S save, Alt+A capture A, `\` flip A/B, Esc close editor.
- After save, a compact diff of the changed lines animates in.

## CLI
- `init`: detect stack (next, vite, expo, plain), install dependency, wire config, write the AGENTS.md section between markers.
- `serve [dir]`: plain HTML dev server with the editor.
- `clean` (alias `eject`): inline every `tune()` to its literal, drop imports, unwire config, remove the AGENTS.md section and the dependency.

## Demo (port 5173)
- R3F carousel of generated poster cards along a tuned 3D path, plus a spring/easing card. Before is a straight stiff default, after is the tuned and saved take. Drag-to-compare divider. Code diff animates in.
- `?film=1`: 15 s deterministic script on a steppable clock with a drawn cursor, `window.__filmDone = true` at the end.

## Tests
- Vitest: rewrite round-trips across code styles, idempotency, strip transform, store history/snapshots, kind inference, CLI init/clean on fixture projects.
- Bundle test: production Vite build contains zero editor bytes (no store/overlay markers, size within the helper budget).
- Playwright e2e: drag a handle, save, assert the exact bytes on disk. Frame timing during drag.

## Decisions
- Paths are a chain of cubic Beziers. An anchor is `[x, y(, z)]` with an automatic Catmull-Rom tangent, or `[x, y(, z), hx, hy(, hz)]` once its tangent handle is pulled (the handle is mirrored). Handles live inside the point so the literal stays one array and every layer (store, transport, rewrite, clean) handles them as plain arrays. Double-click a handle to go back to automatic.
- Preact in a shadow root for the overlay so plain HTML pages work and app CSS cannot leak in.
- Locate by id at save time rather than trusting line numbers, so saves still land after the file was edited by hand or by an agent.
- Expo on device is remote-panel only; the in-app overlay is web-only.
- Diff card sits above the panel when there is room and beside it otherwise, so it never leaves the viewport.
- Shortcut handler registers once and reads live state; Save reads `store.dirty()` directly so Cmd+S works before the throttled re-render.
- Path editing quantises by extent: pixel paths snap to whole units, scene paths to 0.001, so saved literals stay short.
- Next: the adapter returns a phase function (NODE_ENV is not a reliable signal), aliases `@qbeka/mini-editor` to `@qbeka/mini-editor/dev` in dev, and uses separate browser (hooks) and server (no hooks) loader rules.
- `sideEffects` lists the dev, native and panel entries; with `false` bundlers dropped the boot import.
- The sidecar reuses an already-running instance because Next and Metro load the config more than once.
- Plain HTML: `init` vendors a 1.8 KB production stub and an import map; `serve` rewrites the map to the dev runtime on the fly, so the same page works with and without the editor.

## Round 2 (review r1)
- Published as `@qbeka/mini-editor` (the unscoped name belongs to an unrelated package). Product and repo stay mini-editor.
- R3F paths are edited in the live scene: Expand becomes "Edit in scene", the panel steps aside, a thin translucent bar keeps Done and Save, and anchors plus tangent handles are dragged directly while the cards keep flowing.
- The 3D gizmo is our own: one arrow per axis, plane handles at a quarter of the axis, about 90px on screen, depthTest off and drawn last, an axis facing the camera fades out. TransformControls stays only for rotate and scale.
- 2D paths are drawn on their `data-tune` element in its pixel space; the panel view frames that element with 8% padding and shows a ring instead of a 3-axis gizmo.
- Poster backs use a mirrored copy of the texture so text reads the right way from both sides.
- The film ends on a hard cut to a before/after split with each take framed in its own half, the cards flowing and the source strip held.

## Round 3 (review r2)
- Scene edit borrows the inspiration's spatial grammar: a fading ground grid half a unit under the lowest anchor with the world X and Z axes, dashed drop lines with a foot mark per anchor, a 2px screen-space curve over a white halo, anchors with a white ring so they read over any poster. `useSceneEdit()` from `@qbeka/mini-editor/r3f` lets the app step back while editing; the demo fades its posters to 30%.
- No duplicate editors: a path drawn on its element or in the R3F scene gets only a point stepper and the numbers in the drawer; the mini view stays as the fallback when there is nowhere else to draw.
- An open path's first and last anchors show only the handle that shapes a segment (`handleSigns`).
- Camera rows show a small orbit picture of the frustum, eye and target; the eye and target drag across the ground.
- The film clock waits for the first drawn frame, so frame 0 is the hero. 6.7 s of the 15 s is the scene edit, the split holds 2.5 s.
- The README leads with a 20 s loop (film plus a compare sweep) recorded by `scripts/record-loop.mjs`, referenced by absolute raw.githubusercontent URLs so it also renders on npm.

## Round 4 (review r3)
- Number fields: a click types, a drag scrubs past 3 px, a label double-click resets, Cmd/Ctrl+Z works whenever the panel is open.
- Saving is localhost-only: tunnel and `allowedHosts` Hosts get no token unless `miniEditor({ allowRemote })` or `serve --allow-remote` says so, with a warning on every start. The sidecar is pinned to the app's port; `serve` refuses dotfiles and symlinks out of the root.
- The demo keeps one React root across HMR, so a hand edit of tuned.ts is adopted without a freeze.
- The film ends on the saved lines as real source; the save strip starts on a token boundary and stays on one line; the loop crossfades back to its first frame; the GIF is under 3 MB.
- Keyboard and aria for rows, sliders, the colour plane, bezier handles, the spring graph, path points and camera handles.
