// Smoke test for armazi-hud lib/client.js
// - stubs window.__ModuleLoader__.load and a faithful fake DSH client ctx
//   (slots.inject(name, factory) + ctx.slots.register, locale.register, effect,
//    inject(services, cb) => thenable with .dispose — the template contract)
// - renders the registered component with (a) full fake data and (b) empty data
// - uses the real react / react-dom from the dsh checkout.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

// react is bundled by the DSH web host (not resolvable on this box), so the
// smoke test supplies a minimal, behavior-faithful stand-in for the subset
// the HUD uses: useState/useEffect + jsx/jsxs elements + static markup
// rendering. (The HUD is presentation-only: no context, no portals; its one
// effect is the 1s compaction-timer tick, whose interval is stubbed below.)
let hookStates = [];
let hookIndex = 0;
function useState(init) {
	const i = hookIndex++;
	if (hookStates[i] === undefined) {
		hookStates[i] = typeof init === "function" ? init() : init;
	}
	return [hookStates[i], () => {}];
}
function useEffect(cb) {
	try { if (typeof cb === "function") cb(); } catch { /* effect failures can never fail the smoke */ }
}
const react = { useState, useEffect };
const createElement = (type, props) => ({ type, props: props || {} });
const jsxRt = { jsx: createElement, jsxs: createElement };
const escape = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function renderNode(node) {
	if (node == null || node === false || node === true) return "";
	if (typeof node === "string" || typeof node === "number") return escape(node);
	if (Array.isArray(node)) return node.map(renderNode).join("");
	const type = node.type, props = node.props || {};
	if (typeof type === "function") return renderNode(type(props));
	const attrs = [];
	for (const [k, v] of Object.entries(props)) {
		if (k === "children" || v == null || typeof v === "boolean") continue;
		attrs.push(k + '="' + escape(v) + '"');
	}
	return "<" + type + (attrs.length ? " " + attrs.join(" ") : "") + ">" + renderNode(props.children) + "</" + type + ">";
}
function renderToStaticMarkup(root) {
	hookStates = [];
	hookIndex = 0;
	return renderNode(root);
}

const registry = [];
globalThis.window = { __ModuleLoader__: { load: (m) => { registry.push(m); } } };

// ---------------- localStorage stub (open/close persistence) ----------------
const lsStore = new Map();
globalThis.window.localStorage = {
	getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
	setItem: (k, v) => { lsStore.set(k, String(v)); },
	removeItem: (k) => { lsStore.delete(k); }
};

// While a compaction is live (or in its 3s hold) the HUD runs a 1s setInterval
// from a useEffect. Node's real timers would keep this process alive after the
// smoke ends → stub both as no-ops (the effect body only stores the "id").
globalThis.setInterval = () => 99;
globalThis.clearInterval = () => {};

const clientSrc = readFileSync(path.join(here, "lib/client.js"), "utf8");
(0, eval)(clientSrc); // top-level window.__ModuleLoader__.load(...) runs here
if (registry.length !== 1) throw new Error("expected exactly 1 registered client module, got " + registry.length);
const exports = registry[0].factory((name) => {
	if (name === "react") return react;
	if (name === "react/jsx-runtime") return jsxRt;
	throw new Error("unexpected require: " + name);
});
if (typeof exports.apply !== "function") throw new Error("exports.apply missing");
if (!Array.isArray(exports.inject)) throw new Error("exports.inject missing");

// 2026-10-29: CSS-only floor must stay on the collapsed/expanded strip roots so a
// fresh (empty) chat can never squash it below the combined height of its
// elements. Static-markup render omits <style>, so assert on the source CSS.
if (!/\.rhud\{[^}]*min-height:36px/.test(clientSrc)) throw new Error(".rhud min-height floor missing");
// 2026-10-29: the expanded view must carry its OWN higher floor so a fresh chat
// can't squash it to the collapsed 36px and clip lines 2/3 (incl. the close
// toggle). Assert the source CSS keeps it.
if (!/\.rhud:not\(\.rhud-collapsed\)\{[^}]*min-height:96px/.test(clientSrc)) throw new Error(".rhud expanded min-height floor missing");

// ---------------- fake DSH client context (template-faithful) ----------------
function makeCtx() {
	const calls = { effects: [], slotInjected: null, registeredEntry: null, registeredComponent: null };
	const ctx = {
		_slots: calls,
		slots: {
			inject(slotName, factory) {
				calls.slotInjected = slotName;
				if (typeof factory !== "function") throw new Error("slots.inject factory missing");
				factory(); // template pattern: factory calls ctx.slots.register(...)
			},
			register(entry, component) {
				calls.registeredEntry = entry;
				calls.registeredComponent = component;
			}
		},
		locale: {
			register(ns, defs) {
				calls.localeNs = ns;
				calls.localeDefs = defs;
			}
		},
		effect(factory, label) {
			calls.effects.push({ label: String(label ?? ""), result: factory() });
		},
		inject(names, callback) {
			if (typeof callback !== "function") throw new Error("ctx.inject callback missing");
			let disposed = false;
			const handle = { dispose() { disposed = true; } };
			const promise = Promise.resolve().then(() => {
				callback(ctx);
				return handle;
			});
			promise.dispose = () => { handle.dispose(); return undefined; };
			promise.disposed = () => disposed;
			return promise;
		}
	};
	return { ctx, calls };
}

// ---------------- PartialArguments stub ----------------
function makeArgs(obj) {
	const values = { ...(obj || {}) };
	return {
		keys: () => Object.keys(values),
		has: (k) => Object.prototype.hasOwnProperty.call(values, k),
		complete: (k) => typeof values[k] === "string",
		stringLength: (k) => (typeof values[k] === "string" ? values[k].length : undefined),
		text: (k) => (typeof values[k] === "string" ? values[k] : undefined),
		textPrefix: (k, max) => (typeof values[k] === "string" ? values[k].slice(0, max) : undefined),
		value: (k) => values[k]
	};
}

// ---------------- fake session data ----------------
const nodes = [
	{ seq: 1, kind: "compaction", data: { summary: "earlier span" } },
	{
		seq: 2, kind: "assistant", turn: 1, step: 1,
		providerMetadata: { model: "qwen3.8:27b" },
		requestConfig: { model: "qwen3.8:27b", reasoningEffort: "high" },
		blocks: [
			{ kind: "reasoning", text: "I need to check the spec before writing code." },
			{ kind: "text", text: "Let me look." },
			{ kind: "tool-call", callId: "c1", name: "read", argsRaw: "{}" }
		]
	},
	{
		seq: 3, kind: "tool-result", time: 1012, callId: "c1", name: "read",
		args: makeArgs({ file_path: "tasks/ui/hud.md" }),
		call: { name: "read", argsRaw: "{}" }, callTime: 1000, content: [], isError: false
	},
	{
		seq: 4, kind: "assistant", turn: 2, step: 1,
		providerMetadata: { model: "qwen3.8:27b" },
		requestConfig: { model: "qwen3.8:27b", reasoningEffort: "high" },
		blocks: [
			{ kind: "reasoning", text: "Now I will write the plugin file." },
			{ kind: "text", text: "Now writing." },
			{ kind: "tool-call", callId: "c2", name: "write", argsRaw: "" }
		]
	},
	{
		seq: 5, kind: "tool-result", time: 2088, callId: "c2", name: "write",
		args: makeArgs({
			file_path: "work/client.js",
			old_string: "old", new_string: "new"
		}),
		call: { name: "edit", argsRaw: "" }, callTime: 2000, content: [], isError: true
	}
];
const legacySnapshot = {
	legacy: {
		nodes,
		partial: null,
		runningCalls: [
			{
				callId: "c3", parentCallId: null, name: "bash", turn: 3, step: 1,
				time: 3000, subCalls: 0,
				args: makeArgs({ description: "build", command: "pnpm build" })
			}
		]
	}
};

const projections = {
	sessionStats: { turns: 2, steps: 2, llmMs: 900, toolMs: 188, ttftMs: 240, ttftSteps: 2, decodeMs: 600, decodeTokens: 96 },
	tokenUsage: { uncachedInputTokens: 1200, outputTokens: 300, cacheReadTokens: 6400, cacheWriteTokens: 200 },
	contextPressure: { pressureTokens: 42000, projectedTokens: 43000, contextWindow: 131072 },
	todos: [
		{ content: "Read spec", status: "completed" },
		{ content: "Build plugin client", status: "in_progress" },
		{ content: "Smoke test", status: "pending" }
	],
	// v2: createdAt is RELATIVE so the running case can assert a ~01:0x timer
	subagentCatalog: [
		{ id: "sub-1", createdAt: Date.now() - 65000, mode: "one-shot", label: "researcher" },
		{ id: "sub-2", createdAt: Date.now() - 20000, mode: "continuable" }
	]
};

// ---------------- render via the real apply() lifecycle ----------------
async function directRender(snapshotArg, proj, extraProps) {
	const { ctx, calls } = makeCtx();
	const unmount = await exports.apply(ctx);
	try {
		if (!calls.slotInjected) throw new Error("slots.inject never called");
		if (calls.slotInjected !== "conversation.input.dock") {
			throw new Error("slot name unexpected: " + calls.slotInjected);
		}
		if (typeof calls.registeredComponent !== "function") throw new Error("slot component not registered");
		const entry = calls.registeredEntry;
		if (!entry || entry.id !== "armazi-hud" || entry.name !== "conversation.input.dock" || entry.order !== 5 || entry.locale !== calls.localeNs) {
			throw new Error("bad entry: " + JSON.stringify(entry));
		}
		if (!calls.localeDefs || typeof calls.localeDefs.en !== "object") throw new Error("locale en dict missing");
		const EN = calls.localeDefs.en;
		const t = (k) => (k in EN ? EN[k] : k);
		const props = {
			useChat: (fn) => (typeof fn === "function" ? fn(snapshotArg) : undefined),
			useProjection: (name) => proj[name],
			t,
			...(extraProps || {})
		};
		const html = renderToStaticMarkup(jsxRt.jsx(calls.registeredComponent, props));
		return { html, entry, NS: calls.localeNs, EN };
	} finally {
		await unmount();
	}
}

// ---------------- case runner (minimized dots | expanded icon+bar rows) ----------------
const failures = [];
let checkedCount = 0;
function check(name, html, mustHave, mustNot) {
	checkedCount += 1;
	const missing = mustHave.filter((n) => !html.includes(n));
	const banned = (mustNot || []).filter((n) => html.includes(n));
	const file = "smoke-" + name + ".html";
	writeFileSync(path.join(here, file), html);
	if (missing.length || banned.length) failures.push({ name, missing, banned });
	console.log((missing.length || banned.length ? "FAIL " : "ok   ") + name + " -> " + file);
}

// The timer bookkeeping lives on the component itself (RuntimeHud.__cpBoxes /
// __subBoxes / __toolBoxes — v6: MAPS keyed by session id, so state survives
// session switches) so it survives unmount/remount and session switches
// within one page's lifetime. Reset them between cases — but NOT between
// case A's live render and its ended render, which share state on purpose
// to prove the ×1 → ×2 bump when the run ends.
function resetHudState() {
	const c = exports._component;
	if (c && c.__cp) c.__cp = null;
	if (c && c.__cpBoxes) c.__cpBoxes = null; // v6: per-session compaction box map
	if (c && c.__subBoxes) c.__subBoxes = null; // v2/v6: per-session sub-agent timer box map
	if (c && c.__toolBoxes) c.__toolBoxes = null; // 2026-12-11: per-category tool timer boxes (v6: keyed map)
	if (c && c.__boxSeq != null) c.__boxSeq = null;
}

// ---------------- case A: minimized (default) + full data + live compaction ----------------
resetHudState();
const minLiveSnapshot = {
	legacy: {
		nodes: legacySnapshot.legacy.nodes,
		partial: null,
		runningCalls: legacySnapshot.legacy.runningCalls.concat([
			{ callId: "cA", parentCallId: null, name: "compaction", turn: 5, step: 1, time: Date.now() - 12000, subCalls: 0, args: makeArgs({ summary: "span" }) }
		])
	}
};
const full = await directRender(minLiveSnapshot, projections);
console.log("NS =", full.NS, "| EN keys =", Object.keys(full.EN).length, "| entry =", JSON.stringify(full.entry));
check("min", full.html,
	[
		"rhud-collapsed", "rhud-chip", "rhud-dot", "×1",
		"details", 'data-rhud="toggle"',
		"rhud-cc-thinking", "rhud-cc-read", "rhud-cc-edit", "rhud-cc-bash", "rhud-cc-cp",
		"rhud-has-active", // compaction running → inactive chips are grayed
		"rhud-dot-live",
		// live compaction: yellow dot chip with ×N + live +Ns timer, other chips sleeping
		"compacting", 'data-rhud="compacting"', "rhud-sleep", "×1 +12", "rhud-compacting"
	],
	[
		// expanded-only metrics
		"🧠", "💭", "⚡", "📈", "🔄", "🤖", "🧊",
		// expanded-only detail
		"qwen3.8:27b", "160.0", "82%", "42k/131k · 32%", "2 · researcher",
		"hud.md", "work/client.js", "+3 −3",
		"Now I will write the plugin file.", "no tool activity yet", "hide details",
		// minimized is dots + counts, no tool icons (the live dot chip is the exception)
		"📄", "✏", "⚙", "🗜", "rhud-wb",
		// minimized never shows the striped bar chip (expanded view only)
		"rhud-bar"
	]);
// "details" must flow right after the last chip (normal layout order, no pinning)
{
	const togPos = full.html.indexOf('data-rhud="toggle"');
	const lastChipPos = Math.max(full.html.lastIndexOf('data-rhud="chip-'), full.html.lastIndexOf('data-rhud="compacting"'));
	if (!(togPos > lastChipPos)) failures.push({ name: "min", missing: ["details-after-last-chip"], banned: [] });
	else console.log("ok    min  details toggle flows right after the last chip");
}
// A-2: the live run ends (render pair shares __cp on purpose) → count ×1 → ×2
// and the FINAL elapsed time stays frozen on the chip for the 3s hold window
// (this render happens inside that window, so it shows "×2 +12").
const endedSnapshot = { legacy: { nodes: legacySnapshot.legacy.nodes, partial: null, runningCalls: legacySnapshot.legacy.runningCalls } };
const ended = await directRender(endedSnapshot, projections);
check("min-hold", ended.html,
	["rhud-collapsed", "×2 +12", "details", 'data-rhud="toggle"', "rhud-cc-cp", 'data-rhud="compacting"'],
	["rhud-bar", "compacting…", "rhud-sleep", "×1 + ", "hide details"]);
// A-3: more than CP_HOLD_MS have passed (backdate the session's endedAt) →
// the timer is gone and only the bumped count remains ("×2").
const cpBoxEntry = exports._component && exports._component.__cpBoxes && exports._component.__cpBoxes["default"];
if (cpBoxEntry && cpBoxEntry.state) cpBoxEntry.state.endedAt = Date.now() - 5000;
const expired = await directRender(endedSnapshot, projections);
check("min-expired", expired.html,
	["rhud-collapsed", "rhud-chip", "×2", "details", 'data-rhud="toggle"', "rhud-cc-cp", 'data-rhud="compaction"'],
	["00:12", "rhud-bar", "compacting…", "rhud-sleep", "hide details", 'data-rhud="compacting"']);

// ---------------- case B: minimized + empty (fallbacks, no crash) ----------------
resetHudState();
const emptySnapshot = { legacy: { nodes: [], partial: null, runningCalls: [] } };
const empty = await directRender(emptySnapshot, {});
check("min-empty", empty.html,
	["rhud-collapsed", "rhud-dot", "×0", "details", 'data-rhud="toggle"', "rhud-cc-thinking", "rhud-cc-cp", 'data-rhud="compaction"'],
	["rhud-has-active", "rhud-dot-live", "rhud-bar", "×1", "rhud-sleep", "rhud-compacting", "compacting", "×0 + ", "00:00", "no tool activity yet", "hide details", "hud.md"]);
{
	const togPos = empty.html.indexOf('data-rhud="toggle"');
	const lastChipPos = Math.max(empty.html.lastIndexOf('data-rhud="chip-'), empty.html.lastIndexOf('data-rhud="compacting"'));
	if (!(togPos > lastChipPos)) failures.push({ name: "min-empty", missing: ["details-after-last-chip"], banned: [] });
	else console.log("ok    min-empty  details toggle flows right after the last chip");
}

// ---------------- case C: expanded + full data + compaction running ----------------
const compactSnapshot = {
	legacy: {
		nodes: legacySnapshot.legacy.nodes,
		partial: null,
		runningCalls: legacySnapshot.legacy.runningCalls.concat([
			{ callId: "c9", parentCallId: null, name: "compaction", turn: 4, step: 1, time: Date.now() - 12000, subCalls: 0, args: makeArgs({ summary: "span" }) }
		])
	}
};
resetHudState();
lsStore.set("dsh.runtimeHud.open", "1");
const wide = await directRender(compactSnapshot, projections);
lsStore.delete("dsh.runtimeHud.open");
check("wide", wide.html,
	[
		// metrics line
		"🧠", "💭", "⚡", "📈", "🔄", "🤖", "▸",
		"qwen3.8:27b", "high",
		"160.0", // tok/s = 96 tokens / 0.6s
		"42k/131k · 32%", // context pressure
		"researcher", // subagent metric labels only (v2: the count lives on the chip)
		'data-rhud="subagent"', // v2: expanded sub chip (×2, no timer — nothing running)
		"✓ 1", "● 1", "○ 1", "Build plugin client", // todos
		// thinking detail
		"Now I will write the plugin file.",
		// tool rows: icons + name + count + weight bar
		"📄", "✏", "⚙", "hud.md", "work/client.js", "+3 −3",
		"rhud-wb", "rhud-cc-bash", "rhud-cc-read", "rhud-cc-edit", "rhud-cc-compaction",
		// compaction live: yellow bar + ×N + +Ns timer
		"rhud-bar", "compacting", "×1 +12",
		"hide details", "rhud-ic-live"
	],
	[
		"rhud-collapsed", "🧊", "82%",
		// 🗜 + 0.1s are legit: running compaction renders as a live tool row (icon + duration)
		"no tool activity yet", "→"
	]);

// ---------------- case D: expanded + empty (dashes, no crash) ----------------
resetHudState();
lsStore.set("dsh.runtimeHud.open", "1");
const wideEmpty = await directRender(emptySnapshot, {});
lsStore.delete("dsh.runtimeHud.open");
check("wide-empty", wideEmpty.html,
	["—", "💭", "🗜", "no tool activity yet", "hide details"],
	["rhud-collapsed", "hud.md", "160.0", "rhud-bar", "×1", "rhud-sleep", "rhud-compacting", "compacting", "×0 + ", "00:00", "qwen3.8:27b"]);

// ---------------- case E: live compaction visible ONLY via turnTimings ----------------
// (Trajectory-view ground truth: a pending entry whose purpose matches
// /compact/i with a startTime and no endTime, i.e. runningCalls empty of it)
resetHudState();
const ttMap = new Map();
ttMap.set("8", { startTime: Date.now() - 5000, purpose: "Compaction", endTime: null });
const ttSnapshot = {
	legacy: {
		nodes: legacySnapshot.legacy.nodes,
		partial: null,
		runningCalls: legacySnapshot.legacy.runningCalls,
		turnTimings: ttMap
	}
};
const ttLive = await directRender(ttSnapshot, projections);
check("min-turnTimings-live", ttLive.html,
	["rhud-collapsed", "rhud-chip", "rhud-dot-live", "×1 +5", "rhud-cc-cp", "rhud-compacting", 'data-rhud="compacting"', "rhud-sleep"],
	["rhud-bar", "compacting…", "🗜", "hide details", "×0 + "]);

// ---------------- case F: live compaction sourced from useTrajectory (PRIMARY) ----------------
// 2026-10-26 work order: the authoritative live-compaction signal is the
// trajectory compaction RequestView delivered via the useTrajectory standard
// prop (purpose 'compaction', status 'running' ⇔ completedAt === null,
// startedAt = ms epoch). The legacy snapshot below carries NO live legacy
// signal (running call 'bash', no turnTimings), so only the trajectory
// request can drive the live chip — asserting the primary path directly.
resetHudState();
const cpReqStart = Date.now() - 5000;
const trajLive = {
	requests: [{ purpose: "compaction", startedAt: cpReqStart, completedAt: null, status: "running", turn: 1, step: 0, startSeq: 7 }]
};
const cpreqLive = await directRender(legacySnapshot, projections, { useTrajectory: (fn) => fn(trajLive) });
check("min-cpreq-live", cpreqLive.html,
	["rhud-collapsed", "rhud-chip", "rhud-dot-live", "×1 +5", "rhud-cc-cp", "rhud-compacting", 'data-rhud="compacting"', "rhud-sleep"],
	["rhud-bar", "compacting…", "🗜", "hide details", "×0 + "]);

// ---------------- case G: trajectory compaction request already COMPLETED ----------------
// Same request finished (completedAt = startedAt + 5321, status 'complete'):
// the COMPACTION chip must render the plain expired form (×N, plain dot, no
// timer, no sleep) with a fresh state machine. Note: rhud-dot-live is NOT
// banned here because the fixture's live bash running call legitimately
// carries one on its own chip.
resetHudState();
const trajDone = {
	requests: [{ purpose: "compaction", startedAt: cpReqStart, completedAt: cpReqStart + 5321, status: "complete", turn: 1, step: 0, startSeq: 7 }]
};
const cpreqDone = await directRender(legacySnapshot, projections, { useTrajectory: (fn) => fn(trajDone) });
check("min-cpreq-done", cpreqDone.html,
	["rhud-collapsed", "rhud-chip", "rhud-cc-cp", 'data-rhud="compaction"', "×1", "details", 'data-rhud="toggle"', 'data-rhud="chip-bash"'],
	["rhud-compacting", 'data-rhud="compacting"', "rhud-sleep", "rhud-bar", "hide details", "×1 + ", "00:05"]);

// ---------------- case H: cross-session bookkeeping isolation (2026-10-27 regression) ----------------
// User report: a brand-new session showed the previous session's compaction
// count (×9 instead of ×0). Root cause: the live/ended state machine was a
// module-scope singleton (RuntimeHud.__cp) that outlived the whole tab, so
// session A's completed count was inherited by session B through
// compactDisplayCount = max(compactCount, cpt.completed). The fix keys the
// state on the slot's `sessionId` standard prop — these three renders prove
// it without touching the state manually:
//   H1. Session A (legacy snapshot, one compaction node) + live trajectory
//       request → yellow live chip "×1 +9".
//   H2. Same request COMPLETED in session A (exact 5 s duration, inside the
//       3 s hold window) → frozen "×2 +5" and the box records
//       completed = 1.
//   H3. A FRESH session B (same browser "tab", no trajectory, empty chat)
//       must start clean: plain "×0" with none of A's count, timer or sleep
//       marks — the old singleton would have leaked "×2" here.
resetHudState();
const cpA_start = Date.now() - 9000;
const trajA = { requests: [{ purpose: "compaction", startedAt: cpA_start, completedAt: null, status: "running", turn: 1, step: 0, startSeq: 41 }] };
const h1 = await directRender(legacySnapshot, projections, { useTrajectory: (fn) => fn(trajA), sessionId: "sess-A" });
check("min-sessA-live", h1.html,
	["rhud-collapsed", "rhud-dot-live", "×1 +9", 'data-rhud="compacting"', "rhud-compacting"],
	["rhud-bar", "compacting…", "×0 + ", "hide details"]);
const trajADone = { requests: [{ purpose: "compaction", startedAt: cpA_start, completedAt: cpA_start + 5000, status: "complete", turn: 1, step: 0, startSeq: 41 }] };
const h2 = await directRender(legacySnapshot, projections, { useTrajectory: (fn) => fn(trajADone), sessionId: "sess-A" });
// hold/done form: chip stays flagged live (frozen timer) with EXACT final
// duration; the container's rhud-compacting is gone (run not active)
check("min-sessA-done", h2.html,
	["rhud-collapsed", "×2 +5", 'data-rhud="compacting"', "rhud-chip rhud-cc-cp rhud-live"],
	["rhud-bar", "compacting…", "×1 + ", 'data-rhud="compaction"', "hide details"]);
const h3 = await directRender(emptySnapshot, {}, { sessionId: "sess-B" });
check("min-sessB-fresh", h3.html,
	["rhud-collapsed", "rhud-chip", "rhud-cc-cp", 'data-rhud="compaction"', "×0", "details", 'data-rhud="toggle"'],
	["×1", "×2", "00:05", "rhud-sleep", "compacting", "hide details"]);

// ---------------- v2: sub-agent chip (user spec 2026-12-11) ----------------
// Running is detected from the framework-standard session-status hooks, which
// the dock slot receives in every scope. The stubs feed a Map to
// useSessionStatus and a byId map to useSessions.
const subProps = (runningIds, extra) => ({
	useSessionStatus: (fn) => fn(new Map((runningIds || []).map((id) => [id, { running: true }]))),
	useSessions: (fn) => fn({ byId: {} }),
	...(extra || {})
});
const subSnap = { legacy: { nodes: [], partial: null, runningCalls: [] } };
// S1. RUNNING: sub-1 marked running, launched via a subagent call ~65 s ago
// → shared chip "×2 +1:0x" with live styling, anchored at the LAUNCH call's
// time (v5 — not the catalog createdAt; the fixture's createdAt matches the
// launch time so the expected value is unchanged).
resetHudState();
const s1Snap = { legacy: { nodes: [], partial: null, runningCalls: [
	{ callId: "cS1", parentCallId: null, name: "subagent", turn: 3, step: 1, time: Date.now() - 65000, subCalls: 0, args: null }
] } };
const s1 = await directRender(s1Snap, projections, subProps(["sub-1"], { sessionId: "sess-sub" }));
check("min-sub-running", s1.html,
	["rhud-collapsed", 'data-rhud="subagent"', "×2 +1:0", "rhud-cc-subagent rhud-live"],
	["🤖", "hide details"]);
{
	const n = s1.html.split('data-rhud="subagent"').length - 1;
	if (n !== 1) failures.push({ name: "min-sub-running", missing: ["exactly-one-subagent-chip (found " + n + ")"], banned: [] });
	else console.log("ok    min-sub-running exactly one subagent chip");
}
// S2. IDLE-COUNT: catalog present, nothing running → plain "×2", no timer,
// no live styling on the sub chip.
resetHudState();
const s2 = await directRender(subSnap, projections, subProps([], { sessionId: "sess-sub" }));
check("min-sub-idle", s2.html,
	["rhud-collapsed", 'data-rhud="subagent"', "×2"],
	["rhud-cc-subagent rhud-live", "🤖"]);
// S3. HOLD: previous run ended 1 s ago (box pre-seeded) → frozen "+1:05" +
// live styling; then past the 3 s hold → timer gone, plain "×2" persists.
resetHudState();
exports._component.__subBoxes = { "sid:sess-sub": { state: { active: false, startedAt: null, endedAt: Date.now() - 1000, finalElapsedMs: 65000 } } };
const s3a = await directRender(subSnap, projections, subProps([], { sessionId: "sess-sub" }));
check("min-sub-hold", s3a.html,
	["rhud-collapsed", 'data-rhud="subagent"', "×2 +1:05", "rhud-cc-subagent rhud-live"],
	["🤖"]);
exports._component.__subBoxes["sid:sess-sub"].state.endedAt = Date.now() - 5000; // past CP_HOLD_MS
const s3b = await directRender(subSnap, projections, subProps([], { sessionId: "sess-sub" }));
check("min-sub-expired", s3b.html,
	["rhud-collapsed", 'data-rhud="subagent"', "×2"],
	["rhud-cc-subagent rhud-live", "01:05", "🤖"]);
// S3c. RESET (user spec 2026-12-11 v4): previous run's timer already HID
// (hold expired, endedAt 5 s ago), then a NEW sub-agent launches (fresh
// catalog createdAt) → the timer must start from 0, NOT resume the hidden
// run's counted time.
resetHudState();
exports._component.__subBoxes = { "sid:sess-sub": { state: { active: false, startedAt: null, endedAt: Date.now() - 5000, finalElapsedMs: 65000 } } };
const freshProjections = {
	...projections,
	subagentCatalog: [
		{ id: "sub-1", createdAt: Date.now() - 800, mode: "one-shot", label: "researcher" },
		{ id: "sub-2", createdAt: Date.now() - 20000, mode: "continuable" }
	]
};
const s3c = await directRender(subSnap, freshProjections, subProps(["sub-1"], { sessionId: "sess-sub" }));
check("min-sub-reset", s3c.html,
	["rhud-collapsed", 'data-rhud="subagent"', "rhud-cc-subagent rhud-live", "×2 +"],
	["+1:05", "01:05", "🤖"]);
// S3d. GROUPED CONTINUATION (user spec 2026-12-11 v4): previous run ended
// 1 s ago (frozen +1:05 still visible within the 3 s hold), then a NEW
// sub-agent launches → SAME grouped run: the counter keeps counting from
// the previous anchor (≈ +1:06), no reset to 0.
resetHudState();
exports._component.__subBoxes = { "sid:sess-sub": { state: { active: false, startedAt: null, endedAt: Date.now() - 1000, finalElapsedMs: 65000 } } };
const s3d = await directRender(subSnap, freshProjections, subProps(["sub-1"], { sessionId: "sess-sub" }));
check("min-sub-group", s3d.html,
	["rhud-collapsed", 'data-rhud="subagent"', "rhud-cc-subagent rhud-live", "×2 +1:06"],
	["🤖"]);
// S3e. EXISTING AGENT (user spec 2026-12-11 v5 — the bug report): the
// catalog entry was created 20+ minutes ago (continuable agent) and the
// previous run's hold already expired, but a NEW call launches it just
// now → the timer must count from 0 at the LAUNCH moment, never inherit
// the agent's old createdAt ("+20:xx" was the bug).
resetHudState();
exports._component.__subBoxes = { "sid:sess-sub": { state: { active: false, startedAt: null, endedAt: Date.now() - 60000, finalElapsedMs: 125000 } } };
const oldAgentProjections = {
	...projections,
	subagentCatalog: [
		{ id: "sub-1", createdAt: Date.now() - 20 * 60 * 1000, mode: "continuable", label: "researcher" }
	]
};
const s3eSnap = { legacy: { nodes: [], partial: null, runningCalls: [
	{ callId: "cS3e", parentCallId: null, name: "subagent", turn: 3, step: 1, time: Date.now(), subCalls: 0, args: null }
] } };
const s3e = await directRender(s3eSnap, oldAgentProjections, subProps(["sub-1"], { sessionId: "sess-sub" }));
check("min-sub-existing-agent", s3e.html,
	["rhud-collapsed", 'data-rhud="subagent"', "rhud-cc-subagent rhud-live", "×1 +"],
	["+20", "+19", "+2:05", "🤖"]);
// S5. SESSION SWITCH — STILL RUNNING (user bug 2026-12-11 v6): a sub-agent
// is RUNNING in sess-sub → the user switches to another session to check
// what it is doing, then clicks BACK → the timer must KEEP counting from
// the preserved anchor (≈ +1:0x), never reset to "+0".
resetHudState();
const s5a = await directRender(s1Snap, projections, subProps(["sub-1"], { sessionId: "sess-sub" }));
check("min-sub-switch-a", s5a.html, ["×2 +1:0"], ["+0"]);
const s5b = await directRender(subSnap, {}, subProps([], { sessionId: "sess-other" }));
check("min-sub-switch-b", s5b.html, ["rhud-collapsed"], ['data-rhud="subagent"']);
const s5c = await directRender(s1Snap, projections, subProps(["sub-1"], { sessionId: "sess-sub" }));
check("min-sub-switch-c", s5c.html, ["×2 +1:0", "rhud-cc-subagent rhud-live"], ["+0", "🤖"]);
{
	const keys = Object.keys(exports._component.__subBoxes || {});
	if (keys.length !== 2 || keys.indexOf("sid:sess-sub") < 0 || keys.indexOf("sid:sess-other") < 0) {
		failures.push({ name: "min-sub-switch-c", missing: ["two-session-box-map (found " + JSON.stringify(keys) + ")"], banned: [] });
	} else console.log("ok    min-sub-switch-c both session boxes preserved in map");
}
// S6. SESSION SWITCH — ENDED WHILE AWAY: sub was RUNNING in sess-sub, the
// user switches away, and on return the sub is NO LONGER running → the
// timer freezes at the preserved anchor's elapsed (≈ +1:0x, within the
// 3 s hold) instead of restarting from "+0".
resetHudState();
const s6a = await directRender(s1Snap, projections, subProps(["sub-1"], { sessionId: "sess-sub" }));
check("min-sub-switch-d", s6a.html, ["×2 +1:0"], ["+0"]);
await directRender(subSnap, {}, subProps([], { sessionId: "sess-other" }));
const s6c = await directRender(subSnap, projections, subProps([], { sessionId: "sess-sub" }));
check("min-sub-switch-e", s6c.html, ["×2 +1:0", "rhud-cc-subagent rhud-live"], ["+0", "🤖"]);
// S4. EMPTY: no catalog, nothing running → no sub chip at all.
resetHudState();
const s4 = await directRender(emptySnapshot, {}, subProps([], { sessionId: "sess-sub" }));
check("min-sub-none", s4.html, ["rhud-collapsed"], ['data-rhud="subagent"']);

// ---------------- case I: per-category tool timers (user spec 2026-12-11) ----------------
// Compact format: <60 s → "+N" (no leading zero), ≥60 s → "+m:ss" (minutes
// unpadded, seconds two-digit). One counter per tool category; a call of the
// SAME category within the 3 s hold resumes the SAME counter (no reset).
// Helper: extract the HTML segment of one chip (class attr precedes
// data-rhud in the same tag, so slice back a little).
function chipSeg(html, chipKey) {
	const i = html.indexOf('data-rhud="chip-' + chipKey + '"');
	if (i < 0) return "";
	return html.slice(Math.max(0, i - 220), i + 320);
}
// I1. LIVE but under the 2 s floor: legacySnapshot has a running bash call
// that JUST became active this render (elapsed ≈ 0) → the bash chip must NOT
// show a timer yet (no random "+1" blinking). read/write/edit chips (not
// running) stay plain counts with no timer.
resetHudState();
const i1 = await directRender(legacySnapshot, projections);
{
	const seg = chipSeg(i1.html, "bash");
	if (/\+\d/.test(seg)) failures.push({ name: "tool-timer-floor", missing: [], banned: ["timer on a fresh <2s run"] });
	else console.log("ok    tool-timer-floor   fresh run shows no timer yet");
	for (const k of ["read", "write", "edit"]) {
		const rseg = chipSeg(i1.html, k);
		if (rseg && /\+\d/.test(rseg)) failures.push({ name: "tool-timer-floor", missing: [], banned: ["chip-" + k + " timer while idle"] });
	}
}
// I1b. CROSSING the floor: an active category that has been running 3 s shows
// the FULL elapsed ("+3", hidden seconds included); one at 1.5 s stays hidden.
resetHudState();
exports._component.__toolBoxes = { default: { state: { bash: { active: true, startedAt: Date.now() - 3000, finalElapsedMs: null, endedAt: null } } } };
const i1b = await directRender(legacySnapshot, projections);
{
	const seg = chipSeg(i1b.html, "bash");
	if (!seg.includes("+3")) failures.push({ name: "tool-timer-cross", missing: ["+3 after crossing 2 s floor"], banned: [] });
	else console.log("ok    tool-timer-cross   timer appears at full elapsed (+3)");
}
resetHudState();
exports._component.__toolBoxes = { default: { state: { bash: { active: true, startedAt: Date.now() - 1500, finalElapsedMs: null, endedAt: null } } } };
const i1c = await directRender(legacySnapshot, projections);
{
	const seg = chipSeg(i1c.html, "bash");
	if (/\+\d/.test(seg)) failures.push({ name: "tool-timer-cross", missing: [], banned: ["timer at 1.5 s (below floor)"] });
	else console.log("ok    tool-timer-below   1.5 s run still hidden");
}
// I1d. FROZEN under the floor: a run that ended at 1.5 s stays hidden even
// inside the hold window.
resetHudState();
exports._component.__toolBoxes = { default: { state: { bash: { active: false, startedAt: null, endedAt: Date.now() - 1000, finalElapsedMs: 1500 } } } };
const i1d = await directRender({ legacy: { nodes: legacySnapshot.legacy.nodes, partial: null, runningCalls: [] } }, projections);
{
	const seg = chipSeg(i1d.html, "bash");
	if (/\+\d/.test(seg)) failures.push({ name: "tool-timer-frozen-floor", missing: [], banned: ["frozen timer under 2 s"] });
	else console.log("ok    tool-timer-frozen-floor  sub-2 s frozen run stays hidden");
}
// I2. HOLD + RESUME: seed the read box as ended 1 s ago with 65 s frozen,
// then render with NO running calls → frozen "+1:05" on the read chip; then
// a NEW read call within the hold → the SAME counter resumes (≥ +1:05,
// never reset to +0).
resetHudState();
exports._component.__toolBoxes = { default: { state: { read: { active: false, startedAt: null, endedAt: Date.now() - 1000, finalElapsedMs: 65000 } } } };
const i2idle = { legacy: { nodes: legacySnapshot.legacy.nodes, partial: null, runningCalls: [] } };
const i2a = await directRender(i2idle, projections);
{
	const seg = chipSeg(i2a.html, "read");
	if (!seg.includes("+1:05")) failures.push({ name: "tool-timer-hold", missing: ["frozen +1:05 on read chip"], banned: [] });
	else console.log("ok    tool-timer-hold  frozen +1:05 shown within the 3 s hold");
}
// resume: same category (read) starts again within the hold → counter
// continues from ~65 s (startedAt rebuilt from the frozen elapsed).
exports._component.__toolBoxes.default.state.read.endedAt = Date.now() - 500;
const i2run = { legacy: { nodes: legacySnapshot.legacy.nodes, partial: null, runningCalls: [
	{ callId: "cR", parentCallId: null, name: "read", turn: 3, step: 1, time: Date.now(), subCalls: 0, args: makeArgs({ path: "hud.md" }) }
] } };
const i2b = await directRender(i2run, projections);
{
	const seg = chipSeg(i2b.html, "read");
	if (!/\+1:0[5-9]|\+1:1\d/.test(seg)) failures.push({ name: "tool-timer-resume", missing: ["resumed counter ≥ +1:05 (no reset)"], banned: [] });
	else console.log("ok    tool-timer-resume  same-category call within hold continues the counter");
}
// I3. HOLD EXPIRED: ended 5 s ago (> CP_HOLD_MS) → the read chip is a plain
// count again, no timer text.
resetHudState();
exports._component.__toolBoxes = { default: { state: { read: { active: false, startedAt: null, endedAt: Date.now() - 5000, finalElapsedMs: 65000 } } } };
const i3 = await directRender(i2idle, projections);
{
	const seg = chipSeg(i3.html, "read");
	if (seg && /\+\d/.test(seg)) failures.push({ name: "tool-timer-expired", missing: [], banned: ["timer after hold expiry"] });
	else console.log("ok    tool-timer-expired  timer gone after the 3 s hold");
}

// ---------------- 2026-12-24: thinking truth + palette/emoji (nougat-swirl-38-low) ----------------
// TT1. A running SUB-AGENT must NOT light the lead session's thinking chip
// (old bug: thinkingLive = subActive || reasoning-blocks). Sub activity has
// its own chip; thinking tracks ONLY this session's own model state.
resetHudState();
const tt1 = await directRender(s1Snap, projections, subProps(["sub-1"], { sessionId: "sess-tt1" }));
{
	const seg = chipSeg(tt1.html, "thinking");
	if (!seg || /rhud-live|rhud-dot-live/.test(seg)) failures.push({ name: "tt-sub-no-thinking", missing: [], banned: ["thinking lit by subagent activity"] });
	else console.log("ok    tt-sub-no-thinking  subagent activity does not light the lead thinking chip");
}
// TT2. COMPACTING => thinking ON + compaction chip ON (both live together).
resetHudState();
const tt2 = await directRender(minLiveSnapshot, projections);
{
	const seg = chipSeg(tt2.html, "thinking");
	if (!seg || !/rhud-live/.test(seg) || !/rhud-dot-live/.test(seg)) failures.push({ name: "tt-compacting-thinking-on", missing: ["thinking chip live during compaction"], banned: [] });
	else if (!tt2.html.includes('data-rhud="compacting"')) failures.push({ name: "tt-compacting-thinking-on", missing: ["compaction chip live"], banned: [] });
	else console.log("ok    tt-compacting-thinking-on  compacting lights thinking + compaction chips together");
}
// TT3. THINKING-ONLY (own reasoning block, no compaction) => thinking ON,
// compaction chip OFF (independent indicators, requirement 2).
resetHudState();
const thinkOnlySnap = { legacy: { nodes: [], partial: { blocks: [{ kind: "reasoning", text: "weighing the options" }] }, runningCalls: [] } };
const tt3 = await directRender(thinkOnlySnap, projections);
{
	const th = chipSeg(tt3.html, "thinking");
	const cp = chipSeg(tt3.html, "compaction");
	if (!th || !/rhud-live/.test(th) || !/rhud-dot-live/.test(th)) failures.push({ name: "tt-thinking-only-on", missing: ["thinking chip live on own reasoning"], banned: [] });
	else if (!tt3.html.includes('data-rhud="compaction"') || tt3.html.includes('data-rhud="compacting"') || /rhud-live/.test(cp)) failures.push({ name: "tt-thinking-only-on", missing: [], banned: ["compaction chip lit without compaction"] });
	else console.log("ok    tt-thinking-only-on  own reasoning lights thinking only, compaction chip stays off");
}
// TT4. IDLE => both OFF.
resetHudState();
const tt4 = await directRender(emptySnapshot, {});
{
	const th = chipSeg(tt4.html, "thinking");
	const cp = chipSeg(tt4.html, "compaction");
	if (!th || /rhud-live|rhud-dot-live/.test(th) || /rhud-live/.test(cp) || tt4.html.includes('data-rhud="compacting"')) failures.push({ name: "tt-idle-both-off", missing: [], banned: ["live indicator while idle"] });
	else console.log("ok    tt-idle-both-off  idle session: thinking + compaction chips both off");
}
// TT5. PALETTE (source-level): every .rhud-cc-* type color is distinct;
// approval moved off the duplicate yellow; compaction keeps #e3b341; the new
// tool-row + todos colors exist and collide with nothing.
{
	const cc = [...clientSrc.matchAll(/\.rhud-cc-([a-z]+)\{color:(#[0-9a-fA-F]{6})\}/g)].map((m) => [m[1], m[2].toLowerCase()]);
	const hexes = cc.map(([, h]) => h);
	const dup = hexes.filter((h, i) => hexes.indexOf(h) !== i);
	const want = { thinking: "#ff8fab", read: "#58a6ff", search: "#39c5cf", web: "#a371f7", bash: "#ffa657", edit: "#56d364", subagent: "#f778ba", approval: "#f85149", verify: "#7ee787", other: "#8b949e", compaction: "#d29922", cp: "#e3b341" };
	const got = Object.fromEntries(cc);
	const bad = Object.entries(want).filter(([k, v]) => got[k] !== v);
	if (dup.length || bad.length || !/\.rhud-todos\{color:#9ece6a\}/.test(clientSrc) || hexes.includes("#9ece6a")) {
		failures.push({ name: "tt-palette", missing: bad.length ? JSON.stringify(bad) : [], banned: dup.length ? ["duplicate colors: " + dup.join(",")] : ["todos color missing or colliding"] });
	} else console.log("ok    tt-palette  12 chip colors + todos color all distinct, approval recolored, compaction keeps yellow");
}
// TT6. EMOJIS: the todos activity gets its own emoji in the EXPANDED view
// only; the minimized strip stays emoji-free (no 📋 there).
check("wide-todo-emoji", wide.html, ["📋✓"], []);
check("min-no-todo-emoji", full.html, ["rhud-chip"], ["📋"]);

// ---------------- verdict ----------------
if (failures.length) {
	for (const f of failures) {
		console.error("FAIL:", f.name, "missing=", JSON.stringify(f.missing), "banned=", JSON.stringify(f.banned));
	}
	console.error("SMOKE FAILED (" + checkedCount + " cases run, " + failures.length + " failed)");
	process.exitCode = 1;
} else {
	console.log("SMOKE OK (" + checkedCount + " cases)");
}
