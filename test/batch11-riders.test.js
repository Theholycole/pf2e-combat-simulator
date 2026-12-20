// 2026-12-20, Astra's batch 11 spec 6: a Strike's riders re-read the target before each one — a paid follow-up readied for it is dropped
// once a later free rider drops it; a dead target gets nothing more.
import test from "node:test";
import assert from "node:assert/strict";
import { createFightState } from "../src/engine/fight.js";
import { moderateCreature, martialParty } from "../src/engine/benchmarks.js";
import { isActive } from "../src/engine/combatant.js";
import { triggerRiders } from "../src/engine/spells.js";

const none = { mode: "none", multiplier: 0, sourceComponentIds: [] };
const entry = (name, plan) => ({ name, plan, castRank: 1, dc: null, attack: null, pool: null, kind: "ability" });
const plan = (name, trigger, success) => ({
    modelVersion: 13, source: { name }, rank: 1, traits: [], activation: { time: trigger.cost === "free" ? "free" : "1", traits: [] }, targeting: { target: "the creature the Strike hits", range: "touch", area: null },
    trigger, resolution: { kind: "check", check: { roll: "automatic", statistic: "automatic" }, sharedDamage: success.damage?.formula ? { components: [{ id: "0", formula: success.damage.formula, kinds: ["void"] }] } : null, outcomes: { criticalSuccess: success, success, failure: { damage: { ...none }, effects: [] }, criticalFailure: { damage: { ...none }, effects: [] } } }
});

test("a paid follow-up readied before a later lethal free rider is dropped; the target left up keeps it", () => {
    const [fighter] = martialParty(5);
    const base = moderateCreature(5, "wight", "Wight");
    const follow = entry("Follow", plan("Follow", { event: "use", cost: "action", followUp: { strike: "claw", melee: false, on: ["success", "criticalSuccess"] } }, { damage: { ...none }, effects: [{ kind: "condition", slug: "frightened", value: 1, duration: null }] }));
    const lethal = (formula) => entry("Drain", plan("Drain", { event: "strike", cost: "free", map: false, attackEffect: "drain" }, { damage: { mode: "shared", multiplier: 1, sourceComponentIds: ["0"], formula }, effects: [] }));
    for (const [formula, kills] of [["1[void]", false], ["999[void]", true]]) {
        const wight = { ...base, engagement: 1, strikes: [{ ...base.strikes[0], name: "Claw", attackEffects: ["drain"] }], spells: [follow, lethal(formula)] };
        const state = createFightState({ combatants: [{ ...fighter, engagement: 1 }, wight] }, {}, 1);
        const c = state.byId.get("wight"), pc = state.byId.get("fighter");
        triggerRiders(state, c, pc, c.strikes[0], 2);
        assert.equal(isActive(pc), !kills);
        assert.equal(Boolean(c.riderReady), !kills, kills ? "dropped with the target" : "kept while it's up");
    }
});

test("batch 11 spec 4: 50 timeouts read unresolved with counts; a mixed sample keeps its rate; 50 losses are a 0% verdict", async () => {
    const { oddsStatus } = await import("../scripts/render.js");
    const timeouts = oddsStatus({ winRate: 0, runs: 50, unresolved: 50 });
    assert.equal(timeouts.verdictless, true);
    assert.match(timeouts.headline, /^unresolved — 0 won, 0 lost, 50 unresolved of 50$/);
    const mixed = oddsStatus({ winRate: 0.4, runs: 50, unresolved: 10 });
    assert.equal(mixed.verdictless, false);
    assert.match(mixed.headline, /^party wins 40% \(20 won, 20 lost, 10 unresolved of 50\)$/);
    const losses = oddsStatus({ winRate: 0, runs: 50, unresolved: 0 });
    assert.equal(losses.headline, "party wins 0%");
});

test("batch 11 spec 4: a verdictless forecast isn't scored in win calibration", async () => {
    const { calibrate } = await import("../src/engine/calibration.js");
    const entry = (verdictless) => ({ id: String(verdictless), prediction: { winRate: 0, anyPcDown: 0, anyPcDeath: 0, verdictless }, actual: { outcome: "decisive", pcs: [] } });
    const scored = calibrate([entry(true), entry(false)]);
    assert.equal(scored.withPrediction, 2);
    assert.deepEqual(scored.surprises, ["false"]);
});

test("batch 11 spec 5: a timed batch keeps its whole minimum even when every worker stops at its share", async () => {
    const { simulate } = await import("../src/engine/fight.js");
    const snap = { combatants: [{ ...moderateCreature(5, "hero", "Hero"), kind: "pc", side: "party" }, { ...moderateCreature(5, "foe", "Foe"), side: "foes" }] };
    const fight = simulate(snap, { roundCap: 3, morale: false, retreat: false }, 73);
    Object.defineProperty(globalThis, "navigator", { value: { hardwareConcurrency: 9 }, configurable: true });
    globalThis.Worker = class { postMessage({ id, settings: { from, to, minRuns, timeBudgetMs } }) { const count = timeBudgetMs ? minRuns : to - from; queueMicrotask(() => this.onmessage({ data: { type: "done", id, result: Array.from({ length: count }, (_, i) => ({ ...fight, index: from + i })) } })); } };
    const { runJob } = await import("../scripts/runner.js");
    const report = await runJob("batch", snap, { runs: 800, minRuns: 80, timeBudgetMs: 2500 });
    assert.ok(report.runs >= 80, `kept ${report.runs}`);
});
