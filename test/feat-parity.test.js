// (2026-12-20, Astra's feat-parity review.) Boundless Reprisals: one reaction at the start of each enemy's turn, used then or lost.
// Quickened Casting: two ranks under the host's own highest slot, its class's slotted spells and cantrips only.
import test from "node:test";
import assert from "node:assert/strict";
import { startTurn } from "../src/engine/fight.js";
import { canReact, spendReaction } from "../src/engine/abilities.js";
import { createCombatant } from "../src/engine/combatant.js";
import { moderateCreature } from "../src/engine/benchmarks.js";

const pc = () => {
    const c = createCombatant({ ...moderateCreature(9, "pc", "Fighter"), spareReactions: [{ names: ["reactive strike"], count: 1, perEnemyTurn: true }] });
    c.side = "pc";
    return c;
};
const other = (side, name) => Object.assign(createCombatant(moderateCreature(9, side, name)), { side });

test("Boundless Reprisals: one at each enemy's turn, not banked, none at allies' turns, the own reaction apart", () => {
    const fighter = pc();
    const [a, b] = [other("foe", "A"), other("foe", "B")];
    const ally = other("pc", "Ally");
    const state = { round: 1, list: [fighter, a, b, ally], log: [] };
    startTurn(state, fighter);
    spendReaction(fighter, "Reactive Strike");
    assert.equal(fighter.reactionUsed, true, "its own turn: the spare closed, the reaction spent");
    assert.equal(canReact(fighter, "Reactive Strike"), false);
    startTurn(state, a);
    assert.equal(canReact(fighter, "Reactive Strike"), true, "A's turn");
    spendReaction(fighter, "Reactive Strike");
    assert.equal(canReact(fighter, "Reactive Strike"), false, "a second trigger in A's turn");
    startTurn(state, ally);
    assert.equal(canReact(fighter, "Reactive Strike"), false, "an ally's turn");
    startTurn(state, b);
    assert.equal(canReact(fighter, "Reactive Strike"), true, "B's turn");
    assert.equal(canReact(fighter, "Shield Block"), false, "only its named reactions");
    startTurn(state, a);
    spendReaction(fighter, "Reactive Strike");
    assert.equal(canReact(fighter, "Reactive Strike"), false, "B's unused one isn't carried to A's");
});

import { quickenable } from "../src/engine/planner.js";

test("Quickened Casting: its class's cantrips and slotted spells up to its rank, not items', innate or other pools'", () => {
    const q = { maxRank: 4, pool: "wizard" };
    const cantrip = { castRank: 5, pool: null, plan: { traits: ["cantrip"] } };
    assert.equal(quickenable(q, cantrip), true);
    assert.equal(quickenable(q, { ...cantrip, item: "Scroll" }), false);
    assert.equal(quickenable(q, { castRank: 4, pool: "wizard:4:1", plan: { traits: [] } }), true);
    assert.equal(quickenable(q, { castRank: 5, pool: "wizard:5:0", plan: { traits: [] } }), false);
    assert.equal(quickenable(q, { castRank: 2, pool: "wizard:font", plan: { traits: [] } }), false);
    assert.equal(quickenable(q, { castRank: 2, pool: "innate:2", plan: { traits: [] } }), false);
    assert.equal(quickenable(q, { castRank: 2, pool: "cleric:2:0", plan: { traits: [] } }), false);
    // (No pool named — a monster's or an older snapshot's —: by rank alone, as before.)
    assert.equal(quickenable({ maxRank: 2 }, { castRank: 2, pool: "x", plan: {} }), true);
});
