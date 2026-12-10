# mini-editor

<a href="https://github.com/qbeka/mini-editor/blob/main/docs/flow.mp4"><img src="https://raw.githubusercontent.com/qbeka/mini-editor/main/docs/flow.gif" alt="Installing mini-editor in a Vite app, picking the title with Alt+P, tuning its font size and letter spacing, and Cmd+S writing them into style.css" width="800"></a>

## Give it to your agent

Paste this into your coding agent inside your project

```text
Add mini-editor to this project so I can tune values in the browser. Install it as a dev dependency from https://raw.githubusercontent.com/qbeka/mini-editor/main/cdn/mini-editor.tgz with this project's package manager, run `npx mini-editor init`, then read the mini-editor section it added to AGENTS.md and follow it from now on. Start the dev server and give me the URL.
```

## Or install it yourself

```sh
npm i -D https://raw.githubusercontent.com/qbeka/mini-editor/main/cdn/mini-editor.tgz
npx mini-editor init
```

Start your dev server, press Alt+P, click anything on the page, drag a row and press Cmd+S

`init` detects Vite, Next, Expo or plain HTML, wires the dev server as a dev-only overlay and adds a section to AGENTS.md. `--demo` also adds a badge with three tunables to your app. `npx mini-editor clean` puts every literal back and removes all of it.

## Try it on a page first

Nothing to install, this loads Pick into the open page and Copy hands what you tuned to your agent as a prompt

```html
<script src="https://cdn.jsdelivr.net/gh/qbeka/mini-editor@main/cdn/pick.js"></script>
```

Or save this as a bookmark and click it on any page

```text
javascript:(()=>{const s=document.createElement('script');s.src='https://cdn.jsdelivr.net/gh/qbeka/mini-editor@main/cdn/pick.js';document.head.append(s)})()
```

## Pick

<img src="https://raw.githubusercontent.com/qbeka/mini-editor/main/docs/pick.png" alt="The card title picked on the demo page, its font size dragged in the panel" width="800">

Alt+P or the pick button, then click an element. Its padding, gap, margin, type, colour, background, radius, border, shadow, opacity, blur, transition and position get rows read from the computed style. Save writes each value into the CSS rule that sets it, in that rule's unit, including CSS modules and the copy of a selector inside the `@media` block on screen. With no rule it writes the element's JSX `style` prop, and copy text goes into the JSX or HTML. The copy button next to Save puts every unsaved change on the clipboard as a prompt for your agent.

## Use

```tsx
import { motion } from 'motion/react'
import { tune, spring, bezier, path, samplePath } from '@qbeka/mini-editor'

export function Card() {
  const s = tune('card.spring', spring({ stiffness: 240, damping: 19 }))
  const ease = tune('card.ease', bezier(0.16, 1, 0.3, 1))
  const radius = tune('card.radius', 16, { min: 0, max: 32 })
  const tint = tune('card.tint', '#ffffff')
  return <motion.div transition={s} style={{ borderRadius: radius, background: tint }} />
}

const route = tune('carousel.path', path([[7, 3.2, -16], [-1.2, 0.6, -3.5], [3.2, -0.8, 2.2]]))
const { point, tangent } = samplePath(route, t)
```

A path point is `[x, y, z]`. Pull its tangent handle and Save writes `[x, y, z, hx, hy, hz]`; double-click the handle to go back to automatic.

Start the dev server, press Alt+T, drag, press Cmd+S. The new literal is written into that `tune()` call with the file's own formatting. Production builds compile `tune(id, v)` to `v`.

| Value | Editor |
| --- | --- |
| number, vector | scrub, type, ranges from `min`/`max`/`step` |
| `spring()` | response graph you drag, play, bounce and settle time |
| `bezier()` | handles with a ball preview and presets; the value is a Motion ease array, and in a string it is `cubic-bezier(…)` |
| colour, gradient | OKLCH plane, Oklab gradient stops, keeps the source format |
| box-shadow string | a preview, one dot per layer, X, Y, blur, spread, inset and the layer's colour |
| `path()` 2D and 3D | anchors and tangent handles; 2D drawn on its `data-tune` element, 3D in the live R3F scene over a ground grid. `useSceneEdit()` tells the app when to step back |
| `box()` | width, padding and radius handles drawn on the element |
| `transform()` | translate, rotate and scale gizmos in the R3F scene with `<TuneGizmos />` |
| `camera()` | frustum, eye and target you drag, plus the current view |
| `uniforms()` | a row per uniform, colours get the OKLCH plane |

Cmd+Z and Shift+Cmd+Z undo and redo, Alt+A captures a snapshot and `\` flips between A and B.

| Stack | Setup |
| --- | --- |
| Vite | `miniEditor()` from `@qbeka/mini-editor/vite` |
| Next 16 | `withMiniEditor(config)` from `@qbeka/mini-editor/next`, Turbopack or webpack |
| Expo / Metro | `withMiniEditor(config)` from `@qbeka/mini-editor/metro`; on web the panel opens in the page, for simulators at http://localhost:5199; phones need `{ devices: true }` |
| Plain HTML | `npm init -y` first when the folder has no package.json, then `npx mini-editor serve` |
| React Three Fiber | `<TuneGizmos />` from `@qbeka/mini-editor/r3f` inside `<Canvas>` |

Next and Expo save through a small server on port 5199. When another app holds it, the server takes the next free port and the page finds it. `MINI_EDITOR_PORT` picks a different start.

## Security

Saving answers localhost only. Every save must name a loopback host (`localhost`, `127.0.0.1`, `[::1]`, `*.localhost`), come from this machine and from the app's own page, and carry the session token, which the page reads from the server and which never appears in served JS. Saves only go to files inside the project that already hold the `tune()` call, with values shaped like the literal they replace.

A tunnel or another host can open the app but not save. Adding a name to Vite's `server.allowedHosts` (for cloudflared or ngrok) lets the page load there; saving stays localhost-only and the dev server says so once. To save through it too, opt in:

```ts
miniEditor({ allowRemote: ['.trycloudflare.com'] }) // true: every host Vite allows
```

```sh
npx mini-editor serve --allow-remote .trycloudflare.com   # '*': any host
```

That gives everyone who can open those hosts write access to the tuned values in your source, and the dev server warns on every start while it is on. Prefer a list of names: with `true` Vite's own host check is the only gate (Vite skips it under https), and `serve --allow-remote '*'` lets DNS rebinding in.

Next and Expo save through a sidecar on 127.0.0.1 that only answers the app's dev server port on localhost, 127.0.0.1 or [::1] (Next: `PORT`, `--port`, else 3000; Metro: `RCT_METRO_PORT`, `--port`, `server.port`, else 8081), its own panel page, and React Native apps, which send no Origin. Another local dev server's page is refused. If the app runs on another port, pass it as `{ appPort }`.

Expo on a physical phone: `withMiniEditor(config, { devices: true })` or `MINI_EDITOR_HOST=0.0.0.0`. The sidecar then listens on your network and the token is built into the bundle, so anyone on your network who can load it from Metro can save.

`serve` never sends dotfiles or dot-directories (`.env`, `.git`) and does not follow symlinks out of the folder.

## Develop

```sh
git clone https://github.com/qbeka/mini-editor
cd mini-editor
pnpm install
pnpm build
pnpm dev          # demo on http://localhost:5173, compare at /demo/, film at /demo/?film=1
pnpm test
pnpm e2e
pnpm check:name   # the npm name is free or points at this repo
pnpm pack:cdn     # rebuild cdn/mini-editor.tgz, the tarball the install line points at
```

Examples: `examples/vite-react` (5180), `examples/r3f` (5181), `examples/plain` (5182), `examples/next` (3010), `examples/expo`.

Screenshots of every editor are in [docs](https://github.com/qbeka/mini-editor/tree/main/docs), for example the [scene edit](https://raw.githubusercontent.com/qbeka/mini-editor/main/docs/scene-edit.png). Measurements are in [EVIDENCE.md](https://github.com/qbeka/mini-editor/blob/main/EVIDENCE.md).

MIT
