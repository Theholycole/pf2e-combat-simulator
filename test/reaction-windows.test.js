// (2026-12-20, Astra's batch-6 review 1–2, from its spares.mjs and delay.mjs.) A spare that ends with the turn is spent before one kept for
// the round, in either order; a creature back from Delay takes up its own turn's window, what's left of it.
import test from "node:test";
import assert from "node:assert/strict";
import { delayedReturns, startTurn } from "../src/engine/fight.js";
import { canReact, spendReaction } from "../src/engine/abilities.js";
import { createCombatant } from "../src/engine/combatant.js";
import { moderateCreature } from "../src/engine/benchmarks.js";
import { SHARED_FEATS } from "../src/engine/feat-builtins.js";

const actor = (side, name) => Object.assign(createCombatant(moderateCreature(9, side, name)), { side, id: name });

for (const [label, round] of [["Tactical Reflexes", { names: ["reactive strike"], count: 1 }], ["Quick Shield Block", { names: ["shield block"], count: 1 }]]) {
    for (const first of ["kept", "boundless"]) {
        test(`${label} and Boundless Reprisals, ${first} listed first: the turn's spare first`, () => {
            const reaction = label === "Tactical Reflexes" ? "Reactive Strike" : "Shield Block";
            const fighter = actor("pc", "fighter");
            const [bound] = SHARED_FEATS["boundless-reprisals"](20, { reactions: { aoo: true, shieldBlock: true } }).builtins.spareReactions;
            bound.names = [...new Set([...bound.names, reaction.toLowerCase()])];
            fighter.spareReactions = first === "kept" ? [round, bound] : [bound, round];
            const foes = ["A", "B", "C"].map((name) => actor("foe", name));
            const state = { round: 1, list: [fighter, ...foes], log: [] };
            startTurn(state, fighter);
            spendReaction(fighter, "Aid");
            const used = foes.map((foe, at) => {
                startTurn(state, foe);
                let count = 0;
                while (canReact(fighter, reaction) && count < (at === 1 ? 2 : 1)) { spendReaction(fighter, reaction); count++; }
                return count;
            });
            assert.deepEqual(used, [1, 2, 1]);
        });
    }
}

for (const side of ["pc", "foe"]) {
    for (const spent of [false, true]) {
        test(`back from Delay (${side === "pc" ? "an ally" : "a foe"}${spent ? ", its window already used" : ""}): its own turn's window`, () => {
            const fighter = actor("pc", "fighter");
            const delayed = actor(side, "delayed");
            const after = actor(side === "pc" ? "foe" : "pc", "after");
            fighter.spareReactions = [{ names: ["reactive strike"], count: 1, perEnemyTurn: true }];
            const list = [fighter, delayed, after];
            const state = { round: 1, list, order: list.map((each) => each.id), byId: new Map(list.map((each) => [each.id, each])), log: [] };
            startTurn(state, fighter);
            spendReaction(fighter, "Aid");
            startTurn(state, delayed);
            if (spent && side === "foe") spendReaction(fighter, "Reactive Strike");
            delayed.delaying = { foeId: after.id };
            delayed.delayWindows = { fighter: { 0: fighter.spareUsed?.[0] ?? 0 } };
            startTurn(state, after);
            let seen = null;
            const stop = new Error("stop");
            Object.defineProperty(delayed, "actionsLeft", { get() { seen = canReact(fighter, "Reactive Strike"); throw stop; } });
            assert.throws(() => delayedReturns(state, 2), (error) => error === stop);
            assert.equal(seen, side === "foe" && !spent);
        });
    }
}

test("a creature Delaying uses no reaction, its own or a spare, until it returns; then what it had", () => {
    const fighter = actor("pc", "fighter");
    fighter.spareReactions = [{ names: ["reactive strike"], count: 1, perEnemyTurn: true }];
    const foe = actor("foe", "foe");
    const state = { round: 1, list: [fighter, foe], log: [] };
    startTurn(state, fighter);
    fighter.delaying = { foeId: foe.id };
    startTurn(state, foe);
    assert.equal(canReact(fighter, "Aid"), false);
    assert.equal(canReact(fighter, "Reactive Strike"), false);
    fighter.delaying = null;
    assert.equal(canReact(fighter, "Aid"), true);
});
