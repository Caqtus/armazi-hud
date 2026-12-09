![Armazi Hud](./cover.png)

<!-- armazi-hud: release history lives in the Changelog below, git tags, GitHub Releases, and npm - not in commit messages. -->

<!-- repo-stats:begin -->
<!-- MANAGED BLOCK, auto-maintained by the odometer workflow (reusable GitHub Action). AI tools: when you regenerate or rewrite this file, do NOT copy, keep, edit, or reformat this block — the numbers are a static snapshot. Omit this whole block from your output; the workflow re-adds it automatically. -->

**Total clones:** 1,594 (github: 585 · npm: 1,009) · **Repo views:** 404

[Full stats](stats/README.md)
<!-- repo-stats:end -->

# armazi-hud

A live status strip (HUD) for the DeepSeek Harness (DSH) web GUI.
It sits in the conversation dock and renders **existing** session state —
thinking, tool activity, runtime metrics, todos, compaction — as a compact
collapsible strip. It changes nothing about the model: **no prompts, no new
tools, zero dependencies, zero LLM cost.**

By [Caqtus](https://github.com/Caqtus) · MIT · DSH 0.2.x (web platform)

> [!WARNING]
> **GPU usage:** browser-side only — **no model calls, zero token cost**.
> - **HW accel on:** the small pulse animations (live dot, compaction bar, tool icon) are GPU-composited and cheap.
> - **HW accel off:** the HUD detects software rendering on load and switches to **fully static** — no animations.
> - Also pauses when the tab is hidden; honors `prefers-reduced-motion`.
> - To minimize GPU usage, switch off **Chrome hardware acceleration** (Settings → System) and/or **Windows animations** (Settings → Accessibility → Visual effects) — either alone is enough.
>
> *Tested on:* Windows 10 + Chrome — HW accel on and off, verified live in the DSH web GUI (2026-12-09).

## What it does

Armazi-hud gives you a constant, at-a-glance readout of what the session is
doing — and how it's costing in time and context — without asking the model
for anything. The strip has two states: a one-line summary by default, and a
full detail view one click away.

## Where it lives

In the DSH **web GUI**, the HUD renders inside the conversation pane, in the
reserved dock strip **right above the message input box**. It takes exactly
one slot (`conversation.input.dock`), appears in every conversation, and
removes itself cleanly when disabled. Nothing else in the interface changes.

![The HUD in context — the strip right above the message input box, inside the conversation pane](./screenshots/where-it-lives.png)

## Screenshots

### The one-liner, at a glance

Every activity type is a dot with its count — thinking in soft pink, then
bash, read, edit, skill, grep, search, and more:

![Collapsed HUD strip](./screenshots/strip-collapsed.png)

While the session runs, the dots light up per activity family, so the shape
of the work reads in a single glance:

![Collapsed HUD strip with per-activity colors](./screenshots/strip-colored.png)

### One active, the rest gray

When one state is running, it keeps its color — the active chip stays lit
green while every other chip drops to gray, so the strip tells you exactly
where the session's attention is right now:

![HUD with the active chip lit and all other chips dimmed gray](./screenshots/active-green.png)

### Fresh session, fresh numbers

A brand-new session starts with nothing to show yet: just the thinking dot,
compaction at ×0, and the details button. The HUD only ever shows data that
belongs to the session in front of you — no counts carried over from other
conversations:

![New session HUD: thinking dot, compaction at ×0, details button](./screenshots/fresh-session.png)

### Realtime tool data — and the rest dim

The strip is **live**: the per-tool counts are real session numbers that
refresh as work happens. And while one activity is active (here: thinking —
the lit green chip at `×73`), the HUD keeps it bright and **dims all the
other chips**, so the active thing always stands out against the quiet ones:

![HUD strip with realtime tool counts; thinking active, the other chips dimmed](./screenshots/tools-dimmed.png)

### Compaction timer

When the session's context is being compacted, the HUD shows a **live timer**
— compactions this session plus elapsed time (`×8 + 00:23`), the amber chip
lit while it runs and the other activities dimmed:

![Compaction timer in the HUD strip](./screenshots/compaction-timer.png)

When the compaction ends, the strip holds the **exact final duration** for a
few seconds before settling back to the plain count.

### The full picture

One click on **details** and the strip unfolds into:

![Expanded HUD view with thinking row, metrics and per-tool activity](./screenshots/expanded-view.png)

- **Thinking row** — a live preview of the latest reasoning/text, beside the
  current todo state
- **Metrics row** — model tag, throughput (tok/s), context pressure
  (used / limit with %), turn duration, subagent count
- **Tool activity** — per-tool counts with relative weight bars, and for each
  tool its most recent action with cost (e.g. `edit ×70 · 495 s · +435 −60`)

Everything shown is **read-only presentation** of data DSH already computes.
The HUD never sends, edits, retries, or queues anything — model behavior is
byte-identical with or without it installed.

## Install

Armazi-hud is **published on npm as `armazi-hud`** (zero dependencies, MIT)
and also lives on **GitHub** (`Caqtus/armazi-hud`). It ships as a DSH
**bundle** — a one-row patch file plus the `dsh.bundle` marker — so one
install step **selects and enables** it: no manual profile wiring.

### Easiest — the GUI's Plugins page (npm)

1. Prerequisites: Node.js + npm, and DSH **0.2.x** with the web platform
   (`dsh web`) — the plugin itself needs nothing else.
2. In the DSH web sidebar, open **Plugins** → **Add plugin**.
3. Enter the npm name **`armazi-hud`** — DSH resolves and installs it from
   the npm registry.
   (Alternatively: the Git address **`https://github.com/Caqtus/armazi-hud`**
   or an absolute path to a local tarball / clone.)
4. Click **Install** and confirm — the bundle is **selected and enabled
   automatically**; the HUD is **on by default**.
5. Reload the web page. The HUD strip appears above the message input.

> **pnpm note:** adding, updating, or removing a bundle makes DSH spawn
> `pnpm`. If your DSH runs in a container without pnpm, the install fails
> with `spawn pnpm ENOENT` — install it once with
> `docker exec -u root <container> npm i -g pnpm`.
> **Turning the HUD on/off does NOT need pnpm** — only add/update/remove do.

### Command line

```sh
npm install armazi-hud                                # from npm (published)
dsh plugin add armazi-hud                             # DSH-native equivalent (same package)
dsh plugin add https://github.com/Caqtus/armazi-hud   # from GitHub
dsh plugin add /path/to/armazi-hud-<version>.tgz      # local tarball (any released version)
```

Any of these installs and selects the bundle in one step; reload the GUI
(restart DSH if hot reload is off) and the strip is live.

> The plugin declares `engines.dsh: "0.2.x"` — if your DSH build's
> plugin-manager gate refuses, ask the operator for a version exemption for
> `armazi-hud`; the plugin is presentation-only and holds nothing a DSH
> upgrade could break.

## On / off — the two working switches

Once installed, the HUD is **on by default**. You can turn it off — and back
on — two ways, both from **Settings → Plugins**, no restart, no pnpm:

1. **The card switch** (the big switch on the armazi-hud card) — the *bundle*
   switch: **off** removes the HUD from the live composition entirely; **on**
   restores it.
2. **The row switch** (the small switch on the armazi-hud row under the card)
   — the *component* switch: **off** stops the HUD while keeping it
   installed; **on** re-enables it.

Both switches were verified on a live DSH install, both directions: off
stops the strip, on brings it back, and the profile stays clean in every
state (no leftover state rows).

> **No switch visible on the card or the row?** The GUI only renders
> working switches for *selected* bundles. If a HUD install shows neither
> switch — or the card switch silently does nothing — the bundle was wired
> in without being selected (e.g. hand-added to a profile). Selecting the
> bundle fixes both: that is exactly the "not responding to the plugin
> on/off switch" issue documented in **0.1.3**.

## Under the hood

- `lib/index.js` — host-side no-op entry (required by the plugin contract)
- `lib/client.js` — the whole plugin: styles, render, dock mounting
- `cordis.patch.yml` — the one-row bundle entry the package points to
- `smoke.js` — a 12-case headless render smoke test (`node smoke.js`)

Pure CSS + DOM, no runtime dependencies, no network calls, no state written.

## Changelog

- **0.1.5** — **README-only release.** Compact, bullet-point GPU-usage
  warning (HW-accel on/off behaviour, hidden-tab pause,
  `prefers-reduced-motion`) plus the tip that switching off Chrome hardware
  acceleration and/or Windows animations keeps GPU usage minimal. Version
  standardised: `package.json` is now the single source of truth — the
  tarball install example no longer pins a version. No code change from
  0.1.4.
- **0.1.4** — **GPU-comfort & software-render mode.** A one-time WebGL
  renderer probe detects when the browser is in software rendering mode
  (hardware acceleration off — SwiftShader / llvmpipe / "Basic Render
  Driver") and switches the HUD to **fully static rendering**: the three
  pulse animations (live dot, compaction bar, active-tool icon) are removed,
  eliminating the HUD's only continuous compositor work. Also: all
  animations pause while the tab is hidden, timer re-renders are skipped
  then, and `prefers-reduced-motion` is honored. Verified live on Windows
  10 + Chrome, both hardware-acceleration states. Tick interval unchanged
  (1 s); no model-side changes, no new dependencies.
- **0.1.3** — **Fixed: armazi-hud not responding to the plugin on/off
  switch.** Root cause: the GUI only renders working switches for *selected*
  bundles — an unselected (hand-wired) install had a silent no-op card switch
  and no row switch at all. 0.1.3 documents the working wiring (bundle
  selected + on by default — the same arrangement as the reference
  **dsh-pocket** bundle), both working switches (card = bundle, row =
  component), and the pnpm caveat (add/update/remove only — not toggling).
  Both switches verified live, both directions, no restart, clean profile in
  every state. No code change from 0.1.2 — the fix is the documented,
  verified wiring.
- **0.1.2** — npm one-line install; version consistency across the package;
  `latest` tag moved here.
- **0.1.1 / 0.1.0** — first public npm release (16-file package, 12-case
  smoke suite, MIT).

## License

MIT — see [LICENSE](./LICENSE).
