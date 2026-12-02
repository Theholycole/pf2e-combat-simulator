// Base mythic rules (2026-12-02, Cole: "Start testing base mythic rules"; thread "Rework Mythic rules to feel mythic").
// Sources: Pathfinder War of Immortals pg. 76-78 and 168; AoN Rules.aspx?ID=3321 (Mythic Proficiency, Mythic Points, Recovering Mythic
// Points, Death and Dying), 3329 (Mythic Progression, Rewrite Fate), 3340 (Mythic Monster Templates).
//
// A mythic PC (spec.mythicPC = true; tools/mythic-day.mjs sets it, the day's points carried):
//   - Mythic Points instead of Hero Points ("If you have Mythic Points, you do not gain Hero Points", pg. 77); at most 3.
//   - Rewrite Fate (free, fortune; trigger: you roll a skill check or saving throw and don't like the result): 1 Mythic Point, the save
//     rerolled at mythic proficiency (10 + level), the new result kept. Played on saves under the hero points' "when it matters" rule
//     (heroes.js saveWorthReroll), so the two compare fairly. Skill checks: the sim's few in-fight skill checks aren't rerolled by Hero
//     Points either, so neither rerolls them here.
//   - Death and Dying: "When a mythic character's dying value would reach an amount sufficient to kill them (usually 4), they instead
//     increase their doomed value by 1 and stabilize at 0 Hit Points. A mythic character doesn't permanently die until their doomed value
//     reaches 4." (doomed lowers the dying value that kills, B: deathThreshold — so the 2nd time it's dying 3, the 3rd dying 2.)
//     spec.mythicDeath = false switches it off (the day tool's arms).
//   - Slaying a mythic opponent: 2 Mythic Points to the PC whose attack, spell or effect defeated it, 1 to every other mythic PC (max 3).
// A mythic monster (applyMythicTemplate): WoI pg. 168's table, its default readings listed there.

export const MYTHIC_MAX = 3;

// Rewrite Fate's bonus over the PC's own save: mythic proficiency (10) over its proficiency bonus in that save (2 trained … 8 legendary).
export function rewriteFateBonus(c, save) {
    const prof = c?.saveProf?.[save];
    return Number.isFinite(prof) ? Math.max(0, 10 - prof) : 2;
}

export function canRewriteFate(c) {
    return Boolean(c?.mythicPC && c.rewriteFate !== false && (c.mythicPoints ?? 0) > 0);
}

export function spendRewriteFate(state, c, save) {
    c.mythicPoints--;
    c.rewriteFates = (c.rewriteFates ?? 0) + 1;
    state.log?.push(`  ${c.name} uses Rewrite Fate: its ${save} save again at mythic proficiency (+${rewriteFateBonus(c, save)})`);
}

// Death and dying, mythic: called when the dying value would kill. True if the rule caught it (doomed +1, stable at 0 HP).
export function mythicDeathSave(state, c) {
    if (!c?.mythicPC || c.mythicDeath === false) return false;
    const doomed = (c.cond.doomed ?? 0) + 1;
    if (doomed >= 4) return false;
    c.cond.doomed = doomed;
    c.cond.dying = 0;
    c.stable = true;
    c.hp.value = 0;
    c.mythicDeathSaves = (c.mythicDeathSaves ?? 0) + 1;
    state.log?.push(`  ${c.name} would die: mythic, it is doomed ${doomed} and stabilizes at 0 HP`);
    return true;
}

// A mythic foe slain: Mythic Points to the party's mythic PCs.
export function mythicSlain(state, target, source) {
    if (!target?.mythicTemplate || !source || source.side === target.side) return;
    const killer = source.companionOf ? state.list.find((c) => c.id === source.companionOf) ?? source : source;
    for (const c of state.list) {
        if (c.side !== source.side || !c.mythicPC || c.status === "dead") continue;
        const gain = Math.min(MYTHIC_MAX - (c.mythicPoints ?? 0), c === killer ? 2 : 1);
        if (gain <= 0) continue;
        c.mythicPoints = (c.mythicPoints ?? 0) + gain;
        c.mythicGained = (c.mythicGained ?? 0) + gain;
        state.log?.push(`  ${c.name} regains ${gain} Mythic Point${gain > 1 ? "s" : ""} (${target.name} slain)`);
    }
}

// The monster template, WoI pg. 168 (AoN Rules.aspx?ID=3340), on a creature (a copy, before the fight builds it):
//   1st  Mythic Resilience (its highest save one degree better, all results; not stacking with other degree changes is not tracked)
//   4th  Mythic Power: 3 Mythic Points, Remove a Condition (Mythic Skill not played: monsters rarely roll skills here)
//   7th  Mythic Resistance: resistance to Strikes from non-mythic creatures, half its level (mythic PCs' Strikes bypass it)
//   10th Recharge (a spent spell or limited ability back)
//   13th Mythic Resistance again: its full level
//   17th Undying Myth (all its points: stays up at half its maximum HP)
//   20th Mythic Defenses (a critical hit on it rerolled, the new result kept)
// Default reading of the table's "or"s (Cole's text: the defensive upgrades as written): 1st resilience, 7th and 13th resistance, 20th
// defenses — every defensive pick the table offers, so their drag on fight length is measured before the rework.
export function applyMythicTemplate(spec) {
    const lv = Number(spec.level) || 1;
    const out = { ...spec, mythicTemplate: true, traits: [...new Set([...(spec.traits ?? []), "mythic"])] };
    if (lv >= 1) {
        const saves = spec.saves ?? {};
        const best = ["fortitude", "reflex", "will"].sort((a, b) => (saves[b] ?? 0) - (saves[a] ?? 0))[0];
        out.saveDegrees = [...(spec.saveDegrees ?? []), { saves: [best], adjustment: { criticalFailure: "one-degree-better", failure: "one-degree-better", success: "one-degree-better" }, mythic: true }];
    }
    if (lv >= 4) {
        out.mythicPoints = 3;
        out.mythic = { ...(spec.mythic ?? {}), "remove-condition": { name: "Remove a Condition", actions: 1 } };
    }
    if (lv >= 7) {
        const value = lv >= 13 ? lv : Math.floor(lv / 2);
        out.resistances = [...(spec.resistances ?? []), { type: "custom", definition: [{ or: ["held-weapon", "item:category:unarmed", "item:type:weapon"] }], value, exceptions: [{ type: "custom", definition: ["item:trait:mythic"] }], label: "mythic resistance" }];
    }
    if (lv >= 10) out.mythic = { ...out.mythic, recharge: { name: "Recharge", actions: 1 } };
    if (lv >= 17) out.mythic = { ...out.mythic, undying: { name: "Undying Myth", actions: 0, fraction: 0.5 } };
    if (lv >= 20) out.mythicDefenses = true;
    return out;
}

// A mythic PC's Strikes count as mythic (they bypass Mythic Resistance: "resistance to all Strikes made by non-mythic creatures").
export function mythicStrikes(spec) {
    return (spec.strikes ?? []).map((strike) => ({ ...strike, iwr: { ...(strike.iwr ?? {}), traits: [...new Set([...(strike.iwr?.traits ?? []), "mythic"])] } }));
}
