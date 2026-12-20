// 2026-12-20, Astra's full review: live odds from the fight as it stands — dangers going on, the tracker's scores, forward rounds, Wilson's
// interval, simple hazard XP, a timed batch's consecutive fights.
import test from "node:test";
import assert from "node:assert/strict";
import { simulate } from "../src/engine/fight.js";
import { moderateCreature } from "../src/engine/benchmarks.js";
import { consecutivePrefix, interval } from "../src/engine/batch.js";
import { hazardXp, threatRating } from "../src/engine/encounter.js";

const pair = (hp = 500) => ["pc", "foe"].map((id) => ({ ...moderateCreature(4, id, id), kind: id === "pc" ? "pc" : "npc", side: id === "pc" ? "party" : "foes", hp: { value: hp, max: hp } }));
const heat = (fired) => ({ id: "fire", when: { kind: "round", round: 1 }, then: { kind: "danger", name: "Heat", damage: "2", grow: "1", targets: "all" }, fired });

test("a danger that fired before the snapshot goes on with its rounds counted", () => {
    const ticks = (fired) => simulate({ combatants: pair(), order: ["pc", "foe"], round: 2, turn: 0, setup: { escalations: { rules: [heat(fired)] } } }, { roundCap: 3 }, 1, { log: true });
    const lines = (result) => (result.log ?? []).filter((line) => line.includes("Heat:"));
    assert.deepEqual(lines(ticks(null)), ["  Heat: 2 untyped", "  Heat: 3 untyped"]);
    assert.deepEqual(lines(ticks(1)), ["  Heat: 3 untyped", "  Heat: 4 untyped"]);
});

test("forwardRounds: a late resumed fight looks ahead from where it is, not to round 20", () => {
    const late = (options) => simulate({ combatants: pair(60), order: ["pc", "foe"], round: 19, turn: 0 }, options, 39);
    assert.equal(late({}).outcome, "timeout");
    assert.notEqual(late({ forwardRounds: 20 }).outcome, "timeout");
});

test("the tracker's scores: an arrival's d20 + 0 can't go before 35 and 30", () => {
    const add = { ...pair()[1], id: "late", name: "late", perception: 0 };
    const arrive = { id: "r", when: { kind: "round", round: 3 }, then: { kind: "arrive", creatureIds: ["late"] } };
    for (let seed = 1; seed <= 20; seed++) {
        const result = simulate({ combatants: [...pair(), add], order: ["pc", "foe"], round: 3, turn: 0, initiative: { pc: 35, foe: 30 }, setup: { escalations: { rules: [arrive] } } }, { roundCap: 3 }, seed, { log: true });
        const log = result.log ?? [];
        const round = log.findIndex((line) => line.includes("Round 3"));
        const firstTurn = log.slice(round).find((line) => /^\S/.test(line) && !line.startsWith("—"));
        assert.match(firstTurn, /^pc /, `seed ${seed}`);
    }
});

test("Wilson's interval doesn't collapse at none or all", () => {
    const [lo, hi] = interval(50, 50);
    assert.ok(lo > 0.92 && lo < 0.94 && hi === 1);
    const [lo0, hi0] = interval(0, 50);
    assert.ok(lo0 === 0 && hi0 > 0.06 && hi0 < 0.08);
});

test("simple hazards are worth GM Core's simple hazard XP; complex ones a creature's", () => {
    assert.deepEqual([hazardXp(9, 9, false), hazardXp(9, 9, true), hazardXp(11, 9, false), hazardXp(5, 9, false), hazardXp(4, 9, false)], [8, 40, 16, 2, 0]);
    const pcs = Array.from({ length: 4 }, (_, i) => ({ id: `p${i}`, side: "party", kind: "pc", level: 9 }));
    const foes = (complex) => [{ id: "e", side: "foes", kind: "npc", level: 9 }, { id: "t", side: "foes", kind: "hazard", level: 9, hazard: { complex } }];
    assert.equal(threatRating({ combatants: [...pcs, ...foes(false)] }).xp, 48);
    assert.equal(threatRating({ combatants: [...pcs, ...foes(true)] }).xp, 80);
});

test("a timed batch keeps fights 0…n−1 only", () => {
    const fights = [0, 1, 5, 6, 2].map((index) => ({ index }));
    assert.deepEqual(consecutivePrefix(fights).map((each) => each.index), [0, 1, 2]);
    assert.deepEqual(consecutivePrefix([{ index: 3 }]).map((each) => each.index), [3]);
});
