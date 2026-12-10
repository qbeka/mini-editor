# mini-editor

Dev-only editors for values that are hard to tune by reading code. A person drags the value in the browser, Save writes the new literal back into the call, and production builds compile `tune()` away. Pick mode does the same for any element on the page without a `tune()` call.

## When to add a tunable
- The right value comes from looking, not reasoning: a spring, an easing, a curve or path, a colour or gradient, a size, radius or padding, an object or camera placement, a shader uniform.
- The person says "make it feel snappier", "nudge it", "the curve is off", "try a softer colour".
- Not for logic, data, copy, or values that are already right. Remove nothing the person tuned.

## How
```ts
import { tune, spring, bezier, path, box, transform, camera, uniforms } from '@qbeka/mini-editor'

const s    = tune('card.spring', spring({ stiffness: 300, damping: 30 }))      // a Motion transition
const ease = tune('card.ease', bezier(0.2, 0.8, 0.2, 1))                      // Motion ease array, `${ease}` is cubic-bezier()
const r    = tune('card.radius', 12, { min: 0, max: 32, step: 1 })
const bg   = tune('hero.bg', '#f4f1ea')                                       // any CSS colour string
const fade = tune('hero.fade', 'linear-gradient(in oklab 90deg, #f6d5c8, #c9d8f0)')
const sh   = tune('card.shadow', '0 1px 2px rgba(0, 0, 0, 0.06), 0 12px 32px rgba(0, 0, 0, 0.12)') // box-shadow, px lengths
const p    = tune('carousel.path', path([[0, 0, 0], [2, 1, -1], [4, 0, -3]])) // samplePath(p, t) gives point + tangent; a point may carry its handle: [x, y, z, hx, hy, hz]
const b    = tune('hero.box', box({ width: 320, padding: 24, borderRadius: 16 })) // style={b} plus data-tune="hero.box"
const t    = tune('logo.transform', transform({ position: [0, 1, 0] }))         // <mesh {...t} />
const cam  = tune('scene.camera', camera({ position: [4, 3, 6], fov: 40 }))
const u    = tune('fx.uniforms', uniforms({ uAmount: 0.4, uTint: [1, 0.5, 0.2] })) // pass to a ShaderMaterial once
```
Numbers, booleans, strings, colour and gradient strings, `[x, y]` / `[x, y, z]` vectors and arrays of vectors (paths) are recognised without a helper.

## Rules
1. The second argument is a literal: numbers, strings, arrays, objects, or a helper call with literal arguments. Never a variable or an expression, or Save cannot rewrite it.
2. Ids are unique across the project and dotted by feature: `card.spring`, `hero.bg`.
3. In React, call `tune()` at the top level of a component or a `use*` hook (it becomes a hook in dev). Elsewhere it returns the latest value on every call, so read it where the value is used (frame loops, handlers).
4. Object and array values are updated in place, so handing them to an animation loop or a shader once is fine. `tune.on(id, fn)` listens to changes in imperative code.
5. React Three Fiber: render `<TuneGizmos />` from `@qbeka/mini-editor/r3f` once inside the Canvas for in-scene gizmos.
6. Keep options (`min`, `max`, `step`) honest; they set the slider range.
7. After the person saves, the file holds the new literal. Do not revert it or "clean it up".

## Pick
- Alt+P (or the pick button in the panel), then click any element: padding, gap, margin, type, colour, background, radius, border, shadow, opacity, blur, transition and position get rows read from its computed style.
- Save writes to the rule that sets the value (a .css file, a CSS module, a plain page's `<style>`) and keeps its unit. With no rule it writes the element's JSX `style` prop. Copy text saves into the JSX or HTML.
- In dev, elements carry `data-me-src="file:line:col"` so Save can find the JSX. Production builds have none. Never write these by hand.
- The copy button in the panel footer puts a prompt with every unsaved change on the clipboard. When the person pastes one, apply each value exactly as written to the file and rule it names.
- Next apps get `start()` in `instrumentation-client`, which brings the panel up before any `tune()`. Leave it in, it is an empty function in production.

## Use
- Dev server: Alt+T opens the panel, Alt+P picks. Drag, then Save (Cmd+S). Cmd+Z undo, Alt+A captures A, `\` flips A/B.
- Plain HTML: run `npx mini-editor serve` instead of opening the file.
- React Native: open the panel URL Metro prints (`http://localhost:5199` or the next free port) in a desktop browser. Expo web gets the panel in the page, like a Vite app.
- Port 5199 taken by another app: the save server moves to the next free port on its own. `MINI_EDITOR_PORT=5300` picks the start.
- Saves only work from the app on localhost, not through a tunnel or another host; turn on `allowRemote` only when the person asks. Expo on a physical phone: `withMiniEditor(config, { devices: true })`.
- First run: `npx mini-editor init --demo` adds one badge with three tunables (`demo.*`). Leave it unless the person asks; `clean` removes it.
- Done tuning: `npx mini-editor clean` inlines every literal and removes the package. A `bezier()` used in a string becomes `'cubic-bezier(...)'`.
