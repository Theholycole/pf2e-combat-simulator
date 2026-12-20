// (2026-12-20, Astra's full review, E7 study 15 addendum: a creature's own choices about how effects treat it, read from its abilities'
// text — Grim Reaper's Void Healing, "can choose whether or not it takes vitality damage", and Death's Grace, "can choose whether or not it
// counts as undead … still never counts as a living creature". Creature-specific: only the creatures whose abilities say so.)
// And a Strike rider that needs the hit to deal damage, Energy Drain's "hits and deals damage with its scythe": damage its temporary Hit
// Points take counts, a hit its resistance takes all of doesn't.

const plain = (html) => String(html ?? "").replace(/<[^>]+>/g, " ").replace(/@\w+\[[^\]]*\](?:\{([^}]*)\})?/g, (m, label) => label ?? " ").replace(/\s+/g, " ");

/** { declinesVitality, undeadChoice } for its ability items (only the keys that apply). */
export function creatureChoices(items = []) {
    const texts = items.map((item) => plain(item.system?.description?.value));
    const out = {};
    if (texts.some((text) => /\bcan choose whether or not it takes vitality damage\b/i.test(text))) out.declinesVitality = true;
    if (texts.some((text) => /\bcan choose whether or not it counts as undead\b/i.test(text))) out.undeadChoice = true;
    return out;
}

/** Its Strike riders whose text needs a damaging hit, marked trigger.damaging (spells: { name, plan }; items: its ability items). */
export function markDamagingRiders(spells, items = []) {
    const damaging = new Set(items.filter((item) => /\bhits and deals damage\b|\bdeals damage with (?:its|a|an)\b[^.]*\bStrike\b/i.test(plain(item.system?.description?.value))).map((item) => item.name));
    for (const spell of spells) {
        if (spell.plan?.trigger?.event === "strike" && damaging.has(spell.name)) spell.plan = { ...spell.plan, trigger: { ...spell.plan.trigger, damaging: true } };
    }
    return spells;
}
