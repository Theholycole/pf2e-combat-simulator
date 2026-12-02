// Base mythic rules over an adventuring day (2026-12-02, Cole: "Start testing base mythic rules"; session = one 4-fight day, his pick
// 2026-12-01). Phase 1 of the mythic rework plan: are Mythic Points weaker or stronger than Hero Points?
//
//   node tools/mythic-day.mjs <out folder> --arms=none,hero,mythic,rewrite,death --levels=1,5,9,13,17,20 [--mythic-foes] [--workers=6]
//
// The stand-day method (tools/stand-day.mjs): the standard party, the same foes, the same 200 seeds a kind played as 50 days of 4 fights,
// scored against <out>/scale.jsonl in levels of the foes. Every PC of the party gets the arm's rules (not one seat):
//   none     no Hero Points, nothing mythic (the control)
//   hero     Hero Points as written: 1 at the day's start, +1 after its 2nd fight (GM Core pg. 57, "about 1 per hour"), at most 3, carried
//   mythic   Mythic Points: 3 at the day's start, at most 3, carried; Rewrite Fate; the mythic death rule; no Hero Points
//   rewrite  mythic with Rewrite Fate only (no death rule)
//   death    mythic with the death rule only (no Rewrite Fate)
// --mythic-foes: every foe gets WoI pg. 168's template (src/engine/mythic.js applyMythicTemplate); slain mythic foes refill Mythic Points.
// Between fights a 10-minute rest: Hit Points and conditions fresh, except doomed (only a night's rest lowers it), carried with the points.
// A PC that died is back for the next fight (as in stand-day), its death counted in the score.
// Writes <out>/mythic-day.jsonl: { arm, foes, level, levels, se, boss, group, rounds, spent, deaths, mythicSaves }.
import fs from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const DAY = 4;
const ARMS = {
    none: { hero: 0 },
    hero: { hero: 1, heroMid: 1 },
    mythic: { mythic: true },
    rewrite: { mythic: true, mythicDeath: false },
    death: { mythic: true, rewriteFate: false }
};
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const [out] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const mythicFoes = process.argv.includes("--mythic-foes");

async function runTask(armName, level) {
    const lib = await import("./lib/feat-power.mjs");
    const { classPartyFor } = await import("./lib/deadliness.mjs");
    const { simulate } = await import("../src/engine/fight.js");
    const { powerFoes } = await import("../src/engine/spell-power.js");
    const { DANGER_OPTIONS, DEATH_WEIGHT } = await import("../src/engine/danger-scale.js");
    const { applyMythicTemplate, mythicStrikes, MYTHIC_MAX } = await import("../src/engine/mythic.js");
    lib.loadScaleOnce(`${out}/scale.jsonl`);
    const arm = ARMS[armName];
    const base = classPartyFor("fighter", level);
    const pcs = new Set(base.filter((c) => c.kind === "pc" && !c.companionOf && !c.familiar && !c.sharesHpWith).map((c) => c.id));
    const prepared = base.map((c) => {
        if (!pcs.has(c.id)) return c;
        if (!arm.mythic) return { ...c, heroPoints: arm.hero };
        return { ...c, heroPoints: 0, mythicPC: true, mythicPoints: MYTHIC_MAX, strikes: mythicStrikes(c), ...(arm.rewriteFate === false ? { rewriteFate: false } : {}), ...(arm.mythicDeath === false ? { mythicDeath: false } : {}) };
    });
    const results = {};
    const totals = { rounds: 0, fights: 0, spent: 0, deaths: 0, mythicSaves: 0 };
    for (const kind of lib.KINDS) {
        const scaled = lib.scaleAt(level, kind);
        if (!scaled) throw new Error(`no scale for ${level} ${kind}`);
        const plain = powerFoes(kind, level, process.env.FEAT_FOE_TRAIT || null);
        const foes = mythicFoes ? plain.map(applyMythicTemplate) : plain;
        const partyHp = prepared.filter((c) => !c.sharesHpWith && !c.reserve).reduce((sum, c) => sum + c.hp.max, 0);
        const scores = [];
        let carry = null;
        for (let seed = 0; seed < lib.FIGHTS; seed++) {
            const fightOfDay = seed % DAY;
            if (fightOfDay === 0) carry = null;
            const today = prepared.map((c) => {
                const kept = carry?.get(c.id);
                if (!kept) return c;
                const next = { ...c, conditions: { ...(c.conditions ?? {}), doomed: kept.doomed } };
                if (arm.mythic) next.mythicPoints = kept.mythicPoints;
                else next.heroPoints = Math.min(3, kept.heroPoints + (fightOfDay === 2 ? arm.heroMid ?? 0 : 0));
                return next;
            });
            const result = simulate({ combatants: [...today, ...foes] }, lib.GRID ? { ...DANGER_OPTIONS, grid: lib.GRID } : DANGER_OPTIONS, seed);
            const damage = ((result.damageBy?.foes ?? 0) + (result.damageBy?.foesInduced ?? 0)) / partyHp;
            const downs = result.party.filter((c) => c.down && !c.linked).length;
            const deaths = result.party.filter((c) => c.dead && !c.linked).length;
            scores.push(Math.round((damage + 0.25 * downs + DEATH_WEIGHT * deaths + (result.outcome === "defeat" ? 1 : 0)) * 1000) / 1000);
            totals.rounds += result.rounds ?? 0;
            totals.fights++;
            totals.deaths += deaths;
            carry = new Map();
            for (const c of result.party) {
                if (!pcs.has(c.id)) continue;
                const start = today.find((each) => each.id === c.id);
                totals.spent += arm.mythic ? Math.max(0, (start.mythicPoints ?? 0) + (c.mythicGained ?? 0) - (c.mythicPoints ?? 0)) : Math.max(0, (start.heroPoints ?? 0) - (c.heroPoints ?? 0));
                totals.mythicSaves += c.mythicSaves ?? 0;
                carry.set(c.id, { heroPoints: c.heroPoints ?? 0, mythicPoints: c.mythicPoints ?? 0, doomed: c.dead ? 0 : c.doomed ?? 0 });
            }
        }
        const diffs = scores.map((score, index) => score - scaled.scores[index]);
        const mean = diffs.reduce((sum, v) => sum + v, 0) / diffs.length;
        const sd = Math.sqrt(diffs.reduce((sum, v) => sum + (v - mean) ** 2, 0) / Math.max(1, diffs.length - 1));
        results[kind] = { levels: -mean / scaled.step, se: sd / Math.sqrt(diffs.length) / scaled.step };
    }
    const kinds = lib.KINDS;
    const levels = kinds.reduce((sum, k) => sum + results[k].levels, 0) / kinds.length;
    const se = Math.sqrt(kinds.reduce((sum, k) => sum + results[k].se ** 2, 0)) / kinds.length;
    const days = totals.fights / DAY;
    return { arm: armName, foes: mythicFoes ? "mythic" : "plain", level, levels, se, boss: results.boss?.levels, group: results.group?.levels, rounds: totals.rounds / totals.fights, spentPerDay: totals.spent / days, deathsPerDay: totals.deaths / days, mythicSavesPerDay: totals.mythicSaves / days };
}

if (arg("task")) {
    const [armName, level] = arg("task").split("@");
    console.log(JSON.stringify(await runTask(armName, Number(level))));
} else {
    const arms = (arg("arms") ?? Object.keys(ARMS).join(",")).split(",");
    const levels = (arg("levels") ?? "1,5,9,13,17,20").split(",").map(Number);
    const workers = Number(arg("workers")) || Math.max(1, os.cpus().length - 2);
    const file = `${out}/mythic-day${mythicFoes ? "-mythic-foes" : ""}.jsonl`;
    const done = new Set(fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => { const r = JSON.parse(l); return `${r.arm}@${r.level}`; }) : []);
    const tasks = arms.flatMap((a) => levels.map((l) => `${a}@${l}`)).filter((t) => !done.has(t));
    console.log(`${tasks.length} tasks (${done.size} done) → ${file}`);
    const self = fileURLToPath(import.meta.url);
    let next = 0, finished = 0, failed = 0;
    const t0 = Date.now();
    await new Promise((resolve) => {
        const launch = () => {
            if (next >= tasks.length) { if (finished === tasks.length) resolve(); return; }
            const task = tasks[next++];
            const child = spawn(process.execPath, [self, out, `--task=${task}`, ...(mythicFoes ? ["--mythic-foes"] : [])], { stdio: ["ignore", "pipe", "pipe"] });
            let text = "", err = "";
            child.stdout.on("data", (d) => (text += d));
            child.stderr.on("data", (d) => (err += d));
            child.on("close", (code) => {
                finished++;
                const line = text.trim().split("\n").pop();
                if (code === 0 && line?.startsWith("{")) fs.appendFileSync(file, `${line}\n`);
                else { failed++; console.log(`FAILED ${task} (exit ${code}): ${err.trim().split("\n").slice(-3).join(" | ")}`); }
                console.log(`${file.split("/").pop()}: ${finished}/${tasks.length} in ${Math.round((Date.now() - t0) / 1000)} s`);
                if (finished === tasks.length) resolve(); else launch();
            });
        };
        for (let i = 0; i < Math.min(workers, tasks.length); i++) launch();
    });
    console.log(`done, ${failed} failed`);
}
