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

import { SHARED_FEATS, playsShared, slotRanks } from "../src/engine/feat-builtins.js";

test("shared feat builtins: the snapshot's slot pools (prepared and spontaneous) and the party's both read; nothing to use them with is null", () => {
    assert.deepEqual(slotRanks({ "abc:1:0": 1, "abc:4:2": 1, "abc:font": 5, "abc:spellid": 1, "xyz:9:0": 1 }, "abc").sort(), [1, 4]);
    assert.deepEqual(slotRanks({ "sp:3": 4, "sp:6": 3 }, "sp").sort(), [3, 6]);
    assert.equal(SHARED_FEATS["quickened-casting"](12, { id: "sp", spellPools: { "sp:6": 3 } }).builtins.quickenedCasting.maxRank, 4);
    assert.equal(SHARED_FEATS["quickened-casting"](12, { id: null, spellPools: {} }), null);
    assert.equal(SHARED_FEATS["boundless-reprisals"](12, { reactions: {} }), null);
    assert.deepEqual(SHARED_FEATS["boundless-reprisals"](12, { reactions: { aoo: true, shieldBlock: true } }).builtins.spareReactions[0].names, ["reactive strike", "shield block"]);
    assert.equal(playsShared({ healShapes: [{ name: "Defensive Recovery" }] }, "defensive-recovery"), true);
    assert.equal(playsShared({}, "boundless-reprisals"), false);
});

// (2026-12-20, Astra's batch-6 review 3–5 and standards 1, from its extended.mjs and duplicate.mjs.)
import { slotPool } from "../src/engine/feat-builtins.js";
import { classEntry } from "../scripts/snapshot.js";
import { partyWithFeat } from "../tools/lib/feat-power.mjs";

test("slot pools read once: numbers only", () => {
    assert.deepEqual([slotPool("wizard:6:0"), slotPool("wizard:6"), slotPool("wizard:9:extra"), slotPool("charges:x:1"), slotPool("wizard:spellid")], [{ prefix: "wizard", rank: 6 }, { prefix: "wizard", rank: 6 }, null, null, null]);
    assert.deepEqual(slotRanks({ "wizard:9:extra": 1, "wizard:4:0": 1 }, "wizard"), [4]);
});

const entry = (id, name, top, { spontaneous = false } = {}) => ({ id, name, isPrepared: !spontaneous, isSpontaneous: spontaneous, system: { slots: { slot1: { max: 2 }, [`slot${top}`]: { max: 1, value: 0 }, slot9: { max: 0 } } } });
test("Quickened Casting's class entry: by its slots (empty or spent), named for the class, never an archetype's; unclear, none", () => {
    const actor = (...regular) => ({ class: { slug: "wizard" }, spellcasting: { regular } });
    const wizard = entry("w1", "Arcane Prepared Spells (Wizard)", 6);
    const dedication = entry("s1", "Sorcerer Dedication Spells", 8, { spontaneous: true });
    for (const order of [[wizard, dedication], [dedication, wizard]]) assert.deepEqual(classEntry(actor(...order), {}), { id: "w1", maxSlot: 6 });
    assert.deepEqual(classEntry(actor(entry("a", "Arcane Prepared Spells", 6)), { "a:2:0": 1 }), { id: "a", maxSlot: 6 });
    assert.deepEqual(classEntry(actor(entry("a", "Arcane Spells", 6), entry("b", "Primal Spells", 3)), {}), { ambiguous: true });
    assert.equal(classEntry(actor(dedication), {}), null);
    // (Live Batch 8 check: the iconics' "Staff of Fire" entry beside Ezren's prepared spells isn't a second class entry.)
    const staffEntry = entry("st", "Staff of Fire", 1, { spontaneous: true });
    const staffHolder = { class: { slug: "wizard" }, spellcasting: { regular: [entry("a", "Arcane Prepared Spells", 3), staffEntry] }, itemTypes: { weapon: [{ type: "weapon", name: "Staff of Fire", isMagical: true, system: { traits: { value: ["magical", "staff", "two-hand-d8"] } } }], equipment: [] } };
    assert.deepEqual(classEntry(staffHolder, {}), { id: "a", maxSlot: 3 });
    assert.deepEqual(classEntry({ ...staffHolder, itemTypes: { weapon: [], equipment: [] } }, {}), { ambiguous: true }, "an entry with no staff of its name still counts");
    const made = SHARED_FEATS["quickened-casting"](11, { id: "w1", maxSlot: 6, spellPools: { "w1:2:0": 1 } });
    assert.equal(made.builtins.quickenedCasting.maxRank, 4);
});

test("the feat tools add no second Boundless Reprisals, Defensive Recovery or Quickened Casting to a host that has it", () => {
    const docs = {
        "boundless-reprisals": { name: "Boundless Reprisals", type: "feat", system: { slug: "boundless-reprisals", level: { value: 20 }, traits: { value: ["fighter"] }, actionType: { value: "passive" }, description: { value: "" } } },
        "defensive-recovery": { name: "Defensive Recovery", type: "feat", system: { slug: "defensive-recovery", level: { value: 12 }, traits: { value: ["cleric"] }, actionType: { value: "passive" }, description: { value: "" } } },
        "quickened-casting": { name: "Quickened Casting", type: "feat", system: { slug: "quickened-casting", level: { value: 10 }, traits: { value: ["wizard"] }, actionType: { value: "free" }, description: { value: "" } } }
    };
    const hosts = {
        "boundless-reprisals": { spareReactions: [{ names: ["reactive strike"], count: 1, perEnemyTurn: true }, { names: ["reactive strike"], count: 1 }], reactions: { aoo: true } },
        "defensive-recovery": { healShapes: [{ name: "Defensive Recovery", kind: "defensive" }] },
        "quickened-casting": { quickenedCasting: { name: "Quickened Casting", maxRank: 4, pool: "wizard" }, spellPools: { "wizard:6:0": 1 } }
    };
    for (const [slug, extra] of Object.entries(hosts)) {
        const host = { ...createCombatant(moderateCreature(12, "pc", "Host")), id: "host", side: "pc", ...extra };
        const read = partyWithFeat(docs[slug], 12, { hostId: "host", party: [host] });
        assert.match(read.reason ?? read.gap?.name ?? "", /already has it/, slug);
        assert.equal(host.spareReactions?.filter((each) => each.perEnemyTurn).length ?? 0, slug === "boundless-reprisals" ? 1 : 0, "its other reaction source kept, nothing doubled");
    }
});
