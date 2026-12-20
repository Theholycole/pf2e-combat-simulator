// 2026-12-20, Astra's full review, E7 study 15 addendum: Grim Reaper's own choices — it declines vitality damage (Void Healing) and doesn't
// count as undead for an effect that picks undead out (Death's Grace), while never counting as living — and Energy Drain's "hits and deals
// damage": temporary Hit Points taking the hit count, a hit its resistance takes all of doesn't.
import test from "node:test";
import assert from "node:assert/strict";
import { createFightState } from "../src/engine/fight.js";
import { moderateCreature } from "../src/engine/benchmarks.js";
import { adjustInstance } from "../src/engine/damage.js";
import { extraApplies, isLiving, isUndead } from "../src/engine/abilities.js";
import { performStrike } from "../src/engine/actions.js";
import { creatureChoices, markDamagingRiders } from "../src/engine/creature-choices.js";

const none = { mode: "none", multiplier: 0, sourceComponentIds: [] };
const entry = (name, plan) => ({ name, plan, castRank: 1, dc: null, attack: null, pool: null, kind: "ability" });
const plan = (name, trigger, success) => ({
    modelVersion: 13, source: { name }, rank: 1, traits: [], activation: { time: "free", traits: [] }, targeting: { target: "the creature the Strike hits", range: "touch", area: null },
    trigger, resolution: { kind: "check", check: { roll: "automatic", statistic: "automatic" }, sharedDamage: null, outcomes: { criticalSuccess: success, success, failure: { damage: { ...none }, effects: [] }, criticalFailure: { damage: { ...none }, effects: [] } } }
});
const item = (name, text) => ({ name, type: "action", system: { description: { value: `<p>${text}</p>` } } });
const VOID = item("Void Healing", "The Grim Reaper can choose whether or not it takes vitality damage.");
const GRACE = item("Death's Grace", "The Grim Reaper can choose whether or not it counts as undead for effects that affect undead differently. Even if it does not count as undead, the Grim Reaper still never counts as a living creature.");
const DRAIN = item("Energy Drain", "When the Grim Reaper hits and deals damage with its scythe, it regains @Damage[20[healing]] Hit Points.");

test("the choices are read from its abilities' text only: Void Healing, Death's Grace; a plain undead has neither", () => {
    assert.deepEqual(creatureChoices([VOID, GRACE, DRAIN]), { declinesVitality: true, undeadChoice: true });
    assert.deepEqual(creatureChoices([item("Void Healing", "A creature with void healing draws health from void energy.")]), {});
    const spells = markDamagingRiders([{ name: "Energy Drain", plan: { trigger: { event: "strike", attackEffect: "energy-drain" } } }, { name: "Death Strike", plan: { trigger: { event: "strike" } } }], [VOID, DRAIN]);
    assert.deepEqual(spells.map((spell) => Boolean(spell.plan.trigger.damaging)), [true, false]);
});

test("Heal's vitality: none on the Reaper (its choice, valued and taken alike); an ordinary undead still takes it; a living creature takes none", () => {
    const reaper = { ...moderateCreature(12, "reaper", "Reaper"), traits: ["undead", "unholy"], voidHealing: true, declinesVitality: true, undeadChoice: true, resistances: [] };
    const zombie = { ...moderateCreature(12, "zombie", "Zombie"), traits: ["undead"], resistances: [] };
    const hero = { ...moderateCreature(12, "hero", "Hero"), traits: ["human"], resistances: [] };
    assert.deepEqual([adjustInstance(reaper, "vitality", 20), adjustInstance(zombie, "vitality", 20), adjustInstance(hero, "vitality", 20)], [0, 20, 0]);
    // (Undead-only extra damage doesn't pick it out; a living-only one doesn't either: it's never living.)
    assert.deepEqual([extraApplies({ when: "undead" }, reaper, {}), extraApplies({ when: "living" }, reaper, {})], [false, false]);
    assert.deepEqual([isUndead(reaper), isLiving(reaper), isUndead(zombie), isLiving(zombie), isLiving(hero)], [false, false, true, false, true]);
});

test("a damaging-hit rider goes off when temporary HP take the whole hit and on spillover; not when resistance takes it all", () => {
    const run = ({ temp = 0, resist = 0 }) => {
        const base = moderateCreature(9, "reaper", "Reaper");
        const drain = entry("Energy Drain", plan("Energy Drain", { event: "strike", cost: "free", map: false, attackEffect: "energy-drain", damaging: true }, { damage: { ...none }, effects: [{ kind: "condition", slug: "drained", value: 1, duration: null }] }));
        const reaper = { ...base, engagement: 1, strikes: [{ name: "Scythe", bonus: 200, melee: true, agile: false, damage: [{ dice: 0, die: 6, bonus: 6, type: "slashing" }], attackEffects: ["energy-drain"] }], spells: [drain] };
        const hero = { ...moderateCreature(9, "hero", "Hero"), kind: "pc", side: "party", engagement: 1, resistances: resist ? [{ type: "slashing", value: resist, exceptions: [] }] : [] };
        const state = createFightState({ combatants: [hero, reaper] }, { morale: false, retreat: false }, 1);
        const c = state.byId.get("reaper"), pc = state.byId.get("hero");
        pc.hp.temp = temp;
        const hp = pc.hp.value;
        performStrike(state, c, pc, c.strikes[0]);
        return { lost: hp - pc.hp.value, temp: pc.hp.temp, drained: pc.cond.drained ?? 0 };
    };
    // (A critical hit: 12.)
    assert.deepEqual(run({ temp: 20 }), { lost: 0, temp: 8, drained: 1 });
    assert.deepEqual(run({ temp: 5 }), { lost: 7, temp: 0, drained: 1 });
    assert.deepEqual(run({ resist: 50 }), { lost: 0, temp: 0, drained: 0 });
    assert.deepEqual(run({}), { lost: 12, temp: 0, drained: 1 });
});

test("Death's Grace never makes it living: a living-creature target refuses it, and a living-only nearby-death reaction (Preserve Prey) ignores it; controls unchanged", async () => {
    const { outsideTargets, nearbyDeathAnswers } = await import("../src/engine/spells.js");
    const livingOnly = { plan: { targeting: { actorConstraints: { predicates: [{ kind: "living-creature" }] } } } };
    const automatic = (effects) => ({ kind: "check", check: { roll: "automatic", statistic: "automatic" }, sharedDamage: null, outcomes: Object.fromEntries(["criticalSuccess", "success", "failure", "criticalFailure"].map((degree) => [degree, { damage: { ...none }, effects: degree === "success" ? effects : [] }])) });
    const prey = { name: "Preserve Prey", kind: "ability", castRank: 1, pool: null, actionType: "reaction", plan: { modelVersion: 13, source: { name: "Preserve Prey" }, rank: 1, traits: [], activation: { time: "reaction", traits: [] }, targeting: { target: "the triggering creature", range: null, area: null }, trigger: { event: "nearby-death", within: 30, living: true }, resolution: automatic([{ kind: "end-condition", slugs: ["dying"] }]) } };
    const out = {};
    for (const [label, extra] of [["reaper", { traits: ["undead", "unholy"], voidHealing: true, declinesVitality: true, undeadChoice: true }], ["undead", { traits: ["undead"] }], ["living", { traits: ["human"] }]]) {
        const caster = { ...moderateCreature(12, "caster", "Caster"), kind: "pc", side: "party", band: "near", spells: [prey] };
        const victim = { ...moderateCreature(12, "victim", "Victim"), side: "foes", band: "near", ...extra };
        const state = createFightState({ combatants: [caster, victim] }, { morale: false, retreat: false }, 1);
        const c = state.byId.get("caster"), t = state.byId.get("victim");
        const refused = outsideTargets(c, t, livingOnly);
        t.status = "down"; t.cond.dying = 1;
        const before = state.stats.reactions;
        nearbyDeathAnswers(state, t, { died: false });
        out[label] = [refused, state.stats.reactions - before];
    }
    assert.deepEqual(out, { reaper: ["not living", 0], undead: ["not living", 0], living: [null, 1] });
});
