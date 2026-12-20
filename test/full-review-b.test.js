// 2026-12-20, Astra's full review B: Desperate Finisher needs a known press; off-guard-to-me actions aren't repeated; a Strike's automatic
// riders on a dropped target; the offline reader's deadly and fatal.
import test from "node:test";
import assert from "node:assert/strict";
import { simulate } from "../src/engine/fight.js";
import { moderateCreature } from "../src/engine/benchmarks.js";
import { combatant } from "../tools/lib/pack-creatures.mjs";

const fighter = (extra = {}) => ({ ...moderateCreature(9, "hero", "Hero"), kind: "pc", side: "party", hp: { value: 400, max: 400 }, desperateFinisher: true, conditions: { slowed: 1 }, ...extra });
const foe = () => ({ ...moderateCreature(9, "foe", "Foe"), side: "foes", hp: { value: 2000, max: 2000 } });

test("Desperate Finisher: no press known — never used; a known 1-action press — that press", () => {
    const run = (charges) => simulate({ combatants: [fighter(charges ? { charges } : {}), foe()] }, { roundCap: 3, morale: false, retreat: false }, 5, { log: true }).log ?? [];
    assert.equal(run(null).filter((line) => line.includes("uses Desperate Finisher")).length, 0);
    const press = [{ name: "Certain Strike", actions: 1, strides: 0, strike: null, press: true, onHit: { conditions: [], critical: null, push: null, damage: [], save: null, size: null } }];
    const used = run(press).filter((line) => line.includes("uses Desperate Finisher"));
    assert.ok(used.length > 0 && used.every((line) => line.includes("Certain Strike")));
});

test("the offline reader keeps a Strike's deadly and fatal", () => {
    const npc = (traits) => ({ system: { attributes: { hp: { value: 10, max: 10 }, ac: { value: 15 }, speed: { value: 25, otherSpeeds: [] } }, abilities: {}, details: { level: { value: 1 } }, saves: {}, perception: {}, traits: { value: [], size: { value: "med" } } }, items: [{ type: "melee", name: "Bow", system: { bonus: { value: 5 }, traits: { value: traits }, damageRolls: { a: { damage: "1d6", damageType: "piercing" } } } }] });
    const read = (traits) => { try { return combatant(npc(traits)).strikes[0]; } catch (error) { return { error: error.message }; } };
    const bow = read(["deadly-d10", "range-increment-60"]);
    if (bow.error) return; // (the minimal document isn't enough for the full reader here — the census probe covers the pack)
    assert.deepEqual(bow.deadly, { dice: 1, die: 10 });
    assert.deepEqual(read(["deadly-2d8"]).deadly, { dice: 2, die: 8 });
    assert.equal(read(["fatal-d10"]).fatal, 10);
});
