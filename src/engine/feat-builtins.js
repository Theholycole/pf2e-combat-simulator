// Feats the engine plays by builtin, shared by the Foundry snapshot (scripts/snapshot.js) and the feat tools (tools/lib/feat-power.mjs),
// so one reading serves both (2026-12-20, Astra's feat-parity review: the snapshot left these unhandled or silently absent).
// Each: (level, host) → { builtins, played } or null. host: { id (the slot pools' prefix), spellPools, reactions, interceptAttack }.

// A slot pool's key read once (2026-12-20, Astra's batch-6 standards 1): "<prefix>:<rank>:<n>" (prepared) or "<prefix>:<rank>"
// (spontaneous), numbers only → { prefix, rank }; anything else (charges, focus, innate "<entry>:<spell id>", "wizard:9:extra") null.
export function slotPool(key) {
    const parts = typeof key === "string" ? key.split(":") : [];
    if (parts.length < 2 || parts.length > 3 || !/^\d+$/.test(parts[1]) || (parts.length === 3 && !/^\d+$/.test(parts[2])) || ["charges", "focus", "overcharge"].includes(parts[0])) return null;
    return { prefix: parts[0], rank: Number(parts[1]) };
}
// A class's slot ranks: its pools'.
export const slotRanks = (spellPools, prefix) => Object.keys(spellPools ?? {}).map(slotPool).filter((pool) => pool?.prefix === prefix).map((pool) => pool.rank);

export const SHARED_FEATS = Object.freeze({
    // (B72: a cantrip or a spell at least two ranks under its highest slot, an action fewer, once a day — once a fight. Its class's slots and
    // cantrips only, not items' or innate ones.)
    "quickened-casting": (_level, host) => {
        // (host.maxSlot: its class entry's highest slot rank, empty or spent counted — the snapshot's; else its slot pools'.)
        const ranks = Number.isFinite(host?.maxSlot) && host.maxSlot > 0 ? [host.maxSlot] : host?.id ? slotRanks(host.spellPools, host.id) : [];
        if (!host?.id || !ranks.length) return null;
        const maxRank = Math.max(0, Math.max(...ranks) - 2);
        return { builtins: { quickenedCasting: { name: "Quickened Casting", maxRank, pool: host.id } }, played: `Quickened Casting: a cantrip or a spell of rank ${maxRank} or lower (once a fight)` };
    },
    // (+2 status to AC and saves for a round on the one creature its Heal or Harm restores HP to — fight.js's heal shapes.)
    "defensive-recovery": () => ({ builtins: { healShapes: [{ name: "Defensive Recovery", kind: "defensive" }] }, played: "an action before each single-target Heal on an ally: +2 status to its AC and saves for a round" }),
    // (A reaction at the start of each enemy's turn for its fighter or guardian reactions, used in that turn or lost — fight.js startTurn.)
    "boundless-reprisals": (_level, host) => {
        const names = [...(host?.reactions?.aoo ? ["reactive strike"] : []), ...(host?.reactions?.shieldBlock ? ["shield block"] : []), ...(host?.interceptAttack ? ["intercept attack"] : [])];
        return names.length ? { builtins: { spareReactions: [{ names, count: 1, perEnemyTurn: true }] }, played: `a reaction at each enemy's turn, for ${names.join(", ")}` } : null;
    }
});

// Whether a spec already plays it (the feat module's own plan, a class feature's): then it isn't added again.
export const playsShared = (spec, slug) => slug === "quickened-casting" ? Boolean(spec.quickenedCasting)
    : slug === "defensive-recovery" ? (spec.healShapes ?? []).some((shape) => shape.name === "Defensive Recovery")
    : slug === "boundless-reprisals" ? (spec.spareReactions ?? []).some((entry) => entry.perEnemyTurn)
    : false;
