// Onboarding's own CSS: the arrangement alone, in the Design System's tokens. The view frame already holds the tokens,
// the stylesheet and every control's look. With reduced motion every duration is 0, so nothing here moves.
const base = `
html, body { block-size: 100%; margin: 0; }
body { background: var(--frontier-color-background); }
h1 { font-size: var(--frontier-font-size-heading-3); margin: 0; }
p { margin: 0; }
.problem { color: var(--frontier-color-danger); font-size: var(--frontier-font-size-small); }
[hidden] { display: none !important; }
`;

export const checklistCss = `${base}
.checklist { box-sizing: border-box; min-block-size: 100%; padding: var(--frontier-space-5) var(--frontier-space-4); display: grid; gap: var(--frontier-space-4); align-content: start; background: var(--frontier-color-surface-sunken); }
.checklist header { display: grid; gap: var(--frontier-space-2); padding-inline: var(--frontier-space-2); }
.lead, .count { color: var(--frontier-color-text-muted); font-size: var(--frontier-font-size-small); }
progress { inline-size: 100%; block-size: 6px; }
.problem, .all { padding-inline: var(--frontier-space-2); }
ol { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--frontier-space-1); }
li { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; border-radius: var(--frontier-radius-large); padding-inline-start: var(--frontier-space-3); }
li > input { margin-block-start: calc(var(--frontier-space-3) + 2px); }
button.item { display: grid; gap: 2px; inline-size: 100%; block-size: auto; min-block-size: 44px; padding: var(--frontier-space-3); text-align: start; font-weight: inherit; color: inherit; background: transparent; border: none; box-shadow: none; white-space: normal; justify-content: start; justify-items: start; border-radius: var(--frontier-radius-large); }
button.item:hover, button.item:active { background: transparent; }
li:hover { background: var(--frontier-color-hover); }
.title { font-weight: 600; }
.summary { color: var(--frontier-color-text-muted); font-size: var(--frontier-font-size-small); line-height: 1.4; }
.here { display: none; color: var(--frontier-color-primary-text); font-size: var(--frontier-font-size-caption); font-weight: 600; }
li[data-current] { background: var(--frontier-color-selected); }
li[data-current] .here { display: block; }
li[data-next] { box-shadow: inset 0 0 0 1px var(--frontier-color-divider); }
li[data-done] .title { color: var(--frontier-color-text-muted); font-weight: 500; }
li[data-done] .summary { display: none; }
li[aria-busy] { opacity: 0.7; }
`;

// The guide's presence: its rings over one another in the theme's own colors, and a glow behind as bright as it is loud.
export const presenceCss = `
.presence { --loudness: 0; flex: none; align-self: center; inline-size: 140px; block-size: 140px; isolation: isolate; }
.presence svg { display: block; inline-size: 100%; block-size: 100%; overflow: visible; }
.presence .glow { fill: var(--frontier-color-swatch-teal); opacity: calc(0.12 + var(--loudness) * 0.3); transform-origin: center; transform: scale(calc(1 + var(--loudness) * 0.35)); filter: blur(14px); }
.presence .ripple { fill: none; stroke: var(--frontier-color-swatch-teal); stroke-width: 2; }
.presence path { stroke-width: 1; stroke-opacity: 0.5; }
.presence stop:first-child { stop-opacity: 0.1; }
.presence stop:last-child { stop-opacity: 0.5; }
.presence radialGradient:nth-of-type(1) stop { stop-color: var(--frontier-color-swatch-green); }
.presence radialGradient:nth-of-type(2) stop { stop-color: var(--frontier-color-swatch-teal); }
.presence radialGradient:nth-of-type(3) stop { stop-color: var(--frontier-color-swatch-blue); }
.presence radialGradient:nth-of-type(4) stop { stop-color: var(--frontier-color-swatch-violet); }
.presence radialGradient:nth-of-type(4) stop:first-child { stop-color: color-mix(in oklch, var(--frontier-color-swatch-violet), white 85%); stop-opacity: 0.9; }
.presence path:nth-of-type(1) { stroke: var(--frontier-color-swatch-green); }
.presence path:nth-of-type(2) { stroke: var(--frontier-color-swatch-teal); }
.presence path:nth-of-type(3) { stroke: var(--frontier-color-swatch-blue); }
.presence path:nth-of-type(4) { stroke: var(--frontier-color-swatch-violet); }
`;

export const guideCss = `${base}${presenceCss}
body { overflow: hidden; }
.guide { block-size: 100vh; display: flex; flex-direction: column; }
.guide > header { display: flex; align-items: center; gap: var(--frontier-space-2); padding: var(--frontier-space-3) var(--frontier-space-5); }
.guide > header > * { margin: 0; }
.guide > header h1 { flex: 1; }
.lines { flex: 1; min-block-size: 0; overflow-y: auto; overscroll-behavior: contain; }
.lines > ol { list-style: none; margin: 0 auto; padding: var(--frontier-space-3) var(--frontier-space-5) var(--frontier-space-5); max-inline-size: 720px; box-sizing: border-box; min-block-size: 100%; display: flex; flex-direction: column; gap: var(--frontier-space-4); justify-content: flex-end; }
.line { display: grid; gap: var(--frontier-space-2); max-inline-size: 92%; justify-items: start; overflow-wrap: anywhere; animation: arrive var(--frontier-duration-page) var(--frontier-easing); }
@keyframes arrive { from { opacity: 0; transform: translateY(6px); } }
.line p { line-height: var(--frontier-line-height-body); white-space: pre-wrap; }
.line[data-who="guide"] .words { font-size: calc(var(--frontier-font-size-body) * 1.08); }
.line[data-who="person"] { align-self: flex-end; background: var(--frontier-color-fill); padding: var(--frontier-space-3) var(--frontier-space-4); border-radius: var(--frontier-radius-large); }
.line[data-who="picked"] { align-self: center; color: var(--frontier-color-text-muted); font-size: var(--frontier-font-size-small); text-align: center; justify-items: center; }
.line[data-who="picked"] p { border-radius: 999px; background: var(--frontier-color-surface-sunken); padding: var(--frontier-space-1) var(--frontier-space-4); }
.guide[data-new] { justify-content: center; }
.guide[data-new] > header { position: absolute; inset-block-start: 0; inset-inline: 0; }
.guide[data-new] .lines { flex: 0 1 auto; }
.guide[data-new] > .presence { inline-size: 190px; block-size: 190px; margin-block-start: var(--frontier-space-5); }
@media (max-height: 640px) {
  .presence, .guide[data-new] > .presence { position: absolute; inset-block-start: var(--frontier-space-1); inset-inline-start: var(--frontier-space-4); inline-size: 44px; block-size: 44px; margin: 0; }
  .guide > header h1 { padding-inline-start: 44px; }
}
.guide[data-new] .line { max-inline-size: 100%; gap: var(--frontier-space-4); }
.guide[data-new] .line .words { font-size: var(--frontier-font-size-heading-3); line-height: 1.4; text-wrap: pretty; }
.steps { display: flex; flex-wrap: wrap; gap: var(--frontier-space-1) var(--frontier-space-4); }
.steps small { display: inline-flex; align-items: center; gap: var(--frontier-space-1); color: var(--frontier-color-text-muted); font-size: var(--frontier-font-size-small); }
.steps svg { inline-size: 14px; block-size: 14px; fill: none; stroke: var(--frontier-color-success); stroke-width: 2.5; }
.held { color: var(--frontier-color-text-muted); font-size: var(--frontier-font-size-small); }
.offer { display: grid; gap: var(--frontier-space-3); inline-size: 100%; margin-block-start: var(--frontier-space-2); }
.offer small:empty, .offer ul:empty { display: none; }
.offer .buttons { display: flex; flex-wrap: wrap; gap: var(--frontier-space-2); }
.offer ul { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--frontier-space-1); max-block-size: 260px; overflow-y: auto; }
.offer li button { inline-size: 100%; block-size: auto; min-block-size: 44px; display: grid; gap: 0; justify-items: start; text-align: start; justify-content: start; white-space: normal; padding: var(--frontier-space-2) var(--frontier-space-3); }
.offer small, .note { color: var(--frontier-color-text-muted); font-size: var(--frontier-font-size-small); }
.composer { inline-size: calc(100% - 2 * var(--frontier-space-5)); max-inline-size: 720px; margin: 0 auto; box-sizing: border-box; display: grid; gap: var(--frontier-space-2); }
.composer:focus-within { box-shadow: var(--frontier-shadow-raised), 0 0 0 2px var(--frontier-color-focus-ring); }
.composer textarea { border: none; background: transparent; box-shadow: none; outline: none; resize: none; padding: 0; min-block-size: calc(var(--frontier-line-height-body) * 1em); max-block-size: 30vh; inline-size: 100%; field-sizing: content; }
.composer .row { display: flex; align-items: center; gap: var(--frontier-space-2); }
.composer .heard { flex: 1; min-inline-size: 0; font-size: var(--frontier-font-size-small); color: var(--frontier-color-text-muted); overflow-wrap: anywhere; }
.composer .heard:not([data-words]) { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.composer .heard[data-words] { color: var(--frontier-color-text); font-style: italic; }
button.talk[aria-pressed="true"] { background: var(--frontier-color-primary); color: var(--frontier-color-on-primary); }
button.talk[data-listening="hearing"] { box-shadow: 0 0 0 4px var(--frontier-color-selected); }
.note { inline-size: calc(100% - 2 * var(--frontier-space-5)); max-inline-size: 720px; margin: var(--frontier-space-2) auto var(--frontier-space-4); line-height: 1.45; }
.note details > summary { cursor: pointer; }
@media (max-width: 420px) { .guide > header, .lines > ol { padding-inline: var(--frontier-space-3); } .composer, .note { inline-size: calc(100% - 2 * var(--frontier-space-3)); } }
`;
