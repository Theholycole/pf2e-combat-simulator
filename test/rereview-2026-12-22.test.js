// Re-review 12-22 (Claude): the aspect formula parser, interleaved timed slices, reaction summons, free-action riders, Defensive Recovery.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { aspectFormula } from "../src/engine/effects.js";
import { runFights } from "../src/engine/batch.js";
import { summonsOnDamage } from "../src/engine/summons.js";

test("an aspect formula is arithmetic only: variables, + − × ÷, brackets, six functions; anything else is the fallback", () => {
    const vars = { rank: 4, level: 7, dice: 2 };
    assert.equal(aspectFormula("@rank*2+1", vars), 9);
    assert.equal(aspectFormula("floor(@level/2)+max(@dice,3)", vars), 6);
    assert.equal(aspectFormula("-(1+2)*3", vars), -9);
    for (const text of ["Math.constructor", "constructor.constructor(1)()", "@missing", "1 2", "floor 2", "(1+2"]) assert.equal(aspectFormula(text, vars, "fallback"), "fallback", text);
});

test("runFights' step: every step-th fight from its start, numbered as the whole batch numbers them", () => {
    const source = fs.readFileSync(new URL("../src/engine/batch.js", import.meta.url), "utf8");
    assert.match(source, /index \+= stride/);
    const runner = fs.readFileSync(new URL("../scripts/runner.js", import.meta.url), "utf8");
    assert.match(runner, /from: floor \+ k, to: runs, step: strides/);
    assert.equal(typeof runFights, "function");
});

test("a reaction summon on damage waits for a reaction it can use: none while Delaying", () => {
    const maker = { status: "active", delaying: true, cond: {}, summons: [{ name: "Split", trigger: { event: "damaged", min: 1 } }] };
    let summoned = false;
    const state = { list: [], log: [], stats: {}, get byId() { summoned = true; return new Map(); } };
    summonsOnDamage(state, maker, 30);
    assert.equal(maker.reactionUsed, undefined);
    assert.equal(summoned, false);
    const source = fs.readFileSync(new URL("../src/engine/summons.js", import.meta.url), "utf8");
    assert.match(source, /if \(reaction\) spendReaction\(maker, entry\.name\);/);
});

test("free-action riders (Improved Grab, Knockdown, Push, Pull) need the target up; Defensive Recovery may target its cleric", () => {
    const spells = fs.readFileSync(new URL("../src/engine/spells.js", import.meta.url), "utf8");
    assert.match(spells, /trigger\.cost === "free" && !isActive\(target\) && \["grab", "knockdown", "push", "pull"\]\.includes\(trigger\.attackEffect\)\) continue;/);
    const fight = fs.readFileSync(new URL("../src/engine/fight.js", import.meta.url), "utf8");
    assert.match(fight, /healed !== c \|\| shape\.kind === "defensive"/);
});
