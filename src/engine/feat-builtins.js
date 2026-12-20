// Feats the engine plays by builtin, shared by the Foundry snapshot (scripts/snapshot.js) and the feat tools (tools/lib/feat-power.mjs),
// so one reading serves both (2026-12-20, Astra's feat-parity review: the snapshot left these unhandled or silently absent).
// Each: (level, host) → { builtins, played } or null. host: { id (the slot pools' prefix), spellPools, reactions, interceptAttack }.

// A class's slot ranks: its pools "<prefix>:<rank>:<n>" (prepared) or "<prefix>:<rank>" (spontaneous).
export const slotRanks = (spellPools, prefix) => Object.keys(spellPools ?? {}).filter((key) => key.startsWith(`${prefix}:`)).map((key) => /^\d+$/.test(key.split(":")[1] ?? "") && key.split(":").length <= 3 ? Number(key.split(":")[1]) : null).filter(Number.isFinite);

export const SHARED_FEATS = Object.freeze({
    // (B72: a cantrip or a spell at least two ranks under its highest slot, an action fewer, once a day — once a fight. Its class's slots and
    // cantrips only, not items' or innate ones.)
    "quickened-casting": (_level, host) => {
        const ranks = host?.id ? slotRanks(host.spellPools, host.id) : [];
        if (!ranks.length) return null;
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
