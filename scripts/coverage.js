// (2026-12-20, Astra's Batch 8 follow-up: one GM-facing line per forecast — the Odds check and the full report — when the Ability module is
// off. Its compiler supplies creatures' abilities and everyone's basic actions; without it they drop out of the fights with no gap of their
// own, so the forecast says so once, not per creature.)
import { escape } from "../src/html.js";

export const ABILITY_OFF_WARNING = "Ability Resolution is off. This forecast omits basic actions such as Trip and Demoralize and abilities supplied by that module.";

/** The forecast's coverage warnings (modules: a { get(id) } like game.modules). */
export function coverageWarnings(modules = globalThis.game?.modules) {
    return modules?.get?.("pf2e-automatic-ability-resolution")?.active ? [] : [ABILITY_OFF_WARNING];
}

/** The warnings as GM-facing lines, each once. */
export function renderCoverage(warnings = []) {
    return [...new Set(warnings)].map((line) => `<p class="pcs-run-warning"><i class="fa-solid fa-triangle-exclamation"></i> ${escape(line)}</p>`).join("");
}
