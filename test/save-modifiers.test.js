// (2026-12-20, Astra's feat-parity review, from its saves.test.mjs: Defensive Recovery's "+2 status to AC and saves" written on the
// saving-throw selector gave AC only.) A modifier on all saving throws is one on each, stacking and ending by type.
import test from "node:test";
import assert from "node:assert/strict";
import { applyEffect, effectBonus, removeEffect } from "../src/engine/effects.js";
import { createCombatant, saveModifier } from "../src/engine/combatant.js";
import { moderateCreature } from "../src/engine/benchmarks.js";

const SAVES = ["fortitude", "reflex", "will"];
const model = (name, on, value) => ({ name, rounds: 1, modifiers: on.map((key) => ({ on: key, type: "status", value })), tempHp: 0, fastHealing: 0, resistances: [], weaknesses: [], immunities: [], conditions: [], unsupported: [], situational: 0 });

for (const keys of [["saving-throw"], SAVES]) {
    test(`+2 status to AC and saves on ${keys.join("/")}: each save, the higher status bonus winning, gone when it ends`, () => {
        const c = createCombatant(moderateCreature(5, "pc", "Hero"));
        const deltas = () => [effectBonus(c, "ac"), ...SAVES.map((save) => saveModifier(c, save) - c.saves[save])];
        const recovery = applyEffect({ round: 1 }, c, model("Defensive Recovery", ["ac", ...keys], 2), c, {});
        assert.deepEqual(deltas(), [2, 2, 2, 2]);
        const heroism = applyEffect({ round: 1 }, c, model("Heroism", SAVES, 3), c, {});
        assert.deepEqual(deltas(), [2, 3, 3, 3]);
        removeEffect(c, heroism);
        assert.deepEqual(deltas(), [2, 2, 2, 2]);
        removeEffect(c, recovery);
        assert.deepEqual(deltas(), [0, 0, 0, 0]);
    });
}
