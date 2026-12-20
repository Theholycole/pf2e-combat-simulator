// (2026-12-20, Astra's batch-5 review, from its geometry.mjs: a form's size where the creature stands, read as grid.js reads spaces.)
import test from "node:test";
import assert from "node:assert/strict";
import { spaceOf } from "../src/engine/grid.js";
import { sizeRank, spaceWidth, wallInside } from "../src/engine/footprint.js";
import { sizeRank as abilitiesRank } from "../src/engine/abilities.js";
import { applyEffect, effectModel, removeEffect } from "../src/engine/effects.js";

const strikes = { claw: { label: "Claw", die: "d8" } };
const OOZE = { name: "Spell Effect: Ooze Shift", system: { duration: { value: 1, unit: "minutes" }, rules: [{ key: "AspectForm", slug: "ooze", base: { speeds: { land: 15 }, strikes }, choices: [] }] } };
const ANIMAL = { name: "Spell Effect: Animal Shift", system: { duration: { value: 1, unit: "minutes" }, rules: [{ key: "AspectForm", slug: "animal", base: { speeds: { land: 25 }, strikes }, choices: [{ type: "select", flag: "aspectChoice", rollOption: "aspect-form", options: [{ value: "aerial" }] }], patches: [{ predicate: ["aspect-form:aerial"], size: { steps: -1 } }] }] } };
// (Huge: Ooze Shift at 8th rank; Medium: Animal Shift's aerial at 4th.)
const form = (size) => (size === "huge" ? effectModel(OOZE, { rank: 8 }) : effectModel(ANIMAL, { rank: 4 }));
const caster = (size) => ({ id: "pc", name: "Caster", size, level: 15, side: "pc", status: "active", square: [0, 1], ac: 18, speed: 30, strikes: [{ name: "Fist", bonus: 10 }], hp: { value: 50, max: 50, temp: 0 }, effects: [] });
const take = (state, c, size) => { const effect = applyEffect(state, c, form(size), c, { formDC: 36 }); return { effect, size: c.size }; };
const map = (extra = {}) => ({ width: 10, height: 10, blocked: new Set(), walls: new Set(), ...extra });

test("one reading of sizes: any spelling, the same squares", () => {
    for (const [word, rank] of [["lg", 3], ["large", 3], ["med", 2], ["medium", 2], ["grg", 5], ["?", 2]]) { assert.equal(sizeRank(word), rank); assert.equal(abilitiesRank(word), rank); }
    assert.deepEqual(["sm", "large", "lg", "huge", "gargantuan"].map(spaceWidth), [1, 2, 2, 3, 4]);
    assert.equal(spaceOf({ size: "large" }), 2);
    assert.equal(wallInside(new Set(["0,1|1,1"]), 0, 1, 2), true);
    assert.equal(wallInside(new Set(["1,1|2,1"]), 0, 1, 2), false);
});

test("a smaller form is that size on a map or off; leaving restores the creature's own even when crowded", () => {
    for (const withMap of [true, false]) {
        const c = caster("lg");
        const state = { round: 1, list: [c], log: [], ...(withMap ? { map: map() } : {}) };
        const { effect, size } = take(state, c, "med");
        assert.equal(size, "med");
        state.list.push({ id: "x", size: "med", square: [1, 1], status: "active" });
        removeEffect(c, effect);
        assert.equal(c.size, "lg");
    }
});

test("a larger form stops at a mount written either way, and at a wall inside its space", () => {
    for (const mountSize of ["large", "lg"]) {
        const c = caster("med");
        const state = { round: 1, list: [c, { id: "m", size: mountSize, square: [2, 0], status: "active" }], log: [], map: map() };
        assert.equal(take(state, c, "huge").size, "lg");
    }
    const c = caster("med");
    const state = { round: 1, list: [c], log: [], map: map({ walls: new Set(["0,1|1,1", "0,2|1,2", "0,3|1,3"]) }) };
    assert.equal(take(state, c, "huge").size, "med");
    const open = caster("med");
    assert.equal(take({ round: 1, list: [open], log: [], map: map() }, open, "huge").size, "huge");
});
