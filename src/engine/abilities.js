// Monster abilities the engine plays as its own rules. The ability module
// compiles them as { builtin } (no plan to resolve): Ferocity, Rend, Sneak
// Attack, Pack Attack, Regeneration, Fast Healing, Draconic Frenzy, Pounce,
// Draconic Momentum, bonuses to saves against magic, and reactions (Nimble
// Dodge, Challenge Fate, Twisting Tail, Death Frenzy).

import { summonSpec } from "./summons.js";
import { conditionHeld, hydraAlive } from "./creature-rules.js";

import { SIZES, SIZE_WORDS, sizeRank } from "./footprint.js";
export { sizeRank };

// Adds an ability compiled as { builtin } to a combatant spec (the snapshot's
// or a test's). name: the ability's name. Returns false for a builtin the
// engine doesn't play.
export function addBuiltin(spec, plan, name) {
    switch (plan?.builtin) {
        case "ferocity":
            spec.reactions = { ...(spec.reactions ?? {}), ferocity: true };
            // (B95, Ferocity's kin: its Hit Points ("half", a number or a formula), whether it's wounded, its uses, a Strike after, a
            // Mythic Point's cost, a free action's.)
            if (plan.hp !== undefined) {
                spec.ferocityRule = { name, hp: plan.hp, wounded: plan.wounded !== false, ...(Number.isFinite(plan.uses) ? { uses: plan.uses } : {}), ...(plan.strike ? { strike: plan.strike } : {}), ...(plan.mythic ? { mythic: true } : {}), ...(plan.free ? { free: true } : {}), ...(plan.atOne ? { atOne: true } : {}), ...(plan.notAtOne ? { notAtOne: true } : {}), ...(plan.perTurn ? { perTurn: true } : {}) };
                if (plan.mythic) spec.mythicPoints ??= 3;
            }
            return true;
        case "rend":
            spec.rend = { strike: plan.strike ?? null };
            return true;
        case "attack-of-opportunity":
        case "reactive-strike":
            // (B156, Coiled Strike: only in a state the engine doesn't play.)
            if (plan.requires) return false;
            spec.reactions = { ...(spec.reactions ?? {}), aoo: true };
            return true;
        case "shield-block":
            spec.reactions = { ...(spec.reactions ?? {}), shieldBlock: true };
            return true;
        // A rock is one of the creature's Strikes already; Change Shape changes nothing in a fight.
        case "throw-rock":
        case "no-effect":
            return true;
        // (B301: a trap's own Strike when it's set off — the Strike it names, at whom and how often its text says; scripts/hazards.js.)
        case "trap-strike":
            spec.trapStrikes = [...(spec.trapStrikes ?? []), { name, strike: plan.strike ?? null, at: plan.at ?? "trigger", times: plan.times ?? 1 }];
            return true;
        // (B302: passives PF2e's own rules hold, and three from their words — passives.js; Extra Reaction's count, combatant.js; a reaction kept
        // for one thing, by its name — B303.)
        case "passive-rules": {
            let played = false;
            if (plan.saveDegrees?.length) {
                spec.saveDegrees = [...(spec.saveDegrees ?? []), ...plan.saveDegrees];
                played = true;
            }
            if (plan.flanking) {
                spec.flanking = { ...(spec.flanking ?? {}), ...plan.flanking };
                played = true;
            }
            if (plan.offGuardTo?.length) {
                spec.makesOffGuard = [...(spec.makesOffGuard ?? []), ...plan.offGuardTo.map((entry) => ({ ...entry, source: name }))];
                played = true;
            }
            if (plan.constructArmor?.ac) {
                spec.constructArmor = { ...plan.constructArmor };
                if (plan.constructArmor.hardness) spec.hardness = Math.max(spec.hardness ?? 0, plan.constructArmor.hardness);
                played = true;
            }
            if (plan.lessFrightened) {
                spec.lessFrightened = Math.max(spec.lessFrightened ?? 0, plan.lessFrightened);
                played = true;
            }
            if (plan.mobility) {
                spec.mobility = plan.mobility;
                played = true;
            }
            if (plan.reactions?.perRound > 1) {
                spec.reactionsPerRound = Math.max(spec.reactionsPerRound ?? 1, plan.reactions.perRound);
                played = true;
            }
            // (B303: kept for the reactions it names — "Cruel Mockery or Spiteful Curse": either.)
            if (plan.reactions?.only) {
                const names = String(plan.reactions.only).split(/,\s*(?:or\s+)?|\s+or\s+/).map(reactionWord).filter(Boolean);
                spec.spareReactions = [...(spec.spareReactions ?? []), { names, count: plan.reactions.extra ?? 1 }];
                played = true;
            }
            return played;
        }
        // (T1–T7: what the ability module's creature-rules reading gives it — src/engine/creature-rules.js.)
        case "creature-rules": {
            let played = false;
            const set = (field, value) => {
                spec[field] = value;
                played = true;
            };
            if (plan.critRider) set("critRider", { ...plan.critRider, name });
            if (plan.swiftness) set("swiftness", true);
            if (plan.inexorable) set("inexorable", { ...plan.inexorable, name });
            if (plan.strikeTypes?.length) set("strikeTypes", [...new Set([...(spec.strikeTypes ?? []), ...plan.strikeTypes])]);
            if (plan.hpRules?.length) set("hpRules", [...(spec.hpRules ?? []), ...plan.hpRules.map((rule) => ({ ...rule, source: name }))]);
            if (plan.protean?.value) set("protean", { ...plan.protean });
            // (Its own immunities come from its stat block after this: these join them as it's made.)
            if (plan.immunities?.length) set("addedImmunities", [...new Set([...(spec.addedImmunities ?? []), ...plan.immunities])]);
            if (plan.critSpec) set("critSpec", true);
            if (plan.troop) set("troop", { thresholds: plan.troop.thresholds ? plan.troop.thresholds.map((entry) => ({ ...entry })) : null });
            if (plan.split) set("split", { ...plan.split });
            if (plan.attach) set("attach", { ...plan.attach, name });
            if (plan.berserk) set("golemBerserk", { ...plan.berserk });
            if (plan.elemental?.length) set("elemental", [...(spec.elemental ?? []), ...plan.elemental.map((rule) => ({ ...rule, name }))]);
            if (plan.permanent?.length) set("permanent", [...(spec.permanent ?? []), ...plan.permanent]);
            // (L1–L5: light, sunlight, ground, sight, Hidden Movement, covens — src/engine/environment.js.)
            if (plan.lightBlindness) set("lightBlindness", { ...plan.lightBlindness });
            if (plan.sunlight) set("sunlight", { ...plan.sunlight, conditions: (plan.sunlight.conditions ?? []).map((entry) => ({ ...entry })) });
            if (plan.terrainStride?.length) set("terrainStride", [...new Set([...(spec.terrainStride ?? []), ...plan.terrainStride])]);
            if (plan.dimConcealDC) set("dimConcealDC", plan.dimConcealDC);
            if (plan.snowVision) set("snowVision", true);
            if (plan.hiddenMovement) set("hiddenMovement", true);
            if (plan.coven) set("coven", true);
            // (H1: a hydra's heads and its regeneration by them, from its several abilities.)
            if (plan.heads || plan.hydraRegeneration) {
                set("hydra", { ...(spec.hydra ?? {}), ...(plan.heads ?? {}), ...(plan.hydraRegeneration ?? {}) });
                if (spec.hydra.count && spec.hydra.perHead) spec.regeneration = { value: spec.hydra.perHead * spec.hydra.count, deactivatedBy: [], hydra: true };
            }
            return played;
        }
        // (B298: a summon whose creatures fight — its reserves are made with the snapshot.)
        case "conjure": {
            const entry = summonSpec(plan, name);
            if (!entry) return false;
            spec.summons = [...(spec.summons ?? []), entry];
            return true;
        }
        case "strike-extra":
            spec.strikeExtras = [...(spec.strikeExtras ?? []), ...plan.extras.map((extra) => ({ ...extra, source: name }))];
            return true;
        case "save-bonus":
            spec.saveBonuses = [...(spec.saveBonuses ?? []), ...plan.bonuses];
            return true;
        // (I4: only while PF2e's predicate holds — its toggle on, not in a form, the fight's terrain or light; selfOptions.)
        case "regeneration":
            spec.regeneration = { value: plan.value, deactivatedBy: [...(plan.deactivatedBy ?? [])], ...(plan.when ? { when: plan.when } : {}) };
            return true;
        case "fast-healing":
            if (plan.when) spec.fastHealingWhen = [...(spec.fastHealingWhen ?? []), { value: plan.value, when: plan.when }];
            else spec.fastHealing = Math.max(spec.fastHealing ?? 0, plan.value);
            return true;
        case "multi-strike":
            spec.multiStrikes = [...(spec.multiStrikes ?? []), { name, actions: plan.actions, strikes: [...plan.strikes], ...(plan.sameMap ? { sameMap: true } : {}), ...(plan.sameTarget ? { sameTarget: true } : {}), ...(plan.distinct ? { distinct: true } : {}), ...(plan.oncePerTurn ? { oncePerTurn: true } : {}), ...(plan.each ? { each: true } : {}), ...(Number.isFinite(plan.max) ? { max: plan.max } : {}), ...(plan.grab ? { grab: true } : {}), ...(plan.penalty ? { penalty: plan.penalty } : {}), ...(plan.requires ? { requires: plan.requires } : {}), ...(plan.needs?.length ? { needs: plan.needs } : {}), ...(plan.after?.length ? { after: plan.after.map((entry) => ({ ...entry })) } : {}), ...(plan.bothHit ? { bothHit: { conditions: [...(plan.bothHit.conditions ?? [])], damage: [...(plan.bothHit.damage ?? [])], ...(plan.bothHit.follow ? { follow: plan.bothHit.follow } : {}), ...(plan.bothHit.strikeDamage ? { strikeDamage: plan.bothHit.strikeDamage } : {}), ...(plan.bothHit.affliction ? { affliction: plan.bothHit.affliction } : {}), ...(plan.bothHit.atLeast ? { atLeast: plan.bothHit.atLeast } : {}), ...(plan.bothHit.perHit ? { perHit: true } : {}) } } : {}), ...(plan.noMap ? { noMap: true } : {}), ...(plan.secondOffGuard ? { secondOffGuard: plan.secondOffGuard } : {}), ...(Number.isFinite(plan.countsAs) ? { countsAs: plan.countsAs } : {}), ...(plan.ifFirstHits ? { ifFirstHits: true } : {}), ...(plan.penalties?.length ? { penalties: [...plan.penalties] } : {}), ...(Number(plan.strides) > 0 ? { strides: Number(plan.strides) } : {}), ...(plan.notGrabbed ? { notGrabbed: true } : {}), ...(plan.noGrab ? { noGrab: true } : {}), ...(plan.flourish ? { flourish: true } : {}), ...(plan.critical ? { critical: { conditions: [...(plan.critical.conditions ?? [])], damage: [...(plan.critical.damage ?? [])] } } : {}), ...(plan.extraDamage?.length ? { extraDamage: [...plan.extraDamage] } : {}), ...(plan.missDamage?.length ? { missDamage: [...plan.missDamage] } : {}), ...(plan.then ? { then: plan.then } : {}), ...(plan.oncePerFight ? { oncePerFight: true } : {}), ...(plan.noMomentum ? { noMomentum: true } : {}), ...(plan.chain ? { chain: true } : {}), ...(plan.recharge ? { recharge: plan.recharge } : {}) }];
            return true;
        // (B255, Chaotic Gizmos: a die rolled twice, each face a Strike it names or nothing — the Strikes the faces give, in its best order.)
        case "random-strikes": {
            const names = [...new Set(Object.values(plan.faces ?? {}))];
            if (!names.length) return false;
            spec.multiStrikes = [...(spec.multiStrikes ?? []), { name, actions: plan.actions, strikes: names, random: { die: Number(/^1d(\d+)$/.exec(plan.formula ?? "")?.[1]) || 6, times: Number(plan.times) || 1, faces: { ...plan.faces } }, ...(plan.oncePerTurn ? { oncePerTurn: true } : {}) }];
            return true;
        }
        case "charge":
            spec.charges = [...(spec.charges ?? []), { name, actions: plan.actions, strides: plan.strides, strike: plan.strike ?? null, attackBonus: plan.attackBonus ?? 0, damage: plan.damage ?? null, ...(plan.safe ? { safe: true } : {}), ...(plan.fatal ? { fatal: plan.fatal } : {}), ...(plan.deadly ? { deadly: plan.deadly } : {}), ...(plan.halfDamage ? { halfDamage: true } : {}), ...(plan.offGuard ? { offGuard: plan.offGuard === "first" ? "first" : true } : {}), ...(plan.oncePerFight ? { oncePerFight: true } : {}), ...(plan.damageBonus ? { damageBonus: plan.damageBonus } : {}), ...(plan.recharge ? { recharge: plan.recharge } : {}) }];
            return true;
        // (B143: a monster's Glimpse of Redemption or Liberating Step: its resistance; the redeemer's choice played as a champion's.)
        // (Its own: Iron Command's kneel or mental damage, Selfish Shield's resistance, Destructive Vengeance's damage both ways.)
        case "champion-reaction":
            if (!Number.isFinite(plan.resistance) || !["glimpse-of-redemption", "liberating-step", "iron-command", "selfish-shield", "destructive-vengeance"].includes(plan.slug)) return false;
            spec.championReaction = { slug: plan.slug, name, self: !!plan.self, resistance: plan.resistance, dice: Number(plan.dice) || 1, ...(plan.selfDamage ? { selfDamage: plan.selfDamage } : {}), ...(plan.damage ? { damage: plan.damage } : {}) };
            return true;
        // A monster's Retributive Strike (the glossary's): a champion's, the ally's resistance 2 + the monster's level.
        case "retributive-strike":
            if (!Number.isFinite(plan.resistance)) return false;
            spec.championReaction = { slug: "retributive-strike", name, self: false, resistance: plan.resistance, dice: 1 };
            return true;
        // Slow, Weapon Supremacy: a condition it always has; "can't use reactions" (B50).
        case "permanent-condition":
            spec.permanent = [...(spec.permanent ?? []), ...(plan.conditions ?? [])];
            if (plan.noReactions) spec.noReactions = true;
            return true;
        // A rage or frenzy on itself (B64): an effect with its modifiers and temporary Hit Points, extra dice on its melee
        // Strikes; Fanatical Frenzy only once it's hurt.
        // (B196: its resistances too — Reef Armor's, Shifting Form's, Harden Chitin's; Reef Armor's ending with its temporary Hit Points.)
        case "self-effect": {
            // (B230: Retract, Shell Defense, Roll Up — shut in its shell. B308: played as a turn spent in it, until its next turn — selfEffects
            // entry shell; planner.js offers it when it's badly hurt in a foe's reach.)
            // Its extra damage on its melee Strikes (a rage's), or (B69) on the Strikes it names ("her fangs Strikes deal an
            // additional 2d8 sonic damage"), its melee ones, or all of them: "2d8[sonic]", "1d10[persistent,bleed]", "2[acid]",
            // "2d8[precision]", "die" (one more of the Strike's own dice).
            // (The Strikes may come after the abilities: the parts are kept, and resolved again as the fight is prepared.)
            const formulas = plan.damage ?? (plan.extraDice ? [plan.extraDice] : []);
            // (B241, Imbue Righteousness: only against creatures with that trait — vsTrait. 2026-11-05, Analyze Weakness: only on a sneak
            // attack, at an off-guard target — offGuardOnly.)
            const strikeParts = formulas.length ? { formulas: [...formulas], strike: plan.strike ?? null, scope: plan.damage ? (plan.melee ? "melee" : "all") : "melee", ...(plan.vsTrait ? { vsTrait: plan.vsTrait } : {}), ...(plan.offGuardOnly ? { whenOffGuard: true } : {}) } : null;
            const strikeDeltas = strikeParts && spec.strikes?.length ? deltasFor(spec.strikes, strikeParts) : null;
            // (A stance lasts until another ends it.)
            const rounds = plan.stance ? Infinity : plan.model?.rounds ?? 10;
            // (B248: regeneration on itself, played as fast healing.)
            // (B286, Conductive Shell: damage on each creature that hits it in melee while it lasts — hitBack.)
            const model = { name, rounds, ...(plan.model?.hitBack ? { hitBack: plan.model.hitBack, ...(plan.model.hitBackAny ? { hitBackAny: true } : {}) } : {}), modifiers: [...(plan.model?.modifiers ?? [])], tempHp: plan.model?.tempHp ?? 0, fastHealing: Number(plan.model?.fastHealing) || 0, resistances: (plan.model?.resistances ?? []).map((entry) => ({ type: entry.type, value: Number(entry.value) || 0, exceptions: [...(entry.exceptions ?? [])], ...(Array.isArray(entry.choices) ? { choices: [...entry.choices] } : {}) })), weaknesses: [], immunities: [], conditions: (plan.model?.conditions ?? []).map((entry) => ({ ...entry })), unsupported: [], situational: 0, ...(plan.model?.endsWithTempHp ? { endsWithTempHp: true } : {}), ...(plan.nextStrike ? { nextStrike: true } : {}), ...(strikeParts ? { strikeParts } : {}), ...(strikeDeltas ? { strikeDeltas } : {}), ...(plan.noConcentrate ? { noConcentrate: true } : {}),
                // (2026-11-03, a monk's stance: the unarmed Strike its PF2e Effect grants, a rune upgrade an Effect gives.)
                ...(plan.model?.strikesOnly ? { strikesOnly: true } : {}),
                ...(plan.model?.answerHitters ? { answerHitters: { ...plan.model.answerHitters } } : {}),
                ...(plan.model?.weaknesses?.length ? { weaknesses: plan.model.weaknesses.map((entry) => ({ ...entry })) } : {}),
                ...(plan.model?.grantedStrikes?.length ? { grantedStrikes: plan.model.grantedStrikes.map((entry) => ({ ...entry, traits: [...(entry.traits ?? [])], extra: [...(entry.extra ?? [])] })) } : {}),
                ...(plan.model?.runeUpgrade ? { runeUpgrade: { ...plan.model.runeUpgrade } } : {}),
                // (2026-11-03, Paragon's Guard: its shield kept raised — fight.js.)
                ...(plan.model?.shieldUp ? { shieldUp: true } : {}), ...(plan.model?.rangedFlat ? { rangedFlat: plan.model.rangedFlat } : {}),
                ...(plan.model?.coversAlly ? { coversAlly: true } : {}),
                // (2026-11-05, Giant's Lunge, Jotun's Battle Stance: its melee reach while it lasts — effects.js.)
                ...(plan.model?.reach ? { reach: plan.model.reach } : {}),
                // (2026-11-07, Cloak of Poison: a touch's retaliation while it lasts, as Fiery Body's — effects.js applyEffect.)
                ...(plan.model?.retaliation ? { retaliation: structuredClone(plan.model.retaliation) } : {}),
                // (2026-11-07, the marshal stances: an aura's effect on the allies it reaches as it's entered — effects.js applyEffect.)
                ...(plan.model?.aura?.length ? { aura: structuredClone(plan.model.aura) } : {}) };
            // (B137, Cower, Entrench: a stance that ends when it moves.)
            spec.selfEffects = [...(spec.selfEffects ?? []), { name, actions: plan.actions ?? 1, model: plan.shell ? { ...model, rounds: 1 } : model, ...(plan.shell ? { shell: true } : plan.stance ? { stance: true } : {}), ...(plan.endsOnMove ? { endsOnMove: true } : {}), ...(plan.requires === "after-cast" ? { afterCast: plan.nonCantrip ? "non-cantrip" : true } : {}), ...(plan.requires === "raging" ? { whileRaging: true } : {}), ...(plan.requires === "panache" ? { needsPanache: true } : {}), ...(plan.requiresEffect ? { requiresEffect: plan.requiresEffect } : {}), ...(plan.whenHurt ? { whenHurt: true } : {}), ...(plan.belowHalf ? { belowHalf: true } : {}), ...(plan.trigger ? { trigger: { ...plan.trigger } } : {}), ...(Number(plan.heal) > 0 ? { heal: Number(plan.heal) } : {}), ...(plan.pool ? { pool: plan.pool } : {}), ...(plan.thrallField ? { thrallField: structuredClone(plan.thrallField) } : {}), ...(plan.amalgamate ? { amalgamate: true } : {}) }];
            return true;
        }
        // Golem Antimagic (B56): what others' magic does to it.
        case "golem-antimagic":
            spec.golemAntimagic = { harmed: plan.harmed ?? null, healed: plan.healed ?? null, slowed: plan.slowed ?? null };
            return true;
        // Steady Spellcasting (B55): a flat check against a reaction's disruption.
        case "steady-spellcasting":
            spec.steadySpellcasting = Number(plan.dc) || 15;
            return true;
        case "momentum":
            spec.momentum = { recharges: [...(plan.recharges ?? [])] };
            return true;
        // Reactions: Nimble Dodge and Retract Body, Challenge Fate, Twisting Tail, Death Frenzy.
        case "ac-reaction":
            // (B248: against a spell attack only — B308: played on spell attacks, spells.js, and not on Strikes.)
            spec.acReaction = { value: plan.value, when: plan.when, name, ...(plan.against ? { against: plan.against } : {}), ...(plan.requires === "grabbed" ? { requires: "grabbed" } : {}), ...(plan.spellOnly ? { spellOnly: true } : {}) };
            return true;
        // (B193, Ray Displacement: a ranged spell attack at it only.)
        case "attack-misfortune":
            spec.misfortuneReaction = { name, ...(plan.spell ? { spell: true } : {}), ...(plan.ranged ? { ranged: true } : {}) };
            return true;
        // Shadow Evade, Scintillating Defense: the attacker's flat check against the hit, a miss on a failure (B41).
        case "conceal-reaction":
            if (!Number.isFinite(plan.dc)) return false;
            spec.concealReaction = { name, dc: plan.dc, ranged: !!plan.ranged };
            return true;
        // Resilient Form, Cushioned Blow: a critical hit on it becomes a normal hit on a flat check (a reaction, or a
        // free action with its uses a day).
        // Wished Away, Withhold Death (B60): resistance to all damage against a critical hit on it.
        case "crit-resistance":
            spec.critResistance = { name, value: Number(plan.value) || 0 };
            return true;
        // Resistance against the damage that sets it off (B99): Liquefy, Chipping Scales; its uses a day a number (once a fight).
        // (B193, Divert Essence: a spell aimed at it, resistance equal to the spell's rank against that spell's damage; its lasting until its
        // next turn against other spells isn't played.)
        case "resist-damage":
            if (plan.value === "rank" && plan.spell) {
                spec.resistReaction = { name, value: "rank", spell: true, on: null, types: null };
                spec.resistUses = Number(plan.uses) || Infinity;
                return true;
            }
            // (B213, Shadow Siphon: half the damage of a spell, in place of a resistance.)
            if (plan.value === "half") {
                spec.resistReaction = { name, value: "half", on: plan.on ?? null, types: null, ...(plan.magical ? { magical: true } : {}), ...(plan.attack ? { attack: true } : {}), ...(plan.foe ? { foe: true } : {}),
                    // (2026-11-03, Defensive Roll: only damage that would drop it to 0 Hit Points; a free action, not its reaction.)
                    ...(plan.lethal ? { lethal: true } : {}), ...(plan.free ? { free: true } : {}) };
                spec.resistUses = Number(plan.uses) || Infinity;
                return true;
            }
            // (2026-11-03, Fiery Retort: damage back with no resistance of its own.)
            if (!(Number(plan.value) > 0) && !plan.retort) return false;
            spec.resistReaction = { name, value: Number(plan.value) || 0, on: plan.on ?? null, types: plan.types ?? null, ...(plan.magical ? { magical: true } : {}), ...(plan.attack ? { attack: true } : {}), ...(plan.foe ? { foe: true } : {}), ...(plan.lasts ? { lasts: plan.lasts } : {}), ...(plan.acPenalty ? { acPenalty: plan.acPenalty } : {}), ...(plan.quickened ? { quickened: plan.quickened } : {}), ...(plan.lashBack ? { lashBack: { bonus: Number(plan.lashBack.bonus) || 0 } } : {}),
                // (B237, Sharp Riposte: damage back at the attacker; only a melee attack from beside it.)
                ...(plan.retort ? { retort: plan.retort } : {}), ...(plan.melee ? { melee: true } : {}) };
            spec.resistUses = Number(plan.uses) || Infinity;
            return true;
        // A harder Escape from it (B105): Tighten Coils' "The DC of the Escape check is increased by 2", No Liberation's "…a –2
        // circumstance penalty to the check to Escape": its reaction as a creature it holds tries to Escape.
        case "escape-guard":
            if (!(Number(plan.value) > 0)) return false;
            spec.escapeGuard = { name, value: Number(plan.value) };
            return true;
        case "crit-downgrade":
            // (A flat check's DC, or none: B59's Collapse, B86's choice. B59 left this guard asking for a DC, so until 2026-10-11 the
            // ones with no check never loaded.)
            if (plan.dc != null && !Number.isFinite(plan.dc)) return false;
            spec.critDowngrade = { name, dc: plan.dc ?? null, ...(Number.isFinite(plan.uses) ? { uses: plan.uses } : {}), ...(plan.collapse ? { collapse: true } : {}), ...(plan.or ? { or: { ...plan.or } } : {}) };
            return true;
        case "reaction-strike":
            // (B145, Twin Riposte: one that needs a state of its own isn't played — B308: unless it's an effect it puts on itself, "is benefiting
            // from Twin Parry", checked as it reacts.)
            if (plan.requires && !plan.requiresEffect) return false;
            spec.reactionStrikes = [...(spec.reactionStrikes ?? []), { name, triggers: [...plan.triggers], strike: plan.strike, ...(plan.requiresEffect ? { requiresEffect: plan.requiresEffect } : {}), penalty: plan.penalty ?? 0, disrupts: plan.disrupts === "critical" ? "critical" : !!plan.disrupts, ...(plan.hinders ? { hinders: plan.hinders } : {}), ...(plan.second ? { second: true } : {}),
                // (B89: the damage types that set it off, a random creature in reach, the trolls' extra flat check against persistent fire.)
                ...(plan.damageTypes?.length ? { damageTypes: [...plan.damageTypes] } : {}), ...(plan.random ? { random: true } : {}), ...(plan.persistentFire ? { persistentFire: true } : {}), ...(plan.fortune ? { fortune: true } : {}),
                // (B111: a basic maneuver in place of the Strike, with its own penalty or bonus.)
                ...(plan.skill ? { skill: plan.skill } : {}), ...(plan.bonus ? { bonus: plan.bonus } : {}),
                // (B121: Retaliatory Strike's extra dice on a hit; Avenging Claws' Step first; Vengeful Throw's ranged Strike from afar.)
                ...(plan.extraDamage ? { extraDamage: plan.extraDamage } : {}), ...(plan.step ? { step: true } : {}), ...(plan.ranged ? { ranged: true } : {}), ...(Number(plan.from) > 0 ? { from: Number(plan.from) } : {}),
                // (B225, Disruptive Screech: its distance, for a ranged Strike from afar.)
                ...(Number(plan.within) > 10 ? { within: Number(plan.within) } : {}),
                // (B242, Lurking Death: a teleport to the creature first.)
                ...(plan.teleport ? { teleport: true } : {}),
                // (B245, Whirling Hands: a free action, not its reaction.)
                ...(plan.free ? { free: true } : {}),
                // (B227: the save that keeps the disrupted action.)
                ...(plan.disruptSave?.statistic && Number.isFinite(Number(plan.disruptSave.dc)) ? { disruptSave: { statistic: plan.disruptSave.statistic, dc: Number(plan.disruptSave.dc) } } : {}),
                // (B122: Knowing Glance's melee Strikes only; Bodyguard's Reprisal's charge, played as any ally.)
                // (2026-11-03, Opportune Opening: an ally's critical hit only.)
                ...(plan.critOnly ? { critOnly: true } : {}),
                ...(plan.melee ? { melee: true } : {}), ...(plan.ward ? { ward: true } : {}), ...(plan.persistentType ? { persistentType: plan.persistentType } : {}),
                // (B227: only a ranged attack at it.)
                ...(plan.rangedAttack ? { rangedAttack: true } : {}),
                // (B236, Swift Claw: the Strike whose second hit sets it off.)
                ...(plan.after ? { after: plan.after } : {}),
                // (B228: its AC lower against the triggering Strike; only after another of its kind's Strike of that name.)
                ...(Number(plan.selfAcPenalty) > 0 ? { selfAcPenalty: Number(plan.selfAcPenalty) } : {}), ...(plan.kin ? { kin: true } : {}), ...(plan.allyStrike ? { allyStrike: plan.allyStrike } : {}),
                // (B123: Quick Capture's grab on a hit; Deadly Cleave's same multiple attack penalty.)
                ...(plan.grab ? { grab: true } : {}), ...(plan.sameMap ? { sameMap: true } : {}), ...(plan.noMap ? { noMap: true } : {}), ...(plan.critFree ? { critFree: true } : {}),
                // (B129: Vengeful Sting's +2 damage on a hit.)
                ...(Number(plan.damageBonus) ? { damageBonus: Number(plan.damageBonus) } : {}),
                // (B207, Repartee Riposte: conditions on a hit, others on a critical hit.)
                ...(plan.onHit?.conditions?.length || plan.onHit?.critical?.length ? { onHit: { conditions: [...(plan.onHit.conditions ?? [])], critical: [...(plan.onHit.critical ?? [])] } } : {}) }];
            return true;
        // Mythic abilities (B72; the user's choice: three Mythic Points a fight): Remove a Condition, Recharge, Undying Myth.
        case "mythic":
            if (!["remove-condition", "recharge", "undying"].includes(plan.kind)) return false;
            spec.mythicPoints ??= 3;
            spec.mythic = { ...(spec.mythic ?? {}), [plan.kind]: { name, actions: Number(plan.actions) || 1, ...(plan.fraction ? { fraction: plan.fraction } : {}), ...(plan.amount ? { amount: plan.amount } : {}), ...(plan.quickened ? { quickened: true } : {}), ...(plan.abilities ? { abilities: true } : {}) } };
            return true;
        // Golden Luck, Word of Wisdom (B80): its own (or an ally's within its distance) failed save one degree better, then not for 1d4
        // rounds; Cat's Luck: its Reflex save rerolled, the better kept, once a fight (its use: a number on the creature).
        // Hammer Block, Stygian Guardian (B94): +AC for an ally within its distance as an attack hits it, when that turns it aside; Wind
        // Shell's only against ranged attacks; Reactive Defense's Strike at the attacker after.
        case "ally-ac-reaction":
            // (B182: itself too, a dragon's shield.)
            spec.allyAcReaction = { name, value: Number(plan.value) || 2, within: plan.within === "reach" ? 10 : Number(plan.within) || 10, ...(plan.ranged ? { ranged: true } : {}), ...(plan.strike ? { strike: plan.strike } : {}), ...(plan.self ? { self: true } : {}), ...(plan.dcInstead ? { dcInstead: plan.dcInstead } : {}), ...(plan.shieldRaised ? { shieldRaised: true } : {}) };
            return true;
        case "save-boost":
            // (B226, Light of Diligence: only a critical failure, each ally once a fight.)
            if (plan.ally) spec.allySaveBoost = { name, within: plan.within ?? 60, recharge: plan.recharge ?? null, ...(plan.criticalOnly ? { criticalOnly: true } : {}), ...(plan.perAlly ? { perAlly: true } : {}) };
            else {
                // (B93: once a fight, Stubborn Resolve's; only a critical failure made a failure, Reality Twist's; a free action's.)
                spec.saveBoost = { name, recharge: plan.recharge ?? null, ...(plan.criticalOnly ? { criticalOnly: true } : {}), ...(plan.free ? { free: true } : {}),
                    // (B132, Gardener's Resolve: only a failure, of one save, against effects with its traits; damage on itself.)
                    ...(plan.failureOnly ? { failureOnly: true } : {}), ...(plan.save ? { save: plan.save } : {}), ...(plan.against?.length ? { against: [...plan.against] } : {}), ...(plan.selfDamage ? { selfDamage: plan.selfDamage } : {}),
                    // (B169, Flash of Insight: a success, whatever it rolled.)
                    ...(plan.toSuccess ? { toSuccess: true } : {}) };
                if (Number.isFinite(plan.uses)) spec.saveBoostUses = plan.uses;
            }
            return true;
        // Occult Ward, Orc Superstition (B110): a bonus to its own save as it comes, its reaction.
        case "save-bonus-reaction":
            if (!(Number(plan.value) > 0)) return false;
            // (B125, Stay Strong!, Free Mind: an ally's save, its bonus as it comes.)
            if (plan.ally) {
                spec.allySaveBonus = { name, value: Number(plan.value), within: Number(plan.within) || 60, against: plan.against ?? null, ...(plan.animal ? { animal: true } : {}), ...(plan.upgrade ? { upgrade: true } : {}) };
                return true;
            }
            // (B214, Scatter: its Reflex save against an area only.)
            spec.saveBonusReaction = { name, value: Number(plan.value), against: plan.against ?? null, ...(plan.kind ? { kind: plan.kind } : {}), ...(plan.area ? { area: true } : {}) };
            return true;
        // (B183, Word of Advice: an ally's Stride and Strike, its extra damage on a hit.)
        case "ally-advance":
            // (B202, Kingpin's Command: the ally's reaction, each ally once.)
            spec.allyAdvance = { name, actions: Number(plan.actions) || 1, within: Number(plan.within) || 60, extraDamage: [...(plan.extraDamage ?? [])], ...(plan.oncePerTurn ? { oncePerTurn: true } : {}), ...(plan.reaction ? { reaction: true } : {}), ...(plan.oncePerAlly ? { oncePerAlly: true } : {}), ...(plan.noStride ? { noStride: true } : {}), ...(plan.trait ? { trait: plan.trait } : {}), ...(plan.lowerLevel ? { lowerLevel: true } : {}) };
            return true;
        // (B171, Sidestep, Glide Aside: a Strike that misses it sent at another creature beside it.)
        case "redirect-attack":
            // (B191, Hop-Dodge: as a melee Strike is made at it, not after a miss.)
            // (B286, Bouncy: only a critically failed Strike — when "critical".)
            spec.redirectAttack = { name, ...(plan.step ? { step: true } : {}), ...(["targeted", "critical"].includes(plan.when) ? { when: plan.when } : {}) };
            return true;
        // (B170, Guide's Warning, Warning Hoot: a circumstance bonus to its allies' initiative rolls; its reaction, or a free action.)
        case "initiative-warning":
            if (!(Number(plan.value) > 0)) return false;
            // (B178, Warning Ears: only its allies within 10 feet.)
            // (B260, All This Has Happened Before: its own roll.)
            spec.initiativeWarning = { name, value: Number(plan.value), ...(plan.skills?.length ? { skills: plan.skills.map((skill) => String(skill).toLowerCase()) } : {}), ...(plan.free ? { free: true } : {}), ...(Number(plan.within) > 0 ? { within: Number(plan.within) } : {}), ...(plan.self ? { self: true } : {}) };
            return true;
        // (B168, Drowning Drone: a skill check as a save is attempted, the higher of the two resolving the effect — its own, or its allies'
        // within its distance (of its trait); that kind of save, against those traits.)
        case "save-skill":
            if (!plan.skill) return false;
            spec.saveSkill = { name, skill: plan.skill, save: plan.save ?? null, against: plan.against ?? null, ally: !!plan.ally, within: Number(plan.within) || 0, allyTrait: plan.allyTrait ?? null };
            return true;
        case "save-reroll":
            // (B125, Hold Fast, Distracting Frolic, Guide to Fortune: an ally's failed save rerolled, keeping the better; its own too where
            // it says so.)
            if (plan.ally) {
                // (B181: the new result kept, a critical failure on it a failure.)
                spec.allySaveReroll = { name, within: Number(plan.within) || 60, save: plan.save ?? null, against: plan.against ?? null, uses: Number(plan.uses) || Infinity, ...(plan.self ? { self: true } : {}), ...(plan.floor ? { floor: plan.floor } : {}), ...(plan.keep === "new" ? { keep: "new" } : {}), ...(plan.free ? { free: true } : {}), ...(plan.perRound ? { perRound: true } : {}), ...(Number(plan.bonus) ? { bonus: Number(plan.bonus) } : {}), ...(plan.perAlly ? { perAlly: true } : {}), ...(plan.failureOnly ? { failureOnly: true } : {}), ...(plan.companion ? { companion: true } : {}), ...(Number(plan.tempHp) ? { tempHp: Number(plan.tempHp) } : {}) };
                return true;
            }
            // (B93: Halfling Luck's "must use the new result", keep "new"; a free action's.)
            // (B217, a Battlezoo owl's foresight: only against a spell.)
            // (B266, All This Will Happen Again: only against an effect of one trait, a bonus on the new roll.)
            spec.saveReroll = { name, save: plan.save ?? null, ...(plan.keep ? { keep: plan.keep } : {}), ...(plan.free ? { free: true } : {}), ...(plan.mythic ? { mythic: true } : {}), ...(plan.against === "spell" ? { against: "spell" } : {}), ...(plan.against && plan.against !== "spell" ? { againstTrait: plan.against } : {}), ...(Number(plan.bonus) ? { bonus: Number(plan.bonus) } : {}), ...(plan.criticalOnly ? { criticalOnly: true } : {}) };
            // (B108, Reroll: a Mythic Point each time, as many as it has.)
            spec.saveRerollUses = plan.mythic ? Infinity : 1;
            if (plan.mythic) spec.mythicPoints ??= 3;
            return true;
        // Shake It Off, Slough Skin (B77; the user's choice): the first harmful condition an enemy gives it, negated with its reaction once a
        // fight (Dogged Persistence: only the conditions it names). Its use left: a number on the creature.
        case "negate-condition":
            spec.negateCondition = { name, ...(plan.conditions?.length ? { conditions: [...plan.conditions] } : {}),
                // (B226, Fearless Rush: the condition 1 lower, then a Stride toward the foe — every time, its reaction allowing.)
                ...(Number(plan.reduceBy) > 0 ? { reduceBy: Number(plan.reduceBy) } : {}), ...(plan.stride ? { stride: plan.stride } : {}) };
            spec.negateConditionUses = Number(plan.uses) > 0 ? Number(plan.uses) : Number(plan.reduceBy) > 0 || plan.uses === Infinity ? Infinity : 1;
            // (2026-11-07, Polymorphic Escape: a flat check first, its reaction spent either way.)
            if (Number(plan.flat) > 0) spec.negateCondition.flat = Number(plan.flat);
            return true;
        // Quickened Casting (B72): its next spell (of that rank or lower) one action fewer, once a fight.
        case "quickened-casting":
            spec.quickenedCasting = { name, maxRank: Number.isFinite(plan.maxRank) ? plan.maxRank : null };
            return true;
        // A monster's Spellstrike (B72): the magus's (C20).
        case "spellstrike":
            spec.spellstrike = { name };
            return true;
        // Speed Surge (B72): two moves for one action, three times a fight.
        case "speed-surge":
            // (B101: no daily count — once a round, or a recharge.)
            spec.speedSurge = { name, uses: plan.uses == null && (plan.oncePerRound || plan.recharge) ? Infinity : Number(plan.uses) || 3, ...(plan.recharge ? { recharge: plan.recharge } : {}) };
            return true;
        // Poison Weapon (B72): its poison on the next weapon Strike that hits and deals damage.
        case "poison-weapon":
            if (!plan.poison?.plan?.resolution) return false;
            spec.poisonWeapon = { name, actions: Number(plan.actions) || 1, doses: Number(plan.doses) || 1, spell: { name: plan.poison.name, plan: plan.poison.plan, castRank: 1, dc: null, attack: null, pool: null, kind: "ability" } };
            return true;
        // (B167, Tactical Direction: Attack of Opportunity for its allies of a trait within an emanation, until the end of their next turn.)
        case "grant-aoo":
            // (B176, Call to Arms: until its own next turn ends, and an ally that uses it immune to it after.)
            // (B263, Set Defense: itself, self.)
            spec.grantAoo = { name, actions: Number(plan.actions) || 1, within: Number(plan.within) || 30, ...(plan.self ? { self: true } : {}), ...(plan.trait ? { trait: plan.trait } : {}), ...(plan.until === "source" ? { untilSource: true } : {}), ...(plan.usedOnce ? { usedOnce: true } : {}) };
            return true;
        // A monster's Hunt Prey (B71): a ranger's precision edge, its dice ("1d8 precision damage" the first hit on its prey each round).
        case "hunt-prey":
            // (B164, Mark for Death: deadly on its Strikes (or the ones it names) against its mark.)
            if (plan.edge === "deadly" && Number(plan.die) > 0) {
                spec.huntPrey = { edge: "deadly", die: Number(plan.die), ...(plan.strike ? { strike: plan.strike } : {}) };
                return true;
            }
            if (plan.edge !== "precision") return false;
            // (B153, Lawbringer: every Strike against the creature it marks, not only the first hit each round.)
            spec.huntPrey = { edge: "precision", precisionDice: Number(plan.dice) || 1, die: Number(plan.die) || 8, ...(plan.every ? { every: true } : {}) };
            return true;
        // Swift Leap, Jet (B70): a move that doesn't trigger reactions, out of a Melee.
        case "safe-move":
            // (B87: a teleport's recharge, Jaunt's "can't use Jaunt again for 1d4 rounds".)
            spec.safeMove = { name, actions: Number(plan.actions) || 1, ...(plan.recharge ? { recharge: plan.recharge } : {}) };
            return true;
        // Skitter, Skittish, Scurry, Flit Back (B116): a reaction that moves it off as a foe misses, hits or damages it, or comes beside it.
        case "withdraw":
            if (!["missed", "hit", "damaged", "attacked", "approach"].includes(plan.on)) return false;
            // (B263, Instinctive Teleportation: only damage of one effect's trait, holy — B308: a holy or unholy Strike's, as Strikes carry it now.)
            if (plan.damageTrait && !["holy", "unholy"].includes(plan.damageTrait)) return false;
            spec.withdraw = { name, on: plan.on, melee: !!plan.melee, foe: plan.foe ?? null, safe: !!plan.safe, ...(plan.recharge ? { recharge: plan.recharge } : {}), ...(plan.damageTrait ? { damageTrait: plan.damageTrait } : {}) };
            return true;
        // No Escape, Reactive Pursuit (B117): a foe in its reach moving away, followed (the hunted prey's only; a Strike after).
        case "follow":
            // (B242, Primal Hunt: a teleport after it.)
            spec.follow = { name, prey: !!plan.prey, strike: !!plan.strike, ...(plan.move === "Teleport" ? { teleport: true } : {}) };
            return true;
        // Hellish Revenge, Spitting Rage (B118): a critical hit on it recharges its breath, used at once.
        case "crit-recharge":
            if (!plan.recharges) return false;
            spec.critRecharge = { name, recharges: plan.recharges, untilNatural: !!plan.untilNatural };
            return true;
        // Flash of Brutality (B118): once a day, its hit a critical one (again after its Ferocity, where it says so).
        case "crit-upgrade":
            spec.critUpgrade = { name, uses: Number(plan.perDay) || 1, ferocityRecharges: !!plan.ferocityRecharges };
            return true;
        // Human Shield, Mortal Shield, Interposition (B124): an ally's damage, taken in its place (all of it or half).
        case "intercept":
            spec.intercept = { name, ward: plan.ward ?? "ally", share: Number(plan.share) || 1, ...(plan.strikes ? { strikes: true } : {}), ...(plan.attacks ? { attacks: true } : {}), ...(Number(plan.within) > 0 ? { within: Number(plan.within) } : {}),
                // (B228: only a critical hit's damage.)
                ...(plan.critical ? { critical: true } : {}) };
            return true;
        // You Don't Have My Permission to Die!, Soul Anchor, Recall the Fallen (B124): an ally kept from dropping.
        // (B195, Reawaken!: a creature it sees that dies, back at half its Hit Points, each once; returned at 0 HP, dying or stable, isn't played.)
        case "rescue":
            if (plan.hp === 0) return false;
            spec.rescue = { name, within: plan.sees ? Infinity : Number(plan.within) || 30, ...(plan.heal ? { heal: plan.heal } : plan.hp === "half" ? { hp: "half" } : { hp: 1 }), ...(plan.onDeath ? { onDeath: true } : {}), ...(plan.doomed ? { doomed: Number(plan.doomed) } : {}), ...(plan.living ? { living: true } : {}), ...(plan.perDay ? { uses: 1 } : {}), ...(plan.oncePerTarget ? { oncePerTarget: true } : {}) };
            return true;
        // (B195, Siphon Life: a foe's healing spell near it at its least — dice at their minimum, flat values halved — and temporary Hit Points.)
        case "heal-siphon":
            // (B209: a share of the healing instead — half to the creature, the rest its temporary Hit Points.)
            spec.healSiphon = { name, within: Number(plan.within) || 60, ...(plan.tempHp ? { tempHp: String(plan.tempHp) } : {}), ...(Number(plan.share) > 0 ? { share: Number(plan.share) } : {}), ...(plan.selfHeal === "full" ? { selfHeal: "full" } : {}) };
            return true;
        // Fast Swallow (B70): Swallow Whole as a reaction when it grabs a creature.
        case "fast-swallow":
            spec.fastSwallow = { name };
            return true;
        case "death-strike":
            spec.deathStrike = { name, strike: plan.strike ?? null };
            return true;
        // Knocking Sweep (B75): a basic action (Trip) at each creature in its reach, separate checks, at one multiple attack penalty.
        case "skill-sweep":
            spec.skillSweeps = [...(spec.skillSweeps ?? []), { name, actions: plan.actions ?? 2, action: plan.action, ...(plan.sameMap ? { sameMap: true } : {}), ...(plan.oncePerTurn ? { oncePerTurn: true } : {}) }];
            return true;
        // Wrestle, Intimidating Strike, Rhinoceros Charge: a Strike (after Strides) with more on a hit.
        case "strike-activity":
            // (B255, Generate Bomb: the bomb a die picks, then its Strike — one action, as a Strike is; the table goes on that Strike.)
            if (plan.randomOnHit?.rows?.length) {
                spec.randomStrikeTables = [...(spec.randomStrikeTables ?? []), { name, strike: plan.strike, die: Number(/^1d(\d+)$/.exec(plan.randomOnHit.formula ?? "")?.[1]) || plan.randomOnHit.rows.length, rows: plan.randomOnHit.rows }];
                return true;
            }
            spec.strikeActivities = [...(spec.strikeActivities ?? []), {
                name,
                actions: plan.actions,
                strides: plan.strides,
                strike: plan.strike ?? null,
                attackBonus: plan.attackBonus ?? 0,
                damageBonus: plan.damageBonus ?? 0,
                damage: plan.damage ?? null,
                offGuard: !!plan.offGuard,
                requires: plan.requires ?? null,
                // (2026-11-04, Targeting Shot, Incredible Ricochet, Homing Shot: the target's concealment and cover ignored.)
                ...(plan.unerring ? { unerring: true } : {}),
                // (2026-11-05, Perfect Shot: maximum damage.)
                ...(plan.maxDice ? { maxDice: true } : {}),
                // (2026-11-04, Murderer's Circle: the target off-guard to its next Strike this turn, hit or miss.)
                ...(plan.offGuardNext ? { offGuardNext: true } : {}),
                // (2026-11-04, Flesh Wound's ranged Strike: "ranged", "melee" or "any" — the planner's fits; melee when not said.)
                ...(plan.range ? { range: plan.range } : {}),
                // (2026-11-03: a PC's requirement as needs — feat-abilities.js pcNeeds.)
                ...(plan.needs?.length ? { needs: plan.needs } : {}),
                ...(plan.nonCantrip ? { nonCantrip: true } : {}),
                oncePerFight: !!plan.oncePerFight,
                ...(plan.mythic ? { mythic: true } : {}),
                ...(plan.countsAs > 1 ? { countsAs: plan.countsAs } : {}),
                ...(plan.noMap ? { noMap: true } : {}),
                // (2026-11-05, United Assault: damage for each other creature that hurt the target since its last turn — fight.js.)
                ...(plan.united ? { united: true } : {}),
                ...(plan.oncePerTurn ? { oncePerTurn: true } : {}),
                ...(plan.extraWeaponDice ? { extraWeaponDice: plan.extraWeaponDice } : {}),
                // (2026-11-03, the feat module's Strike riders: Strangle's, Hell-Lancer Shot's damage of its weapon dice — chargeStrike.)
                ...(plan.damagePerWeaponDie ? { damagePerWeaponDie: plan.damagePerWeaponDie } : {}),
                // (2026-11-03: a swashbuckler's finisher feat — Bleeding Finisher, Unbalancing Finisher —: it needs panache, spends it, adds
                // its precise strike finisher dice and ends its attacks for the turn, as Confident Finisher does. Before, the feats' finisher
                // trait wasn't read and they played as plain Strikes, any time.)
                ...(plan.finisher || (plan.traits ?? []).includes("finisher") ? { finisher: plan.finisher ?? "finisher" } : {}),
                // (Brutal Finish: its turn ends after the Strike; a failure's weapon dice — fight.js.)
                ...(plan.endsTurn ? { endsTurn: true } : {}),
                ...(plan.failureDice ? { failureDice: plan.failureDice } : {}),
                // (2026-11-03, the Strike riders: Certain Strike's failure, a hit's damage without its dice; Perfect Finisher's attack rolled
                // twice; Overwhelming Blow's hit that is a critical hit.)
                ...(plan.failureFlat ? { failureFlat: true } : {}),
                ...(plan.fortune ? { fortune: true } : {}),
                ...(plan.hitCrits ? { hitCrits: true } : {}),
                ...(plan.ignoreResistances ? { ignoreResistances: true } : {}),
                // (Lead by Example: its hit sets up an ally's next attack, as Set-Up Strike's does — commander.js setUp.)
                ...(plan.setUp ? { setUp: plan.setUp === "aid" ? "aid" : true } : {}),
                ...(plan.sneakFirst ? { sneakFirst: plan.sneakFirst } : {}),
                ...(plan.twinWeakness ? { twinWeakness: true } : {}),
                ...(plan.chainHits ? { chainHits: true } : {}),
                ...(plan.beforeStrike ? { beforeStrike: plan.beforeStrike } : {}),
                ...(plan.sympathy ? { sympathy: true } : {}),
                ...(plan.drainThrall ? { drainThrall: plan.drainThrall } : {}),
                ...(plan.frightBonus ? { frightBonus: plan.frightBonus } : {}),
                ...(plan.taunt ? { taunt: true } : {}),
                ...(plan.rageFinish ? { rageFinish: true } : {}),
                // A follow-up's Strike (B68): only straight after a Strike that fits; previousMap, at that Strike's penalty.
                ...(plan.after ? { after: { ...plan.after } } : {}),
                ...(plan.previousMap ? { previousMap: true } : {}),
                ...(plan.fatal ? { fatal: plan.fatal } : {}),
                ...(plan.deadly ? { deadly: plan.deadly } : {}),
                ...(plan.halfDamage ? { halfDamage: true } : {}),
                // (B153, Draining Touch, Pinning Shot: "deals no damage on a hit".)
                ...(plan.noDamage ? { noDamage: true } : {}),
                // (B156, Battering Blow: a basic action at the creature after the Strike, hit or miss; Flog Mercilessly: its damage rolled three times.)
                ...(plan.afterStrike ? { afterStrike: plan.afterStrike } : {}),
                ...(plan.damageTimes > 1 ? { damageTimes: Number(plan.damageTimes) } : {}),
                // Bully's Bludgeon (B88): "This attack is nonlethal."
                ...(plan.nonlethal ? { nonlethal: true } : {}),
                // Focused Assault (B74): a failure (not a critical one) still deals the Strike's damage.
                ...(plan.failureDamage ? { failureDamage: true } : {}),
                // (B126, Flay: "against an animal or humanoid" — only at those.)
                ...(plan.targetTraits?.length ? { targetTraits: [...plan.targetTraits] } : {}),
                // (B139: what it does to itself after the Strike — Punishing Strike's Off-Guard, Defensive Slam's +2 AC — until its next turn.)
                ...(plan.selfAfter?.length ? { selfAfter: plan.selfAfter.map((entry) => ({ ...entry })) } : {}),
                ...(plan.selfAfterHit ? { selfAfterHit: true } : {}),
                // (B199, Uncanny Pounce: as it rolls initiative only.)
                ...(plan.initiative ? { initiative: true } : {}),
                // (2026-10-15: its traits — a concentrate one, Hunter's Aim, provokes what concentrate does.)
                ...(plan.traits?.length ? { traits: [...plan.traits] } : {}),
                // (2026-11-01, the feat module's Strike feats: their press and flourish traits — Exacting Strike only after an attack this
                // turn; found in the Foundry test, it opened turns.)
                ...(plan.press || (plan.traits ?? []).includes("press") ? { press: true } : {}),
                // (Exacting Strike's: a failure doesn't count toward the multiple attack penalty.)
                ...(plan.exacting ? { exacting: true } : {}),
                ...(plan.flourish || (plan.traits ?? []).includes("flourish") ? { flourish: true } : {}),
                // (2026-11-03: rulesDamage — damage PF2e's own rules add to the Strike, or the GM does —: the card leaves it, a fight counts it.)
                onHit: plan.onHit?.rulesDamage?.length ? { ...plan.onHit, damage: [...(plan.onHit.damage ?? []), ...plan.onHit.rulesDamage] } : plan.onHit,
                riderSpell: plan.onHit?.save ? { name, plan: plan.onHit.save, castRank: 1, pool: null, kind: "ability" } : null
            }];
            if (plan.mythic) spec.mythicPoints ??= 3;
            return true;
        default:
            return false;
    }
}

// One recharge for abilities that share it (B318, 2026-10-21): each ability's rechargeGroup — its own name, or the name its plan shares
// (sharesRecharge, B262) — followed to the end of the chain: "Test Roar" shares "Breath Weapon"'s, and Breath Weapon its own. Two that name
// each other (a linnorm's Corrosive Breath and Double Breath, "can't use Corrosive Breath or Double Breath again") take the first of
// their names alphabetically, so using either starts both. Changes the entries' rechargeGroup in place; returns them.
export function shareRecharges(entries) {
    const key = (name) => String(name ?? "").trim().toLowerCase();
    const shares = new Map((entries ?? []).filter((entry) => typeof entry?.plan?.sharesRecharge === "string" && entry.rechargeGroup === entry.plan.sharesRecharge).map((entry) => [key(entry.name), entry.plan.sharesRecharge]));
    if (!shares.size) return entries;
    const end = (name) => {
        const seen = [];
        let at = name;
        while (shares.has(key(at)) && !seen.some((entry) => key(entry) === key(at))) {
            seen.push(at);
            at = shares.get(key(at));
        }
        return shares.has(key(at)) ? [...seen].sort((a, b) => a.localeCompare(b))[0] : at;
    };
    for (const entry of entries) if (typeof entry?.rechargeGroup === "string") entry.rechargeGroup = end(entry.rechargeGroup);
    return entries;
}

// Whether its last action was casting a spell (B147: Residual Force's "most recent action was to cast a spell", Primal Weapon's "a non-cantrip
// spell").
// The requirements of an ability's plan the planner plays (B262): straight after a spell (B259), while raging, while its breath recharges (B247).
// The snapshot and the sweep load such plans; others with requirements stay out.
export const PLAYED_REQUIRES = new Set(["after-cast", "raging", "breath-recharging"]);

export function castJustNow(state, c, nonCantrip = false) {
    const last = c.lastCast;
    return Boolean(last) && last.round === state.round && last.action === (c.actionCount ?? 0) - 1 && (!nonCantrip || !last.cantrip);
}

// Whether the creature's last action was a Strike a follow-up needs (B68): after { strike, melee, on } against its last Strike
// this turn (its name, melee or not, its degree), as its action just before.
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];
export function followsStrike(state, c, after) {
    const last = c.lastStrike;
    if (!last || last.round !== state.round || last.action !== (c.actionCount ?? 0) - 1) return false;
    if (!(after.on ?? ["success", "criticalSuccess"]).includes(DEGREES[last.degree])) return false;
    if (after.melee && !last.melee) return false;
    if (!after.strike) return true;
    const name = String(last.strike ?? "").toLowerCase();
    return name === after.strike || name.startsWith(after.strike) || after.strike.startsWith(name) || name.includes(after.strike);
}

// A self-effect's extra damage on the creature's Strikes (B69), as strikeDeltas by Strike name: parts { formulas, strike, scope }
// (scope "melee" or "all" when it names no Strike). Formulas: "2d8[sonic]", "1d10[persistent,bleed]", "2[acid]",
// "2d8[precision]", "die" (one more of the Strike's own dice).
export function deltasFor(strikes, parts) {
    const named = parts.strike ? strikeNamed({ strikes }, parts.strike) : -1;
    const chosen = strikes.filter((strike, index) => (parts.strike ? index === named : parts.scope === "all" || strike.melee));
    const partOf = (formula, strike) => {
        if (formula === "die") return { dice: 1, die: strike.damage?.[0]?.die ?? 6, bonus: 0, multiplier: 1, type: strike.damage?.[0]?.type, precision: false, persistent: false };
        // (B307: one of its dice of another type — "die[fire]".)
        const typed = /^die\[([a-z]+)\]$/.exec(String(formula));
        if (typed) return { dice: 1, die: strike.damage?.[0]?.die ?? 6, bonus: 0, multiplier: 1, type: typed[1], precision: false, persistent: false };
        const match = /^\(?(?:(\d+)d(\d+))?\+?(\d+)?\)?\[([\w,]+)\]$/.exec(String(formula).replace(/\s+/g, ""));
        if (!match || (!match[1] && !match[3])) return null;
        const kinds = match[4].split(",");
        const type = kinds.find((kind) => !["persistent", "precision"].includes(kind));
        return { dice: Number(match[1] ?? 0), die: Number(match[2] ?? 0), bonus: Number(match[3] ?? 0), multiplier: 1, type: type && type !== "untyped" ? type : strike.damage?.[0]?.type, precision: kinds.includes("precision"), persistent: kinds.includes("persistent") };
    };
    return Object.fromEntries(chosen.map((strike) => [strike.name, parts.formulas.map((formula) => partOf(formula, strike)).filter(Boolean).map((part) => (parts.vsTrait ? { ...part, vsTrait: parts.vsTrait } : part)).map((part) => (parts.whenOffGuard ? { ...part, whenOffGuard: true } : part))]));
}

// The index of the creature's Strike a text names ("claw" for "Claw", "fangs" for "Fangs").
export function strikeNamed(c, name) {
    if (!name) return -1;
    const wanted = name.toLowerCase();
    const strikes = c.strikes ?? [];
    // (B122, Shoot First's "firearm Strike": its first firearm.)
    if (wanted === "firearm" && !strikes.some((strike) => strike.name.toLowerCase().includes("firearm"))) return strikes.findIndex((strike) => strike.firearm);
    // (B115: "makes a ranged Strike" — its ranged Strike, the first it has.)
    if (wanted === "ranged" && !strikes.some((strike) => strike.name.toLowerCase().includes("ranged"))) return strikes.findIndex((strike) => !strike.melee);
    let index = strikes.findIndex((strike) => strike.name.toLowerCase() === wanted);
    if (index < 0) index = strikes.findIndex((strike) => strike.name.toLowerCase().startsWith(wanted) || wanted.startsWith(strike.name.toLowerCase()));
    if (index < 0) index = strikes.findIndex((strike) => strike.name.toLowerCase().includes(wanted));
    return index;
}

// The Strikes of a multi-Strike ability (Draconic Frenzy), as indices, in the
// order that loses least to the multiple attack penalty (agile ones last).
// null when one of them isn't among the creature's Strikes.
// The basic action a skill sweep uses (B75): its index in the creature's spells, or -1.
export function sweepActionIndex(c, sweep) {
    return (c.spells ?? []).findIndex((spell) => spell.kind === "basic" && (spell.plan?.source?.slug === sweep.action || String(spell.name ?? "").toLowerCase() === sweep.action));
}

// Raging (B155): a rage on itself that keeps it from concentrating — the planner's own test.
// (B167: the allies Tactical Direction reaches — its trait, near it (not "far"), active, without Attack of Opportunity of their own.)
export function grantAooAllies(state, c) {
    if (c.grantAoo?.self) return c.status === "active" && !c.reactions?.aoo ? [c] : [];
    return state.list.filter((ally) => ally !== c && ally.side === c.side && ally.status === "active" && !ally.reactions?.aoo && ally.band !== "far" && (!c.grantAoo?.trait || (ally.traits ?? []).includes(c.grantAoo.trait)) && !c.grantAooImmune?.has(ally.id));
}

export const isRaging = (c) => (c.activeBuffs ?? []).some((buff) => buff.noConcentrate) || (c.effects ?? []).some((effect) => effect.model?.noConcentrate);

// The Strikes a random multi-Strike's dice give (B255): each roll's face, its Strike or nothing; non-agile first, as multiStrikeOrder.
export function rolledStrikes(state, c, ability) {
    const indices = [];
    const faces = [];
    for (let roll = 0; roll < ability.random.times; roll++) {
        const face = state.rng.die(ability.random.die);
        faces.push(face);
        const name = ability.random.faces[face];
        const index = name ? strikeNamed(c, name) : -1;
        if (index >= 0) indices.push(index);
    }
    state.log?.push(`  ${c.name} rolls ${faces.join(" and ")}`);
    return indices.sort((a, b) => (c.strikes[a].agile ? 1 : 0) - (c.strikes[b].agile ? 1 : 0));
}

// A random multi-Strike's share of uses that make this Strike (B255): its faces of the die, as many times as it rolls.
export function randomStrikeShare(ability, c, index) {
    if (!ability.random) return 1;
    const faces = Object.entries(ability.random.faces).filter(([, name]) => strikeNamed(c, name) === index).length;
    return (ability.random.times * faces) / ability.random.die;
}

export function multiStrikeOrder(c, ability) {
    // A Strike with no name ("makes two unarmed Strikes"): its best melee Strike.
    // (B153: "two ranged Strikes" — its best ranged Strike.)
    const best = (melee = true) => (c.strikes ?? []).reduce((found, strike, index) => (!strike.melee === !melee && (found < 0 || strike.bonus > c.strikes[found].bonus) ? index : found), -1);
    const indices = ability.strikes.map((name) => (name === "ranged" ? best(false) : name ? strikeNamed(c, name) : best()));
    if (indices.some((index) => index < 0)) return null;
    return indices.sort((a, b) => (c.strikes[a].agile ? 1 : 0) - (c.strikes[b].agile ? 1 : 0));
}

// The Strike a charge or Strike activity makes: its bonus to the attack roll
// (for moving 20 feet, or against a target off-guard to it), its bigger damage
// ("the Strike's damage is increased to 3d10+20"), or a bonus to damage.
// Cover Fire: a creature ducks (+2 AC against the shot, then −2 to its own ranged
// attacks) unless its best attack is ranged, when the penalty would cost it more.
export function ducksFromCoverFire(target) {
    const average = (strike) => (strike.damage ?? []).reduce((sum, part) => sum + (part.dice ?? 0) * ((part.die ?? 0) + 1) / 2 + (part.bonus ?? 0), 0) + (strike.bonus ?? 0) / 2;
    const best = [...(target.strikes ?? [])].sort((a, b) => average(b) - average(a))[0];
    return !best || best.melee;
}

// A charge as it's used on that target (B98): "The target is Off-Guard against this Strike unless it has seen a Rearward Rush before".
export function chargeOn(c, charge, targetId) {
    return charge.offGuard === "first" ? { ...charge, offGuard: !c.chargeSeen?.get(charge.name)?.has(targetId) } : charge;
}

// (B98: offGuard "first" — off-guard only to a creature that hasn't seen it before — is settled by its caller as true or false.)
// A multi-Strike's Strike with the extra damage its text gives each (B152, Hellfire Flurry's "These attacks deal an extra 1d4 fire damage").
export function withExtraDamage(strike, formulas) {
    if (!strike || !formulas?.length) return strike;
    // (B213, Spearing Tail: "4d6[persistent,bleed]" — persistent, as PF2e's bleed is.)
    // (B243, Unstoppable Onslaught: a flat part too, "3[force]"; a bracketed formula, "(2d6+2)[fire]".)
    const parts = formulas.map((formula) => /^\(?(?:(\d+)d(\d+))?(?:\s*([+-])?\s*(\d+))?\)?\[(persistent,)?([a-z]+)\]$/.exec(String(formula).trim())).filter((dice) => dice && (dice[1] || dice[4]))
        // (B241, Rocketing Strafe: "2d6[untyped]" — the Strike's own damage type.)
        .map((dice) => ({ dice: Number(dice[1] ?? 0), die: Number(dice[2] ?? 0), bonus: (dice[3] === "-" ? -1 : 1) * Number(dice[4] ?? 0), multiplier: 1, type: dice[6] === "untyped" ? strike.damage[0]?.type ?? "untyped" : dice[6], persistent: Boolean(dice[5]) || dice[6] === "bleed", precision: false }));
    return parts.length ? { ...strike, damage: [...strike.damage, ...parts] } : strike;
}

export function chargeStrike(strike, charge) {
    const attackBonus = (charge.attackBonus ?? 0) + (charge.offGuard === true ? 2 : 0);
    if (!attackBonus && !charge.damage && !charge.damageBonus && !charge.damagePerWeaponDie && !charge.extraWeaponDice && !charge.finisher && !charge.fatal && !charge.deadly && !charge.halfDamage && !charge.nonlethal && !charge.noDamage && !(charge.damageTimes > 1) && !charge.rangeFree && !charge.instead && !charge.extraDamage?.length && !charge.fortune && !charge.hitCrits && !charge.ignoreResistances && !charge.unerring && !charge.maxDice) return strike;
    // (2026-10-16: Sniper's Bead's, no range penalty out to that many increments — space.js rangePenalty.)
    const changed = { ...strike, name: `${strike.name} (${charge.name})`, bonus: strike.bonus + attackBonus, ...(charge.finisher ? { finisher: charge.finisher } : {}), ...(charge.finisher && charge.combination ? { mapSteps: strike.agile ? [3, 6] : [4, 8] } : {}), ...(charge.nonlethal ? { nonlethal: true } : {}), ...(charge.rangeFree ? { rangeFree: charge.rangeFree } : {}), ...(charge.fortune ? { fortune: true } : {}), ...(charge.hitCrits ? { hitCrits: true } : {}), ...(charge.ignoreResistances ? { ignoreResistances: charge.ignoreResistances === true ? true : charge.ignoreResistances } : {}), ...(charge.unerring ? { unerring: true } : {}) };
    if (charge.damageBonus) changed.damage = strike.damage.map((part, index) => (index === 0 ? { ...part, bonus: (part.bonus ?? 0) + charge.damageBonus } : part));
    // (A bonus of its weapon dice, or twice that: the dice the Strike has — its striking runes'.)
    if (charge.damagePerWeaponDie) changed.damage = (changed.damage ?? strike.damage).map((part, index) => (index === 0 ? { ...part, bonus: (part.bonus ?? 0) + charge.damagePerWeaponDie * (Number(strike.damage[0]?.dice) || 1) } : part));
    // Vicious Swing: extra dice of the weapon's own damage (PF2e's critical formula would leave them out).
    // (C34: PF2e's critical formula kept — deadly, critical specialization, flaming's persistent fire — with the dice in its doubled part.)
    if (charge.extraWeaponDice) {
        changed.damage = changed.damage.map((part, index) => (index === 0 ? { ...part, dice: (part.dice ?? 0) + charge.extraWeaponDice } : part));
        const doubled = (strike.critDamage ?? []).findIndex((part) => part.type === strike.damage[0]?.type && (part.multiplier ?? 1) === 2 && part.die === strike.damage[0]?.die);
        if (doubled >= 0) changed.critDamage = strike.critDamage.map((part, index) => (index === doubled ? { ...part, dice: (part.dice ?? 0) + charge.extraWeaponDice } : part));
        else delete changed.critDamage;
    }
    const dice = charge.damage ? /(\d+)d(\d+)\s*(?:([+-])\s*(\d+))?/.exec(charge.damage) : null;
    if (dice) {
        const type = /\[([a-z]+)\]/.exec(charge.damage)?.[1] ?? strike.damage[0]?.type ?? "untyped";
        changed.damage = [{ dice: Number(dice[1]), die: Number(dice[2]), bonus: (dice[3] === "-" ? -1 : 1) * Number(dice[4] ?? 0), multiplier: 1, type, persistent: false, precision: false }, ...strike.damage.slice(1)];
    }
    // (2026-10-17: more damage on it — Shatterpoint Ammunition's persistent sonic —, in its critical formula doubled too.)
    if (charge.extraDamage?.length) {
        changed.damage = [...(changed.damage ?? strike.damage), ...charge.extraDamage.map((part) => ({ ...part }))];
        if (changed.critDamage ?? strike.critDamage) changed.critDamage = [...(changed.critDamage ?? strike.critDamage), ...charge.extraDamage.map((part) => ({ ...part, multiplier: 2 }))];
    }
    // (2026-10-16: damage in place of the weapon's, all of it — Big Rock Bullet's; doubled on a critical hit as damage is.)
    if (charge.instead?.hit) {
        changed.damage = [{ ...charge.instead.hit }];
        delete changed.critDamage;
    }
    // (B69: "This Strike gains the fatal d12 trait", "the deadly d4 trait for this attack"; "The Strike deals half damage".)
    if (charge.fatal) changed.fatal = charge.fatal;
    if (charge.deadly) changed.deadly = { dice: 1, die: charge.deadly };
    if (charge.halfDamage) changed.damage = (changed.damage ?? strike.damage).map((part) => ({ ...part, multiplier: (part.multiplier ?? 1) * 0.5 }));
    // (B156: "rolls damage three times" — that many times its damage, combined.)
    if (charge.damageTimes > 1) changed.damage = (changed.damage ?? strike.damage).map((part) => ({ ...part, multiplier: (part.multiplier ?? 1) * charge.damageTimes }));
    // (2026-11-05, Perfect Shot: "the Strike deals maximum damage" — each die at its most, a flat amount, doubled on a critical hit.)
    if (charge.maxDice) {
        const most = (part) => (part.dice && part.die ? { ...part, bonus: (part.bonus ?? 0) + part.dice * part.die, dice: 0, die: 0 } : part);
        changed.damage = (changed.damage ?? strike.damage).map(most);
        if (changed.critDamage ?? strike.critDamage) changed.critDamage = (changed.critDamage ?? strike.critDamage).map(most);
    }
    // (B153: "deals no damage on a hit" — none, its riders only.)
    if (charge.noDamage) {
        changed.noDamage = true;
        changed.damage = (changed.damage ?? strike.damage).map((part) => ({ ...part, multiplier: 0 }));
        delete changed.critDamage;
        delete changed.deadly;
        delete changed.fatal;
    }
    return changed;
}

// Roll options of a spell or ability, for predicates such as "item:magical" or "item:trait:mental".
const TRADITIONS = new Set(["arcane", "divine", "occult", "primal"]);

// (Read once per spell: sourceOptions gives a copy to add to, readSourceOptions the shared set.)
const SOURCE_OPTIONS = new WeakMap();
export function sourceOptions(spell) {
    return new Set(readSourceOptions(spell));
}

export function readSourceOptions(spell) {
    if (!spell || typeof spell !== "object") return buildSourceOptions(spell);
    let options = SOURCE_OPTIONS.get(spell);
    if (!options) {
        options = buildSourceOptions(spell);
        SOURCE_OPTIONS.set(spell, options);
    }
    return options;
}

function buildSourceOptions(spell) {
    const traits = [...(spell?.plan?.traits ?? []), ...(spell?.tradition ? [spell.tradition] : [])];
    const options = new Set();
    for (const trait of traits) {
        options.add(trait);
        options.add(`item:trait:${trait}`);
    }
    // (B302: its slug, for a predicate that names one — Otherworldly Will's Dominate.)
    if (spell?.name) options.add(`item:slug:${String(spell.name).toLowerCase().replace(/\s*\(.*\)$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`);
    // Spells are magical; an ability is when it has the magical trait or a tradition's.
    const ability = spell?.kind === "ability" || spell?.kind === "basic" || spell?.kind === "item";
    if (!ability || traits.some((trait) => trait === "magical" || TRADITIONS.has(trait))) {
        options.add("magical");
        options.add("item:magical");
    }
    return options;
}

// PF2e's predicate syntax: an array (all), { or }, { and }, { not }, or a roll option.
export function testPredicate(predicate, options) {
    if (Array.isArray(predicate)) return predicate.every((term) => testPredicate(term, options));
    if (typeof predicate === "string") return options.has(predicate);
    if (predicate?.or) return predicate.or.some((term) => testPredicate(term, options));
    if (predicate?.and) return predicate.and.every((term) => testPredicate(term, options));
    if (predicate?.nor) return !predicate.nor.some((term) => testPredicate(term, options));
    if (predicate?.not !== undefined) return !testPredicate(predicate.not, options);
    return false;
}

// A creature's bonus to one save against a spell or ability (+1 status to all saves vs. magic):
// the highest of each bonus type, summed.
export function saveBonusAgainst(c, save, spell) {
    if (!c.saveBonuses?.length || !spell) return 0;
    const options = readSourceOptions(spell);
    const best = new Map();
    let untyped = 0;
    for (const bonus of c.saveBonuses) {
        if (!bonus.saves.includes(save) || !testPredicate(bonus.predicate, options)) continue;
        if (bonus.type === "untyped") untyped += bonus.value;
        else best.set(bonus.type, Math.max(best.get(bonus.type) ?? 0, bonus.value));
    }
    return untyped + [...best.values()].reduce((sum, value) => sum + value, 0);
}

// (Whether it counts as undead for an effect that treats undead differently. One that may choose — Grim Reaper's Death's Grace — doesn't:
// the effects played here that pick out undead harm them.)
export function isUndead(c) {
    if (c.undeadChoice) return false;
    return (c.traits ?? []).includes("undead") || !!c.voidHealing;
}

// (Whether it's a living creature: not undead, a construct or void-healing — and never one that may only choose not to count as undead.)
export function isLiving(c) {
    return !c.undeadChoice && !(c.traits ?? []).some((trait) => trait === "undead" || trait === "construct") && !c.voidHealing;
}

// Whether an extra-damage ability applies to this hit. offGuard: the target is
// off-guard to the attack; packAllies: the attacker's allies within reach of the target.
export function extraApplies(extra, target, { offGuard, packAllies, attacker = null, critical = false }) {
    // (T1: any condition on its target — Gang Up's Grabbed, Punch Down's Prone; Mauler's, a creature it has Grabbed itself.)
    if (String(extra.when).startsWith("condition:")) return conditionHeld(target, extra.when.slice("condition:".length));
    if (extra.when === "grabbing") return Boolean(attacker) && target.grabbedBy === attacker.id && Boolean(target.cond?.grabbed || target.cond?.restrained);
    switch (extra.when) {
        case "off-guard":
            return offGuard;
        case "pack":
            return packAllies >= 2;
        case "living":
            return isLiving(target);
        case "undead":
            return isUndead(target);
        case "frightened":
            return (target.cond?.frightened ?? 0) > 0;
        // (2026-11-03: Sly Striker's "against a creature that isn't off-guard"; Brutal Critical's, on a critical hit — actions.js.)
        case "not-off-guard":
            return !offGuard;
        // (2026-11-07, First to Strike, First to Fall: a creature that hasn't yet acted in the fight.)
        case "unacted":
            return target.lastTurnRound == null;
        // (2026-11-07, Strix Vengeance: the foe that critically hit it, till the end of its next turn.)
        case "vengeance":
            return Boolean(attacker?.vengeanceOn) && attacker.vengeanceOn.id === target.id && attacker.vengeanceOn.untilRound >= (attacker.lastTurnRound ?? 0);
        case "critical":
            return Boolean(critical);
        // (2026-11-03: any hit — an alchemist's additive, Disorienting Opening's.)
        case "hit":
            return true;
        default:
            return false;
    }
}

// (A swashbuckler's bravado action: its panache style's actions or one with the bravado trait. 2026-11-03: the basic actions' compiled plans
// carry no slug — Feint's source is { name: "Feint", slug: null } —, so the name's slug counts too; before, the swashbuckler never gained
// panache from Feint.)
export function isBravado(c, spell) {
    if (!c.panacheStyle) return false;
    const source = spell?.plan?.source ?? {};
    const slug = source.slug ?? String(source.name ?? spell?.name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    return c.panacheStyle.bravado.includes(slug) || (spell?.plan?.traits ?? []).includes("bravado");
}

// Regeneration works unless damage of a listed type turned it off.
export function regenerating(c, state = null) {
    // (H1: a hydra's while it has a head or an uncauterized stump.)
    if (c.regeneration?.hydra) return hydraAlive(c);
    return !!c.regeneration && !c.regenerationOff && (!c.regeneration.when || testPredicate(c.regeneration.when, selfOptions(state, c)));
}

// (I4: the roll options a creature's own predicates test in a fight — its toggles that are on (as the snapshot found them, or its rules'
// defaults), "self:effect:<slug>" for the effects on it, and the fight's own (terrain, light).)
export function selfOptions(state, c) {
    const options = new Set(c?.rollOptions ?? []);
    for (const effect of c?.effects ?? []) {
        const slug = String(effect.slug ?? effect.model?.slug ?? effect.model?.name ?? effect.name ?? "").toLowerCase().replace(/^effect:\s*/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
        if (slug) options.add(`self:effect:${slug}`);
    }
    for (const option of state?.environment?.options ?? []) options.add(option);
    return options;
}

// The roll options a predicate names, at any depth.
export function predicateOptions(predicate) {
    if (typeof predicate === "string") return [predicate];
    if (Array.isArray(predicate)) return predicate.flatMap(predicateOptions);
    if (predicate && typeof predicate === "object") return Object.values(predicate).flatMap(predicateOptions);
    return [];
}

// Fast Healing now: its own, its predicated ones that hold, and its effects'.
export function fastHealingNow(state, c) {
    const held = (c.fastHealingWhen ?? []).filter((entry) => testPredicate(entry.when, selfOptions(state, c))).map((entry) => entry.value);
    return Math.max(c.fastHealing ?? 0, ...held, ...(c.effects ?? []).map((effect) => effect.model.fastHealing ?? 0));
}

// PF2e's standard DC for a level (level −1 to 25).
const LEVEL_DCS = [13, 14, 15, 16, 18, 19, 20, 22, 23, 24, 26, 27, 28, 30, 31, 32, 34, 35, 36, 38, 39, 40, 42, 44, 46, 48, 50];
export function levelDC(level) {
    return LEVEL_DCS[Math.max(0, Math.min(LEVEL_DCS.length - 1, (level ?? 0) + 1))];
}

// Whether a creature can use a reaction now (confused creatures can't). name: the reaction it's about to use — one kept for that reaction
// only counts too (B303: Quick Shield Block's, Shadow Blend's Shadow Evade, a chimera's Reactive Strikes); "*": any reaction it has left.
export function canReact(c, name = null) {
    if (!ableToReact(c)) return false;
    if (!c.reactionUsed) return true;
    return Boolean(name) && spareIndex(c, name === "*" ? null : name) >= 0;
}

// Whether it could react, its reaction aside.
function ableToReact(c) {
    // (A spell's "can't use reactions": c.reactionLocks, note-states.js.)
    // (2026-12-20, Astra's batch-8 review: a creature Delaying uses no reactions until it returns — PF2e's Delay.)
    return c.status === "active" && !c.delaying && !c.noReactions && !c.reactionLocks?.length && !c.cond.confused && !c.cond.unconscious && !c.cond.paralyzed && !c.cond.asleep && c.acts !== false;
}

// (B303: a reaction's name in one form — lower case, no plurals; Attack of Opportunity is Reactive Strike.)
// (B308: whether an effect it put on itself is on it now — a self-effect's, or a PF2e effect's by its name: "Twin Parry", "Effect: Twin Parry".)
export function hasOwnEffect(c, name) {
    const wanted = String(name ?? "").toLowerCase();
    return (c.effects ?? []).some((effect) => effect.key === `self:${name}` || [effect.model?.name, effect.key].some((label) => {
        const text = String(label ?? "").toLowerCase().replace(/^self:/, "").replace(/^effect: /, "");
        return text === wanted;
    }));
}

export function reactionWord(text) {
    const word = String(text ?? "").toLowerCase().replace(/\s*\(.*\)$/, "").replace(/^(?:an?|the) /, "").replace(/s\b/g, "").trim();
    return word === "attack of opportunity" ? "reactive strike" : word;
}

// The reactions kept for one thing only ({ names, count } a round, B302–B303): the first with a use left for this one (any, with none), or -1.
// (C30: one kept for "your champion's reaction" — Divine Reflexes, Divine Fervor — is its champion's reaction by whatever name: before, it
// matched no reaction.)
function spareIndex(c, name) {
    const word = name ? reactionWord(name) : null;
    const champion = c.championReaction && word === reactionWord(c.championReaction.name);
    const fits = (entry, index) => (c.spareUsed?.[index] ?? 0) < entry.count && (!word || entry.names.includes(word) || (champion && entry.names.some((each) => /^champion'?s? reaction$/.test(each))));
    // (2026-12-20, Astra's batch-6 review 1: one that ends with this turn — Boundless Reprisals' — before one kept for the round.)
    const spares = c.spareReactions ?? [];
    const expiring = spares.findIndex((entry, index) => entry.perEnemyTurn && fits(entry, index));
    return expiring >= 0 ? expiring : spares.findIndex(fits);
}

// Spends a reaction on it (name: the reaction): one kept for it first, else its reaction.
export function spendReaction(c, name = null) {
    if (c.quickVengeance && (name === "Shield Block" || name === c.interceptAttack?.name)) c.vengeful = true;
    // (Swift Retribution: after its champion's reaction too.)
    if (c.swiftRetribution && name && c.championReaction && reactionWord(name) === reactionWord(c.championReaction.name)) c.vengeful = true;
    const index = name ? spareIndex(c, name) : -1;
    if (index >= 0) (c.spareUsed ??= {})[index] = (c.spareUsed[index] ?? 0) + 1;
    else c.reactionUsed = true;
}

// (B302: what a free reaction gives back — an Extra Reaction's count or the flag, and the ones kept for one thing.)
export const reactionMark = (c) => ({ spent: c.reactionsSpent, used: c.reactionUsed, spare: { ...(c.spareUsed ?? {}) } });
export function restoreReaction(c, mark) {
    if (c.reactionsPerRound > 1) c.reactionsSpent = mark.spent;
    else c.reactionUsed = mark.used;
    c.spareUsed = mark.spare;
}
