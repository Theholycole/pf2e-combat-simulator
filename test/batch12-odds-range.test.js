// (2026-12-20, Astra's batch 12 review 5: a forecast where no fight ended shows no win range; real losses keep theirs.)
import test from "node:test";
import assert from "node:assert/strict";
import { renderSummary } from "../scripts/render.js";

const report = (outcomes) => ({ winRate: 0, runs: 50, winInterval: [0, 0.07], outcomes, threat: null, reliability: null, objectiveRate: null, anyPcDown: 0, anyPcDeath: 0, averageWinRounds: null });

test("50 timeouts: unresolved, no 95% range", () => {
    const html = renderSummary(report({ timeout: 1 }));
    assert.match(html, /Unresolved/);
    assert.doesNotMatch(html, /95% range/);
});

test("50 losses: the range stays", () => {
    assert.match(renderSummary(report({ partyDefeated: 1 })), /95% range 0%–7%/);
});
