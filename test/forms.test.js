// (2026-12-20, Astra's simulator review 2, from its replay.mjs.) A battle form's speed patches and size steps, the squares it takes up, and
// the temporary Hit Points it leaves behind — none of the form's once it ends, a larger grant since kept.
import test from "node:test";
import assert from "node:assert/strict";
import { aspectFormsAt, applyEffect, effectModel, removeEffect } from "../src/engine/effects.js";
import { spaceOf } from "../src/engine/grid.js";

const strikes = { claw: { label: "Claw", die: "d8" } };
const OOZE = { name: "Spell Effect: Ooze Shift", system: { duration: { value: 1, unit: "minutes" }, rules: [{ key: "AspectForm", slug: "ooze", base: { speeds: { land: 15 }, strikes }, choices: [], patches: [{ predicate: [{ gte: ["aspect:rank", 8] }], speeds: { land: { mode: "add", value: 10 } } }] }] } };
const STEPS = { key: "AspectForm", slug: "animal", base: { speeds: { land: 25 }, strikes }, choices: [{ type: "select", flag: "aspectChoice", rollOption: "aspect-form", options: [{ value: "aerial" }, { value: "tree" }, { value: "plain" }] }], patches: [{ predicate: ["aspect-form:aerial"], size: { steps: -1 } }, { predicate: ["aspect-form:tree"], size: { steps: 1 } }] };

test("a speed patch { mode: add } on the speed so far: Ooze Shift's 25 feet from 8th rank, 15 below", () => {
    assert.deepEqual([aspectFormsAt(OOZE.system.rules[0], 7)[0].speed, aspectFormsAt(OOZE.system.rules[0], 8)[0].speed], [15, 25]);
});

test("size steps from the tier's size: tree one larger, aerial one smaller", () => {
    const sizes = Object.fromEntries(aspectFormsAt(STEPS, 4).map((form) => [form.choice, form.size]));
    assert.deepEqual(sizes, { aerial: "med", tree: "huge", plain: "lg" });
});

const caster = (temp = 0) => ({ id: "pc", size: "med", name: "Caster", level: 15, side: "pc", status: "active", ac: 18, speed: 30, square: [2, 2], strikes: [{ bonus: 10 }], hp: { value: 50, max: 50, temp }, effects: [] });
const into = (c, others = []) => {
    const state = { round: 1, list: [c, ...others], log: [], map: { width: 10, height: 10, blocked: new Set() } };
    const model = effectModel(OOZE, { rank: 8 });
    return { state, effect: applyEffect(state, c, model, c, { formDC: 36 }) };
};

test("the form's size is the space it takes up, back to its own after", () => {
    const c = caster();
    const { effect } = into(c);
    assert.deepEqual([c.size, spaceOf(c), c.speed], ["huge", 3, 25]);
    removeEffect(c, effect);
    assert.deepEqual([c.size, spaceOf(c), c.speed], ["med", 1, 30]);
});

test("with a creature where the larger space would be: the largest size that fits", () => {
    const c = caster();
    const neighbour = { id: "foe", size: "med", side: "foe", status: "active", square: [4, 4] };
    into(c, [neighbour]);
    assert.equal(c.size, "lg");
});

test("temporary Hit Points: the form's go when it ends, spent ones aren't given back", () => {
    const c = caster();
    const { effect } = into(c);
    assert.equal(c.hp.temp, 32);
    c.hp.temp -= 20;
    removeEffect(c, effect);
    assert.equal(c.hp.temp, 0);
});

test("temporary Hit Points: an earlier larger pool stays, untouched by the form", () => {
    const c = caster(60);
    const { effect } = into(c);
    assert.equal(c.hp.temp, 60);
    removeEffect(c, effect);
    assert.equal(c.hp.temp, 60);
});

test("temporary Hit Points: a larger grant during the form replaces its pool and stays after", () => {
    const c = caster();
    const { effect } = into(c);
    c.hp.temp = Math.max(c.hp.temp, 70);
    removeEffect(c, effect);
    assert.equal(c.hp.temp, 70);
});
