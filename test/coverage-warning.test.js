// 2026-12-20, Astra's Batch 8 follow-up: one GM-facing coverage line per forecast when the Ability module is off — not per creature, not a gap.
import test from "node:test";
import assert from "node:assert/strict";
import { ABILITY_OFF_WARNING, coverageWarnings, renderCoverage } from "../scripts/coverage.js";
import { renderReport } from "../scripts/render.js";

const modules = (active) => ({ get: (id) => (id === "pf2e-automatic-ability-resolution" ? { active } : { active: true }) });
const report = (gaps) => ({
    runs: 10, winRate: 0.5, unresolved: 0, anyPcDown: 0.2, anyPcDeath: 0, winInterval: [0.2, 0.8], outcomes: { win: 0.5, loss: 0.5 }, averageRounds: 4, moraleChecks: 0, moraleBreaks: 0, routRate: 0,
    party: [{ name: "Ezren", kind: "pc", down: 0.2, dead: 0 }, { name: "Kyra", kind: "pc", down: 0.1, dead: 0 }],
    foes: [{ id: "a", name: "Goblin A", damage: 10, pcsDowned: 0.1, dead: 0.5, fled: 0, surrendered: 0 }, { id: "b", name: "Goblin B", damage: 8, pcsDowned: 0.1, dead: 0.5, fled: 0, surrendered: 0 }],
    mostDangerous: null, gaps, elapsedMs: 5
});
const count = (html) => html.split(ABILITY_OFF_WARNING).length - 1;

test("Ability off: one warning; on: none", () => {
    assert.deepEqual(coverageWarnings(modules(false)), [ABILITY_OFF_WARNING]);
    assert.deepEqual(coverageWarnings(modules(true)), []);
    assert.deepEqual(coverageWarnings(undefined), [ABILITY_OFF_WARNING], "no module list: said, not assumed on");
});

test("the full report with several creatures shows it once, the gap count untouched; a repeated warning still once; none when on", () => {
    const gaps = [{ kind: "spell", name: "Detect Magic", actors: ["Ezren"] }];
    const html = renderReport(report(gaps), { warnings: coverageWarnings(modules(false)) });
    assert.equal(count(html), 1);
    assert.match(html, /Open “Not simulated yet”/);
    assert.doesNotMatch(html, /healing and class features aren't simulated/);
    assert.doesNotMatch(renderReport(report([])), /Open “Not simulated yet”|See gaps/);
    assert.match(html, /Not simulated yet \(1\)/);
    assert.equal(count(renderCoverage([ABILITY_OFF_WARNING, ABILITY_OFF_WARNING])), 1);
    assert.equal(count(renderReport(report(gaps), { warnings: coverageWarnings(modules(true)) })), 0);
    assert.equal(count(renderReport(report(gaps))), 0, "callers that pass none: none");
});

test("Danger's own page keeps its single Ability line and doesn't use the forecast warning", async () => {
    const { readFileSync } = await import("node:fs");
    const danger = readFileSync(new URL("../scripts/danger-run.js", import.meta.url), "utf8");
    assert.equal(danger.includes("coverage.js"), false);
    assert.equal((danger.match(/Ability Resolution isn't active/g) ?? []).length, 1);
});
