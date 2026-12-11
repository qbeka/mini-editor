import { UI_SPRING, UI_SPRING_SOFT } from './motion'

export const css = /* css */ `
:host { all: initial; }
.me {
  --bg: #ffffff;
  --sub: #f5f5f3;
  --fill: #e9e9e6;
  --fill-hi: #dededa;
  --line: rgba(17, 17, 17, 0.08);
  --line-hi: rgba(17, 17, 17, 0.14);
  --text: #141414;
  --muted: #7a7873;
  --faint: #b3b1ab;
  --accent: #2563eb;
  --accent-soft: rgba(37, 99, 235, 0.12);
  --x: #e5484d; --y: #2f9e5d; --z: #3e63dd;
  --ok: #2f9e5d;
  --shadow: 0 0 0 1px var(--line), 0 1px 2px rgba(0,0,0,0.04), 0 12px 32px -8px rgba(0,0,0,0.14);
  --sans: "Inter", "Geist", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  --mono: "Geist Mono", "JetBrains Mono", ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace;
  --spring: ${UI_SPRING.easing};
  --spring-ms: ${Math.min(280, UI_SPRING.ms)}ms;
  --spring-soft: ${UI_SPRING_SOFT.easing};
  --spring-soft-ms: ${Math.min(300, UI_SPRING_SOFT.ms)}ms;
  font-family: var(--sans);
  font-size: 12px;
  line-height: 16px;
  color: var(--text);
  -webkit-font-smoothing: antialiased;
  font-feature-settings: "cv11", "ss01";
  letter-spacing: -0.003em;
}
.me[data-theme="dark"] {
  --bg: #171717;
  --sub: #1f1f1f;
  --fill: #2b2b2b;
  --fill-hi: #363636;
  --line: rgba(255, 255, 255, 0.08);
  --line-hi: rgba(255, 255, 255, 0.16);
  --text: #ededed;
  --muted: #8e8c87;
  --faint: #5c5b58;
  --accent: #5b8cff;
  --accent-soft: rgba(91, 140, 255, 0.16);
  --shadow: 0 0 0 1px var(--line), 0 12px 40px -8px rgba(0,0,0,0.6);
}
@media (prefers-reduced-motion: reduce) {
  .me { --spring-ms: 0ms; --spring-soft-ms: 0ms; }
}
.me * { box-sizing: border-box; }
/* --me-scale on the <mini-editor> host scales the chrome crisply (CSS zoom re-lays out text, no bitmap scaling).
   On-element layers stay unscaled so they keep matching the page. */
.pill, .panel, .strip, .scenebar, .toast { zoom: var(--me-scale, 1); }
:where(.me) button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
:where(.me) input { font: inherit; color: inherit; }
.mono { font-family: var(--mono); font-size: 11px; letter-spacing: 0; font-variant-numeric: tabular-nums; }
/* Focus: one accent ring, drawn inside in-flow controls so scroll areas and drawers never clip it */
:where(.me) :focus { outline: none; }
:where(.me) :focus-visible { outline: 1.5px solid var(--accent); outline-offset: 2px; }
:where(.me) .rowhead:focus-visible, :where(.me) .bar:focus-visible { outline-offset: -1.5px; }
.panel:focus, .panel:focus-visible { outline: none; }

/* Panel */
.panel {
  position: fixed; right: 16px; bottom: calc(16px + var(--lift, 0px)); z-index: 2147483000;
  width: min(300px, calc(100vw / var(--me-scale, 1) - 24px)); max-height: min(78vh / var(--me-scale, 1), 720px, calc(100vh / var(--me-scale, 1) - 32px - var(--lift, 0px)));
  display: flex; flex-direction: column;
  background: var(--bg); border-radius: 14px; box-shadow: var(--shadow);
  transform-origin: 100% 100%;
  transition: transform var(--spring-ms) var(--spring), opacity 160ms ease-out, bottom var(--spring-soft-ms) var(--spring-soft);
}
.panel[data-open="false"] { transform: scale(0.94) translateY(6px); opacity: 0; pointer-events: none; }
/* Phone width: a compact sheet along the bottom, the page stays visible above it */
@media (max-width: 480px) {
  .panel { left: 8px; right: 8px; bottom: calc(8px + var(--lift, 0px)); width: auto; max-height: min(44vh / var(--me-scale, 1), 360px, calc(100vh / var(--me-scale, 1) - 16px - var(--lift, 0px))); transform-origin: 50% 100%; }
}
.pill {
  position: fixed; right: 16px; bottom: 16px; z-index: 2147483000;
  height: 32px; padding: 0 12px 0 10px; display: flex; align-items: center; gap: 8px;
  background: var(--bg); border-radius: 999px; box-shadow: var(--shadow);
  transition: transform var(--spring-ms) var(--spring), opacity 160ms ease-out;
}
.pill[data-open="true"] { transform: scale(0.9); opacity: 0; pointer-events: none; }
.pill:active { transform: scale(0.97); }
.pill .count { color: var(--muted); }
.glyph-logo { width: 14px; height: 14px; display: block; }

.head { height: 40px; flex: none; display: flex; align-items: center; gap: 2px; padding: 0 6px 0 14px; border-bottom: 1px solid var(--line); }
.head .title { font-weight: 550; flex: 1; display: flex; align-items: center; gap: 8px; }
.icon {
  width: 28px; height: 28px; border-radius: 8px; display: grid; place-items: center; color: var(--muted);
  transition: background-color 120ms, color 120ms, transform 120ms;
}
.icon:hover { background: var(--sub); color: var(--text); }
.icon:active { transform: scale(0.94); }
.icon:disabled { opacity: 0.35; pointer-events: none; }
.icon svg { width: 16px; height: 16px; display: block; }
.ab { width: auto; padding: 0 4px; gap: 7px; display: flex; font-family: var(--mono); font-size: 11px; }
.ab b { position: relative; font-weight: 500; width: 18px; height: 18px; line-height: 18px; text-align: center; border-radius: 5px; color: var(--muted); transition: background-color 120ms, color 120ms; }
.ab[data-live=""] b { color: var(--faint); }
.ab b + b::before { content: ""; position: absolute; left: -4px; top: 8.5px; width: 1px; height: 1px; border-radius: 50%; background: var(--faint); box-shadow: 0 0 0 0.5px var(--faint); }
.ab b[data-on="true"] { background: var(--text); color: var(--bg); }
.ab b::after { content: ""; position: absolute; right: -1px; top: -1px; width: 5px; height: 5px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 0 1.5px var(--bg); transform: scale(0); transition: transform var(--spring-ms) var(--spring); }
.ab b[data-unsaved="true"]::after { transform: scale(1); }
.icon.sm { width: 22px; height: 22px; border-radius: 6px; margin: -4px -4px -4px 0; }
.icon.sm svg { width: 14px; height: 14px; }

.icon[data-on="true"] { background: var(--accent-soft); color: var(--accent); }
.picked .group { align-items: center; padding-top: 8px; padding-bottom: 2px; color: var(--text); }
.picked .group .icon.sm { margin: -4px -6px -4px 0; }

/* Pick mode on the page */
.shprev { height: 88px; border-radius: 8px; background: #fff; box-shadow: inset 0 0 0 1px var(--line-hi); overflow: hidden; display: grid; place-items: center; margin-bottom: 4px; }
.shprev > div { box-sizing: border-box; border: 1px solid rgba(0, 0, 0, 0.04); }
.shprev > div { width: 84px; height: 44px; border-radius: 10px; background: #fff; }
.shmini { width: 14px; height: 14px; border-radius: 4px; background: #fff; }
.pickbox { position: fixed; left: 0; top: 0; z-index: 2147482999; pointer-events: none; border-radius: 3px; box-shadow: 0 0 0 1.5px var(--accent); }
.pickbox[data-picking="true"]:not([data-big="true"]) { background: var(--accent-soft); }
.pickbox[data-big="true"] { box-shadow: inset 0 0 0 2px var(--accent); }
.picktag { position: absolute; left: -1.5px; bottom: calc(100% + 4px); height: 20px; line-height: 20px; padding: 0 6px; border-radius: 5px; background: var(--accent); color: #fff; white-space: pre; font-size: 10.5px; }
.pickbox[data-flip="true"] .picktag { bottom: auto; top: calc(100% + 4px); }

.body { overflow-y: auto; overscroll-behavior: contain; padding: 6px 0 8px; scrollbar-width: thin; }
.group { padding: 10px 14px 4px; color: var(--muted); font-size: 11px; display: flex; justify-content: space-between; }

/* Rows */
.row { position: relative; margin: 2px 8px; border-radius: 9px; transition: background-color 120ms; }
.row[data-open="true"] { background: var(--sub); }
.rowhead {
  position: relative; height: 32px; display: flex; align-items: center; gap: 8px; padding: 0 8px 0 10px;
  border-radius: 9px; cursor: pointer; user-select: none; overflow: hidden;
}
.row:not([data-open="true"]) .rowhead:hover { background: var(--sub); }
.rowhead .label { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; position: relative; }
.rowhead .val { color: var(--muted); position: relative; white-space: nowrap; }
.dot { width: 5px; height: 5px; border-radius: 50%; background: var(--accent); flex: none; position: relative; transform: scale(0); transition: transform var(--spring-ms) var(--spring); margin-left: -2px; margin-right: -3px; }
.dot[data-on="true"] { transform: scale(1); }
.prev { flex: none; display: block; position: relative; }

.drawer { display: grid; grid-template-rows: 0fr; transition: grid-template-rows var(--spring-soft-ms) var(--spring-soft); }
.row[data-open="true"] .drawer { grid-template-rows: 1fr; }
.drawer > div { overflow: hidden; min-height: 0; }
.ed { padding: 4px 10px 10px; display: flex; flex-direction: column; gap: 8px; }
/* Reset: double-click the label. This button names the action for keyboards and screen readers. */
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.sr:focus-visible { clip-path: none; width: auto; height: 22px; top: 5px; right: 8px; padding: 0 8px; border-radius: 6px; background: var(--bg); box-shadow: 0 0 0 1px var(--line-hi); font-size: 11px; color: var(--text); outline: 2px solid var(--accent); outline-offset: 1px; z-index: 1; }

/* Scrub bar, the workhorse (number fields) */
.bar {
  position: relative; height: 28px; border-radius: 7px; background: var(--bg); overflow: hidden;
  display: flex; align-items: center; justify-content: space-between; padding: 0 9px;
  cursor: ew-resize; user-select: none; touch-action: none; box-shadow: inset 0 0 0 1px var(--line);
}
.row > .rowhead.bar { box-shadow: none; background: transparent; height: 32px; padding: 0 10px; }
.row:not([data-open="true"]) > .rowhead.bar:hover { background: var(--sub); }
.bar .fill { position: absolute; left: 0; top: 0; bottom: 0; background: var(--fill); pointer-events: none; }
.bar:hover .fill, .bar[data-drag="true"] .fill { background: var(--fill-hi); }
.bar .ticks { position: absolute; inset: 0; pointer-events: none; }
.bar .ticks i { position: absolute; top: calc(50% - 3px); width: 1px; height: 6px; margin-left: -0.5px; background: var(--line-hi); }
.bar span { position: relative; }
/* the label and the value hug their text: a click on either is not a click on the track */
.bar .k { flex: 0 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--muted); }
.bar > .mono { margin-left: auto; padding-left: 8px; white-space: nowrap; cursor: text; }
.bar:not(.rowhead) .dot { margin-right: 5px; }
.bar input.mono {
  position: relative; flex: 1 1 0; min-width: 0; width: 0; text-align: right; background: transparent; border: 0; outline: 0; padding: 0 0 0 8px;
  color: var(--text); caret-color: var(--accent); cursor: text;
}
.bar input.mono::selection { background: var(--accent-soft); }
.bar[data-typing="true"] { box-shadow: inset 0 0 0 1px var(--accent); cursor: default; }
.row > .rowhead.bar[data-typing="true"] { box-shadow: inset 0 0 0 1px var(--accent); }
.row > .rowhead.bar .k { color: var(--text); }

.grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.grid3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px; }
.grid4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; }
.grid4 .bar { padding: 0 6px; }
.axis-x .k { color: var(--x) !important; } .axis-y .k { color: var(--y) !important; } .axis-z .k { color: var(--z) !important; }
.sub { color: var(--muted); font-size: 11px; display: flex; justify-content: space-between; align-items: center; }

.plane { position: relative; }
.ed > .plane:first-child { margin-top: 4px; }
.huebar { position: relative; }
.plane .knob, .huebar .knob { position: absolute; width: 14px; height: 14px; margin: -7px 0 0 -7px; border-radius: 50%; pointer-events: none; border: 2px solid #fff; box-shadow: 0 0 0 1px rgba(0,0,0,0.3), inset 0 0 0 1px rgba(0,0,0,0.12); }
.huebar .knob { box-shadow: 0 0 0 1px rgba(0,0,0,0.22), 0 1px 2px rgba(0,0,0,0.18); }
svg .bh:focus-visible { outline: none; fill: var(--accent-soft); }
svg .camdot:focus-visible circle:first-child { fill: var(--accent-soft); }
.canvas { display: block; width: 100%; border-radius: 8px; background: var(--bg); box-shadow: inset 0 0 0 1px var(--line); touch-action: none; }
svg.canvas { overflow: visible; }

.seg { display: flex; background: var(--fill); border-radius: 7px; padding: 2px; gap: 2px; }
.seg button { flex: 1; height: 22px; border-radius: 5px; color: var(--muted); font-size: 11px; padding: 0 6px; transition: background-color 120ms, color 120ms; }
.seg button[data-on="true"] { background: var(--bg); color: var(--text); box-shadow: 0 0 0 1px var(--line), 0 1px 2px rgba(0,0,0,0.06); }
.row > .rowhead .seg { flex: none; }
.row > .rowhead .seg button { height: 22px; flex: none; min-width: 32px; }

.chips { display: flex; gap: 4px; flex-wrap: wrap; }
.chip { height: 22px; padding: 0 8px; border-radius: 6px; background: var(--bg); box-shadow: inset 0 0 0 1px var(--line); color: var(--muted); font-size: 11px; transition: color 120ms, box-shadow 120ms; }
.chip:hover { color: var(--text); box-shadow: inset 0 0 0 1px var(--line-hi); }
.chip[data-on="true"] { color: var(--text); box-shadow: inset 0 0 0 1px var(--text); }

.text { width: 100%; height: 28px; border-radius: 7px; border: 0; background: var(--bg); box-shadow: inset 0 0 0 1px var(--line); padding: 0 9px; outline: 0; }
.text:focus { box-shadow: inset 0 0 0 1px var(--accent); }
textarea.text { height: 96px; padding: 7px 9px; resize: vertical; }

/* Footer */
.foot { flex: none; height: 48px; display: flex; align-items: center; gap: 8px; padding: 0 8px 0 14px; border-top: 1px solid var(--line); }
.foot .status { flex: 1; color: var(--muted); }
.btn {
  height: 30px; padding: 0 12px; border-radius: 8px; background: var(--text); color: var(--bg) !important; font-weight: 500;
  display: flex; align-items: center; gap: 8px; transition: transform 120ms, opacity 120ms;
}
.btn:active { transform: scale(0.97); }
.btn:disabled { opacity: 0.3; pointer-events: none; }
.btn kbd { font-family: var(--mono); font-size: 10px; opacity: 0.55; }
.btn.ghost { background: transparent; color: var(--muted) !important; box-shadow: inset 0 0 0 1px var(--line); }

/* Save strip: pinned to the bottom, beside the panel (under it on narrow screens) */
.strip {
  position: fixed; bottom: 16px; right: 332px; z-index: 2147483001;
  max-width: calc(100vw / var(--me-scale, 1) - 16px - var(--strip-right, 332px)); width: max-content;
  display: grid; grid-template-columns: auto auto minmax(0, 1fr); column-gap: 0; row-gap: 2px;
  padding: 10px 14px; background: var(--bg); border-radius: 12px; box-shadow: var(--shadow);
  font-family: var(--mono); font-size: 11px; line-height: 18px; letter-spacing: 0; font-variant-numeric: tabular-nums;
  cursor: default; transform-origin: 100% 100%;
  animation: rise var(--spring-ms) var(--spring) both;
}
.strip[data-narrow="true"] { left: 12px; right: 12px; bottom: 12px; width: auto; max-width: none; grid-template-columns: auto auto minmax(0, 1fr); padding: 10px 12px; }
.strip[data-out="true"] { animation: sink 160ms cubic-bezier(0.4, 0, 1, 1) both; }
@keyframes rise { from { transform: translateY(8px) scale(0.98); opacity: 0; } }
@keyframes sink { to { transform: translateY(4px); opacity: 0; } }
.strip .sl { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: baseline; }
.strip .loc { color: var(--faint); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 18ch; margin-right: 14px; }
.strip .pre { color: var(--muted); white-space: pre; text-align: right; }
.strip .code { color: var(--muted); white-space: pre; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.strip[data-narrow="true"] .loc { max-width: 12ch; margin-right: 10px; }
.strip .gap { color: var(--faint); }
.strip .del { color: var(--faint); text-decoration: line-through; }
.strip .chg { position: relative; color: var(--text); white-space: pre; display: inline-block; }
.strip .chg::after {
  content: ""; position: absolute; left: 0; right: 0; bottom: 1px; height: 1.5px; border-radius: 1px; background: var(--ok);
  transform-origin: 0 50%; animation: underline var(--spring-ms) var(--spring) var(--d, 120ms) both;
}
@keyframes underline { from { transform: scaleX(0); opacity: 0; } }
.strip .cell { display: inline-block; width: 1ch; height: 18px; overflow: clip; vertical-align: top; }
.strip .cell[data-shrink="true"] { width: 0; animation: shrink var(--spring-ms) var(--spring) var(--d) both; }
.strip .cell[data-grow="true"] { animation: grow var(--spring-ms) var(--spring) var(--d) both; }
.strip .col { display: flex; flex-direction: column; transform: translateY(-18px); animation: roll var(--spring-ms) var(--spring) var(--d) both; }
.strip .col i { font-style: normal; height: 18px; }
.strip .col i:first-child { color: var(--faint); }
@keyframes roll { from { transform: translateY(0); } }
@keyframes shrink { from { width: 1ch; } }
@keyframes grow { from { width: 0; } }
.strip .sl.err { display: flex; align-items: baseline; }
.strip .err .loc { flex: none; }
/* errors wrap at a calm measure instead of stretching the token columns */
.strip .err .msg { max-width: 46ch; }
.strip .err .msg { min-width: 0; color: var(--muted); white-space: normal; }
.strip .err .msg b { font-weight: 500; color: #d93036; margin-right: 6px; }
.me[data-theme="dark"] .strip .err .msg b { color: #ff6369; }
.strip .err .loc::before { content: ""; display: inline-block; width: 5px; height: 5px; border-radius: 50%; background: #e5484d; margin-right: 6px; vertical-align: 1px; }
@media (prefers-reduced-motion: reduce) {
  .strip, .strip .col, .strip .cell, .strip .chg::after { animation: none; }
  .strip { animation: fade 120ms linear both; }
  .strip[data-out="true"] { animation: fade 120ms linear reverse both; }
}
@keyframes fade { from { opacity: 0; } }

/* Stage: a bigger canvas for paths */
.stage {
  position: fixed; z-index: 2147482999; left: 16px; bottom: 16px; top: 16px; right: calc(332px * var(--me-scale, 1));
  background: color-mix(in oklab, var(--bg) 82%, transparent); backdrop-filter: blur(10px) saturate(1.1);
  border-radius: 14px; box-shadow: var(--shadow); display: flex; flex-direction: column; overflow: hidden;
  animation: rise var(--spring-ms) var(--spring) both;
}
.stage .sh { height: 40px; display: flex; align-items: center; gap: 8px; padding: 0 8px 0 14px; border-bottom: 1px solid var(--line); flex: none; }
.stage .sh .title { flex: 1; font-weight: 550; }
.stage canvas { flex: 1; min-height: 0; width: 100%; display: block; touch-action: none; }

/* On-element handles for box tunables */
.boxlayer { position: fixed; inset: 0; pointer-events: none; z-index: 2147482998; }
.boxlayer .outline { position: absolute; outline: 1px solid var(--accent); outline-offset: 0; }
.boxlayer .pad { position: absolute; background: repeating-linear-gradient(45deg, var(--accent-soft) 0 4px, transparent 4px 8px); }
.boxlayer .h { position: absolute; pointer-events: auto; width: 10px; height: 10px; margin: -5px 0 0 -5px; border-radius: 3px; background: var(--bg); box-shadow: 0 0 0 1.5px var(--accent); touch-action: none; }
.boxlayer .h.edge-x { cursor: ew-resize; } .boxlayer .h.edge-y { cursor: ns-resize; }
.boxlayer .h.rad { border-radius: 50%; cursor: nwse-resize; }
.boxlayer .h.padh { width: 14px; height: 4px; margin: -2px 0 0 -7px; border-radius: 2px; background: var(--accent); box-shadow: none; cursor: ns-resize; }
.boxlayer .tag { position: absolute; transform: translateY(-100%); margin-top: -6px; padding: 2px 6px; border-radius: 5px; background: var(--accent); color: white; font-family: var(--mono); font-size: 10px; line-height: 14px; white-space: nowrap; }
.boxlayer .tag span { margin-left: 6px; opacity: 0.62; }

/* Gradient stops: the track is inset by the handle radius so stops never hang past the bar */
.gstops { position: relative; padding-bottom: 14px; }
.gbar { position: relative; height: 40px; border-radius: 8px; overflow: hidden; }
.gbar::after { content: ""; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px var(--line); pointer-events: none; }
.gstop {
  position: absolute; top: 33px; width: 14px; height: 14px; margin-left: -7px; border-radius: 4px; cursor: ew-resize; outline: none;
  box-shadow: 0 0 0 2px var(--bg), 0 0 0 3px var(--line-hi); transition: box-shadow 120ms;
}
.gstop[data-on="true"] { box-shadow: 0 0 0 2px var(--bg), 0 0 0 3.5px var(--text); }
.gstop:focus-visible { box-shadow: 0 0 0 2px var(--bg), 0 0 0 3.5px var(--accent); }

.toast { position: fixed; right: 16px; z-index: 2147483001; padding: 8px 12px; border-radius: 10px; background: var(--text); color: var(--bg); animation: rise var(--spring-ms) var(--spring) both; }
`
