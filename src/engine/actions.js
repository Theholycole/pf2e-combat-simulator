// Built-in PF2e actions: Strike, Stride, Step, Stand, Raise a Shield, and the
// reactions Attack of Opportunity and Shield Block. Also damage, dying and
// hero points.

import { CRITICAL_FAILURE, CRITICAL_SUCCESS, FAILURE, SUCCESS, degreeDistribution, degreeOf, flatCheck, levelDC, rollCheck } from "./checks.js";
import { deviantUsable, deviantUsed } from "./deviant.js";
import { moderate } from "./creature-tables.js";
import { approach, isMapObjective, leftItem, moveTo, moveToward, reachItem } from "./map-objectives.js";
import { raiseAlarm, strideOutOf, strideToGong } from "./escalations.js";
import { ACTIVE, DEAD, DOWN, FLED, armorClass, canAct, canMove, deathThreshold, defenceOf, effectBonus, gripPenalty, isActive, isOffGuard, multipleAttackPenalty, offGuardTo, saveModifier, spendAmmo, statusPenalty, strikeUsable } from "./combatant.js";
import { adjustDamage, adjustPart, concussiveType, expectedStrikeDamage, adjustInstance, onceWeakness, resistancesOf, rollStrikeDamage, strikeContext } from "./damage.js";
import { aloft, canStepOut, distanceBetween, engage, engagedEnemies, fliesNow, flankChance, leaveMelee, rangePenalty, removeFromSpace, sameMelee } from "./space.js";
import { breachOdds, coverToward, dropOffEdge, gateOnStep, gridFlanked, moveTo as moveOnGrid, obstacleNext, pillarLine, planStep, planStride, regroup } from "./grid-fight.js";
import { footingAt, groundZ, isClimb, occupiedBy as squaresOf, reaches as gridReaches, sightLine, spaceOf as spaceOfGrid, squareOf } from "./grid.js";
import { harmedAfterGivingUp, isShaken } from "./morale.js";
import { canReact, chargeStrike, extraApplies, hasOwnEffect, isRaging, isUndead, reactionMark, regenerating, restoreReaction, sizeRank, spendReaction, strikeNamed } from "./abilities.js";
import { adjustedSaveDegree, constructArmorDamaged, flankableBy, mobileStride, offGuardFrom } from "./passives.js";
import { applyEffect, hasConditional, strikeRollOptions, removeEffect, spendNextStrike, takeAttackFortune } from "./effects.js";
import { actionTraits, exploitCovers, applyCondition, applyMove, bothHitRider, castPlan, castSpell, rageTriggers, curseOnHit, deathThroes, forbiddingBonus, applyHeal, skillValue, guardSpells, prismaticSpray, markOn, poolReady, retributionAnswer, spendMark, spendPool, touchRetaliation, traitsAllowed, nearbyDeathAnswers, downsAnswers, hitByAnswers, mishapAnswers, provokedReaction, reactToAttack, reactToDamage, reactToHit, reactToMiss, reactToOwnHit, rollCount, rollInstances } from "./spells.js";
import { parseDamage } from "../../../pf2e-resolution-core/src/index.js";
import { activateSummons, canSummon, summonerFalls, summonsOnDamage, summonsOnDeath } from "./summons.js";
import { destroyBody, inevitableReturn, thrallAuraStrike, thrallBodies, thrallKilled } from "./thralls.js";
import { hiddenMovementOffGuard, sightDC, unseen } from "./environment.js";
import { aimsAtHead, attachAfterHit, bestStrikeType, cauterizeStumps, critRiderAnswer, critSpecEffect, elementalAnswers, proteanAfterDamage, splitAfterHit, strikeHead, troopAfterDamage } from "./creature-rules.js";
import { log } from "./log.js";
import { dropTriggers, featTriggers, foeRollTriggers } from "./triggers.js";
import { afterAttackFortune, attackFortune } from "./fortune-items.js";
import { hostility, ownHostility } from "./pacify.js";
import { wardBlocks } from "./wards.js";
import { imageTakes } from "./images.js";
import { blindFought, hiddenDC, hiddenFrom } from "./sight.js";
import { airLost, flewThisTurn, swimCheck } from "./void.js";
import { lifelinkMaster } from "./familiars.js";
import { keenCritical, runeCritEffects } from "./runes.js";
import { afterStrikeItems } from "./triggered-items.js";
import { championTriggered, demoralize, exaltedStrikes, heroesDefiance, lastStand, retributionAfter } from "./champion.js";
import { luminanceStrikesBack } from "./luminance.js";
import { canSpendHero, spendHeroPoint } from "./heroes.js";
import { mythicDeathSave, mythicSlain } from "./mythic.js";

// (On the grid, against an attacker: what stands between them — a creature, lesser cover; a wall's corner, standard — or the run's cover
// for the side, the more.)
// (2026-11-06, Phalanx Formation: a guardian between gives its allies' targets no lesser cover.)
export function coverFor(state, defender, attacker = null) {
    const set = state.setup.cover?.[defender.side] ?? 0;
    const base = !state.grid || !attacker?.square || !defender.square ? set : Math.max(set, sightLine(state.grid, attacker, defender, state.list.filter((other) => isActive(other) && other.square && !(other.phalanxFormation && other.side === attacker.side && other !== attacker))).cover);
    // (2026-10-22, Take Cover: standard cover greater; none, standard against an attacker it took cover from — something between, or
    // the undergrowth or rubble it's in: grid-fight.js coverToward.)
    if (!defender.tookCover) return base;
    if (base >= 2) return 4;
    return state.grid && attacker?.square && defender.square && coverToward(state, defender, attacker) ? 2 : base;
}

// Take Cover (2026-10-22, the battlefields): till it moves or attacks (grid-fight.js moveTo, performStrike).
export function takeCover(state, c) {
    c.tookCover = true;
    log(state, `  ${c.name} Takes Cover`);
}

export function nonlethalAgainst(state, attacker, target) {
    const objective = state.objective;
    return attacker.side === "party" && objective?.kind === "target" && objective.mode === "capture" && objective.targetId === target.id;
}

// Weapon traits that depend on earlier attacks this turn. history holds this
// turn's Strikes as { strike, targetId, hit }.
function traitAttackBonus(strike, target, history) {
    const earlier = history.filter((entry) => entry.strike === strike.name);
    let bonus = 0;
    if (strike.sweep && earlier.some((entry) => entry.targetId !== target.id)) bonus = 1;
    if (strike.backswing && earlier.some((entry) => !entry.hit)) bonus = 1;
    return bonus;
}

// Forceful: + weapon dice on the second attack with the weapon, double on later ones.
export function forcefulBonus(strike, earlierAttacks) {
    if (!strike.forceful || earlierAttacks <= 0) return 0;
    return (strike.damage[0]?.dice ?? 1) * Math.min(2, earlierAttacks);
}

// Attack modifier for a Strike, excluding the target's AC.
// The multiple attack penalty, with the Flurry hunter's edge against the prey (−3/−6, agile −2/−4).
export function attackPenalty(attacker, strike, target, attacksMade) {
    const penalty = multipleAttackPenalty(strike, attacksMade);
    if (attacker.huntPrey?.edge !== "flurry" || attacker.prey !== target?.id || attacksMade <= 0) return penalty;
    return attacksMade === 1 ? (strike.agile ? 2 : 3) : strike.agile ? 4 : 6;
}

export function attackModifier(state, attacker, target, strike, attacksMade, { prone, history = attacker.turnAttacks ?? [] } = {}) {
    // (2026-10-15: an effect's conditional attack bonus — against a trait, with this kind of attack.)
    const options = hasConditional(attacker) ? strikeRollOptions(attacker, strike, target, strikeContext(attacker, strike)) : null;
    let modifier = strike.bonus - attackPenalty(attacker, strike, target, attacksMade) + effectBonus(attacker, "attack", options) - gripPenalty(attacker, strike);
    // A stance's change to this Strike, as PF2e made it (C13).
    for (const effect of attacker.effects ?? []) modifier += effect.model?.attackDeltas?.[strike.name] ?? 0;
    modifier -= statusPenalty(attacker, strike.melee ? "melee" : "ranged");
    modifier -= circumstancePenalty(state, attacker, target, strike, { prone });
    modifier += traitAttackBonus(strike, target, history);
    if (!strike.melee) modifier -= rangePenalty(strike, distanceBetween(attacker, target)) ?? 0;
    // (2026-11-27, Cole: a held bound vessel's own Act Together Strike takes −2, it swings itself — played as a Strike that is the bound user's
    // 4th action of its turn (the vessel's share of the four); VESSEL_PENALTY=0: none.)
    if (attacker.boundHeld && state?.list && (attacker.actionCount ?? 0) >= 3 && globalThis.process?.env?.VESSEL_PENALTY !== "0") modifier -= 2;
    return modifier;
}

// The circumstance penalty to a creature's attack: prone, shaken, a nonlethal attack with a lethal weapon (the highest applies).
export function circumstancePenalty(state, attacker, target, strike, { prone } = {}) {
    let circumstance = 0;
    if (prone ?? attacker.cond.prone) circumstance = Math.max(circumstance, 2);
    if (isShaken(attacker)) circumstance = Math.max(circumstance, state.moraleRules.group.shakenAttackPenalty);
    if (nonlethalAgainst(state, attacker, target) && !strike.nonlethal) circumstance = Math.max(circumstance, 2);
    return circumstance;
}

export function flankersAgainst(state, target, attacker) {
    if (!sameMelee(attacker, target)) return 0;
    return engagedEnemies(state, target).filter((enemy) => canAct(enemy)).length;
}

function berserkPenalty(state, c) {
    return c.berserkUntilRound !== undefined && c.berserkUntilRound >= state.round ? 1 : 0;
}

export function targetAC(state, attacker, target, strike, flanked) {
    // Feinted or diverted: off-guard to this attacker alone.
    // (2026-11-05, Sea Swarmer: a foe in its reach and two allies' is off-guard to it.)
    const feinted = !isOffGuard(target) && (offGuardTo(target, attacker, strike.melee) || (attacker.seaSwarmer && strike.melee && state.list.filter((other) => other !== attacker && other.side === attacker.side && isActive(other) && sameMelee(other, target)).length >= 2));
    // The Outwit hunter's edge: +1 AC against the prey.
    const outwit = target.huntPrey?.edge === "outwit" && target.prey === attacker.id ? 1 : 0;
    // (T4: attached — the pickled punk's +2 while not held itself; the bee borer's target off-guard to it too.)
    const attached = target.attachedTo && target.attach?.acBonus && !target.cond.grabbed && !target.cond.restrained ? target.attach.acBonus : 0;
    const borne = !isOffGuard(target) && state.list.some((other) => other.attachedTo === target.id && other.attach?.both && isActive(other));
    // (2026-10-15: an effect's conditional AC — against ranged attacks, auditory ones, an unholy creature's.)
    const options = hasConditional(target) ? strikeRollOptions(attacker, strike, target, strikeContext(attacker, strike)) : null;
    // (Brand the Impenitent: a status penalty to AC against its caster — over the status penalty it has already.)
    const mark = markOn(target, attacker);
    const branded = mark?.ac ? Math.max(0, mark.ac - statusPenalty(target, "ac")) : 0;
    // (2026-10-22, Forbidding Ward: its status bonus against the foe it names.)
    // (2026-11-07, Selfless Parry: beside an ally under its Dueling Parry, +1 circumstance to AC.)
    const parried = target.side === "party" && state.list.some((other) => other.selflessParry && other !== target && other.side === target.side && isActive(other) && sameMelee(other, target) && (hasOwnEffect(other, "Parry") || hasOwnEffect(other, "Dueling Parry"))) ? 1 : 0;
    // (2026-11-07, Blanket Defense: beside a guardian that used it this round or last (till its next turn), its raised shield's bonus.)
    const blanket = target.side === "party" ? state.list.find((other) => other.blanketRound != null && other.blanketRound >= state.round - 1 && other !== target && other.side === target.side && isActive(other) && sameMelee(other, target) && other.shield?.raised) : null;
    const covered = (blanket && !target.shield?.raised ? Number(blanket.shield.ac ?? blanket.shield.bonus ?? 2) || 2 : 0)
        // (2026-11-27, TYPEBUFF L4: a long-range stand's user, far behind its stand, +2 circumstance to AC against ranged Strikes.)
        + (target.farOperator && !strike.melee ? 2 : 0);
    return covered + armorClass(target, { ranged: !strike.melee, coverBonus: strike.unerring ? 0 : strike.melee ? coverFor(state, target) : coverFor(state, target, attacker), flanked: flanked || feinted || borne, options }) - berserkPenalty(state, target) + outwit + attached - branded + forbiddingBonus(target, attacker) + parried + (target.fierceGrasp && attacker.grabbedBy === target.id && (attacker.cond?.grabbed || attacker.cond?.restrained) ? 1 : 0);
}

// Cache of expected hit damage per Strike object (shared by every run of a
// batch), keyed by the target's defences and the situational modifiers.
const hitDamageCache = new WeakMap();
const defenceIds = new Map();

// A small number per distinct set of resistances, weaknesses and immunities.
function defenceId(target) {
    // (T3–T4: resistances that change with its Hit Points or the damage it took aren't kept.)
    // (Semi-corporeal — Dirge of Remembrance —: weapons' ghost touch on it while it lasts, so not kept either.)
    const changing = Boolean(target.hpRules?.length || target.protean || target.cond?.semicorporeal);
    if (target.defenceId === undefined || changing) {
        const text = JSON.stringify([resistancesOf(target), target.weaknesses ?? [], target.immunities ?? [], Boolean(target.cond?.semicorporeal)]);
        if (!defenceIds.has(text)) defenceIds.set(text, defenceIds.size);
        if (changing) return defenceIds.get(text);
        target.defenceId = defenceIds.get(text);
    }
    return target.defenceId;
}

// Expected damage of one hit or critical hit after the defender's adjustments.
// bonus: a circumstance damage bonus (forceful); offGuardChance: for backstabber
// and Sneak Attack; packAllies: the attacker's allies within reach of the target (Pack Attack).
// What runes and traits an effect adds to a creature's Strikes (Ghostly Weapon's ghost touch) are worth to it over rounds, in rounds of
// its threat: its Strikes' damage on its foes with them over without, as a share, its Strikes' part of its threat (2026-10-21).
export function strikeAddBenefit(state, model, c, rounds) {
    const foes = (state.list ?? []).filter((other) => other.side !== c.side && isActive(other));
    const strikes = (c.strikes ?? []).filter((strike) => strikeUsable(c, strike));
    if (!foes.length || !strikes.length || !model.strikeAdds) return 0;
    // (Its added runes and traits alone: its bonuses are effectBenefit's own.)
    const armed = { ...c, effects: [...(c.effects ?? []), { model: { name: model.name, rounds: model.rounds, modifiers: [], strikeAdds: model.strikeAdds } }] };
    const total = (who) => foes.reduce((sum, foe) => sum + Math.max(0, ...strikes.map((strike) => expectedHitDamage(who, strike, foe, false))), 0);
    const own = total(c);
    return own > 0 ? Math.max(0, total(armed) - own) / own * (state.strikeShare?.get(c.id) ?? 1) * rounds : 0;
}

// What a fly Speed an effect gives (Fly's) is worth to a creature that doesn't fly, over rounds, in rounds of its threat: the foes aloft out
// of its reach it can now go up to — their share of its foes, half its threat (2026-10-21).
export function flightBenefit(state, c, rounds) {
    if (fliesNow(c)) return 0;
    const foes = (state.list ?? []).filter((other) => other.side !== c.side && isActive(other));
    if (!foes.length || !(c.strikes ?? []).some((strike) => strike.melee)) return 0;
    return foes.filter((foe) => aloft(foe)).length / foes.length * 0.5 * (state.strikeShare?.get(c.id) ?? 1) * rounds;
}

// What bringing a flier down is worth (Earthbind, 2026-10-22): over rounds, the damage its foes that don't fly can do it in melee now, over
// what their ranged Strikes did while it was aloft — two Strikes a round each, half of it for the moving in first. 0 for one not aloft.
export function groundDamage(state, target, rounds) {
    if (!aloft(target)) return 0;
    const ac = armorClass(target);
    let total = 0;
    for (const watcher of state.list) {
        if (watcher.side === target.side || !isActive(watcher) || fliesNow(watcher)) continue;
        const round = (melee) => Math.max(0, ...(watcher.strikes ?? []).filter((strike) => strikeUsable(watcher, strike) && Boolean(strike.melee) === melee).map((strike) => [0, 1].reduce((sum, attack) => {
            const dist = degreeDistribution(strike.bonus - multipleAttackPenalty(strike, attack), ac);
            return sum + dist[SUCCESS] * expectedHitDamage(watcher, strike, target, false) + dist[CRITICAL_SUCCESS] * expectedHitDamage(watcher, strike, target, true);
        }, 0)));
        total += Math.max(0, round(true) - round(false));
    }
    return 0.5 * total * rounds;
}

// What floating a creature up out of reach is worth (Levitate, 2026-10-22): over rounds, the Hit Points kept off it by the foes that don't
// fly — their melee rounds on it over their ranged ones, spread over its side, half of it (they turn on its allies instead).
export function liftKept(state, target, rounds) {
    if (fliesNow(target)) return 0;
    const ac = armorClass(target);
    const side = Math.max(1, state.list.filter((other) => other.side === target.side && isActive(other)).length);
    let total = 0;
    for (const foe of state.list) {
        if (foe.side === target.side || !isActive(foe) || fliesNow(foe)) continue;
        const round = (melee) => Math.max(0, ...(foe.strikes ?? []).filter((strike) => strikeUsable(foe, strike) && Boolean(strike.melee) === melee).map((strike) => [0, 1].reduce((sum, attack) => {
            const dist = degreeDistribution(strike.bonus - multipleAttackPenalty(strike, attack), ac);
            return sum + dist[SUCCESS] * expectedHitDamage(foe, strike, target, false) + dist[CRITICAL_SUCCESS] * expectedHitDamage(foe, strike, target, true);
        }, 0)));
        total += Math.max(0, round(true) - round(false));
    }
    return 0.5 * total / side * rounds;
}

// What floating up costs a creature's own offense, in rounds of its threat (Levitate): its melee Strikes no longer reach a foe on the
// ground — what they do over its best ranged Strike or spell, as a share of its threat.
export function liftOffenseLost(state, target, rounds) {
    const foe = state.list.find((other) => other.side !== target.side && isActive(other) && !fliesNow(other));
    if (!foe) return 0;
    const ac = armorClass(foe);
    const round = (melee) => Math.max(0, ...(target.strikes ?? []).filter((strike) => strikeUsable(target, strike) && Boolean(strike.melee) === melee).map((strike) => [0, 1].reduce((sum, attack) => {
        const dist = degreeDistribution(strike.bonus - multipleAttackPenalty(strike, attack), ac);
        return sum + dist[SUCCESS] * expectedHitDamage(target, strike, foe, false) + dist[CRITICAL_SUCCESS] * expectedHitDamage(target, strike, foe, true);
    }, 0)));
    const threat = Math.max(1, state.threat?.get(target.id) ?? round(true));
    const other = Math.max(round(false), state.spellThreat?.get(target.id) ?? 0);
    return Math.min(1, Math.max(0, round(true) - other) / threat) * rounds;
}

// What making an incorporeal creature semi-corporeal is worth (Dirge of Remembrance, 2026-10-22): over rounds, what its foes' weapons add
// against it with a ghost touch rune's benefit — two Strikes a round each. 0 for one whose resistance doesn't spare ghost touch.
export function semicorporealDamage(state, target, rounds) {
    if (target.cond?.semicorporeal) return 0;
    const touched = { ...target, cond: { ...target.cond, semicorporeal: true } };
    const ac = armorClass(target);
    let total = 0;
    for (const watcher of state.list) {
        if (watcher.side === target.side || !isActive(watcher)) continue;
        let best = 0;
        for (const strike of watcher.strikes ?? []) {
            if (!strikeUsable(watcher, strike)) continue;
            const gain = [0, 1].reduce((sum, attack) => {
                const dist = degreeDistribution(strike.bonus - multipleAttackPenalty(strike, attack), ac);
                return sum + dist[SUCCESS] * (expectedHitDamage(watcher, strike, touched, false) - expectedHitDamage(watcher, strike, target, false)) + dist[CRITICAL_SUCCESS] * (expectedHitDamage(watcher, strike, touched, true) - expectedHitDamage(watcher, strike, target, true));
            }, 0);
            best = Math.max(best, gain);
        }
        total += best;
    }
    return total * rounds;
}

export function expectedHitDamage(attacker, strike, target, critical, { bonus = 0, offGuardChance = 0, packAllies = 0 } = {}) {
    // Hazards and objects: immune to critical hits, and Hardness off each hit.
    if (critical && target.immunities?.includes("critical-hits")) critical = false;
    // (I2: the Strike's context — its traits, materials, group and runes — for the weaknesses and resistances they set off.)
    const context = strikeContext(attacker, strike, critical);
    let total = baseHitDamage(attacker, strike, target, critical, bonus, offGuardChance);
    if (attacker.strikeExtras?.length) total += expectedExtras(attacker, strike, target, critical, offGuardChance, packAllies);
    for (const part of featureParts(attacker, strike, target, { offGuard: offGuardChance })) {
        const amount = ((part.dice ?? 0) * ((part.die ?? 0) + 1) / 2 + (part.bonus ?? 0)) * (critical && !part.noCrit ? 2 : 1);
        total += part.chance * adjustInstance(target, part.type ?? strike.damage[0]?.type ?? "untyped", amount, !!part.precision, context);
    }
    // (B309, I2: a weakness once a hit — a holy or unholy Strike's on a creature weak to it, an axe's, a tradition's.)
    total += onceWeakness(target, context);
    // (Undermine Reality: a quasi-real creature's Strikes deal half damage.)
    if (attacker.cond?.quasiReal) total = Math.floor(total / 2);
    // (Vindicator's Judgment: the weakness to its caster's Strikes.)
    total += markOn(target, attacker)?.weakness ?? 0;
    return target.hardness ? Math.max(0, total - target.hardness) : total;
}

// Extra damage parts a PC's class features add to a Strike, each with the
// chance it applies: the off-guard dice PF2e gives the Strike (Sneak Attack),
// an active buff's (Rage), and the Precision hunter's edge on the first hit on the prey.
export function featureParts(attacker, strike, target, { offGuard = 0, firstPreyHit = true, firstWeaponStrike = true } = {}) {
    const parts = [];
    // (2026-10-22, Gravity Weapon: on its first weapon Strike each round, twice the weapon's damage dice — effects.js model.diceDamage.)
    if (firstWeaponStrike && !strike.unarmed) for (const effect of attacker.effects ?? []) if (effect.model?.diceDamage) parts.push({ dice: 0, die: 0, bonus: effect.model.diceDamage.perDie * (Number(strike.damage?.[0]?.dice) || 1), multiplier: 1, type: strike.damage?.[0]?.type, precision: false, persistent: false, chance: 1 });
    if (offGuard && strike.offGuardExtra?.length) for (const part of strike.offGuardExtra) parts.push({ ...part, chance: offGuard });
    for (const buff of attacker.activeBuffs ?? []) for (const part of buff.strikeDeltas?.[strike.name] ?? []) parts.push({ ...part, chance: 1 });
    // (B241: a part only against creatures with a trait, Imbue Righteousness's.)
    // (U16: a lent rune's, against undead and void-healing creatures only.)
    // (2026-10-16: an item's against an off-guard creature only — Martial Mayhem Mutagen's precision dice —, by the off-guard chance.)
    for (const effect of attacker.effects ?? []) for (const part of effect.model?.strikeDeltas?.[strike.name] ?? []) if ((!part.vsTrait || (target.traits ?? []).includes(part.vsTrait)) && (!part.vsUndead || isUndead(target)) && (!part.whenOffGuard || offGuard)) parts.push({ ...part, chance: part.whenOffGuard ? offGuard : 1 });
    // (B308: a mark's extra damage — Smite's +4, +8 against an unholy target.)
    if (attacker.huntPrey?.edge === "parts" && attacker.prey === target.id) for (const part of attacker.huntPrey.parts) parts.push({ dice: part.dice, die: part.die, bonus: part.upgrade && (target.traits ?? []).includes(part.upgrade.trait) ? Math.max(part.bonus, part.upgrade.value) : part.bonus, multiplier: 1, type: part.type ?? strike.damage?.[0]?.type, precision: false, persistent: false, chance: 1 });
    if (attacker.huntPrey?.edge === "precision" && attacker.prey === target.id && (firstPreyHit || attacker.huntPrey.every)) parts.push({ dice: attacker.huntPrey.precisionDice ?? 1, die: attacker.huntPrey.die ?? 8, bonus: 0, type: strike.damage[0]?.type, precision: true, chance: 1 });
    // Panache: Precise Strike's damage on agile or finesse melee Strikes; a finisher's dice instead.
    const precise = attacker.panacheStyle && strike.melee && (strike.agile || strike.finesse);
    // (2026-11-07, Lethal Finisher: "you forego your Precise Strike damage from the finisher" — its save's damage instead.)
    if (precise && strike.finisher) { if (strike.finisher !== "lethal") parts.push({ dice: attacker.panacheStyle.finisherDice, die: 6, bonus: 0, type: strike.damage[0]?.type, precision: true, chance: 1 }); }
    else if (precise && attacker.panache) parts.push({ dice: 0, die: 0, bonus: attacker.panacheStyle.precise, type: strike.damage[0]?.type, precision: true, chance: 1 });
    // (C31, Oath of the Slayer: spirit damage against its sworn kind, doubled after one set off its reaction, through its next turn.)
    if (attacker.oath && (target.traits ?? []).includes(attacker.oath.trait)) parts.push({ dice: 0, die: 0, bonus: attacker.oath.value * ((attacker.oathDoubled ?? -Infinity) >= (attacker.round ?? 0) ? 2 : 1), type: "spirit", precision: false, chance: 1 });
    // (C32, Fearsome Brute: double — triple, a master in Intimidation — the target's frightened value to the damage.)
    if (attacker.fearsomeBrute && target.cond?.frightened > 0) parts.push({ dice: 0, die: 0, bonus: attacker.fearsomeBrute * target.cond.frightened, type: strike.damage?.[0]?.type, precision: false, chance: 1 });
    // Exploit Vulnerability: the weakness it found or imposed, once per hit (not doubled).
    if (exploitCovers(attacker, target)) parts.push({ dice: 0, die: 0, bonus: attacker.exploited.value, type: "untyped", precision: false, noCrit: true, chance: 1 });
    // Gunslinger deeds (C18): One Shot, One Kill's precision dice on the first hit with a
    // firearm or crossbow; Energy Shot's 1 per weapon die, of the energy the target resists least.
    if (strike.firearm && attacker.firstShotReady) parts.push({ dice: attacker.firstShotReady, die: 6, bonus: 0, type: strike.damage[0]?.type, precision: true, chance: 1 });
    if (strike.firearm && attacker.energyShotsLeft > 0) parts.push({ dice: 0, die: 0, bonus: strike.damage[0]?.dice ?? 1, type: bestEnergy(target), precision: false, chance: 1 });
    return parts;
}

const ENERGIES = ["fire", "cold", "electricity", "acid"];
const bestEnergy = (target) => ENERGIES.reduce((best, type) => (adjustInstance(target, type, 4) > adjustInstance(target, best, 4) ? type : best), ENERGIES[0]);

// (2026-11-03, class feats: an extra kept to some Strikes — Brutal Critical's melee ones, an alchemist's additive on its bombs, Fatal
// Bullet's firearms, Disorienting Opening's Reactive Strikes.)
// (2026-11-05, Nature's Precision: an agile or finesse unarmed Strike's only — agileOrFinesse.)
const extraFits = (extra, strike, reaction = false) => (!extra.melee || strike.melee) && (!extra.agileOrFinesse || (strike.unarmed && (strike.agile || strike.finesse))) && (!extra.bomb || strike.splashKind === "bomb") && (!extra.firearm || strike.firearm) && (!extra.reaction || reaction) && (!extra.strikeName || String(strike.name ?? "").toLowerCase() === extra.strikeName);

// The extra dice of abilities such as Sneak Attack, on average (doubled on a critical hit).
function expectedExtras(attacker, strike, target, critical, offGuardChance, packAllies) {
    let total = 0;
    for (const extra of attacker.strikeExtras) {
        const chance = extra.when === "off-guard" ? offGuardChance : extraApplies(extra, target, { offGuard: false, packAllies, attacker, critical }) ? 1 : 0;
        // (2026-11-03: a condition it puts on — Brutal Beating's frightened — isn't damage; Brutal Critical's melee Strikes only, its weapon's
        // own die, not doubled.)
        if (!chance || extra.condition || extra.save || extra.offGuardToAttacker || extra.selfModel || extra.healAlly || !extraFits(extra, strike)) continue;
        const die = extra.weaponDie ? Number(strike.damage?.[0]?.die) || 6 : extra.die;
        // (2026-11-03, Fearsome Brute: a bonus for each point of the target's frightened.)
        // (Sticky Bomb: persistent damage of its bomb's splash.)
        if (extra.splashPersistent) {
            total += chance * adjustInstance(target, strike.damage[0]?.type ?? "untyped", strike.splashAmount ?? 0, false, strikeContext(attacker, strike, critical));
            continue;
        }
        const amount = (extra.dice * (die + 1) / 2 + (extra.bonus ?? 0) + (extra.perFrightened ?? 0) * (target.cond?.frightened ?? 0)) * (critical && !extra.noDouble && !extra.persistent ? 2 : 1);
        total += chance * adjustInstance(target, extra.type ?? strike.damage[0]?.type ?? "untyped", amount, extra.precision, strikeContext(attacker, strike, critical));
    }
    return total;
}

function baseHitDamage(attacker, strike, target, critical, bonus, offGuardChance) {
    const penalty = (strike.melee ? attacker.cond.enfeebled : 0) - bonus - effectBonus(attacker, "damage");
    // (Runes or traits its effects add — Ghostly Weapon's ghost touch —: the damage worked out afresh, not the Strike's own. So too a
    // persistent part on a creature already taking persistent damage: worth what it adds to that.)
    if ((attacker.effects ?? []).some((effect) => effect.model?.strikeAdds) || (target.persistent?.length && strike.damage?.some((part) => part.persistent))) return computeHitDamage(attacker, strike, target, critical, penalty, offGuardChance);
    let cache = hitDamageCache.get(strike);
    if (!cache) {
        cache = new Map();
        hitDamageCache.set(strike, cache);
    }
    const offGuard = strike.backstabber ? Math.round(offGuardChance * 100) : 0;
    const key = ((defenceId(target) * 2 + (critical ? 1 : 0)) * 2048 + (penalty + 1024)) * 101 + offGuard;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    const total = computeHitDamage(attacker, strike, target, critical, penalty, offGuardChance);
    cache.set(key, total);
    return total;
}

// The persistent damage of a type a creature already takes each round, as it would take it (0 without).
export function burningNow(target, type) {
    const entry = (target.persistent ?? []).find((each) => each.type === type);
    if (!entry) return 0;
    const each = Number.isFinite(entry.amount) ? entry.amount : ((entry.dice ?? 0) * ((entry.die ?? 0) + 1) / 2 + (entry.bonus ?? 0)) * (entry.multiplier ?? 1);
    return adjustInstance(target, type, Math.max(0, each));
}

function computeHitDamage(attacker, strike, target, critical, penalty, offGuardChance) {
    const context = strikeContext(attacker, strike, critical);
    let total = 0;
    for (const instance of expectedStrikeDamage(strike, { critical, penalty })) {
        let type = strike.concussive ? concussiveType(target, instance.type, instance.amount, instance.precision) : instance.type;
        // (T3: a type it can deal instead — versatile, Phantom Touch — the one this target minds most.)
        if (instance.weapon) type = bestStrikeType(attacker, strike, target, type, instance.amount, instance.precision);
        const amount = adjustPart(target, { ...instance, type }, context);
        // Persistent damage is counted for about two rounds — what it adds to persistent damage of its type the creature already takes
        // (PF2e: the higher of the two applies; 2026-10-21, before, each Acid Flask's was counted in full, and a creature threw three in a row).
        total += instance.persistent ? Math.max(0, amount - burningNow(target, type)) * 2 : amount;
    }
    if (strike.backstabber && offGuardChance > 0) total += offGuardChance * adjustInstance(target, strike.damage[0].type, critical ? 2 : 1, true);
    return total;
}

// An AC reaction for only melee or only ranged attacks ("An adjacent enemy targets the swarm with a Strike", "targeted by a
// physical ranged Strike"; B45).
// (B289, Meat Shield: only while it holds a creature — requires "grabbed".)
// (2026-11-07, Deflecting Jewel: its uses a fight — c.acReactionUses, combatant.js —, when it has them.)
const dodges = (reaction, strike, state = null, c = null) => (!(c && reaction === c.acReaction && (c.acReactionUses ?? Infinity) <= 0)) && (!reaction.against || (reaction.against === "melee") === Boolean(strike.melee))
    && (reaction.requires !== "grabbed" || Boolean(state?.list?.some((other) => other.grabbedBy === c?.id && (other.cond.grabbed || other.cond.restrained))));

// (2026-11-05, Foresee Danger, Sense the Strike: "the triggering attack roll targets your Perception (or a skill) DC instead of your AC" —
// used only when that DC is higher than the AC it faces, the gain as its AC bonus. A skill the PC has no number for: expert, +3.)
function insteadOfAC(c, ac) {
    const stat = c.acReaction.dcInstead;
    const modifier = stat === "perception" ? Number(c.perception) : Number(c.skills?.[stat] ?? (Number(c.level) || 1) + 4 + 3);
    return 10 + (Number.isFinite(modifier) ? modifier : 0) - ac;
}

// (M38: harm in a reaction — a Reactive Strike at a creature leaving — doesn't count as refusing its surrender.)
export function performStrike(state, attacker, target, strike, options = {}) {
    // (2026-11-11: a kineticist's Elemental Blast with its aura down is Channel Elements' own 1-action blast — the aura up again, so its
    // other impulses with it (spells.js canCast).)
    if (attacker.kineticAura && strike.impulse) attacker.usedThisTurn?.delete("aura-down");
    // (An attack ends Take Cover.)
    attacker.tookCover = false;
    // (2026-11-06, Blade of Law's "has attempted a hostile action against you since your previous turn": who Struck it since its turn ended.)
    if (attacker.side !== target.side) (target.hostileFrom ??= new Set()).add(attacker.id);
    // (2026-11-06, Skeletal Lancers: a foe's Strike beside a lancer.)
    if (state.list.some((other) => other.thrallAura?.on === "strike")) thrallAuraStrike(state, attacker);
    // (2026-11-24, a close-range power stand's Point-Blank Fury: "Stand Strikes deal 1 extra damage die against creatures adjacent to
    // you" — its user in the target's Melee.)
    if (strike?.partnerDie && attacker.sharesHpWith) {
        const user = state.byId.get(attacker.sharesHpWith);
        // (A long-range stand's Distant Precision, "far": a creature not adjacent to its user.)
        if (user && isActive(user) && (strike.partnerDie === "far" ? !sameMelee(user, target) : sameMelee(user, target))) strike = { ...strike, damage: strike.damage.map((part, index) => (index === 0 ? { ...part, dice: (part.dice ?? 0) + (strike.partnerDice ?? 1) } : part)) };
    }
    if (!options.reaction) {
        const result = strikeOnce(state, attacker, target, strike, options);
        infiniteRotation(state, attacker, target, strike, result);
        // (Invisibility: it ends once the attack is done. Weapon Surge, Judgment's success: used up by the Strike.)
        ownHostility(state, attacker);
        spendNextStrike(attacker, strike);
        spendMark(target, attacker);
        return result;
    }
    const before = state.inReaction;
    state.inReaction = true;
    try {
        const result = strikeOnce(state, attacker, target, strike, options);
        infiniteRotation(state, attacker, target, strike, result);
        return result;
    } finally {
        state.inReaction = before;
        ownHostility(state, attacker);
        spendNextStrike(attacker, strike);
        spendMark(target, attacker);
    }
}

// (2026-11-24, a Heaven stand's Infinite Rotation: a Mythic Point when it hits — the Strike's damage dice again at the start of each of the
// target's turns until it dies; one rotation a creature, at a creature with a third or more of its HP, a point kept for Eternal Will.)
function infiniteRotation(state, attacker, target, strike, result) {
    if (!attacker.infiniteRotation || !result || result.degree < SUCCESS || !isActive(target) || target.side === attacker.side) return;
    if ((target.persistent ?? []).some((entry) => entry.rotation) || target.hp.value * 3 < target.hp.max) return;
    if ((attacker.mythicPoints ?? 0) <= (attacker.heavenReserve ?? 0)) return;
    const part = strike.damage?.[0];
    if (!part?.dice) return;
    attacker.mythicPoints--;
    (target.persistent ??= []).push({ type: part.type, dice: part.dice, die: part.die, bonus: 0, rotation: true });
    log(state, `  ${attacker.name} uses Infinite Rotation on ${target.name} (${part.dice}d${part.die} ${part.type} each turn)`);
}

function strikeOnce(state, attacker, target, strike, { reaction = false, trigger = null, fortune = false, finishing = false } = {}) {
    // (2026-10-23, finishing: at a downed creature, on purpose — finishRegenerating.)
    const there = () => isActive(target) || (finishing && target.status === DOWN);
    if (!strikeUsable(attacker, strike)) return null;
    // (Sanctuary: a save first; stopped, the action is wasted.)
    if (wardBlocks(state, attacker, target)) return null;
    if (bewilderFails(state, attacker)) return null;
    // (2026-10-22, Prismatic Shield: a ranged physical Strike stopped by its shards — not a thrown rock or a siege weapon's —; a melee one
    // meets a shard first.)
    const prism = attacker.side !== target.side ? defenceOf(target, "prismatic") : null;
    if (prism && !strike.melee && ["bludgeoning", "piercing", "slashing"].includes(strike.damage?.[0]?.type) && !/\b(?:rock|boulder|ballista|catapult|cannon)\b/i.test(String(strike.name ?? ""))) {
        log(state, `  ${target.name}'s ${prism.spell} stops ${attacker.name}'s ${strike.name}`);
        return null;
    }
    if (prism && strike.melee) {
        prismaticSpray(state, attacker, prism);
        if (!isActive(attacker) || !canAct(attacker)) return null;
    }
    // (U2: a bomb is used up as it's thrown, hit or miss.)
    spendAmmo(attacker, strike);
    // (An attack, hit or miss, is hostility: it ends Calm, and a charm the attacker put on the target.)
    hostility(state, target, attacker);
    // (B255, Generate Bomb: the die picks the row — its damage, the save and conditions a hit brings.)
    if (strike.randomDamage?.length) {
        const face = state.rng.die(strike.randomDie);
        const row = strike.randomDamage.find((entry) => entry.faces.includes(face)) ?? strike.randomDamage[0];
        log(state, `  ${attacker.name} rolls ${face}: ${row.name}`);
        strike = { ...strike, randomDamage: null, critDamage: null, damage: row.damage.length ? row.damage : [{ dice: 0, die: 4, bonus: 0, multiplier: 1, type: "untyped", persistent: false, precision: false }], ...(row.damage.length ? {} : { noDamage: true }), hitSpell: row.hitSpell ?? null, hitName: row.name, hitConditions: row.conditions ?? null };
    }
    // (B164, Mark for Death: deadly on its Strikes against its mark.)
    const mark = attacker.huntPrey;
    if (mark?.edge === "deadly" && attacker.prey === target?.id && !strike.deadly && (!mark.strike || String(strike.name ?? "").toLowerCase().startsWith(mark.strike))) strike = { ...strike, deadly: { dice: 1, die: mark.die } };
    // (B191, Hop-Dodge: a melee Strike at it sent at another of the attacker's side beside both, as it's made.)
    if (!reaction && strike.melee && target.redirectAttack?.when === "targeted" && isActive(target) && canReact(target, target.redirectAttack.name) && canAct(target)) {
        const other = state.list.find((c) => c !== attacker && c !== target && c.side === attacker.side && isActive(c) && sameMelee(c, target) && sameMelee(c, attacker));
        if (other) {
            spendReaction(target, target.redirectAttack.name);
            state.stats.reactions++;
            log(state, `  ${target.name} uses ${target.redirectAttack.name}: the Strike goes to ${other.name}`);
            return performStrike(state, attacker, other, strike, { reaction, trigger, fortune });
        }
    }
    // (2026-11-05, Defend Mount: a Strike at a mount its rider answers — the rider's AC, the rider taking it.)
    const rider = target.riderId ? state.byId?.get(target.riderId) : null;
    if (rider?.defendMount && rider.mountId === target.id && isActive(rider) && canAct(rider) && canReact(rider, "Defend Mount")) {
        spendReaction(rider, "Defend Mount");
        state.stats.reactions++;
        log(state, `  ${rider.name} uses Defend Mount: the Strike goes to ${rider.name}`);
        return performStrike(state, attacker, rider, strike, { reaction, trigger, fortune });
    }
    // (2026-11-07, Belay That!: the Strike after an ally's critically failed one at that one's multiple attack penalty — counted as normal.)
    const belayed = !reaction && attacker.belayed === state.round && attacker.attacksThisTurn > 0;
    if (belayed) attacker.belayed = null;
    const attacksMade = reaction ? 0 : attacker.attacksThisTurn - (belayed ? 1 : 0);
    if (!reaction) attacker.attacksThisTurn++;
    // (Gravity Weapon: its first weapon Strike this round — hit or miss.)
    attacker.firstWeaponStrike = !strike.unarmed && attacker.weaponStrikeRound !== state.round;
    if (!strike.unarmed) attacker.weaponStrikeRound = state.round;
    if (!reaction && !strike.melee && attacker.meleeId !== null) {
        provoke(state, attacker, "ranged");
        if (!canAct(attacker)) return null;
        if (!there()) return null;
    }
    // Superconductor (B84): a creature targeted by an attack Strikes back at the attacker, at any range, before the attack.
    if (!reaction && target.side !== attacker.side && isActive(target)) {
        const answer = (target.reactionStrikes ?? []).find((entry) => entry.triggers.includes("targeted"));
        if (answer && canReact(target, answer.name) && canAct(target) && !target.cond.fleeing) {
            const back = reactionStrikeAt(state, target, attacker, answer, "targeted");
            if (!isActive(attacker) || !canAct(attacker) || !isActive(target)) return null;
            // (B122, Shoot First: a critical hit disrupts the Strike.)
            if (answer.disrupts && back?.degree >= (answer.disrupts === "critical" ? CRITICAL_SUCCESS : SUCCESS)) {
                log(state, `  ${attacker.name}'s Strike is disrupted`);
                return null;
            }
        }
    }
    let flanked = false;
    // (B302: not All-Around Vision; not Deny Advantage against a flanker of its level or lower.)
    if (strike.melee && flankableBy(target, attacker) && !(attacker.noFlankRound >= state.round)) {
        const flankers = flankersAgainst(state, target, attacker);
        // (On the grid: flanked where an ally across from it can act — grid-fight.js.)
        const geometric = gridFlanked(state, attacker, target, canAct);
        // (T1, Gang Up: within reach of it and an ally is enough.)
        if (geometric !== null) flanked = geometric || Boolean(attacker.flanking?.gangUp && flankers >= 2);
        else {
            const chance = attacker.flanking?.gangUp && flankers >= 2 ? 1 : flankChance(state, flankers);
            if (chance > 0) flanked = state.rng.chance(chance);
        }
    }
    // (2026-11-06, Back to Back: an ally beside a creature with it, or it beside an ally, isn't off-guard from flanking unless that creature
    // (or the ally) is flanked too — taken as two or more foes beside it.)
    if (flanked) {
        const besideEach = (a, b) => (state.grid && a.square && b.square ? Math.max(Math.abs(a.square[0] - b.square[0]), Math.abs(a.square[1] - b.square[1])) <= 1 : sameMelee(a, b));
        const flankedToo = (who) => engagedEnemies(state, who).length >= 2;
        const guards = state.list.filter((other) => other.side === target.side && isActive(other) && (other === target || besideEach(other, target)));
        if (target.backToBack && guards.some((ally) => ally !== target && !flankedToo(ally))) flanked = false;
        else if (guards.some((ally) => ally !== target && ally.backToBack && !flankedToo(ally))) flanked = false;
    }
    // (2026-11-05, Side by Side: a PC and its animal companion both beside the same foe flank it, wherever they stand — tandemWith.)
    if (!flanked && strike.melee && attacker.tandemWith && flankableBy(target, attacker)) {
        const partner = state.byId.get(attacker.tandemWith);
        const beside = (who) => (state.grid && who.square && target.square ? gridReaches(who, target) : sameMelee(who, target));
        if (partner && isActive(partner) && canAct(partner) && beside(attacker) && beside(partner)) flanked = true;
    }
    // (B302: off-guard to it by its own passive — Surprise Attack's first round, Dread Striker's frightened target.)
    const surprised = offGuardFrom(state, attacker, target, { melee: strike.melee });
    // Blinded or dazzled: a flat check to find the target first; a concealed or hidden target too (B41). (L1: the light and the weather.)
    // (Truesight: an invisible creature it sees through isn't hidden to it.)
    // (S59, Sure Strike's attack: no flat check for the target being concealed or hidden.)
    const finds = !reaction && attacker.fortuneFinds && (attacker.effects ?? []).some((effect) => effect.model?.fortune?.on === "attack");
    // (Outlined — Faerie Fire —: not concealed by the light either, short of its darkness.)
    const lightDC = sightDC(state, attacker, target);
    // (Brand the Impenitent: its caster ignores the creature's concealment.)
    const brandSees = Boolean(markOn(target, attacker)?.seesConcealed);
    // (2026-11-04: a Strike that ignores the target's concealment — Targeting Shot's.)
    const seen = (dc) => ((brandSees || strike.unerring) && dc <= 5 ? 0 : dc);
    // (2026-11-08, Spirits' Interference: a ranged attack at it — a DC 5 flat check, while its effect lasts.)
    const spirits = !strike.melee && (target.effects ?? []).some((effect) => effect.model?.rangedFlat) ? 5 : 0;
    const findDC = Math.max(spirits, blindFought(attacker, Math.max(attacker.cond.blinded ? 11 : attacker.cond.dazzled ? 5 : 0, finds ? 0 : seen(hiddenDC(state, attacker, target)), target.cond?.outlined && lightDC < 11 ? 0 : seen(lightDC))));
    if (findDC && flatCheck(state.rng, findDC) < SUCCESS) {
        log(state, `  ${attacker.name} ${strike.name} → ${target.name}: fails the DC ${findDC} flat check`);
        // Counterattack (B94): a miss from beside it because it's concealed, a Strike back.
        const answer = !reaction && (target.cond?.concealed || target.cond?.hidden) && (target.reactionStrikes ?? []).find((entry) => entry.triggers.includes("concealed-miss"));
        if (answer && isActive(target) && canReact(target, answer.name) && canAct(target) && sameMelee(target, attacker)) reactionStrikeAt(state, target, attacker, answer, "concealed-miss");
        return { degree: FAILURE, damage: 0, trigger };
    }
    // Reactions happen outside the attacker's turn, so this turn's history doesn't apply.
    const history = reaction ? [] : (attacker.turnAttacks ?? []);
    const modifier = attackModifier(state, attacker, target, strike, attacksMade, { history });
    // (L1, L4: off-guard to an attacker it can't see — darkness without darkvision — or one that started its turn hidden, Hidden Movement.)
    // (2026-11-03, Dread Striker: a frightened creature is off-guard to its attacker — tools/lib/feat-power.mjs HAND.)
    // (Blind-Fight: not off-guard to a creature hidden from it.)
    const unseenAttacker = (!target.blindFight && (unseen(state, target, attacker) || hiddenMovementOffGuard(state, attacker, target))) || Boolean(attacker.dreadStriker && target.cond?.frightened > 0);
    // (H1: a party member aiming at a hydra's head it can sever in one hit.)
    const headAimed = !reaction && aimsAtHead(attacker, target, strike, { expectedHitDamage });
    // (2026-11-05: a PC's reaction as a foe is about to attack — Harbinger's Caw's misfortune, its Effect then used by the roll below;
    // attacked: the one it attacks, for "A creature targets you with an attack" — Lucky Escape, Wood Ward's cover, before its AC is read.)
    if (!reaction) foeRollTriggers(state, attacker, "foe-attack", { attacked: target });
    // (2026-11-07, Fake Out: a gunslinger ally's reaction — an attack roll to Aid against DC 15, +1 to this roll, +2 on a critical success.)
    if (!reaction && attacker.side === "party") {
        const faker = state.list.find((other) => other.fakeOut && other !== attacker && other.side === attacker.side && isActive(other) && canReact(other, "Fake Out") && (other.strikes ?? []).some((entry) => !entry.melee && strikeUsable(other, entry)));
        if (faker) {
            const gun = faker.strikes.find((entry) => !entry.melee && strikeUsable(faker, entry));
            spendReaction(faker, "Fake Out");
            const natural = state.rng.d20();
            const degree = degreeOf(natural + attackModifier(state, faker, target, gun, 0, { history: [] }), 15, natural);
            const bonus = degree === CRITICAL_SUCCESS ? 2 : degree === SUCCESS ? 1 : 0;
            log(state, `  ${faker.name} uses Fake Out${bonus ? `: +${bonus} to ${attacker.name}'s attack` : " (fails)"}`);
            if (bonus) target.offGuardTo = [...(target.offGuardTo ?? []), { attacker: attacker.id, attacks: "any", uses: 1, bonus }];
        }
    }
    // (2026-11-07, Bestial Protection: a smaller creature beside its companion attacks it — frightened 1.)
    if (!reaction && target.bestialProtection && attacker.side !== target.side) {
        const companion = state.list.find((other) => other.companionOf === target.id && isActive(other) && sameMelee(other, attacker));
        if (companion && sizeRank(attacker.size) < sizeRank(companion.size) && applyCondition(state, attacker, "frightened", 1, null, target)) log(state, `  ${attacker.name} is frightened 1 (Bestial Protection)`);
    }
    // (2026-11-05, Guiding Shot, Assisting Shot: a circumstance bonus to this attacker's roll — as a lower AC to it.)
    const aid = (target.offGuardTo ?? []).find((entry) => entry.attacker === attacker.id && entry.bonus && (entry.attacks !== "melee" || strike.melee) && entry.uses)?.bonus ?? 0;
    const ac = targetAC(state, attacker, target, strike, flanked || surprised || unseenAttacker) - aid;
    // Off-guard to this attack: for Sneak Attack and backstabber.
    const offGuard = flanked || surprised || unseenAttacker || isOffGuard(target) || offGuardTo(target, attacker, strike.melee);
    // A one-attack feint or diversion is used up by this attack.
    const scoped = (target.offGuardTo ?? []).find((entry) => entry.attacker === attacker.id && (entry.attacks !== "melee" || strike.melee) && entry.uses);
    // Spent by this attack; Set-Up Strike's off-guard is shared by the allies and spent by the first (its group).
    if (scoped && --scoped.uses <= 0) target.offGuardTo = target.offGuardTo.filter((entry) => entry !== scoped && (!scoped.group || entry.group !== scoped.group));
    // Hypnotic Tattoos, Venom Spit: its reaction to the Strike, before the roll (B47); one that stops the attacker stops it.
    // (A necromancer's thrall Strikes, not the necromancer: no reaction to the necromancer's attack — thralls.js.)
    if (!reaction && !strike.proxy) {
        reactToAttack(state, target, attacker, strike);
        if (!isActive(attacker) || !canAct(attacker)) return null;
        // Tail Lash, Avenging Bite (B70): a Strike back at a creature that Strikes in its reach, or that attacks its ally.
        const stopped = strikeProvokes(state, attacker, target, strike);
        if (stopped || !isActive(attacker) || !canAct(attacker) || !there()) return null;
    }
    // Defensive reactions as the attack comes: the attacker rolls twice (Challenge
    // Fate), or +AC (Nimble Dodge); kept for Attacks of Opportunity when it has them.
    let defence = 0;
    // (B228: a lower AC its own reaction cost it against this Strike.)
    if (!reaction && target.pendingAcPenalty) {
        defence -= target.pendingAcPenalty;
        target.pendingAcPenalty = 0;
    }
    let misfortune = false;
    let deflected = false;
    if (target.misfortuneReaction && !target.misfortuneReaction.spell && canReact(target, target.misfortuneReaction.name)) {
        misfortune = true;
        spendReaction(target, target.misfortuneReaction.name);
        log(state, `  ${target.name} uses ${target.misfortuneReaction.name}`);
    } else if (foresightReact(state, target, attacker)) misfortune = true;
    else if (!target.acReaction?.spellOnly && target.acReaction?.when === "targeted" && (!target.acReaction.dcInstead || insteadOfAC(target, ac) > 0) && canReact(target, target.acReaction.name) && (!target.reactions?.aoo || target.acReaction.deviant || target.acReaction.featForced) && dodges(target.acReaction, strike, state, target) && (!target.acReaction.deviant || deviantUsable(target)) && (!target.acReaction.mythic || (target.mythicPoints ?? 0) > 0)) {
        defence = target.acReaction.dcInstead ? insteadOfAC(target, ac) : target.acReaction.value;
        deflected = true;
        spendReaction(target, target.acReaction.name);
        if (Number.isFinite(target.acReactionUses)) target.acReactionUses--;
        // (2026-11-07, Arc of Destruction, Not This Time: a Mythic Point each.)
        if (target.acReaction.mythic) target.mythicPoints--;
        log(state, `  ${target.name} uses ${target.acReaction.name}`);
        // (2026-11-01, Defensive Growth, a deviant ability: its flat check and backlash — deviant.js.)
        if (target.acReaction.deviant) deviantUsed(state, target, target.acReaction, { affected: [attacker] });
    }
    // (S54, Sure Strike: its next attack roll twice, the better kept.)
    const own = reaction ? null : takeAttackFortune(attacker);
    if (own) attacker.fortuneFinds = false;
    if (own) log(state, `  ${attacker.name} rolls twice (${own === "higher" ? "the better" : "the worse"} kept)`);
    if (own === "higher") fortune = true;
    else if (own === "lower") misfortune = true;
    // (U11, Gorum's Tear: an attack talisman used now — twice, the better kept, ignoring circumstance penalties.)
    const talisman = !reaction && !fortune && !misfortune && attacker.fortuneItems?.length
        ? attackFortune(state, attacker, target, strike, { modifier, circumstance: circumstancePenalty(state, attacker, target, strike) + (attacker.rollPenalty ?? 0), ac: ac + defence, damage: [expectedHitDamage(attacker, strike, target, false), expectedHitDamage(attacker, strike, target, true)] })
        : null;
    if (talisman) fortune = true;
    // (2026-11-03, Perfect Finisher: its attack rolled twice, the better.)
    if (strike.fortune) fortune = true;
    // (A fortune Strike, B90: twice, the better; with misfortune too, neither.)
    const roll = () => (misfortune && !fortune ? Math.min(state.rng.d20(), state.rng.d20()) : fortune && !misfortune ? Math.max(state.rng.d20(), state.rng.d20()) : state.rng.d20());
    let natural = roll();
    // (Tail Lash's hit, B70: "the creature takes a –2 circumstance penalty to the triggering roll".)
    // (U11: Gorum's Tear ignores the circumstance penalties — the attack's, and this one.)
    let bonus = reaction ? 0 : -(attacker.rollPenalty ?? 0) + (talisman ? talisman.bonus : 0);
    if (!reaction) attacker.rollPenalty = 0;
    // Taunted: attacking someone other than the guardian costs −1, and leaves it off-guard.
    const taunter = attacker.tauntedBy ? state.byId.get(attacker.tauntedBy) : null;
    if (taunter && isActive(taunter) && taunter.id !== target.id && !reaction) {
        bonus -= 1;
        attacker.cond.offGuard = true;
        // (2026-11-06, Proud Nail's "off-guard because it didn't target you".)
        attacker.ignoredTaunt = taunter.id;
        (attacker.timers ??= []).push({ key: "offGuard", value: true, round: attacker.round === state.round ? state.round + 1 : state.round, turnOf: attacker.id, at: "start" });
    }
    // (2026-11-05, Goading Feint: –2 to its attack on the feinter, the next one or all until the end of the feinter's next turn.)
    if (attacker.goaded && attacker.goaded.by === target.id) {
        bonus -= 2;
        log(state, `  ${attacker.name} is goaded: –2 against ${target.name}`);
        if (attacker.goaded.uses) attacker.goaded = null;
    }
    // (Antagonize: an attack on the swashbuckler ends its frightened floor.)
    if (attacker.condFloors?.some((entry) => entry.antagonizedBy === target.id)) attacker.condFloors = attacker.condFloors.filter((entry) => entry.antagonizedBy !== target.id);
    // Devise a Stratagem: the d20 rolled in advance, and Intelligence, for the first Strike at that creature.
    const stratagem = attacker.stratagem;
    const strategic = !reaction && stratagem && !stratagem.used && stratagem.targetId === target.id && stratagem.round === state.round && (attacker.stratagemFeature?.strikeBonus?.[strike.name] !== undefined);
    if (strategic) {
        natural = stratagem.natural;
        bonus += attacker.stratagemFeature.strikeBonus[strike.name];
        stratagem.used = true;
        log(state, `  ${attacker.name} uses its stratagem (${natural})`);
    }
    let degree = degreeOf(natural + modifier + bonus, ac + defence, natural);
    // (Sacred Defender: a natural 20 against it doesn't improve the result. Keen: a natural 19 that hits is a critical hit.)
    if (natural === 20 && target.noNaturalTwenty) degree = degreeOf(natural + modifier + bonus, ac + defence, 10);
    if (keenCritical(strike, natural, degree)) degree = CRITICAL_SUCCESS;
    // (2026-11-05, Savage Critical, Piercing Critical: a 19 that hits is a critical hit — with its legendary weapons (all its Strikes for the
    // fighter; its ranged ones for the gunslinger's firearm or crossbow).)
    if (natural === 19 && degree === SUCCESS && attacker.savageCritical && (attacker.savageCritical !== "ranged" || !strike.melee)) degree = CRITICAL_SUCCESS;
    // (2026-11-03, Overwhelming Blow: "If this Strike hits, you get a critical hit.")
    if (strike.hitCrits && degree === SUCCESS) degree = CRITICAL_SUCCESS;
    // (U11: Gorum's Tear leaves its user off-guard to that creature until its next turn.)
    if (talisman) afterAttackFortune(state, attacker, target, talisman);
    // (2026-11-05, Correct the Story: a foe's critical hit rerolled, the new result kept — a PC's reaction and a Mythic Point.)
    if (degree === CRITICAL_SUCCESS && !reaction) {
        const teller = state.list.find((c) => c.correctTheStory && c.side !== attacker.side && isActive(c) && (c.mythicPoints ?? 0) > 0 && canReact(c, "Correct the Story"));
        if (teller) {
            spendReaction(teller, "Correct the Story");
            teller.mythicPoints--;
            state.stats.reactions++;
            natural = state.rng.d20();
            degree = degreeOf(natural + modifier + bonus, ac + defence, natural);
            if (keenCritical(strike, natural, degree)) degree = CRITICAL_SUCCESS;
            log(state, `  ${teller.name} uses Correct the Story: ${attacker.name} rerolls (${natural})`);
        }
    }
    // Hammer Block, Stygian Guardian (B94): an ally's +AC once the attack hits, when that turns it aside (its Strike back after, Reactive
    // Defense's).
    if (degree >= SUCCESS && !reaction) {
        for (const guard of state.list) {
            const entry = guard.allyAcReaction;
            // (2026-11-25: uses — a limited number a fight, Rewind's heartbeat.)
            if (!entry || (guard === target && !entry.self) || guard.side !== target.side || !isActive(guard) || !canReact(guard, entry.name) || !canAct(guard) || (entry.ranged && strike.melee) || (entry.shieldRaised && !(guard.shield?.raised && !guard.shield.broken)) || (Number.isFinite(entry.uses) && (guard.allyAcUsed ?? 0) >= entry.uses)) continue;
            if (guard !== target && (entry.within <= 10 ? !sameMelee(guard, target) : entry.within < 60 && target.band === "far" && guard.band !== "far")) continue;
            // (2026-11-05, Forewarn: the attack against its Perception DC instead of the ally's AC — the gain, when there is one.)
            const value = entry.dcInstead ? 10 + (Number(guard.perception) || 0) - (ac + defence) : entry.value;
            if (!(value > 0)) continue;
            const lower = degreeOf(natural + modifier + bonus, ac + defence + value, natural);
            if (lower >= degree) continue;
            degree = lower;
            defence += value;
            spendReaction(guard, entry.name);
            guard.allyAcUsed = (guard.allyAcUsed ?? 0) + 1;
            state.stats.reactions++;
            log(state, `  ${guard.name} uses ${entry.name}: ${target.name} +${value} AC`);
            if (entry.strike && sameMelee(guard, attacker) && isActive(attacker)) {
                const index = enemyStrikeIndex(guard, attacker, entry.strike);
                if (index >= 0) performStrike(state, guard, attacker, guard.strikes[index], { reaction: true, trigger: "ally-guarded" });
            }
            break;
        }
    }
    // Retract Body: +AC once the attack hits, when that turns it aside.
    // (2026-11-07, Prescient Parry: a Mythic Point each time.)
    if (degree >= SUCCESS && !target.acReaction?.spellOnly && target.acReaction?.when === "hit" && canReact(target, target.acReaction.name) && dodges(target.acReaction, strike, state, target) && (!target.acReaction.mythic || (target.mythicPoints ?? 0) > 0)) {
        const lower = degreeOf(natural + modifier, ac + target.acReaction.value, natural);
        if (lower < degree) {
            defence = target.acReaction.value;
            degree = lower;
            spendReaction(target, target.acReaction.name);
        if (Number.isFinite(target.acReactionUses)) target.acReactionUses--;
            if (target.acReaction.mythic) target.mythicPoints--;
            log(state, `  ${target.name} uses ${target.acReaction.name}`);
        }
    }
    // Shadow Evade and the like: when the attack hits, its reaction makes the attacker roll a flat check; a failure misses.
    const conceal = target.concealReaction;
    // (2026-11-01, Eerie Flicker, a deviant ability: not once its deviations are spent; its flat check and backlash after — deviant.js —,
    // concealed for a round after, and its terrify awakening's frightened 1 on an attacker that fails.)
    // (2026-11-07, Fading: once a fight — conceal.uses.)
    if (degree >= SUCCESS && conceal && (!conceal.ranged || !strike.melee) && canReact(target, conceal.name) && (!conceal.deviant || deviantUsable(target)) && !(conceal.concealAfter && target.cond.concealed) && (conceal.uses ?? Infinity) > 0) {
        spendReaction(target, conceal.name);
        if (Number.isFinite(conceal.uses)) conceal.uses--;
        const flat = state.rng.d20();
        log(state, `  ${target.name} uses ${conceal.name} (${attacker.name}'s flat ${flat} vs DC ${conceal.dc})`);
        if (flat < conceal.dc) {
            degree = FAILURE;
            if (conceal.terrify && isActive(attacker) && applyCondition(state, attacker, "frightened", 1, null, target)) log(state, `  ${attacker.name} is frightened 1`);
        }
        if (conceal.concealAfter && isActive(target) && applyCondition(state, target, "concealed", null, { mode: "fixed", value: conceal.concealAfter, unit: "rounds" }, target)) log(state, `  ${target.name} is concealed`);
        if (conceal.deviant) deviantUsed(state, target, conceal, { affected: [attacker] });
    }
    // (2026-11-04, Projectile Snatching: a ranged attack it deflects, thrown back at the attacker as part of the reaction.)
    if (deflected && degree < SUCCESS && target.acReaction?.snatch && !reaction && !strike.melee && isActive(target) && isActive(attacker)) {
        const own = Math.max(...(target.strikes ?? []).map((each) => Number(each.bonus) || 0));
        log(state, `  ${target.name} throws the projectile back`);
        performStrike(state, target, attacker, { ...strike, name: "Snatched projectile", melee: false, bonus: own, ammo: undefined, reload: 0 }, { reaction: true, trigger: "snatch" });
    }
    // (2026-11-05, Nimble Strike: with its Nimble Dodge, a melee Strike at the attacker, hit or miss, with no multiple attack penalty.)
    if (deflected && target.acReaction?.strikeBack && !reaction && isActive(target) && canAct(target) && isActive(attacker) && sameMelee(target, attacker)) {
        const melee = (target.strikes ?? []).filter((each) => each.melee && strikeUsable(target, each)).sort((x, y) => (Number(y.bonus) || 0) - (Number(x.bonus) || 0))[0];
        if (melee) {
            const attacks = target.attacksThisTurn;
            target.attacksThisTurn = 0;
            log(state, `  ${target.name} strikes back (${target.acReaction.strikeBack})`);
            performStrike(state, target, attacker, melee, { reaction: true, trigger: "strike-back" });
            target.attacksThisTurn = attacks;
        }
    }
    // Resilient Form and the like: a critical hit on it becomes a normal hit on a flat check.
    const downgrade = target.critDowngrade;
    // (2026-11-07, Abjure Harm: a Mythic Point each time, its reaction.)
    if (degree === CRITICAL_SUCCESS && downgrade && (Number.isFinite(downgrade.uses) ? downgrade.uses > 0 : canReact(target, downgrade.name)) && (!downgrade.mythic || (target.mythicPoints ?? 0) > 0)) {
        if (Number.isFinite(downgrade.uses)) downgrade.uses--;
        else spendReaction(target, downgrade.name);
        if (downgrade.mythic) target.mythicPoints--;
        // (No check, B59: Collapse, Twist Fate; Collapse leaves it immobilized and off-guard until it re-forms.)
        // (B86, Unbidden Thoughts: the attacker's choice, a normal hit or the critical hit and Frightened 2. It keeps the critical hit
        // unless a normal hit's damage is expected to finish the target anyway.)
        if (downgrade.dc == null && downgrade.or && expectedHitDamage(attacker, strike, target, false) < target.hp.value + (target.hp.temp ?? 0)) {
            log(state, `  ${target.name} uses ${downgrade.name}: ${attacker.name} keeps the critical hit and is ${downgrade.or.slug} ${downgrade.or.value}`);
            applyCondition(state, attacker, downgrade.or.slug, downgrade.or.value, null, target);
        } else if (downgrade.dc == null) {
            log(state, `  ${target.name} uses ${downgrade.name}: a normal hit`);
            degree = SUCCESS;
            if (downgrade.collapse) {
                target.cond.immobilized = true;
                target.cond.offGuard = true;
                target.collapsed = true;
            }
        } else {
            const flat = state.rng.d20();
            log(state, `  ${target.name} uses ${downgrade.name} (flat ${flat} vs DC ${downgrade.dc})`);
            if (flat >= downgrade.dc) degree = SUCCESS;
        }
    }
    // (2026-12-02, Mythic Defenses, WoI pg. 168: a critical hit on it rerolled, the new result kept.)
    if (degree === CRITICAL_SUCCESS && target.mythicDefenses) {
        natural = roll();
        degree = degreeOf(natural + modifier + bonus, ac + defence, natural);
        log(state, `  ${target.name}'s Mythic Defenses: the critical hit rerolled (${natural + modifier + bonus})`);
    }
    // (Hero points, 2026-10-15 "when it matters": a missed Strike that would have dropped its target, rerolled — with the first point too,
    // unless the PC is below a third of its Hit Points and keeps its last for Heroic Recovery. Before, only with two points or more.)
    if (degree <= FAILURE && canSpendHero(state, attacker)) {
        const wouldDrop = expectedHitDamage(attacker, strike, target, false) >= target.hp.value + target.hp.temp;
        if (wouldDrop) {
            spendHeroPoint(state, attacker, "its attack");
            natural = roll();
            degree = degreeOf(natural + modifier + bonus, ac + defence, natural);
        }
    }
    // (2026-10-22, Perfect Strike: a missed unarmed Strike rerolled, the new result kept — its reaction and focus.)
    const perfect = attacker.attackReroll;
    const perfectSpell = perfect ? attacker.spells?.[perfect.fromSpell] : null;
    if (degree <= FAILURE && perfect && (!perfect.unarmed || strike.unarmed) && perfectSpell && canReact(attacker, perfect.name) && poolReady(attacker, perfectSpell)) {
        spendReaction(attacker, perfect.name);
        spendPool(attacker, perfectSpell);
        state.stats.reactions++;
        natural = roll();
        degree = degreeOf(natural + modifier + bonus, ac + defence, natural);
        log(state, `  ${attacker.name} reacts with ${perfect.name}: ${natural + modifier + bonus} on the reroll`);
    }
    // Flash of Brutality (B118): once a day (again after its Ferocity, where it says so), its first hit a critical one.
    if (degree === SUCCESS && !reaction && attacker.critUpgrade && (attacker.critUpgradesUsed ?? 0) < attacker.critUpgrade.uses) {
        degree = CRITICAL_SUCCESS;
        attacker.critUpgradesUsed = (attacker.critUpgradesUsed ?? 0) + 1;
        log(state, `  ${attacker.name} uses ${attacker.critUpgrade.name}: the hit becomes a critical hit`);
    }
    // (Mirror Image on it: a hit may find an image instead — destroyed, and the attack does nothing; a critical hit on one is a hit on it;
    // a failure destroys one, with no effect, "even if the attack would normally have an effect on a failure".)
    const taken = imageTakes(state, attacker, target, degree, { applyDamage, applyCondition });
    const imageMiss = Boolean(taken?.image) && degree === FAILURE;
    if (taken?.image && degree >= SUCCESS) {
        log(state, `  ${attacker.name} ${strike.name} → ${target.name}: ${natural + modifier + bonus} vs AC ${ac + defence}, an image takes it`);
        if (!reaction) {
            attacker.turnAttacks ??= [];
            attacker.turnAttacks.push({ strike: strike.name, targetId: target.id, hit: false });
            attacker.lastStrike = { strike: strike.name, melee: !!strike.melee, targetId: target.id, degree: FAILURE, action: attacker.actionCount ?? 0, round: state.round };
        }
        for (const effect of (attacker.effects ?? []).filter((effect) => effect.model?.nextStrike && effect.model.strikeDeltas?.[strike.name])) removeEffect(attacker, effect);
        if (strike.firearm && attacker.energyShotsLeft > 0) attacker.energyShotsLeft--;
        return { degree: FAILURE, damage: 0, trigger, image: true };
    }
    if (taken) degree = taken.degree;
    if (!reaction) {
        attacker.turnAttacks ??= [];
        attacker.turnAttacks.push({ strike: strike.name, targetId: target.id, hit: degree >= SUCCESS, crit: degree === CRITICAL_SUCCESS });
        // Its last Strike, hit or miss, for a follow-up's ("last action was a greatclub Strike that missed", B68).
        attacker.lastStrike = { strike: strike.name, melee: !!strike.melee, targetId: target.id, degree, action: attacker.actionCount ?? 0, round: state.round };
    }
    const label = ["critically misses", "misses", "hits", "critically hits"][degree];
    // (B166, Trick Attack: an effect for its next Strike only — spent by this one, hit or miss, once its damage is counted.)
    const spent = (attacker.effects ?? []).filter((effect) => effect.model?.nextStrike && effect.model.strikeDeltas?.[strike.name]);
    if (degree < SUCCESS) for (const effect of spent) removeEffect(attacker, effect);
    if (degree < SUCCESS) {
        log(state, `  ${attacker.name} ${strike.name} → ${target.name}: ${natural + modifier + bonus} vs AC ${ac + defence}, ${label}`);
        if (target.disappointment && attacker.side !== target.side) (target.missedBy ??= new Set()).add(attacker.id);
        // (2026-11-08, Watch This!: an ally's miss — its next turn's first weapon Strike deals twice its damage dice more (reaction).)
        if (attacker.side !== target.side && !reaction) {
            const watcher = state.list.find((other) => other.watchThis && other !== attacker && other.side === attacker.side && isActive(other) && canReact(other, "Watch This!") && !(other.effects ?? []).some((effect) => effect.key === "watch-this"));
            if (watcher) {
                spendReaction(watcher, "Watch This!");
                const effect = applyEffect(state, watcher, { name: "Watch This!", rounds: Infinity, modifiers: [], diceDamage: { perDie: 2 }, tempHp: 0, fastHealing: 0, resistances: [], weaknesses: [], immunities: [], conditions: [], unsupported: [], situational: 0 }, watcher, { key: "watch-this" });
                (watcher.timers ??= []).push({ effect, round: state.round, turnOf: watcher.id, at: "end" });
                log(state, `  ${watcher.name} uses Watch This!`);
            }
        }
        // (2026-11-08, Knight's Retaliation: a foe critically fails a Strike against it — triggers.js "crit-missed".)
        if (degree === CRITICAL_FAILURE && target.featTriggers && attacker.side !== target.side && isActive(target) && isActive(attacker)) featTriggers(state, target, "crit-missed", { by: attacker, strike });
        if (degree === CRITICAL_FAILURE && !reaction && attacker.side !== target.side && attacker.attacksThisTurn > 1) {
            const advisor = state.list.find((other) => other.belayThat && other !== attacker && other.side === attacker.side && isActive(other) && canReact(other, "Belay That!") && (other.band !== "far" || attacker.band !== "far"));
            if (advisor) {
                spendReaction(advisor, "Belay That!");
                attacker.belayed = state.round;
                log(state, `  ${advisor.name} uses Belay That!`);
            }
        }
        // Energy Shot counts its first three Strikes, hit or miss.
        if (strike.firearm && attacker.energyShotsLeft > 0) attacker.energyShotsLeft--;
        // A bomb that misses (not critically) still splashes the target and those around it.
        // (2026-11-05, Certain Stratagem: a stratagem Strike that misses still deals half its strategic strike dice, of the weapon's type.)
        if (strategic && attacker.certainStratagem && !imageMiss && isActive(target)) {
            const half = Math.floor(rollCount(state, `${attacker.stratagemFeature.dice ?? 1}d6`) / 2);
            if (half > 0) {
                log(state, `  ${attacker.name} Certain Stratagem: ${half} ${strike.damage[0].type} to ${target.name}`);
                applyDamage(state, target, [{ type: strike.damage[0].type, amount: half, persistent: false, precision: true }], { source: attacker });
            }
        }
        if (degree === FAILURE && strike.splashKind === "bomb" && !imageMiss) splashAround(state, attacker, target, splashOf(strike, rollStrikeDamage(state.rng, strike, { critical: false }), strikeContext(attacker, strike), attacker.splashBonus ?? 0), { includeTarget: true });
        // (B171, Sidestep, Glide Aside: the attack sent at another of the attacker's side beside it, the attacker rerolling against that one at
        // the same multiple attack penalty.)
        // (B286, Bouncy: when "critical", only a critically failed Strike.)
        if (!reaction && target.redirectAttack && target.redirectAttack.when !== "targeted" && (target.redirectAttack.when !== "critical" || degree === CRITICAL_FAILURE) && isActive(attacker) && isActive(target) && canReact(target, target.redirectAttack.name) && canAct(target)) {
            const other = state.list.find((c) => c !== attacker && c !== target && c.side === attacker.side && isActive(c) && sameMelee(c, target));
            if (other) {
                spendReaction(target, target.redirectAttack.name);
                log(state, `  ${target.name} uses ${target.redirectAttack.name}: the attack goes to ${other.name}`);
                attacker.attacksThisTurn--;
                performStrike(state, attacker, other, strike);
                return { degree, damage: 0, trigger };
            }
        }
        // Opportune Riposte: a Strike back at a foe in reach that critically fails against it.
        // (2026-11-05: Parry and Riposte's failure too — its finisher and parry requirement taken as met; Inexhaustible Countermoves'
        // extra reaction for it in each foe's turn; Felicitous Riposte's roll twice, the better kept.)
        const countermove = target.inexhaustibleCountermoves && target.countermoveTurn !== `${state.round}:${attacker.id}`;
        if ((degree === CRITICAL_FAILURE || (degree === FAILURE && target.parryAndRiposte)) && !reaction && target.opportuneRiposte && (canReact(target, "Opportune Riposte") || (countermove && canAct(target))) && sameMelee(target, attacker)) {
            const riposte = bestMeleeStrike(target, attacker);
            if (riposte) {
                if (canReact(target, "Opportune Riposte")) spendReaction(target, "Opportune Riposte");
                else target.countermoveTurn = `${state.round}:${attacker.id}`;
                log(state, `  ${target.name} uses Opportune Riposte${degree === FAILURE ? " (Parry and Riposte)" : ""}${target.countermoveTurn === `${state.round}:${attacker.id}` ? " (Inexhaustible Countermoves)" : ""}`);
                performStrike(state, target, attacker, riposte, { reaction: true, ...(target.felicitousRiposte ? { fortune: true } : {}) });
            }
        }
        // Opportune Bite, Gnawing Retort (B84): a monster's Strike back at a creature in its reach that critically fails a Strike against it;
        // B90: one that fails or critically fails.
        if (!reaction && isActive(attacker) && isActive(target)) {
            // (2026-11-06, Talon Sweep: only a miss by a foe flanking it — another of the attacker's side beside it too.)
            const flanking = () => state.list.some((other) => other !== attacker && other.side === attacker.side && isActive(other) && !other.thrallOf && sameMelee(other, target));
            const answer = (target.reactionStrikes ?? []).find((entry) => ((entry.triggers.includes("critical-miss") && degree === CRITICAL_FAILURE) || entry.triggers.includes("missed")) && (!entry.flankedOnly || flanking()));
            if (answer && canReact(target, answer.name) && canAct(target) && !target.cond.fleeing && sameMelee(target, attacker)) reactionStrikeAt(state, target, attacker, answer, degree === CRITICAL_FAILURE ? "critical-miss" : "missed");
        }
        // (B116, Skitter: a miss on it, answered by moving off.)
        // (2026-11-07, Instant Return: a foe's ranged attack that misses it, shot back — a ranged Strike at the attacker, at any distance.)
        if (!reaction && !strike.melee && isActive(attacker) && isActive(target)) {
            const back = (target.reactionStrikes ?? []).find((entry) => entry.triggers.includes("ranged-missed"));
            if (back && canReact(target, back.name) && canAct(target)) reactionStrikeAt(state, target, attacker, { ...back, ranged: true }, "missed");
        }
        if (!reaction && isActive(attacker) && isActive(target)) withdrawAnswer(state, target, attacker, { melee: !!strike.melee });
        // (B246, Robe Tangle: a plan of its own on a miss.)
        if (!reaction && isActive(attacker) && isActive(target)) reactToMiss(state, target, attacker, strike, degree);
        if (degree === CRITICAL_FAILURE && !reaction && attacker.weaponPoisoned && strike.held) attacker.weaponPoisoned = false;
        // Jeer at Failure (B85): a critically failed Strike near a monster with it.
        if (degree === CRITICAL_FAILURE && !reaction) mishapAnswers(state, attacker, target);
        // (2026-11-05: a PC's reaction to a foe's critical miss, Ill Tide's misfortune on its next roll.)
        if (degree === CRITICAL_FAILURE && !reaction) foeRollTriggers(state, attacker, "foe-crit-fail");
        return { degree, damage: 0, trigger, ...(imageMiss ? { image: true } : {}) };
    }
    // (Poison Weapon, B72: the poison goes with this hit, below; a critical miss wastes it.)
    // A hazard's or an object's immunity to critical hits: a hit's damage.
    const critical = degree === CRITICAL_SUCCESS && !target.immunities?.includes("critical-hits");
    // (2026-11-07, Shared Stratagem: a stratagem Strike that hits leaves its target off-guard to one ally's next attack — the ally nearest it.)
    if (strategic && attacker.sharedStratagem && isActive(target)) {
        const ally = state.list.filter((other) => other !== attacker && other.side === attacker.side && isActive(other) && !other.thrallOf).sort((a, b) => distanceBetween(a, target) - distanceBetween(b, target))[0];
        if (ally) {
            target.offGuardTo = [...(target.offGuardTo ?? []), { attacker: ally.id, attacks: "all", uses: 1 }];
            log(state, `  ${target.name} is off-guard to ${ally.name}'s next attack (Shared Stratagem)`);
        }
    }
    // A hit on its own turn, for Strike, Breathe, Rend's "last action was a successful Strike" (C26).
    if (!reaction) attacker.lastHit = { strike: strike.name, targetId: target.id, action: attacker.actionCount ?? 0, round: state.round };
    const earlier = history.filter((entry) => entry.strike === strike.name).length;
    // (2026-10-15: an effect's conditional damage — unarmed Strikes' extra dice, melee ones', against a trait.)
    const damageOptions = hasConditional(attacker) ? strikeRollOptions(attacker, strike, target, strikeContext(attacker, strike)) : null;
    // (2026-11-05, Flamboyant Cruelty: a melee weapon Strike at a foe with two or more of clumsy, drained, enfeebled, frightened, sickened
    // and stupefied — a circumstance bonus to damage of how many it has.)
    const cruel = attacker.flamboyantCruelty && strike.melee && !strike.unarmed ? ["clumsy", "drained", "enfeebled", "frightened", "sickened", "stupefied"].filter((slug) => (target.cond?.[slug] ?? 0) > 0).length : 0;
    // (2026-11-27, Point-Blank Power — STAND_SHARED_FORCEFUL (default on): a stand pair's forceful counts every attack either made this
    // turn, the shared multiple attack penalty's count; off: the striker's own earlier Strikes with that weapon.)
    const forcefulEarlier = strike.forceful && attacker.mapBox && !reaction && globalThis.process?.env?.STAND_SHARED_FORCEFUL !== "0" ? attacksMade : earlier;
    const penalty = (strike.melee ? attacker.cond.enfeebled : 0) - forcefulBonus(strike, forcefulEarlier) - effectBonus(attacker, "damage", damageOptions) - (cruel >= 2 ? cruel : 0);
    if (cruel >= 2) log(state, `  Flamboyant Cruelty: +${cruel} damage`);
    const instances = rollStrikeDamage(state.rng, strike, { critical, penalty });
    // (2026-11-07, Lingering Bomb: a bomb with persistent damage deals none on its direct hit — splash and its persistent damage still —, and
    // leaves a flame in the target's space: that much again as the creature starts its turn there (taken as while it stays engaged), a minute.)
    if (attacker.lingeringBomb && strike.splashKind === "bomb" && instances.some((instance) => instance.persistent)) {
        const flame = instances.filter((instance) => instance.persistent).reduce((sum, instance) => sum + instance.amount, 0);
        for (const instance of instances) if (!instance.persistent) instance.amount = 0;
        target.lingeringFlame = { amount: flame, type: instances.find((instance) => instance.persistent).type, untilRound: state.round + 10, by: attacker.id };
        log(state, `  ${attacker.name}'s Lingering Bomb leaves a flame under ${target.name}`);
    }
    // (2026-11-06, Targeting Strike: its ally's hit at the target — the commander's Intelligence in precision damage, once, before its next turn.)
    // (2026-11-06, Ki Cutting Sight's mark: the monk's next damaging Strike on it, the spell's slashing dice more.)
    if (target.kiCutBy?.by === attacker.id) {
        let amount = 0;
        for (let die = 0; die < target.kiCutBy.dice; die++) amount += state.rng.die(10);
        instances.push({ type: "slashing", amount, precision: false, persistent: false });
        log(state, `  Ki Cutting Sight: +${amount} slashing`);
        target.kiCutBy = null;
    }
    if (target.targetedBy && target.targetedBy.by !== attacker.id && target.targetedBy.side === attacker.side && state.round <= target.targetedBy.round + 1) {
        instances.push({ type: strike.damage[0].type, amount: target.targetedBy.amount, precision: true, persistent: false });
        log(state, `  Targeting Strike: +${target.targetedBy.amount} precision`);
        target.targetedBy = null;
    }
    if (strike.backstabber && offGuard) {
        instances.push({ type: strike.damage[0].type, amount: critical ? 2 : 1, precision: true, persistent: false });
    }
    // Class features: Sneak Attack's off-guard dice, Rage, the Precision edge.
    const firstPreyHit = attacker.preyHitRound !== state.round;
    const parts = featureParts(attacker, strike, target, { offGuard: offGuard ? 1 : 0, firstPreyHit, firstWeaponStrike: attacker.firstWeaponStrike !== false });
    for (const effect of spent) removeEffect(attacker, effect);
    if (strike.firearm) {
        attacker.firstShotReady = 0;
        if (attacker.energyShotsLeft > 0) attacker.energyShotsLeft--;
    }
    if (strategic) parts.push({ dice: attacker.stratagemFeature.dice ?? 1, die: 6, bonus: 0, type: strike.damage[0].type, precision: true });
    // (2026-11-05, Ongoing Strategy: a Strike without its stratagem, with a weapon that could have used one, deals precision damage of its
    // strategic strike dice's number.)
    else if (attacker.ongoingStrategy && attacker.stratagemFeature?.strikeBonus?.[strike.name] !== undefined) parts.push({ dice: 0, die: 6, bonus: attacker.stratagemFeature.dice ?? 1, type: strike.damage[0].type, precision: true });
    for (const part of parts) {
        let amount = part.bonus ?? 0;
        for (let die = 0; die < (part.dice ?? 0); die++) amount += state.rng.die(part.die);
        instances.push({ type: part.type ?? strike.damage[0].type, amount: Math.max(0, critical && !part.noCrit ? amount * 2 : amount), precision: !!part.precision, persistent: !!part.persistent });
    }
    // (B309, twin: another attack with the pair this turn — a bonus of its damage dice.)
    if (strike.twin && (attacker.turnAttacks ?? []).filter((entry) => entry.strike === strike.name).length >= 2) instances.push({ type: strike.damage[0].type, amount: strike.damage[0].dice ?? 1, precision: false, persistent: false });
    if (attacker.huntPrey?.edge === "precision" && attacker.prey === target.id) attacker.preyHitRound = state.round;
    // Sneak Attack, Pack Attack and the like (monsters).
    if (attacker.strikeExtras?.length) {
        const packAllies = engagedEnemies(state, target).filter((other) => other !== attacker).length;
        // (2026-11-07, Astonishing Explosion: an extra once a fight — onceKey —, all its parts on the one Strike that first uses it.)
        const thisStrike = {};
        attacker.lateConditions = [];
        for (const extra of attacker.strikeExtras) {
            if (!extraApplies(extra, target, { offGuard, packAllies, attacker, critical })) continue;
            // (Brutal Critical: melee Strikes only, its weapon's own die, not doubled — an extra die like deadly's; its bleed persistent.)
            if (!extraFits(extra, strike, reaction)) continue;
            if (extra.onceKey) {
                const spent = (attacker.extrasSpent ??= new Map()).get(extra.onceKey);
                if (spent && spent !== thisStrike) continue;
                attacker.extrasSpent.set(extra.onceKey, thisStrike);
            }
            // (2026-11-07, Hematocritical: an effect on the attacker itself — selfModel —, its fortune on its next attack.)
            // (2026-11-07, Balm Bomb: its bomb's hit — the most hurt willing ally within 5 feet of the target drinks its healing elixir.)
            if (extra.healAlly) {
                const ally = state.list.filter((other) => other.side === attacker.side && other.status === ACTIVE && other.kind !== "object" && other.hp.value < other.hp.max && (other === attacker ? sameMelee(attacker, target) : sameMelee(other, target))).sort((a, b) => a.hp.value / a.hp.max - b.hp.value / b.hp.max)[0];
                if (ally) {
                    const healed = Math.min(ally.hp.max - ally.hp.value, rollCount(state, `${extra.healAlly.dice}d6`) + (extra.healAlly.bonus ?? 0));
                    ally.hp.value += healed;
                    log(state, `  ${ally.name} regains ${healed} HP (${extra.source})`);
                }
                continue;
            }
            if (extra.selfModel) {
                applyEffect(state, attacker, { modifiers: [], tempHp: 0, fastHealing: 0, resistances: [], weaknesses: [], immunities: [], conditions: [], unsupported: [], situational: 0, ...extra.selfModel }, attacker, { applyCondition, key: `self:${extra.source}` });
                log(state, `  ${attacker.name} gains ${extra.source}`);
                continue;
            }
            // (2026-11-03, Unbalancing Blow: the target off-guard to the attacker's attacks until the end of its next turn.)
            if (extra.offGuardToAttacker) {
                if (isActive(target)) {
                    const entry = { attacker: attacker.id, attacks: "all", uses: Infinity };
                    target.offGuardTo = [...(target.offGuardTo ?? []), entry];
                    (target.timers ??= []).push({ offGuardTo: entry, round: state.round + 1, turnOf: attacker.id, at: "end" });
                    log(state, `  ${target.name} is off-guard to ${attacker.name} (${extra.source ?? "a Strike's extra"})`);
                }
                continue;
            }
            // (2026-11-06, a save against its class DC after the hit — Sour Bomb's sickened, Hell's Armaments' slowed: outcomes [critical
            // failure, failure, success, critical success], each a list of [slug, value, rounds]; a speed penalty as ["speed", -10, rounds].)
            if (extra.save) {
                if (isActive(target)) {
                    const natural = state.rng.d20();
                    let degree = degreeOf(natural + saveModifier(target, extra.save.statistic), extra.save.dc ?? (Math.max(attacker.classDC ?? 0, attacker.spellDC ?? 0) || 10 + (attacker.level ?? 1) + 3), natural);
                    if (extra.save.incapacitation && (target.level ?? 0) > (attacker.level ?? 0)) degree = Math.min(CRITICAL_SUCCESS, degree + 1);
                    log(state, `  ${target.name} (${extra.source}) save: ${["critical failure", "failure", "success", "critical success"][degree]}`);
                    for (const [slug, value, rounds] of extra.save.outcomes[degree] ?? []) {
                        const duration = rounds ? { mode: "fixed", value: rounds, unit: "rounds", expiry: "turn-end", anchor: "source-turn" } : null;
                        if (slug === "speed") {
                            applyEffect(state, target, { name: extra.source, rounds: rounds ?? 1, modifiers: [{ on: "speed", type: "circumstance", value }], tempHp: 0, fastHealing: 0, resistances: [], weaknesses: [], immunities: [], conditions: [], unsupported: [], situational: 0 }, attacker, { applyCondition, key: `speed:${extra.source}` });
                            continue;
                        }
                        if (applyCondition(state, target, slug, value, duration, attacker)) log(state, `  ${target.name} is ${slug}${value ? ` ${value}` : ""} (${extra.source})`);
                    }
                }
                continue;
            }
            // (2026-11-03, Brutal Beating: a condition on the target.)
            if (extra.condition) {
                // (2026-11-04, Vicious Debilitations: the debilitation its feat adds, picked in place of Debilitating Strike's — one a Strike.)
                // (2026-11-05, Critical Debilitation: on a critical hit only — a Fortitude save against its class DC, slowed 1, slowed 2 or
                // paralyzed to the end of its next turn; incapacitation, a degree better for a foe above its level. Otherwise Debilitating Strike's own.)
                if (extra.source === "Debilitating Strike" && attacker.debilitation?.critSave && critical && isActive(target)) {
                    const natural = state.rng.d20();
                    let degree = degreeOf(natural + saveModifier(target, "fortitude"), attacker.classDC ?? 10 + (attacker.level ?? 1) + 3, natural);
                    if ((target.level ?? 0) > (attacker.level ?? 0)) degree = Math.min(CRITICAL_SUCCESS, degree + 1);
                    const until = { mode: "fixed", value: 1, unit: "rounds", expiry: "turn-end", anchor: "source-turn" };
                    const [slug, value] = [null, ["slowed", 2], ["slowed", 1], null][degree] ?? [];
                    const paralyzed = degree === CRITICAL_FAILURE;
                    if (paralyzed && applyCondition(state, target, "paralyzed", null, until, attacker)) log(state, `  ${target.name} is paralyzed (Critical Debilitation)`);
                    else if (slug && applyCondition(state, target, slug, value, until, attacker)) log(state, `  ${target.name} is ${slug} ${value} (Critical Debilitation)`);
                    continue;
                }
                const condition = extra.source === "Debilitating Strike" && attacker.debilitation && !attacker.debilitation.critSave ? { ...extra.condition, ...attacker.debilitation } : extra.condition;
                // (Tactical Debilitations: "The target can't use reactions", until the end of the rogue's next turn.)
                // (2026-11-05, Bloody Debilitation: 3d6 persistent bleed in place of a condition.)
                if (condition.bleed) {
                    if (isActive(target)) {
                        let amount = 0;
                        for (let die = 0; die < condition.bleed; die++) amount += state.rng.die(6);
                        addPersistent(target, { type: "bleed", dice: 0, die: 0, bonus: amount, amount }, attacker);
                        log(state, `  ${target.name} takes ${amount} persistent bleed (${extra.source})`);
                    }
                    continue;
                }
                if (condition.lockReactions) {
                    if (isActive(target)) {
                        target.reactionLocks = [...(target.reactionLocks ?? []).filter((held) => held.by !== attacker.id || held.spell !== extra.source), { by: attacker.id, spell: extra.source, untilRound: state.round + 1, ownTurn: false, sustained: false }];
                        log(state, `  ${target.name} can't use reactions (${extra.source})`);
                    }
                    continue;
                }
                // (2026-11-06, Enduring Debilitation: once a fight — its minute —, the debilitation for a minute instead.)
                const endures = extra.source === "Debilitating Strike" && attacker.enduringDebilitation && !attacker.enduredDebilitation && isActive(target);
                if (endures) attacker.enduredDebilitation = true;
                const lasting = endures ? { mode: "fixed", value: 10, unit: "rounds", expiry: "turn-end", anchor: "source-turn" } : condition.duration ?? null;
                // (2026-11-07, Astonishing Explosion: fascinated after the Strike's damage — the hit that fascinates isn't the hostility that ends it.)
                if (condition.slug === "fascinated") {
                    (attacker.lateConditions ??= []).push({ target, slug: condition.slug, value: condition.value ?? null, lasting, source: extra.source });
                    continue;
                }
                if (isActive(target) && applyCondition(state, target, condition.slug, condition.value ?? null, lasting, attacker)) log(state, `  ${target.name} is ${condition.slug}${condition.value ? ` ${condition.value}` : ""} (${extra.source ?? "a Strike's extra"}${endures ? ", Enduring Debilitation" : ""})`);
                continue;
            }
            if (extra.splashPersistent) {
                if (strike.splashAmount) addPersistent(target, { type: strike.damage[0].type, dice: 0, die: 0, bonus: strike.splashAmount, amount: strike.splashAmount }, attacker);
                continue;
            }
            const die = extra.weaponDie ? Number(strike.damage[0].die) || 6 : extra.die;
            let amount = (extra.bonus ?? 0) + (extra.perFrightened ?? 0) * (target.cond?.frightened ?? 0);
            for (let roll = 0; roll < extra.dice; roll++) amount += state.rng.die(die);
            if (extra.persistent) {
                // (2026-11-07, Artokus's Fire: its dice on the bomb's own persistent fire — "1d4+2 persistent fire" —, not a second burn the higher of which counts.)
                const own = extra.addToStrike ? instances.find((instance) => instance.persistent && instance.type === (extra.type ?? "bleed")) : null;
                if (own) {
                    own.amount += amount;
                    continue;
                }
                addPersistent(target, { type: extra.type ?? "bleed", dice: extra.dice, die, bonus: 0, amount: extra.dice * (die + 1) / 2 }, attacker);
                continue;
            }
            instances.push({ type: extra.type ?? strike.damage[0].type, amount: critical && !extra.noDouble ? amount * 2 : amount, precision: !!extra.precision, persistent: false });
        }
    }
    // (B153, Draining Touch: a Strike that deals no damage on a hit.)
    if (strike.noDamage) instances.length = 0;
    if (strike.concussive) for (const instance of instances) instance.type = concussiveType(target, instance.type, instance.amount, instance.precision);
    for (const instance of instances) if (instance.weapon) instance.type = bestStrikeType(attacker, strike, target, instance.type, instance.amount, instance.precision);
    // (T5: an elemental dragon's jaws countered — without their energy — or fed, a die more.)
    if (/\bjaws\b/i.test(strike.name ?? "")) {
        for (const effect of attacker.effects ?? []) {
            if (effect.model.jawsLose) for (let index = instances.length - 1; index >= 0; index--) if (instances[index].type === effect.model.jawsLose) instances.splice(index, 1);
            const part = effect.model.jawsDie ? strike.damage.find((entry) => entry.type === effect.model.jawsDie && entry.die) : null;
            if (part) instances.push({ type: part.type, amount: state.rng.die(part.die) * (critical ? 2 : 1), persistent: false, precision: false });
        }
    }
    // (B309, I2: the Strike's context on its damage — a holy Strike on a fiend weak to holy, a silver one on a werewolf.)
    const context = strikeContext(attacker, strike, critical);
    for (const instance of instances) instance.context = context;
    // Wished Away, Withhold Death (B60): its reaction to the critical hit, resistance to all damage against this attack.
    const before = target.resistances;
    // (2026-11-07, Hardening Necrosis: its uses — once a fight — and slowed 1 for a round after.)
    // (2026-11-07, Cringe: each attacker once — then immune for a day.)
    if (critical && target.critResistance && (target.critResistance.uses ?? Infinity) > 0 && canReact(target, target.critResistance.name) && !(target.critResistance.perAttacker && target.critResistanceGiven?.has(attacker.id))) {
        spendReaction(target, target.critResistance.name);
        if (Number.isFinite(target.critResistance.uses)) target.critResistance.uses--;
        if (target.critResistance.perAttacker) (target.critResistanceGiven ??= new Set()).add(attacker.id);
        if (target.critResistance.slowedAfter && applyCondition(state, target, "slowed", target.critResistance.slowedAfter, { mode: "fixed", value: 1, unit: "rounds" }, target)) log(state, `  ${target.name} is slowed ${target.critResistance.slowedAfter}`);
        target.resistances = [...(before ?? []), { type: "all-damage", value: target.critResistance.value, exceptions: [] }];
        log(state, `  ${target.name} uses ${target.critResistance.name}: resistance ${target.critResistance.value} against the attack`);
    }
    // (2026-11-07, Terrifying Mien: resistance to a frightened creature's Strikes' bludgeoning, piercing and slashing, four times its
    // frightened value; the frightened that doesn't drop after isn't played.)
    if (target.frightenedResist && (attacker.cond.frightened ?? 0) > 0) {
        const value = target.frightenedResist.per * attacker.cond.frightened;
        target.resistances = [...(target.resistances ?? []), ...["bludgeoning", "piercing", "slashing"].map((type) => ({ type, value, exceptions: [] }))];
        log(state, `  ${target.name}'s ${target.frightenedResist.name}: resistance ${value} against the frightened ${attacker.name}`);
    }
    // Logged before the damage so consequences (Shield Block, going down) follow it.
    const line = state.log ? state.log.push("") - 1 : -1;
    // (H1: a hit aimed at one of a hydra's heads — on the head, not its body.)
    const dealt = headAimed ? strikeHead(state, attacker, target, instances, { adjustDamage, killCreature: kill }) : applyDamage(state, target, instances, {
        source: attacker,
        critical,
        nonlethal: strike.nonlethal || nonlethalAgainst(state, attacker, target),
        physical: true
    });
    target.resistances = before;
    if (line >= 0) state.log[line] = `  ${attacker.name} ${strike.name} → ${target.name}: ${natural + modifier + bonus} vs AC ${ac + defence}, ${label} for ${dealt} (${target.name} ${Math.max(0, target.hp.value)}/${target.hp.max})`;
    // (2026-10-22, the battlefields: hit on uneven ground or a narrow surface, a Reflex save at its Balance DC or fall.)
    if (target.footing && isActive(target)) footingShaken(state, target);
    // (T1, T6: a critical hit's rider — Brutal Beating's — and its weapon group's critical specialization.)
    if (critical && attacker.critRider) critRiderAnswer(state, attacker, target, { applyCondition, applyMove });
    if (critical) critSpecEffect(state, attacker, target, strike, natural + modifier + bonus, { applyCondition, applyMove, applyDamage, rollDie: (size) => state.rng.die(size) });
    // (Its weapon's runes on a critical hit: frost's slowed, brilliant's blinded, fearsome's frightened …)
    if (critical) runeCritEffects(state, attacker, target, strike, { applyCondition, applyMove, applyDamage });
    // (C32, Battle Cry: legendary in Intimidation, its reaction to Demoralize the creature it critically hit.)
    if (critical && !reaction && attacker.battleCry?.reaction && isActive(target)) demoralize(state, attacker, target, { castPlan, reaction: true });
    // (T4: attached to a larger creature it hits.)
    if (attacker.attach && isActive(attacker)) attachAfterHit(state, attacker, target, sizeRank);
    // A bomb's or a scatter weapon's splash on the creatures around the target, allies too.
    if (strike.splashKind) splashAround(state, attacker, target, splashOf(strike, instances, strikeContext(attacker, strike), attacker.splashBonus ?? 0), { includeTarget: false });
    // (2026-11-07, Ambersoul: a melee Strike's slashing or piercing damage on it — the attacker -1 circumstance to attacks for the rest of its turn
    // (played until the holder's next turn).)
    if (target.ambersoul && dealt > 0 && strike.melee && isActive(attacker) && instances.some((instance) => ["slashing", "piercing"].includes(instance.type) && instance.amount > 0)) {
        applyEffect(state, attacker, { name: "Ambersoul", rounds: 1, modifiers: [{ on: "attack", type: "circumstance", value: -1 }], tempHp: 0, fastHealing: 0, resistances: [], weaknesses: [], immunities: [], conditions: [], unsupported: [], situational: 0 }, target, { applyCondition, key: "ambersoul" });
        log(state, `  ${attacker.name}'s weapon is coated in sap: -1 to attacks (Ambersoul)`);
    }
    // (2026-11-07, Patronize the Arts: an ally's critical hit — temporary Hit Points of half the patron's level plus its Charisma, once each ally.)
    if (critical && attacker.side !== target.side) {
        for (const patron of state.list) {
            if (!patron.patronize || patron === attacker || patron.side !== attacker.side || !isActive(patron) || (patron.patronized ??= new Set()).has(attacker.id) || !canReact(patron, "Patronize the Arts")) continue;
            spendReaction(patron, "Patronize the Arts");
            patron.patronized.add(attacker.id);
            attacker.hp.temp = Math.max(attacker.hp.temp ?? 0, patron.patronize);
            log(state, `  ${patron.name} uses Patronize the Arts: ${attacker.name} gains ${patron.patronize} temporary Hit Points`);
            break;
        }
    }
    // (2026-11-07: a Strike's fascination — Astonishing Explosion's — after its damage and splash.)
    if (attacker.lateConditions?.length) {
        for (const late of attacker.lateConditions.splice(0)) if (isActive(late.target) && applyCondition(state, late.target, late.slug, late.value, late.lasting, attacker)) log(state, `  ${late.target.name} is ${late.slug}${late.value ? ` ${late.value}` : ""} (${late.source ?? "a Strike's extra"})`);
    }
    // (B255: a table row's conditions and save on the creature hit.)
    for (const { slug, value, duration } of strike.hitConditions ?? []) if (isActive(target) && applyCondition(state, target, slug, value ?? null, duration ?? null, attacker)) log(state, `  ${target.name} is ${slug}${Number.isFinite(value) ? ` ${value}` : ""}`);
    if (strike.hitSpell && isActive(target)) castPlan(state, attacker, { name: strike.hitName ?? strike.name, plan: strike.hitSpell, castRank: 1, pool: null, kind: "ability" }, [target.id]);
    // Draconic Momentum: a critical hit recharges the breath weapon.
    if (critical && attacker.momentum && !attacker.suppressMomentum) rechargeOnCritical(state, attacker);
    // Grab, Knockdown and Push follow a hit (free ones at once, the others as the next action).
    if (!reaction && isActive(target)) state.onStrikeHit?.(attacker, target, strike, degree);
    // Blood Frenzy, Hungry Rage (B65): bleed damage it deals to a living creature, its named Strike's damage on one.
    if (dealt > 0 && isActive(attacker) && !["undead", "construct"].some((trait) => (target.traits ?? []).includes(trait))) {
        const bleeds = instances.some((instance) => instance.type === "bleed" && instance.amount > 0);
        const name = String(strike.name ?? "").toLowerCase();
        triggeredSelfEffect(state, attacker, (trigger) => (trigger.kind === "deals-bleed" && bleeds) || (trigger.kind === "own-hit" && (name === trigger.strike || name.startsWith(trigger.strike))));
    }
    // (2026-11-05, Remorseless Lash: a melee weapon hit on a frightened foe — its frightened stays at 1 or more until the attacker's next turn.)
    if (attacker.remorselessLash && degree >= SUCCESS && strike.melee && !strike.unarmed && (target.cond.frightened ?? 0) > 0 && isActive(target)) {
        target.condFloors = [...(target.condFloors ?? []).filter((held) => !(held.by === attacker.id && held.spell === "Remorseless Lash")), { slug: "frightened", value: 1, by: attacker.id, spell: "Remorseless Lash", lifetime: null, untilRound: state.round + 1, sustained: false }];
    }
    // (2026-11-05, Cornered Fury: a larger foe's critical hit that hurts it leaves that foe off-guard to it for a round.)
    if (target.corneredFury && degree === CRITICAL_SUCCESS && dealt > 0 && isActive(target) && isActive(attacker) && sizeRank(attacker.size) > (typeof target.corneredFury === "string" ? sizeRank(target.corneredFury) : sizeRank(target.size))) {
        applyCondition(state, attacker, "off-guard", null, { mode: "fixed", value: 1, unit: "rounds", expiry: "turn-start", anchor: "source-turn" }, target, { attacker: target.id, attacks: "any", uses: null });
        log(state, `  ${attacker.name} is off-guard to ${target.name} (Cornered Fury)`);
    }
    // (2026-11-05, Giant Slayer: its second critical hit this turn on a giant — a Fortitude save against its class DC or it dies.)
    if (attacker.giantSlayer && degree === CRITICAL_SUCCESS && (target.traits ?? []).includes("giant") && isActive(target)) {
        const turnKey = `${state.round}:${attacker.id}:${target.id}`;
        attacker.giantCrits = attacker.giantCrits?.key === turnKey ? { key: turnKey, count: attacker.giantCrits.count + 1 } : { key: turnKey, count: 1 };
        if (attacker.giantCrits.count === 2 && !(target.immunities ?? []).includes("death-effects")) {
            const natural = state.rng.d20();
            const saved = degreeOf(natural + saveModifier(target, "fortitude"), attacker.classDC ?? 10 + (attacker.level ?? 1) + 3, natural);
            log(state, `  Giant Slayer: ${target.name} ${saved >= SUCCESS ? "survives" : "dies"}`);
            if (saved < SUCCESS) kill(state, target, attacker);
        }
    }
    // (2026-11-06, Headshot: its critical hit on a target it already hurt this fight — a Fortitude save against its class DC or it dies;
    // a death and incapacitation effect, so a higher-level target's degree goes up one step.)
    if (attacker.headshotOn === target.id && degree === CRITICAL_SUCCESS && isActive(target) && !(target.immunities ?? []).includes("death-effects")) {
        const natural = state.rng.d20();
        let saved = degreeOf(natural + saveModifier(target, "fortitude"), attacker.classDC ?? 10 + (attacker.level ?? 1) + 3, natural);
        if ((target.level ?? 0) > (attacker.level ?? 0) && saved < CRITICAL_SUCCESS) saved += 1;
        log(state, `  Headshot: ${target.name} ${saved >= SUCCESS ? "survives" : "dies"}`);
        if (saved < SUCCESS) kill(state, target, attacker);
    }
    // (2026-11-05, Distracting Shot: its hunted prey off-guard until its next turn after a ranged critical hit or a second ranged hit this
    // turn; Greater Distracting Shot: after any ranged hit — its longer time on a critical hit not played.)
    if (attacker.distractingShot && !strike.melee && attacker.prey === target.id && degree >= SUCCESS && isActive(target)) {
        const turnKey = `${state.round}:${attacker.id}:${target.id}`;
        attacker.distractingHits = attacker.distractingHits?.key === turnKey ? { key: turnKey, count: attacker.distractingHits.count + 1 } : { key: turnKey, count: 1 };
        if ((attacker.distractingShot === "greater" || degree === CRITICAL_SUCCESS || attacker.distractingHits.count >= 2) && !target.cond?.["off-guard"]) {
            applyCondition(state, target, "off-guard", null, { mode: "fixed", value: 1, unit: "rounds", expiry: "turn-start", anchor: "source-turn" }, attacker);
            log(state, `  ${target.name} is off-guard (Distracting Shot)`);
        }
    }
    // (2026-11-05, Leave an Opening: its melee critical hit on an off-guard foe that hurts it sets off an ally's Reactive Strike, as a
    // manipulate action would — the first ally in that foe's Melee with one free.)
    if (attacker.leaveAnOpening && degree === CRITICAL_SUCCESS && strike.melee && offGuard && dealt > 0 && isActive(target)) {
        const ally = state.list.find((other) => other.side === attacker.side && other !== attacker && isActive(other) && canAct(other) && other.reactions?.aoo && canReact(other, "Reactive Strike") && (sameMelee(other, target) || distanceBetween(other, target) <= Math.max(5, other.reach ?? 5)));
        const allyStrike = ally && bestMeleeStrike(ally, target);
        if (allyStrike) {
            spendReaction(ally, "Reactive Strike");
            state.stats.reactions++;
            log(state, `  ${ally.name} Attack of Opportunity (Leave an Opening)`);
            performStrike(state, ally, target, allyStrike, { reaction: true, trigger: "manipulate" });
        }
    }
    // Defensive Quills, Searing Heat: the monster's passive answers a melee hit on it (B43).
    const dealtTypes = dealt > 0 ? instances.map((instance) => instance.type) : [];
    if (isActive(attacker)) hitByAnswers(state, target, attacker, strike, degree, dealtTypes);
    // (U21: the attacker's items a hit sets off — Dazing Coil on an off-guard creature.)
    if (isActive(attacker) && attacker.triggeredItems?.length) afterStrikeItems(state, attacker, target, strike, degree, { offGuard, castPlan, traitsAllowed, actionTraits });
    // (U15: a retaliation potion's damage on a creature that hit its drinker with an unarmed Strike, or a melee weapon from beside it.)
    if (isActive(attacker) && strike.melee && target.retaliations?.length) touchRetaliation(state, target, attacker, strike.unarmed ? "unarmed" : (strike.reach ?? 5) > 5 ? null : "weapon");
    // Shrapnel Splash, Reactive Thrash: the monster's reaction to the hit (B44).
    if (isActive(attacker)) reactToHit(state, target, attacker, strike, degree, dealtTypes);
    // Pin Prey, Storm Smite: the attacker's reaction to its own hit (B47).
    if (isActive(attacker)) reactToOwnHit(state, attacker, target, strike, degree, { offGuard });
    // Poison Weapon (B72): a weapon Strike that hits and deals damage delivers the poison on it.
    if (!reaction && attacker.weaponPoisoned && strike.held && dealt > 0 && isActive(target) && attacker.poisonWeapon) {
        attacker.weaponPoisoned = false;
        state.onPoison?.(attacker, target);
    }
    // (B236, Swift Claw: its second hit this turn with the Strike it names on the same creature — its other Strike at it, outside its multiple attack
    // penalty.)
    if (degree >= SUCCESS && !reaction && isActive(attacker) && isActive(target) && canReact(attacker, "*") && canAct(attacker)) {
        const twice = (attacker.turnAttacks ?? []).filter((entry) => entry.targetId === target.id && entry.hit && entry.strike === strike.name).length === 2;
        const answer = twice ? (attacker.reactionStrikes ?? []).find((entry) => entry.triggers.includes("two-hits") && String(strike.name ?? "").toLowerCase().includes(entry.after ?? "")) : null;
        if (answer) {
            const attacks = attacker.attacksThisTurn;
            attacker.attacksThisTurn = 0;
            reactionStrikeAt(state, attacker, target, answer, "two-hits");
            attacker.attacksThisTurn = attacks;
        }
    }
    // (B114, Opportune Backstab: a melee hit by one of its allies on a creature in its reach, followed by its own Strike at that creature.)
    if (degree >= SUCCESS && !reaction && strike.melee && isActive(attacker) && isActive(target)) {
        // (B228, Deadly Duo: only after another of its kind's Strike of that name, and one answer to it.)
        const kind = (c) => String(c.name ?? "").toLowerCase().replace(/\s*\(\d+\)$|\s+\d+$/, "");
        let kinAnswered = false;
        for (const ally of state.list) {
            if (ally === attacker || ally.side !== attacker.side || !isActive(ally) || !isActive(target)) continue;
            const answer = (ally.reactionStrikes ?? []).find((entry) => entry.triggers.includes("ally-hit") && (!entry.critOnly || degree >= CRITICAL_SUCCESS) && (!entry.kin || (!kinAnswered && kind(ally) === kind(attacker))) && (!entry.allyStrike || String(strike.name ?? "").toLowerCase().includes(entry.allyStrike)) && (!entry.allyRanged || !strike.melee));
            // (2026-11-04, Target of Opportunity and Exploit Opening: a ranged Strike back, from wherever it stands.)
            if (answer && canReact(ally, answer.name) && canAct(ally) && !ally.cond.fleeing && (answer.ranged || sameMelee(ally, target))) {
                reactionStrikeAt(state, ally, target, answer, "ally-hit");
                if (answer.kin) kinAnswered = true;
            }
        }
    }
    // (B111, Absorb Weapon, Sticky: a melee hit on it, answered — with a maneuver.)
    if (degree >= SUCCESS && !reaction && strike.melee && isActive(attacker) && isActive(target)) {
        // (B129, Reactive Splash: only an attack of the damage types it names.)
        const answer = (target.reactionStrikes ?? []).find((entry) => entry.triggers.includes("hit") && strikeOfTypes(strike, entry.damageTypes));
        if (answer && canReact(target, answer.name) && canAct(target) && !target.cond.fleeing && sameMelee(target, attacker)) reactionStrikeAt(state, target, attacker, answer, "hit");
    }
    // (B286, Conductive Shell: while its effect lasts, a creature that hits it in melee takes the damage it names.)
    // (2026-11-03, Inviolable: any attack's hit — hitBackAny.)
    if (degree >= SUCCESS && isActive(attacker)) {
        for (const effect of (target.effects ?? []).filter((entry) => entry.model?.hitBack && (strike.melee || entry.model.hitBackAny))) {
            log(state, `  ${attacker.name} is hurt by ${target.name}'s ${effect.model.name ?? effect.name}`);
            applyDamage(state, attacker, rollInstances(state, parseDamage(effect.model.hitBack)), { source: target });
            if (!isActive(attacker)) break;
        }
    }
    // (2026-11-03, Come and Get Me: a creature that hits it is off-guard to it until the end of its next turn — and its hits on that creature
    // then give it temporary Hit Points, model.answerHitters.tempHp, twice that on a critical hit.)
    if (degree >= SUCCESS && isActive(attacker) && attacker.side !== target.side) {
        const answer = (target.effects ?? []).find((entry) => entry.model?.answerHitters);
        if (answer) {
            const entry = { attacker: target.id, attacks: "any", uses: Infinity, tempHpOnHit: Number(answer.model.answerHitters.tempHp) || 0 };
            attacker.offGuardTo = [...(attacker.offGuardTo ?? []).filter((held) => !(held.attacker === target.id && held.tempHpOnHit !== undefined)), entry];
            (attacker.timers ??= []).push({ offGuardTo: entry, round: target.lastTurnRound === state.round ? state.round + 1 : state.round, turnOf: target.id, at: "end" });
            log(state, `  ${attacker.name} is off-guard to ${target.name} (${answer.model.name ?? "an effect"})`);
        }
    }
    if (degree >= SUCCESS && isActive(attacker)) {
        const opened = (target.offGuardTo ?? []).find((held) => held.attacker === attacker.id && held.tempHpOnHit > 0);
        if (opened) attacker.hp.temp = Math.max(attacker.hp.temp ?? 0, opened.tempHpOnHit * (degree === CRITICAL_SUCCESS ? 2 : 1));
    }
    // (2026-11-05, triggers.js: a feat's free action or reaction on its critical Strike — Echoing Violence.)
    if (degree === CRITICAL_SUCCESS && attacker.featTriggers && isActive(target) && attacker.side !== target.side) featTriggers(state, attacker, "crit", { target, strike });
    // (2026-11-05, the one-off feats: "An enemy hits you with a Strike" — Cautious Word, Dazzling Dragonet Disappearance, Tragic Lament's
    // critical one — and "Your Strike hits" — Lethal Edge.)
    if (degree >= SUCCESS && target.featTriggers && isActive(target) && attacker.side !== target.side) featTriggers(state, target, "hit", { by: attacker, strike, critical: degree === CRITICAL_SUCCESS });
    if (degree >= SUCCESS && attacker.featTriggers && isActive(target) && attacker.side !== target.side) featTriggers(state, attacker, "strike-hit", { target, strike });
    // (2026-11-03, Fracture Timeflow: a passive's save after any critical Strike — the spell the attacker carries for it.)
    if (degree === CRITICAL_SUCCESS && isActive(target) && attacker.side !== target.side) for (const rider of attacker.critRiders ?? []) bothHitRider(state, attacker, target, { affliction: rider.affliction }, { said: `${rider.source} on` });
    // Violent Retort (B70): a critical hit on it, answered with a Strike.
    if (degree === CRITICAL_SUCCESS && !reaction && isActive(attacker) && isActive(target)) {
        const answer = (target.reactionStrikes ?? []).find((entry) => entry.triggers.includes("critical-hit"));
        if (answer && canReact(target, answer.name) && !target.cond.fleeing && sameMelee(target, attacker)) reactionStrikeAt(state, target, attacker, answer);
    }
    // Wing Thrash (B81): an adjacent enemy that damages it with a Strike, a Strike back, and one at another adjacent foe.
    if (dealt > 0 && !reaction && strike.melee && isActive(attacker) && isActive(target)) {
        // (B129, Reactive Gnaw: only damage of the type it names.)
        const answer = (target.reactionStrikes ?? []).find((entry) => entry.triggers.includes("damaged-adjacent") && strikeOfTypes(strike, entry.damageTypes));
        if (answer && canReact(target, answer.name) && canAct(target) && !target.cond.fleeing && sameMelee(target, attacker)) {
            reactionStrikeAt(state, target, attacker, answer);
            const other = answer.second ? engagedEnemies(state, target).find((foe) => foe !== attacker) : null;
            const index = other ? strikeNamed(target, answer.strike) : -1;
            if (other && index >= 0 && isActive(target) && canAct(target)) performStrike(state, target, other, target.strikes[index], { reaction: true });
        }
    }
    // (B121, Avenging Claws: a melee hit that damages one of its allies, by a creature within its reach or a Step of it: a Step and a Strike.)
    if (dealt > 0 && !reaction && strike.melee && isActive(attacker) && isActive(target)) {
        for (const ally of state.list) {
            if (ally === target || ally.side !== target.side || !isActive(ally) || !isActive(attacker)) continue;
            const answer = (ally.reactionStrikes ?? []).find((entry) => entry.triggers.includes("ally-damaged"));
            if (!answer || !canReact(ally, answer.name) || !canAct(ally) || ally.cond.fleeing || !(sameMelee(ally, attacker) || (answer.step && sameMelee(ally, target) && canMove(ally)))) continue;
            reactionStrikeAt(state, ally, attacker, answer, "ally-damaged");
        }
    }
    // (B121, Vengeful Throw: damage from a creature away from its Melee, a ranged Strike back.)
    if (dealt > 0 && !reaction && isActive(attacker) && isActive(target) && !sameMelee(target, attacker)) {
        const answer = (target.reactionStrikes ?? []).find((entry) => entry.triggers.includes("damaged-far"));
        if (answer && canReact(target, answer.name) && canAct(target) && !target.cond.fleeing) reactionStrikeAt(state, target, attacker, answer, "damaged-far");
    }
    // (B118, Hellish Revenge, Spitting Rage: a critical hit on it, its breath recharged and used at once.)
    if (critical && !reaction && target.critRecharge && isActive(target)) critRechargeAnswer(state, target);
    // (B116, Skittish, Bolt: a hit on it, or its damage, answered by moving off.)
    if (!reaction && isActive(attacker) && isActive(target)) withdrawAnswer(state, target, attacker, { melee: !!strike.melee, hit: true, dealt, strike });
    return { degree, damage: dealt, trigger };
}

// Skitter, Skittish, Bolt, Scurry, Flit Back (B116): a reaction that moves it off, out of the Melee it shares with the foe — while that
// foe still has actions to spend this turn (or it fights from range, or it's fleeing), and not while it holds a creature. A Step, or a move
// that "doesn't trigger reactions", provokes nothing; another Stride or a flight is a move out of the Melee.
export function withdrawAnswer(state, c, from, { melee = true, hit = false, dealt = 0, approach = false, strike = null } = {}) {
    const rule = c.withdraw;
    if (!rule || !canReact(c, rule.name) || !canAct(c) || !canMove(c) || !sameMelee(c, from)) return false;
    // (B135, Crumble: not again until it recharges.)
    if (rule.recharge && (c.withdrawUntil ?? -Infinity) > state.round) return false;
    const fits = approach
        ? rule.on === "approach" && (!rule.foe || rule.foe.some((slug) => from.cond[slug]))
        : (!rule.melee || melee) && (rule.on === "attacked" || (rule.on === "hit" && hit) || (rule.on === "missed" && !hit) || (rule.on === "damaged" && dealt > 0))
            // (B308: only a holy Strike's damage, Instinctive Teleportation.)
            && (!rule.damageTrait || Boolean(strike?.[rule.damageTrait]));
    if (!fits) return false;
    const ranged = (c.strikes ?? []).some((strike) => !strike.melee && strikeUsable(c, strike));
    const foeActing = state.acting === from.id && (from.actionsLeft ?? 0) > 0;
    if ((!foeActing && !ranged && !c.cond.fleeing) || state.list.some((other) => other.grabbedBy === c.id)) return false;
    spendReaction(c, rule.name);
    if (rule.recharge) c.withdrawUntil = state.round + rollCount(state, rule.recharge);
    log(state, `  ${c.name} uses ${rule.name}`);
    if (rule.safe) {
        releaseGrabs(state, c);
        leaveMelee(state, c, "near");
    } else stride(state, c, { kind: "toNear" });
    return true;
}

// A reaction Strike (Twisting Tail, Tail Lash, Avenging Bite): its named Strike at the creature, at its penalty; its hit can
// hinder the creature's own roll (B70). The result, or null when it has no such Strike.
// A Strike by its name, or its best melee Strike for "melee" or none.
function enemyStrikeIndex(enemy, mover, name) {
    const any = !name || /^(?:melee|weapon|unarmed)$/i.test(name);
    return any ? enemy.strikes.indexOf(bestMeleeStrike(enemy, mover)) : strikeNamed(enemy, name);
}

// A Strike that deals one of these damage types (any when none are named).
function strikeOfTypes(strike, types) {
    return !types?.length || (strike?.damage ?? []).some((part) => types.includes(part.type));
}

// A Strike at the creature its maneuver was at (B146: Noble's Ruse's "On a success, the noble Strikes the target", Bully's Shove then a tentacle
// Strike at the same multiple attack penalty, Sacrificial Takedown's fatal d10 after a Trip that succeeds, Distracting Trick's precision dice
// after a Feint that succeeds, Terrorizing Swing's 2d10 and Prone at a Frightened creature it damages). then: { strike, onSuccess, sameMap,
// follow, fatal, successDamage, ifFrightened }.
export function followUpStrike(state, c, target, then, degree) {
    if (!then || !isActive(c) || !canAct(c) || !isActive(target) || target.side === c.side) return null;
    const success = degree === "success" || degree === "criticalSuccess";
    if (then.onSuccess && !success) return null;
    const index = enemyStrikeIndex(c, target, then.strike);
    const base = index >= 0 ? c.strikes[index] : null;
    if (!base || !strikeUsable(c, base)) return null;
    // (Bully: "Strides after it into the nearest adjacent square if successful".)
    if (base.melee && !sameMelee(c, target)) {
        if (!(then.follow && success && canMove(c))) return null;
        engage(state, c, target);
        log(state, `  ${c.name} Strides after ${target.name}`);
    }
    const strike = then.fatal ? chargeStrike(base, { name: "follow-up", fatal: then.fatal }) : base;
    const before = c.attacksThisTurn;
    if (then.sameMap) c.attacksThisTurn = Math.max(0, before - 1);
    const frightened = (target.cond.frightened ?? 0) > 0;
    const hpBefore = target.hp.value;
    const result = performStrike(state, c, target, strike);
    if (then.sameMap) c.attacksThisTurn = before + 1;
    const hit = (result?.degree ?? 0) >= SUCCESS;
    const dealt = hit && target.hp.value < hpBefore;
    const type = base.damage?.[0]?.type ?? "untyped";
    if (hit && success && then.successDamage && isActive(target)) {
        const dice = /^(\d+d\d+)/.exec(then.successDamage)?.[1] ?? "1d6";
        const extra = applyDamage(state, target, [{ type, amount: rollCount(state, dice), persistent: false, precision: /precision/.test(then.successDamage) }], { source: c });
        log(state, `  ${target.name} takes ${extra} more from the feint`);
    }
    if (dealt && frightened && then.ifFrightened && isActive(target)) {
        const extra = applyDamage(state, target, [{ type, amount: rollCount(state, then.ifFrightened.damage ?? "2d10"), persistent: false }], { source: c });
        log(state, `  ${target.name} takes ${extra} more while frightened`);
        if (then.ifFrightened.prone && isActive(target)) applyCondition(state, target, "prone", null, null, c);
    }
    return result;
}

export function reactionStrikeAt(state, enemy, mover, reaction, kind = null) {
    // (B308, Twin Riposte: only while the stance it names is on it.)
    if (reaction.requiresEffect && !hasOwnEffect(enemy, reaction.requiresEffect)) return null;
    // (B111, Ripping Disarm: its own basic action at the creature, with the reaction's penalty or bonus on the check.)
    if (reaction.skill) {
        const basic = (enemy.spells ?? []).find((spell) => spell.kind === "basic" && (spell.plan?.source?.slug === reaction.skill || String(spell.name ?? "").toLowerCase() === reaction.skill));
        if (!basic?.plan?.resolution?.check || !isActive(mover)) return null;
        spendReaction(enemy, reaction.name);
        state.stats.reactions++;
        log(state, `  ${enemy.name} uses ${reaction.name}`);
        const shift = (reaction.bonus ?? 0) - (reaction.penalty ?? 0);
        const plan = shift ? { ...basic.plan, resolution: { ...basic.plan.resolution, check: { ...basic.plan.resolution.check, bonus: { value: (Number(basic.plan.resolution.check.bonus?.value) || 0) + shift, type: "circumstance" } } } } : basic.plan;
        // (Not on its turn: no multiple attack penalty, and its own count left as it was.)
        const attacks = enemy.attacksThisTurn;
        enemy.attacksThisTurn = 0;
        castPlan(state, enemy, { ...basic, name: reaction.name, plan }, [mover.id]);
        enemy.attacksThisTurn = attacks;
        return { degree: null };
    }
    // (A "melee Strike" with no name, B90: its best melee Strike.)
    // (B121, Vengeful Throw: a ranged Strike by that name — the thrown spear, not the one in hand.)
    const ranged = reaction.ranged ? (enemy.strikes ?? []).findIndex((strike) => !strike.melee && String(strike.name ?? "").toLowerCase().includes(String(reaction.strike ?? ""))) : -1;
    const index = reaction.ranged ? ranged : enemyStrikeIndex(enemy, mover, reaction.strike);
    if (index < 0 || !strikeUsable(enemy, enemy.strikes[index])) return null;
    spendReaction(enemy, reaction.name);
    state.stats.reactions++;
    log(state, `  ${enemy.name} uses ${reaction.name}`);
    // (B121, Avenging Claws: a Step to the creature first.)
    if (reaction.step && !sameMelee(enemy, mover)) {
        releaseGrabs(state, enemy);
        engage(state, enemy, mover);
        log(state, `  ${enemy.name} ${reaction.teleport ? "teleports" : "Steps"} to ${mover.name}`);
    }
    const base = enemy.strikes[index];
    // (B121, Retaliatory Strike: its extra dice on a hit, a part of the Strike's damage.)
    const extra = /^(\d+)d(\d+)$/.exec(String(reaction.extraDamage ?? ""));
    const extended = extra ? { ...base, damage: [...base.damage, { dice: Number(extra[1]), die: Number(extra[2]), bonus: 0, type: base.damage[0]?.type ?? "untyped" }] } : base;
    // (B129, Vengeful Sting: "+2 bonus on the damage roll if the Strike hits".)
    const strike = reaction.damageBonus && extended.damage?.length ? { ...extended, damage: extended.damage.map((part, index) => (index === 0 ? { ...part, bonus: (part.bonus ?? 0) + reaction.damageBonus } : part)) } : extended;
    const result = performStrike(state, enemy, mover, reaction.penalty ? { ...strike, bonus: strike.bonus - reaction.penalty } : strike, { reaction: true, trigger: kind, fortune: !!reaction.fortune });
    if (reaction.hinders && result?.degree >= SUCCESS) mover.rollPenalty = (mover.rollPenalty ?? 0) + reaction.hinders;
    // (B207, Repartee Riposte: Frightened 1 on a hit, 2 on a critical hit.)
    if (reaction.onHit && result?.degree >= SUCCESS && isActive(mover)) {
        const critical = result.degree === CRITICAL_SUCCESS && reaction.onHit.critical?.length;
        for (const entry of critical ? reaction.onHit.critical : reaction.onHit.conditions ?? []) {
            // (B227, Lashing Kick: Stomp on Shadow's conditions until its next turn — their durations.)
            if (applyCondition(state, mover, entry.slug, entry.value ?? null, entry.duration ?? null, enemy)) log(state, `  ${mover.name} is ${entry.slug}${Number.isFinite(entry.value) ? ` ${entry.value}` : ""}`);
        }
    }
    // (B123, Quick Capture: "If it hits, the creature is Grabbed in that leaf.")
    if (reaction.grab && result?.degree >= SUCCESS && isActive(mover) && isActive(enemy)) applyCondition(state, mover, "grabbed", null, { mode: "fixed", value: 1, unit: "rounds", expiry: "turn-end", anchor: "source-turn" }, enemy);
    return result;
}

// A creature ending its turn in its Melee (B82: Biting Snakes' "A creature ends its turn adjacent to the medusa"): its Strike at it.
export function turnEndAnswers(state, c) {
    for (const enemy of engagedEnemies(state, c)) {
        if (!isActive(c)) break;
        if (!canReact(enemy, "*") || !canAct(enemy) || enemy.cond.fleeing) continue;
        const reaction = (enemy.reactionStrikes ?? []).find((entry) => entry.triggers.includes("turn-end-adjacent"));
        if (reaction) reactionStrikeAt(state, enemy, c, reaction, "turn-end");
    }
}

// A creature starting its turn in its Melee (B245, Whirling Hands: "A creature starts its turn in the capritellix's melee reach"): its Strike at it;
// a free action's leaves its reaction.
export function turnStartAnswers(state, c) {
    for (const enemy of engagedEnemies(state, c)) {
        if (!isActive(c)) break;
        const reaction = (enemy.reactionStrikes ?? []).find((entry) => entry.triggers.includes("turn-start-adjacent"));
        if (!reaction || !(reaction.free || canReact(enemy, reaction.name)) || !canAct(enemy) || enemy.cond.fleeing) continue;
        const used = reactionMark(enemy);
        reactionStrikeAt(state, enemy, c, reaction, "turn-start");
        if (reaction.free) restoreReaction(enemy, used);
    }
}

// A creature coming into its reach (B81: Telekinetic Defense's "approaches within 10 feet", Wing Rebuff's "moves … to within the reach of
// the roc's wing"): as it engages, each enemy in that Melee with the reaction Strikes it.
function approachAnswers(state, mover) {
    for (const enemy of engagedEnemies(state, mover)) {
        if (!canAct(mover) || !isActive(mover)) break;
        if (!canReact(enemy, "*") || enemy.cond.fleeing) continue;
        const reaction = (enemy.reactionStrikes ?? []).find((entry) => entry.triggers.includes("approach"));
        // (2026-11-06, Tail Guard's "enters a square that would flank you": another of the mover's side already beside it.)
        if (reaction?.flankOnly && !engagedEnemies(state, enemy).some((other) => other !== mover && other.side === mover.side)) continue;
        if (reaction) reactionStrikeAt(state, enemy, mover, reaction, "approach");
    }
}

// A Strike in its reach (Tail Lash) or an attack on its ally (Avenging Bite), B70: the reactions that answer it.
// (B227: a ranged attack at it from outside its Melee, a Demoralize back from 30 feet — the bands, as a trigger's.)
function rangedProvokes(state, mover, target, strike) {
    if (!strike || strike.melee || target === mover || target.side === mover.side || sameMelee(target, mover) || !isActive(target) || !canReact(target, "*") || target.cond.fleeing) return;
    if (mover.band === "far" && target.band !== "far") return;
    const reaction = (target.reactionStrikes ?? []).find((entry) => entry.triggers.includes("attacked") && entry.rangedAttack);
    if (reaction) reactionStrikeAt(state, target, mover, reaction, "strike");
}

function strikeProvokes(state, mover, target, strike = null) {
    rangedProvokes(state, mover, target, strike);
    for (const enemy of engagedEnemies(state, mover)) {
        if (!canAct(mover) || !isActive(mover)) break;
        if (!canReact(enemy, "*") || enemy.cond.fleeing) continue;
        // (Cutting Rebuke, Bite Back, B84: a Strike at it.)
        // (B122: Knowing Glance's "targeted by a melee Strike": melee ones only.)
        const reaction = (enemy.reactionStrikes ?? []).find((entry) => entry.triggers.includes("strike") || (entry.triggers.includes("ally-attacked") && target !== enemy && target.side === enemy.side) || (entry.triggers.includes("attacked") && target === enemy && (!entry.melee || !strike || strike.melee) && (!entry.rangedAttack || (strike && !strike.melee))));
        // (B228, Endangering Lunge: its AC lower against the Strike that set it off.)
        if (reaction?.selfAcPenalty && enemy === target && canReact(enemy, reaction.name)) target.pendingAcPenalty = reaction.selfAcPenalty;
        const result = reaction ? reactionStrikeAt(state, enemy, mover, reaction, "strike") : null;
        // (B123, Wrappings Lash: a critical hit disrupts the Strike.)
        if (reaction?.disrupts && result?.degree >= (reaction.disrupts === "critical" ? CRITICAL_SUCCESS : SUCCESS)) {
            log(state, `  ${mover.name}'s Strike is disrupted`);
            return true;
        }
    }
    return false;
}

// Spell Interception (B122): a creature casting a spell in its Melee, its Strike at it; a hit disrupts the spell. Whether the spell is
// disrupted.
export function castAnswers(state, caster) {
    let disrupted = false;
    for (const enemy of engagedEnemies(state, caster)) {
        if (!canAct(caster) || !isActive(caster)) break;
        if (!canReact(enemy, "*") || !canAct(enemy) || enemy.cond.fleeing) continue;
        const reaction = (enemy.reactionStrikes ?? []).find((entry) => entry.triggers.includes("cast"));
        const result = reaction ? reactionStrikeAt(state, enemy, caster, reaction, "cast") : null;
        if (reaction?.disrupts && result?.degree >= (reaction.disrupts === "critical" ? CRITICAL_SUCCESS : SUCCESS)) disrupted = true;
    }
    return disrupted;
}

// A rage or frenzy its trigger sets off (B65): once a fight (it ends fatigued), the reaction spent when it's one.
function rageReaction(state, c) {
    const buff = (c.selfBuffs ?? []).find((entry) => entry.name === "Rage");
    if (!buff || isRaging(c) || c.buffsUsed?.has(buff.name) || !canReact(c, c.reactionRage)) return;
    spendReaction(c, c.reactionRage);
    (c.activeBuffs ??= []).push(buff);
    c.buffsUsed = new Set([...(c.buffsUsed ?? []), buff.name]);
    if (buff.tempHp) c.hp.temp = Math.max(c.hp.temp ?? 0, buff.tempHp);
    log(state, `  ${c.name} uses ${c.reactionRage}: Rage`);
    rageTriggers(state, c);
}
function triggeredSelfEffect(state, c, matches) {
    for (const entry of c.selfEffects ?? []) {
        if (!entry.trigger || !matches(entry.trigger) || c.buffsUsed?.has(entry.name)) continue;
        if (entry.trigger.reaction && !canReact(c, entry.name)) continue;
        if (entry.trigger.reaction) spendReaction(c, entry.name);
        c.buffsUsed = new Set([...(c.buffsUsed ?? []), entry.name]);
        applyEffect(state, c, entry.model, c, { key: `self:${entry.name}` });
        log(state, `  ${c.name} uses ${entry.name}`);
        // (B220, Blood Fury: Hit Points back with it.)
        if (entry.heal > 0 && isActive(c)) {
            const before = c.hp.value;
            c.hp.value = Math.min(c.hp.max, c.hp.value + entry.heal);
            if (c.hp.value > before) log(state, `  ${c.name} regains ${c.hp.value - before} HP`);
        }
    }
}

// A Strike's splash: its known amount (the snapshot reads it from the item), or its parts flagged splash.
// (I2: in the Strike's context, for a swarm's weakness to splash damage.)
// (2026-11-05, Calculated Splash, Expanded Splash: the alchemist's bombs splash more — attacker.splashBonus, its bombs only.)
const splashOf = (strike, instances, context = null, bonus = 0) => (strike.splashAmount ? [{ type: strike.damage[0]?.type ?? "untyped", amount: strike.splashAmount + (strike.splashKind === "bomb" ? bonus : 0), persistent: false, precision: false, splash: true }] : instances.filter((instance) => instance.splash)).map((instance) => ({ ...instance, weapon: false, context }));

// Splash damage (the instances flagged splash) on the creatures in the target's
// Melee (within the splash's few feet in range bands), and the target itself after a bomb's miss.
function splashAround(state, attacker, target, splash, { includeTarget }) {
    if (!splash.length || target.meleeId === null || target.meleeId === undefined) {
        if (includeTarget && splash.length && isActive(target)) applyDamage(state, target, splash.map((instance) => ({ ...instance })), { source: attacker });
        return;
    }
    // (2026-11-05, Directional Bombs: its bombs' splash a cone away from it — on its foes only, attacker.splashFoesOnly.)
    let around = state.list.filter((other) => isActive(other) && other.meleeId === target.meleeId && (includeTarget || other !== target) && !(attacker.splashFoesOnly && other.side === attacker.side));
    // (2026-11-10, the bomber's field benefit: its splash on the primary target only, when it would catch itself or an ally.)
    if (attacker.splashPrimaryOnly && around.some((other) => other.side === attacker.side)) around = around.filter((other) => other === target);
    for (const other of around) {
        const dealt = applyDamage(state, other, splash.map((instance) => ({ ...instance })), { source: attacker });
        if (dealt > 0) log(state, `  ${other.name} takes ${dealt} splash (${Math.max(0, other.hp.value)}/${other.hp.max})`);
    }
}

// Hellish Revenge, Spitting Rage (B118): a critical hit on it recharges the ability it names and it uses it at once, as the reaction, at
// the best targets for it now (state.onReactionCast). Spent only when the recharge or the use is worth something; Spitting Rage's not
// again until the ability's own recharge has run out.
function critRechargeAnswer(state, c) {
    const rule = c.critRecharge;
    if (!canReact(c, rule.name) || !canAct(c) || (rule.untilNatural && (c.round ?? 0) < (c.critRechargeBlockedUntil ?? -Infinity))) return;
    // (The ability, or its ways: "Breathe Energy (Acid Maw)", their rechargeGroup "Breathe Energy".)
    const named = rule.recharges.toLowerCase();
    const indices = (c.spells ?? []).map((spell, index) => (String(spell.rechargeGroup ?? spell.name ?? spell.plan?.source?.name ?? "").toLowerCase() === named ? index : -1)).filter((index) => index >= 0);
    if (!indices.length) return;
    const key = c.spells[indices[0]].rechargeGroup ?? c.spells[indices[0]];
    const recharging = (c.rechargeUntil?.get(key) ?? -Infinity) > (c.round ?? 0);
    const before = recharging ? c.rechargeUntil.get(key) : null;
    if (recharging) c.rechargeUntil.delete(key);
    const pick = state.pickCastNow?.(c, indices) ?? null;
    if (!recharging && !pick) return;
    spendReaction(c, rule.name);
    state.stats.reactions++;
    log(state, `  ${c.name} uses ${rule.name}${recharging ? `: ${rule.recharges} recharges` : ""}`);
    if (pick) castSpell(state, c, pick.spellIndex, pick.targetIds, pick.actions);
    if (rule.untilNatural) c.critRechargeBlockedUntil = c.rechargeUntil?.get(key) ?? before ?? -Infinity;
}

// (T5, Fed by Wood: the ability it names recharges.)
function rechargeNamed(c, name) {
    for (const key of [...(c.rechargeUntil?.keys() ?? [])]) if (String(typeof key === "string" ? key : key.name).toLowerCase() === String(name).toLowerCase()) c.rechargeUntil.delete(key);
}

function rechargeOnCritical(state, c) {
    if (!c.rechargeUntil?.size) return;
    const names = (c.momentum.recharges ?? []).map((name) => name.toLowerCase());
    // A key is the ability, or the name its ways share (rechargeGroup).
    for (const key of [...c.rechargeUntil.keys()]) {
        const name = typeof key === "string" ? key : key.name;
        if (names.length && !names.includes(String(name).toLowerCase())) continue;
        c.rechargeUntil.delete(key);
        log(state, `  ${c.name}'s ${name} recharges`);
    }
}

function shouldShieldBlock(defender, total) {
    const shield = defender.shield;
    if (!shield || shield.broken || !shield.raised) return false;
    // (Shield, the spell: Shield Block with it, without the feat.)
    if (!(defender.reactions?.shieldBlock || shield.spell) || !canReact(defender, "Shield Block")) return false;
    // Not worth the reaction for a hit the shield would mostly ignore anyway.
    if (total < Math.max(1, shield.hardness)) return false;
    const taken = Math.max(0, total - shield.hardness);
    if (shield.hp - taken > shield.bt) return true;
    return total >= defender.hp.value + defender.hp.temp;
}

// (Shield Warden: as shouldShieldBlock, for the ally the hit is on.)
function wardenBlocks(warden, ally, total) {
    const shield = warden.shield;
    if (!shield || shield.broken || !shield.raised || shield.spell || !warden.reactions?.shieldBlock || !canReact(warden, "Shield Block")) return false;
    if (total < Math.max(1, shield.hardness)) return false;
    if (shield.hp - Math.max(0, total - shield.hardness) > shield.bt) return true;
    return total >= ally.hp.value + ally.hp.temp;
}

// Whether a monster's guard (B124) takes this damage for the creature: its ward (the boss, master or ward its text names: its highest-level
// ally) or any ally, beside it (or within 15 feet for Interposition's Stride); a Strike's damage only where it says so. For any ally, only
// when the ally would drop or is the more hurt of the two.
function guards(state, c, target, { physical = false, critical = false } = {}) {
    const rule = c.intercept;
    if ((rule.strikes || rule.attacks) && !physical) return false;
    // (B228: a critical hit only.)
    if (rule.critical && !critical) return false;
    const near = sameMelee(c, target) || ((rule.within ?? 0) >= 15 && c.band !== "far" && target.band !== "far");
    if (!near) return false;
    if (rule.ward === "ally") {
        const fraction = (other) => Math.max(0, other.hp.value) / Math.max(1, other.hp.max);
        return fraction(c) > fraction(target) + 0.2 || target.hp.value <= Math.max(1, target.hp.max * 0.25);
    }
    const ward = state.list.filter((other) => other !== c && other.side === c.side && isActive(other) && other.kind !== "object").sort((a, b) => (b.level ?? 0) - (a.level ?? 0) || b.hp.max - a.hp.max)[0];
    return ward === target;
}

// (B193: spell { rank, targeted } — the damage of a spell aimed at it, for Divert Essence.)
export function applyDamage(state, target, instances, { source = null, critical = false, nonlethal = false, physical = false, intercepted = false, spell = null, areaReflex = false } = {}) {
    // (2026-11-27, Aging's cold rules: in a cold fight its damage is halved — spells.js applyCondition draws the fight.)
    if (source?.agingCaster && state.agingCold && target.side !== source.side) instances = instances.map((instance) => ({ ...instance, amount: Math.floor(instance.amount / 2) }));
    // (2026-10-22, under water: a critical hit costs a round of air.)
    if (critical && target.air !== undefined) airLost(state, target);
    // (2026-10-22, Indestructibility: harmed by nothing till its next turn.)
    const untouched = defenceOf(target, "indestructible");
    if (untouched && instances.some((instance) => instance.amount > 0)) {
        log(state, `  ${target.name} is untouched (${untouched.spell})`);
        return 0;
    }
    // (2026-11-05, triggers.js: a feat's reaction before damage it's about to take — Adamantine Body, Terrain Shield, Void Siphon.)
    if (target.featTriggers && !intercepted && source && source.side !== target.side && instances.some((instance) => instance.amount > 0)) featTriggers(state, target, "would-damage", { by: source, physical, types: instances.filter((instance) => instance.amount > 0).map((instance) => instance.type) });
    // (Undermine Reality: a quasi-real creature's Strikes deal half damage.)
    // (2026-10-22: and Duplicate Foe's copy, on a success.)
    if (physical && !intercepted && (source?.cond?.quasiReal || source?.halfStrikes)) instances = instances.map((instance) => ({ ...instance, amount: Math.floor(instance.amount / 2) }));
    // (Vindicator's Judgment: its weakness to its caster's Strikes, once a hit.)
    const judged = physical && !intercepted ? markOn(target, source)?.weakness : 0;
    if (judged > 0) instances = [...instances, { type: "untyped", amount: judged, persistent: false, precision: false }];
    // (2026-11-07, Protector Tree, Spiritual Guardian: what shelters the creature takes a foe's damage first — the tree a Strike's, the
    // guardian any, its first 10 —, down to its last Hit Point; the rest on the creature.)
    const shelter = !intercepted && source && source.side !== target.side ? (target.shelters ?? []).find((held) => held.hp > 0 && (held.any || physical)) : null;
    if (shelter) {
        let take = Math.min(shelter.hp, shelter.perHit, instances.reduce((sum, instance) => sum + Math.max(0, instance.amount), 0));
        if (take > 0) {
            shelter.hp -= take;
            log(state, `  ${shelter.spell} takes ${take} damage for ${target.name}${shelter.hp <= 0 ? " and is destroyed" : ""}`);
            instances = instances.map((instance) => {
                const off = Math.min(Math.max(0, instance.amount), take);
                take -= off;
                return { ...instance, amount: instance.amount - off };
            });
            if (shelter.hp <= 0) target.shelters = target.shelters.filter((held) => held !== shelter);
        }
    }
    // (2026-11-27, Phase Store 9th — NCFILL2: the stand dived into an ally holds a stored blow; the first physical damage a foe deals it is
    // reduced by the user's level, and the blow lands on that foe if it's adjacent (the stand's Strike damage, basic Reflex).)
    // (2026-11-27, Phase Store 9th — PHASE_V=react (default, Cole's pick): a reaction, once a round — an ally (not the user) in the stand's
    // reach hit by a foe's Strike: the stand dives into it, the damage reduced by the user's level, the stored blow (the stand's Strike damage,
    // basic Reflex) on the attacker if it's adjacent to that ally; PHASE_NOBLOW=1 without the blow.)
    if (physical && !intercepted && source && source.side !== target.side && target.kind !== "object" && !target.sharesHpWith && instances.some((instance) => instance.amount > 0)) {
        const diver = state.list.find((o) => o.phaseReact && o.sharesHpWith && o.sharesHpWith !== target.id && o.side === target.side && isActive(o) && canReact(o, "Phase Store (dive)") && (state.grid && o.square && target.square ? gridReaches(o, target) : sameMelee(o, target) || distanceBetween(o, target) <= 5));
        if (diver) {
            spendReaction(diver, "Phase Store (dive)");
            state.stats.reactions++;
            log(state, `  ${diver.name} dives into ${target.name} (Phase Store)`);
            target.effects = [...(target.effects ?? []), { model: { name: "Phase Store (dive)", phaseStore: { ...diver.phaseReact, noBlow: globalThis.process?.env?.PHASE_NOBLOW === "1" } } }];
        }
    }
    const stored = physical && !intercepted && source && source.side !== target.side ? (target.effects ?? []).find((effect) => effect.model?.phaseStore) : null;
    if (stored) {
        const ps = stored.model.phaseStore;
        let cut = ps.amount;
        instances = instances.map((instance) => { const off = Math.min(cut, Math.max(0, instance.amount)); cut -= off; return { ...instance, amount: instance.amount - off }; });
        target.effects = target.effects.filter((effect) => effect !== stored);
        log(state, `  the stand inside ${target.name} takes ${ps.amount - cut} of it (Phase Store)`);
        if (!ps.noBlow && isActive(source) && (state.grid && source.square && target.square ? gridReaches(source, target) : sameMelee(source, target) || distanceBetween(source, target) <= 5)) {
            const { degree } = rollCheck(state.rng, saveModifier(source, "reflex"), ps.dc);
            const full = rollFormula(state, ps.damage);
            const amount = degree >= CRITICAL_SUCCESS ? 0 : degree >= SUCCESS ? Math.floor(full / 2) : degree <= CRITICAL_FAILURE ? 2 * full : full;
            log(state, `  the stored blow lands on ${source.name}`);
            if (amount > 0) applyDamage(state, source, [{ type: "bludgeoning", amount, persistent: false, precision: false }], { source: target, intercepted: true });
        }
    }
    // M38: the party harming a foe that gave up and is leaving refuses its surrender.
    if (!intercepted) {
        harmedAfterGivingUp(state, target, source);
        hostility(state, target, source);
    }
    // (A familiar's Lifelink: damage that would drop it, its master takes instead.)
    if (!intercepted && target.familiar?.lifelink) {
        const master = lifelinkMaster(state, target, adjustDamage(target, instances).total, { canReact });
        if (master) {
            spendReaction(master, "Lifelink");
            state.stats.reactions++;
            log(state, `  ${master.name} uses Lifelink for ${target.name}`);
            return applyDamage(state, master, instances, { source, critical, nonlethal, physical, intercepted: true });
        }
    }
    // (2026-11-07, Strix Vengeance: a foe's critical hit on it — its Strikes at that foe 1d6 to 3d6 precision more till the end of its next
    // turn (reaction, once a fight).)
    if (critical && source && source.side !== target.side && target.strixVengeance && !target.strixSpent && isActive(target) && canReact(target, "Strix Vengeance")) {
        target.strixSpent = true;
        spendReaction(target, "Strix Vengeance");
        target.vengeanceOn = { id: source.id, untilRound: state.round + 1 };
        log(state, `  ${target.name} uses Strix Vengeance at ${source.name}`);
    }
    // (2026-11-07, My Kingdom, My Blood: an ally in its aura takes damage — it takes half instead (reaction), none of its own resistances.)
    if (!intercepted && source && source.side !== target.side && target.kind !== "object") {
        const total = instances.reduce((sum, instance) => sum + Math.max(0, instance.amount), 0);
        const ruler = total >= 8 && state.list.find((other) => other.kingdomActive && other !== target && other.side === target.side && other.status === ACTIVE && canReact(other, "My Kingdom, My Blood") && other.hp.value > total);
        if (ruler) {
            spendReaction(ruler, "My Kingdom, My Blood");
            const half = Math.floor(total / 2);
            log(state, `  ${ruler.name} uses My Kingdom, My Blood: takes ${half} of ${target.name}'s damage`);
            ruler.hp.value -= half;
            let cut = half;
            for (const instance of instances) {
                const less = Math.min(cut, Math.max(0, instance.amount));
                instance.amount -= less;
                cut -= less;
            }
        }
    }
    // (2026-11-07, Portents of the Haruspex: the foretold type's first damage to a foe of the witch's side — weakness of the witch's level.)
    if (state.anyPortent && source && !intercepted) {
        const witch = state.list.find((other) => other.portent && other.side === source.side && other.side !== target.side && other.portent.untilRound >= state.round && instances.some((instance) => instance.amount > 0 && instance.type === other.portent.type));
        if (witch) {
            const hit = instances.find((instance) => instance.amount > 0 && instance.type === witch.portent.type);
            hit.amount += witch.level ?? 1;
            log(state, `  ${target.name} is weak to ${witch.portent.type} (Portents of the Haruspex, +${witch.level ?? 1})`);
            witch.portent = null;
        }
    }
    // (2026-11-07, Denier of Destruction: an ally within 30 feet about to take a foe's damage — the cleric's Heal (a slot), the damage less what
    // a 1-action Heal of its rank restores (reaction). Played on a blow of at least that much.)
    if (!intercepted && source && source.side !== target.side && target.kind !== "object") {
        const total = instances.reduce((sum, instance) => sum + Math.max(0, instance.amount), 0);
        const denier = state.list.find((other) => other.denier && (other.denierUses ?? other.denier.uses) > 0 && other.side === target.side && isActive(other) && canReact(other, "Denier of Destruction") && (other === target || other.band !== "far" || target.band !== "far") && !isOffGuard(other) && total >= other.denier.rank * 4.5);
        if (denier) {
            spendReaction(denier, "Denier of Destruction");
            denier.denierUses = (denier.denierUses ?? denier.denier.uses) - 1;
            let cut = 0;
            for (let die = 0; die < denier.denier.rank; die++) cut += state.rng.die(8);
            log(state, `  ${denier.name} uses Denier of Destruction: ${cut} less damage to ${target.name}`);
            for (const instance of instances) {
                const less = Math.min(cut, Math.max(0, instance.amount));
                instance.amount -= less;
                cut -= less;
            }
        }
    }
    // (2026-11-07, Shoulder Catastrophe: a foe's critical Strike on an ally beside it — not doubled, its normal damage dealt to both (reaction).)
    if (!intercepted && critical && physical && source && source.side !== target.side) {
        const shoulder = state.list.find((c) => c.shoulderCatastrophe && c !== target && c.side === target.side && isActive(c) && sameMelee(c, target) && canReact(c, "Shoulder Catastrophe"));
        if (shoulder) {
            spendReaction(shoulder, "Shoulder Catastrophe");
            log(state, `  ${shoulder.name} uses Shoulder Catastrophe for ${target.name}`);
            const halved = instances.map((instance) => ({ ...instance, amount: Math.floor(instance.amount / 2) }));
            applyDamage(state, shoulder, halved.map((instance) => ({ ...instance })), { source, critical: false, nonlethal, physical, intercepted: true });
            return applyDamage(state, target, halved, { source, critical: false, nonlethal, physical, intercepted: true });
        }
    }
    // Intercept Attack: a guardian next to the ally takes physical damage meant for it,
    // when the ally would drop or is the more hurt of the two.
    if (!intercepted && source && source.side !== target.side && instances.some((instance) => ["bludgeoning", "piercing", "slashing"].includes(instance.type))) {
        // (2026-11-05, Guardian's Intercept: once a fight — interceptAttack.once.)
        // (2026-11-07, Unbelievable Interception: two Strides first — from anywhere but far —, a Mythic Point each.)
        // (2026-11-27, Life-Giving's Leap In: an animal, once a round for all of them — interceptAttack.maker's leapRound —, when the hit
        // deals at least interceptAttack.share of the ally's HP or drops it.)
        const leapOk = (c) => !c.interceptAttack?.never && !(c.interceptAttack?.perFight && state.byId.get(c.summonedBy)?.leapUsed) && (!c.interceptAttack?.maker || state.byId.get(c.summonedBy ?? c.interceptAttack.maker)?.leapRound !== state.round);
        const guardian = state.list.find((c) => c.interceptAttack && leapOk(c) && !(c.interceptAttack.once && c.interceptUsed) && !(c.interceptAttack.mythic && !((c.mythicPoints ?? 0) > 0)) && c !== target && c.side === target.side && canReact(c, c.interceptAttack.name) && (sameMelee(c, target) || (c.interceptAttack.near && isActive(c) && canAct(c) && c.band !== "far" && target.band !== "far")));
        if (guardian) {
            const total = adjustDamage(target, instances).total;
            const fraction = (c) => Math.max(0, c.hp.value) / Math.max(1, c.hp.max);
            // (2026-11-07, Stand for the Fallen: only damage that would drop the ally — lethalOnly —, with resistance to all of it equal to
            // its level — resist.)
            const lethal = total >= target.hp.value + (target.hp.temp ?? 0);
            const shareHit = guardian.interceptAttack.share ? total >= guardian.interceptAttack.share * target.hp.max || fraction(target) <= 0.5 : fraction(guardian) > fraction(target) + 0.2;
            if (lethal || (!guardian.interceptAttack.lethalOnly && shareHit)) {
                if (guardian.interceptAttack.maker) { const mk = state.byId.get(guardian.summonedBy ?? guardian.interceptAttack.maker); if (mk) { mk.leapRound = state.round; mk.leapUsed = true; } else guardian.interceptUsedRound = state.round; }
                spendReaction(guardian, guardian.interceptAttack.name);
                guardian.interceptUsed = true;
                if (guardian.interceptAttack.mythic) guardian.mythicPoints--;
                state.stats.reactions++;
                log(state, `  ${guardian.name} uses ${guardian.interceptAttack.near ? guardian.interceptAttack.name : "Intercept Attack"} for ${target.name}`);
                const held = guardian.resistances;
                if (guardian.interceptAttack.resist) guardian.resistances = [...(held ?? []), { type: "all-damage", value: guardian.interceptAttack.resist, exceptions: [] }];
                const noReflect = guardian.interceptAttack.noReflect && guardian.reflectHalf;
                if (noReflect) guardian.reflectHalf = false;
                // (2026-11-27, Leap In tone-downs: mode "destroy" — the animal takes what it can and is destroyed, the rest goes on to the ally;
                // mode "half" — the animal and the ally each take half.)
                const mode = guardian.interceptAttack.mode;
                if (mode === "half") {
                    const halfOf = (list) => list.map((instance) => ({ ...instance, amount: Math.floor(instance.amount / 2) }));
                    const theirs = halfOf(instances), ours = instances.map((instance, index) => ({ ...instance, amount: instance.amount - theirs[index].amount }));
                    applyDamage(state, guardian, ours, { source, critical, nonlethal, physical, intercepted: true });
                    if (noReflect) guardian.reflectHalf = true;
                    guardian.resistances = held;
                    return applyDamage(state, target, theirs, { source, critical, nonlethal, physical, intercepted: true });
                }
                if (mode === "destroy" || mode === "cap") {
                    const room = Math.max(0, guardian.hp.value + (guardian.hp.temp ?? 0));
                    const whole = adjustDamage(guardian, instances).total;
                    const scale = whole > 0 ? Math.min(1, room / whole) : 1;
                    const absorbed = instances.map((instance) => ({ ...instance, amount: Math.floor(instance.amount * scale) }));
                    const rest = instances.map((instance, index) => ({ ...instance, amount: instance.amount - absorbed[index].amount }));
                    applyDamage(state, guardian, absorbed, { source, critical, nonlethal, physical, intercepted: true });
                    if (noReflect) guardian.reflectHalf = true;
                    guardian.resistances = held;
                    if (mode === "destroy" && isActive(guardian)) { guardian.hp.value = 0; kill(state, guardian); }
                    return rest.some((instance) => instance.amount > 0) ? applyDamage(state, target, rest, { source, critical, nonlethal, physical, intercepted: true }) : 0;
                }
                const dealt = applyDamage(state, guardian, instances, { source, critical, nonlethal, physical, intercepted: true });
                if (noReflect) guardian.reflectHalf = true;
                guardian.resistances = held;
                // (2026-11-05, Armored Counterattack: a free Strike back at an attacker beside it — taken as a melee one's —, a Taunt on a hit.)
                if (guardian.armoredCounterattack && isActive(guardian) && canAct(guardian) && isActive(source) && sameMelee(guardian, source)) {
                    const strike = bestMeleeStrike(guardian, source);
                    if (strike) {
                        log(state, `  ${guardian.name} uses Armored Counterattack`);
                        const result = performStrike(state, guardian, source, strike, { reaction: true });
                        if (result?.degree >= 2 && isActive(source)) {
                            for (const other of state.list) if (other.tauntedBy === guardian.id) other.tauntedBy = null;
                            source.tauntedBy = guardian.id;
                            (source.timers ??= []).push({ taunt: guardian.id, round: state.round + 1, turnOf: guardian.id, at: "start" });
                            log(state, `  ${guardian.name} taunts ${source.name}`);
                        }
                    }
                }
                return dealt;
            }
        }
    }
    // (B124: Human Shield, Mortal Shield, Interposition — a monster's guard takes its ward's damage, or half of it.)
    if (!intercepted && source && source.side !== target.side) {
        const guard = state.list.find((c) => c.intercept && c !== target && c.side === target.side && isActive(c) && canReact(c, c.intercept.name) && canAct(c) && !c.cond.fleeing && guards(state, c, target, { physical, critical }));
        if (guard) {
            spendReaction(guard, guard.intercept.name);
            state.stats.reactions++;
            log(state, `  ${guard.name} uses ${guard.intercept.name} for ${target.name}`);
            if (guard.intercept.share >= 1) return applyDamage(state, guard, instances, { source, critical, nonlethal, physical, intercepted: true });
            const half = instances.map((instance) => ({ ...instance, amount: Math.floor(instance.amount / 2) }));
            applyDamage(state, guard, half, { source, critical, nonlethal, physical, intercepted: true });
            return applyDamage(state, target, instances.map((instance, index) => ({ ...instance, amount: instance.amount - half[index].amount })), { source, critical, nonlethal, physical, intercepted: true });
        }
    }
    // Regeneration turns off before damage of a listed type is dealt (2026-10-23: or from a weapon of a listed material or trait — silver,
    // cold iron, holy —, which before never turned it off).
    // (Damage it takes: none of it turns it off when its resistances or immunities leave nothing — a Daze into mental resistance.)
    const turningOff = target.regeneration ? instances.filter((instance) => deactivates(instance, target.regeneration.deactivatedBy ?? [])) : [];
    if (turningOff.length && adjustDamage(target, turningOff).total > 0) turnOffRegeneration(state, target);
    // (2026-10-22, family 3: a curse's damage on a hit — Bloodspray Curse, Implement of Destruction.)
    if (target.curses?.length) instances = curseOnHit(state, target, source, instances, { physical, critical });
    // Liquefy, Chipping Scales (B99): its reaction's resistance against this damage, and what it leaves.
    const resisting = resistReaction(state, target, instances, { source, physical, spell, areaReflex });
    const adjusted = adjustDamage(target, instances);
    if (resisting?.half) adjusted.total = Math.floor(adjusted.total / 2);
    if (resisting) afterResisting(state, target, resisting, source);
    // A champion's reaction: resistance 2 + its level against the triggering damage, and more.
    const champion = adjusted.total > 0 ? championFor(state, target, source) : null;
    let retribution = null;
    if (champion) {
        const reaction = champion.championReaction;
        spendReaction(champion, reaction.name);
        state.stats.reactions++;
        log(state, `  ${champion.name} uses ${reaction.name}`);
        // (C30: Blessed Counterstrike's enemy, Swift Retribution, Oath of the Slayer doubled, Divine Fervor.)
        championTriggered(state, champion, source);
        if (reaction.slug === "glimpse-of-redemption" && adjusted.total <= reaction.resistance) {
            // The enemy repents: the ally is unharmed.
            log(state, `  ${source.name} repents: ${target.name} is unharmed`);
            return 0;
        }
        adjusted.total = Math.max(0, adjusted.total - reaction.resistance);
        // (B143, Destructive Vengeance: more damage on itself, the same back at the enemy.)
        if (reaction.slug === "destructive-vengeance") {
            const more = rollCount(state, reaction.selfDamage ?? "2d6");
            adjusted.total += more;
            log(state, `  ${champion.name} takes ${more} more`);
        }
        if (reaction.slug === "glimpse-of-redemption") {
            source.cond.enfeebled = Math.max(source.cond.enfeebled ?? 0, 2);
            (source.timers ??= []).push({ key: "enfeebled", value: 2, round: source.round === state.round ? state.round + 1 : state.round, turnOf: source.id, at: "end" });
            log(state, `  ${source.name} refuses and is enfeebled 2`);
        }
        // (2026-11-05, Shield of Reckoning: its Shield Block for the ally with the same reaction, once a round — its raised shield's
        // Hardness off the damage, the shield taking the rest as a block's.)
        const shield = champion.shield;
        if (champion.shieldOfReckoning && physical && champion !== target && shield?.raised && !shield.broken && champion.reckoningRound !== state.round && adjusted.total > 0) {
            champion.reckoningRound = state.round;
            const blocked = Math.min(adjusted.total, shield.hardness ?? 0);
            const through = adjusted.total - blocked;
            adjusted.total = through;
            if (through > 0 && Number.isFinite(shield.hp)) {
                shield.hp = Math.max(0, shield.hp - through);
                if (shield.hp <= (shield.bt ?? 0)) shield.broken = true;
            }
            log(state, `  ${champion.name} Shield Blocks for ${target.name} (Shield of Reckoning): ${blocked} prevented`);
        }
        if (reaction.slug === "retributive-strike") retribution = champion;
        if (reaction.slug === "destructive-vengeance") retribution = { vengeance: champion };
        if (reaction.slug === "iron-command") retribution = { ironCommand: champion };
    }
    // (2026-10-22, family 2: a reaction spell that takes on an ally's harm — Protector's Sacrifice, Martyr's Intervention, Champion's
    // Sacrifice, Love's Sacrifice: spells.js guardSpells.)
    if (!intercepted && source && source.side !== target.side && adjusted.total > 0) adjusted.total = guardSpells(state, target, adjusted.total, { source, critical, nonlethal, physical });
    // Swallow Whole: piercing or slashing damage of at least the Rupture value from one attack frees who's inside.
    if (state.list.some((other) => other.swallowedBy === target.id)) {
        const cutting = instances.filter((instance) => instance.type === "piercing" || instance.type === "slashing").reduce((sum, instance) => sum + adjustInstance(target, instance.type, instance.amount, instance.precision), 0);
        for (const other of state.list) {
            if (other.swallowedBy === target.id && other.swallow?.rupture && cutting >= other.swallow.rupture) releaseSwallowed(state, other, "cuts itself free");
        }
    }
    let total = adjusted.total;
    // (Shield, the spell: it blocks a spell's damage too, physical or not.)
    if ((physical || (spell && target.shield?.spell)) && shouldShieldBlock(target, total)) {
        const shield = target.shield;
        // The shield prevents up to its Hardness; it and the creature each take the rest.
        // (2026-11-07: Everstand Stance's +2 Hardness to block — c.blockHardness; Destructive Block's twice the Hardness off its own damage,
        // the shield taking twice the damage less its Hardness, when the shield survives that — c.destructiveBlock.)
        // (Fortify Shield: an effect's Hardness more, until its next turn — model.blockHardness.)
        const hardness = (shield.hardness ?? 0) + (shield.spell ? 0 : (target.blockHardness ?? 0) + (target.effects ?? []).reduce((sum, effect) => sum + (Number(effect.model?.blockHardness) || 0), 0));
        const destructive = target.destructiveBlock && !shield.spell && shield.hp - Math.max(0, 2 * total - hardness) > shield.bt && total > hardness;
        const blocked = Math.min(total, destructive ? 2 * hardness : hardness);
        const shieldTakes = destructive ? Math.max(0, 2 * total - hardness) : total - blocked;
        total -= blocked;
        shield.hp -= shieldTakes;
        if (destructive) log(state, `  ${target.name} uses Destructive Block`);
        if (shield.hp <= shield.bt) shield.broken = true;
        spendReaction(target, "Shield Block");
        // (The spell ends once it blocks, and can't be cast again this fight.)
        if (shield.spell) {
            shield.broken = true;
            shield.raised = false;
        }
        log(state, `  ${target.name} Shield Blocks (${blocked} prevented${shield.spell ? `, ${shield.name} ends` : shield.broken ? ", shield broken" : ""})`);
        // (2026-11-05: "You use the Shield Block reaction" — Aggressive Block, Flashing Shield.)
        if (target.featTriggers && source && source.side !== target.side) featTriggers(state, target, "shield-block", { by: source });
    } else if (physical && !intercepted && total > 0) {
        // (2026-11-05, Shield Warden: an adjacent ally with its shield raised Shield Blocks for it — the ally's shield takes the rest.)
        const warden = state.list.find((other) => other !== target && other.side === target.side && other.shieldWarden && isActive(other) && canAct(other) && sameMelee(other, target) && wardenBlocks(other, target, total));
        if (warden) {
            const shield = warden.shield;
            const blocked = Math.min(total, shield.hardness);
            total -= blocked;
            shield.hp -= total;
            if (shield.hp <= shield.bt) shield.broken = true;
            spendReaction(warden, "Shield Block");
            log(state, `  ${warden.name} Shield Blocks for ${target.name} (Shield Warden, ${blocked} prevented${shield.broken ? ", shield broken" : ""})`);
            // (2026-11-05, Shield of Grace: the rest split evenly between the ally and itself.)
            if (warden.shieldOfGrace && total > 1) {
                const share = Math.floor(total / 2);
                total -= share;
                const took = dealDamage(state, warden, share, { source, critical, nonlethal });
                log(state, `  ${warden.name} takes ${took} of it (Shield of Grace)`);
            }
        }
    }
    for (const instance of adjusted.persistent) addPersistent(target, instance, source);
    // (2026-11-27, NCFILL2 — Parasite 9th: its feeding bleed is harder to cut out (the flat check DC 17, was 15) and the host takes D piercing
    // when it ends; Devouring Flesh 9th: the lash's persistent acid has no flat check (scraped off at the host's turn start, fight.js).)
    if (adjusted.persistent.length && source && state.castingNow) {
        const owner = source.sharesHpWith ? state.byId.get(source.sharesHpWith) : source;
        if (owner?.parasiteFill && state.castingNow.name === "Parasite") for (const entry of target.persistent) if (entry.type === "bleed") entry.parasite = owner.parasiteFill;
        if (owner?.devourFill && /^Devouring Flesh \(slime lash\)/.test(state.castingNow.name)) for (const entry of target.persistent) if (entry.type === "acid") entry.noFlat = true;
        // (BAND1 MD5: Melting Dart's acid the same — no flat check, 2 actions to scrape.)
        if (owner?.meltFill && /^Melting Dart/.test(state.castingNow.name)) for (const entry of target.persistent) if (entry.type === "acid") { entry.noFlat = true; if (owner.meltFill === "grows") entry.grows = true; }
    }
    const dealt = dealDamage(state, target, total, { source, critical, nonlethal });
    // (2026-11-27, Back Rider 17th — NCFILL2: a foe's physical hit on the stand riding a creature also hits that creature, the same damage.)
    if (dealt > 0 && physical && !intercepted && target.ridingId && source && source.side !== target.side && state.round < (target.rideUntil ?? 0)) {
        const ridden = state.byId.get(target.ridingId);
        if (ridden && isActive(ridden)) { log(state, `  the blow goes through to ${ridden.name} (Back Rider)`); applyDamage(state, ridden, [{ type: "untyped", amount: dealt, persistent: false, precision: false }], { source: state.byId.get(target.sharesHpWith) ?? target, intercepted: true }); }
    }
    // (2026-11-27, Puppet Marks rider — PUPPET_V=rider: once a turn, the stand's Strike that hits marks a limb.)
    // (rider4: a mark on every stand hit, and the marking jerk leaves it off-guard until the user's next turn.)
    if (dealt > 0 && physical && source?.puppetRider && source.side !== target.side && (source.puppetRiderAll || source.puppetRound !== state.round) && isActive(target)) {
        source.puppetRound = state.round; target.cond["puppet-marked"] = 1; target.puppetMarks = Math.min(4, (target.puppetMarks ?? 0) + 1); target.puppetUntil = state.round + 10;
        log(state, `  ${source.name} marks a limb of ${target.name}`);
        if (source.puppetRiderAll && !(source.puppetJerkOnce && source.puppetJerkRound === state.round)) { source.puppetJerkRound = state.round; applyCondition(state, target, "off-guard", null, { mode: "fixed", value: 1, unit: "rounds" }, source); }
    }
    // (2026-11-27, Pain Link as a real link — PAINLINK_REAL=1: any damage the user (or its stand, shared HP) takes, each linked host takes
    // too — half, all from 9th (painLinkFraction on the user), no save, no reaction; PAINLINK17=a: 1.5 times; b: stunned 1 the first time
    // each round.)
    if (dealt > 0 && globalThis.process?.env?.PAINLINK_REAL !== "0") {
        const user = target.sharesHpWith ? state.byId.get(target.sharesHpWith) : target;
        if (user?.painLinkFraction) {
            for (const host of state.list.filter((o) => o.linkedTo === user.id && isActive(o) && state.round < (o.linkUntil ?? 0))) {
                const amount = Math.floor(dealt * user.painLinkFraction);
                if (amount > 0) { log(state, `  ${host.name} feels it through the link`); applyDamage(state, host, [{ type: "untyped", amount, persistent: false, precision: false }], { source: user, intercepted: true }); }
                if (user.painLinkStun && host.linkStunRound !== state.round && isActive(host)) { host.linkStunRound = state.round; applyCondition(state, host, "stunned", 1, null, user); }
            }
        }
    }
    // (2026-11-27, Slide with the wound really moving — SLIDE_MOVE: the force damage the user's or stand's slid wound deals heals the most
    // hurt creature on its side, all of it (1) or half (0.5), up to what it's missing; only force — the slid wound's —, not the Strike's.)
    if (dealt > 0 && source?.slideTransfer && source.side !== target.side) {
        const all = instances.reduce((sum, instance) => sum + Math.max(0, instance.amount), 0);
        const force = instances.filter((instance) => instance.type === "force" && !instance.persistent).reduce((sum, instance) => sum + Math.max(0, instance.amount), 0);
        const moved = all > 0 ? Math.floor(dealt * (force / all) * source.slideTransfer) : 0;
        const hurt = state.list.filter((c) => c.side === source.side && isActive(c) && !c.sharesHpWith && !c.summonedBy && c.hp.value < c.hp.max).sort((a, b) => a.hp.value / a.hp.max - b.hp.value / b.hp.max)[0];
        if (moved > 0 && hurt) log(state, `  the wound moves off ${hurt.name}: ${applyHeal(state, hurt, Math.min(moved, hurt.hp.max - hurt.hp.value))} HP`);
    }
    // (2026-11-27, Life-Giving 9th: "a creature that damages one of your animals takes half that damage back" — reflectHalf, any damage,
    // area too; untyped, and not reflected again.)
    if (dealt > 1 && target.reflectHalf && source && source !== target && source.side !== target.side && !source.reflectHalf && isActive(source)) {
        log(state, `  ${source.name} takes half of it back from ${target.name}`);
        applyDamage(state, source, [{ type: "untyped", amount: Math.floor(dealt / 2), persistent: false, precision: false }], { source: target, intercepted: true });
    }
    // (Warrior's Regret: the creatures it damaged this turn.)
    if (dealt > 0 && source && source !== target) (source.damagedThisTurn ??= new Set()).add(target.id);
    // Vengeful Rage (B65): damage that leaves it at that many Hit Points or fewer.
    // (B244, Enraged Growth: any damage it takes.)
    if (dealt > 0 && isActive(target)) triggeredSelfEffect(state, target, (trigger) => (trigger.kind === "hp-at-most" && target.hp.value <= trigger.value) || trigger.kind === "damaged");
    // (2026-11-03, Wounded Rage: a barbarian that isn't raging Rages as its reaction when it takes damage.)
    if (dealt > 0 && isActive(target) && target.reactionRage) rageReaction(state, target);
    // Solar Flare, Caustic Blood: the monster's reaction to damage on it (B44).
    if (dealt > 0) reactToDamage(state, target, source, instances.filter((instance) => instance.amount > 0).map((instance) => instance.type));
    // (Retributive Pain: half of it back at its source.)
    if (dealt > 0 && target.retribution) retributionAnswer(state, target, source, dealt);
    // (T4–T7: what the damage sets off on it — Protean Anatomy, a troop's thresholds, Split ("would deal": its types, immune or not), an
    // elemental dragon's Countered by and Fed by.)
    const types = instances.filter((instance) => instance.amount > 0 && !instance.persistent).map((instance) => instance.type);
    if (dealt > 0 && target.protean) proteanAfterDamage(state, target, types);
    if (dealt > 0 && target.troop) troopAfterDamage(state, target);
    if (source && target.split) splitAfterHit(state, target, types, { critical });
    // (H1: acid or fire on a hydra with stumps — cauterized.)
    if (target.hydra?.stumps) cauterizeStumps(state, target, instances, instances.find((instance) => instance.context)?.context ?? null, { killCreature: kill });
    if (dealt > 0 && target.elemental) elementalAnswers(state, target, "damage", { types, context: instances.find((instance) => instance.context)?.context ?? null, applyCondition, recharge: rechargeNamed });
    // (B143: Destructive Vengeance's damage at the enemy.)
    if (retribution?.vengeance && isActive(source)) {
        const [, dice, type] = /^(\d+d\d+)\[(\w+)\]$/.exec(retribution.vengeance.championReaction.damage ?? "2d6[spirit]") ?? [null, "2d6", "spirit"];
        const back = applyDamage(state, source, [{ type, amount: rollCount(state, dice), persistent: false }], { source: retribution.vengeance });
        log(state, `  ${source.name} takes ${back} ${type} from ${retribution.vengeance.championReaction.name}`);
    }
    // Retributive Strike: a melee Strike at the enemy within reach. Iron Command: the enemy kneels (prone) or takes mental damage.
    if (retribution?.ironCommand && isActive(source)) {
        const dice = (retribution.ironCommand.championReaction.dice ?? 1);
        if (dice * 3.5 >= source.hp.value * 0.1) {
            source.cond.prone = true;
            log(state, `  ${source.name} kneels (prone)`);
        } else {
            let mental = 0;
            for (let die = 0; die < dice; die++) mental += state.rng.die(6);
            log(state, `  ${source.name} refuses and takes ${dealDamage(state, source, adjustInstance(source, "mental", mental), { source: retribution.ironCommand })} mental`);
        }
    } else if (retribution && isActive(source) && canAct(retribution) && sameMelee(retribution, source)) {
        const strike = bestMeleeStrike(retribution, source);
        // (C30: Relentless Reaction's persistent spirit damage, Instrument of Zeal's critical hit, Exalted Reaction's allies.)
        if (strike) retributionAfter(state, retribution, source, strike, performStrike(state, retribution, source, strike, { reaction: true }), { applyDamage, applyCondition });
        exaltedStrikes(state, retribution, source, { bestMeleeStrike, performStrike });
    }
    // (2026-11-05, United Assault: who has damaged it since the end of its last turn.)
    if (dealt > 0 && source && source.id !== target.id) (target.damagers ??= new Set()).add(source.id);
    if (dealt > 0 && source && source.id !== target.id) (source.hurtFoes ??= new Set()).add(target.id);
    // (2026-11-07, Feed on Pain: its mental damage — temporary Hit Points of half of it, once a fight (once an hour).)
    if (dealt > 0 && source?.feedOnPain && !source.fedOnPain && source.side !== target.side && isActive(source) && canReact(source, "Feed on Pain")) {
        const mental = instances.filter((instance) => instance.type === "mental").reduce((sum, instance) => sum + Math.max(0, instance.amount), 0);
        const gained = Math.floor(Math.min(mental, dealt) / 2);
        if (gained > 0) {
            spendReaction(source, "Feed on Pain");
            source.fedOnPain = true;
            source.hp.temp = Math.max(source.hp.temp ?? 0, gained);
            log(state, `  ${source.name} gains ${gained} temporary Hit Points (Feed on Pain)`);
        }
    }
    return dealt;
}

// A reaction that resists the damage setting it off (B99): damage of the types it names (any, when none), an attack's only ("hit with an
// attack that deals physical damage"), an enemy's only; its uses. Its resistance (to the types it names, or to all the triggering damage)
// is on the creature while this damage is adjusted; returns what to put back, or null.
const PHYSICAL_TYPES = new Set(["bludgeoning", "piercing", "slashing"]);
function resistReaction(state, target, instances, { source, physical, spell = null, areaReflex = false }) {
    const resist = target.resistReaction;
    if (!resist || !isActive(target) || !(resist.free || canReact(target, resist.name)) || !((target.resistUses ?? Infinity) > 0)) return null;
    // (T5, Countered by Earth: Liquefy can't be used until the end of its next turn.)
    if ((target.disabledUntil?.[String(resist.name).toLowerCase()] ?? -Infinity) >= state.round) return null;
    if ((resist.attack && !physical) || (resist.foe && !(source && source.side !== target.side))) return null;
    // (B237: a melee attack from beside it — a Strike from a creature in its Melee.)
    if (resist.melee && !(physical && source && sameMelee(target, source))) return null;
    // (B193, Divert Essence: only a spell aimed at it, its rank the resistance.)
    if (resist.spell && !(spell?.targeted && spell.rank > 0 && source && source.side !== target.side)) return null;
    // (B213, Shadow Siphon: "a spell or magical effect" — a spell's damage.)
    if (resist.magical && !spell) return null;
    // (Eat Fire, a reaction spell: its slot, if it takes one — spells.js spellReactions.)
    const fromSpell = Number.isInteger(resist.fromSpell) ? target.spells?.[resist.fromSpell] : null;
    if (fromSpell && !poolReady(target, fromSpell)) return null;
    const value = resist.value === "rank" ? spell.rank : resist.value;
    const sets = (instance) => !instance.persistent && instance.amount > 0 && (!resist.on || resist.on.includes(instance.type) || (resist.on.includes("physical") && PHYSICAL_TYPES.has(instance.type)));
    if (adjustDamage(target, instances.filter(sets)).total <= 0) return null;
    // (2026-11-05, Dodging Roll: only an area effect with a Reflex save.)
    if (resist.areaReflex && !areaReflex) return null;
    // (2026-11-05, Repel Assault: only an attack that would deal at least its level.)
    if (resist.minDamage && adjustDamage(target, instances).total < resist.minDamage) return null;
    // (2026-11-03, Defensive Roll: only an attack that would drop it to 0 Hit Points.)
    if (resist.lethal && adjustDamage(target, instances).total < target.hp.value + (target.hp.temp ?? 0)) return null;
    if (!resist.free) spendReaction(target, resist.name);
    if (fromSpell) spendPool(target, fromSpell);
    state.stats.reactions++;
    if (Number.isFinite(target.resistUses)) target.resistUses--;
    // (2026-11-07, Sacrifice Armor: its armor broken after — a broken heavy armor's -3 status penalty to AC, the fight's rest.)
    if (resist.acAfter) {
        target.ac -= resist.acAfter;
        log(state, `  ${target.name}'s armor is broken: -${resist.acAfter} AC`);
    }
    // (2026-11-07, Unexpected Shift: the resistance only on a flat check's success — the reaction spent either way.)
    if (Number.isFinite(resist.flat)) {
        const flat = state.rng.d20();
        log(state, `  ${target.name} uses ${resist.name} (flat ${flat} vs DC ${resist.flat})`);
        if (flat < resist.flat) return null;
    }
    const before = target.resistances;
    const plain = adjustDamage(target, instances).total;
    // (B213: half the damage, applied after its resistances.)
    if (resist.value === "half") {
        log(state, `  ${target.name} uses ${resist.name}: half the damage`);
        return { before, resist, entries: [], resisted: 0, type: "untyped", half: true };
    }
    // (B213, Runic Resistance: "one damage type dealt by the triggering attack" — the type it takes most of.)
    const main = instances.filter(sets).reduce((best, instance) => (!best || instance.amount > best.amount ? instance : best), null)?.type ?? "untyped";
    const entries = (resist.types ?? ["all-damage"]).map((type) => ({ type: type === "triggering" ? main : type, value, exceptions: [] }));
    target.resistances = [...(before ?? []), ...entries];
    log(state, value > 0 ? `  ${target.name} uses ${resist.name}: resistance ${value}${resist.types ? ` to ${entries.map((entry) => entry.type).join(", ")}` : ""} against it` : `  ${target.name} uses ${resist.name}`);
    // (B155: what it kept off, and of which type, for a lash back.)
    const resisted = Math.max(0, plain - adjustDamage(target, instances).total);
    const type = instances.find((instance) => !instance.persistent && instance.amount > 0 && PHYSICAL_TYPES.has(instance.type))?.type ?? instances[0]?.type ?? "untyped";
    return { before, resist, entries, resisted, type };
}

// After it: the resistance gone, or kept until the end of its next turn (Liquefy); its AC lower for the day (Chipping Scales).
function afterResisting(state, target, { before, resist, entries, resisted = 0, type = "untyped" }, source = null) {
    target.resistances = before;
    // (B155, a Battlezoo dragon's lash back: an attack roll at the attacker with its own modifier; a hit deals what it resisted, of that type.)
    if (resist.lashBack && resisted > 0 && source && source !== target && isActive(source) && isActive(target)) {
        const natural = state.rng.d20();
        const degree = degreeOf(natural + resist.lashBack.bonus, armorClass(source), natural);
        log(state, `  ${target.name} lashes back at ${source.name}: ${natural + resist.lashBack.bonus} vs AC ${armorClass(source)}`);
        if (degree >= SUCCESS) applyDamage(state, source, [{ type, amount: resisted, persistent: false, precision: false }], { source: target });
    }
    // (B237, Sharp Riposte: the attacker takes its damage back when the attack hits.)
    if (resist.retort && source && source !== target && isActive(source) && isActive(target)) {
        const dealt = applyDamage(state, source, rollInstances(state, parseDamage(resist.retort)), { source: target });
        log(state, `  ${source.name} takes ${dealt} from ${resist.name}`);
    }
    const model = (name, rounds, modifiers, resistances) => ({ name, rounds, modifiers, tempHp: 0, fastHealing: 0, resistances, weaknesses: [], immunities: [], conditions: [], unsupported: [], situational: 0 });
    if (resist.lasts) applyEffect(state, target, model(resist.name, resist.lasts, [], entries), target);
    if (resist.acPenalty) applyEffect(state, target, model(`${resist.name} (AC)`, Infinity, [{ on: "ac", type: "untyped", value: -resist.acPenalty }], []), target);
    // (B152, Overcharge: "… and becomes Quickened for 1d4 rounds".)
    if (resist.quickened && isActive(target)) {
        const rounds = rollCount(state, resist.quickened);
        if (applyCondition(state, target, "quickened", null, { mode: "fixed", value: rounds, unit: "rounds" }, target)) log(state, `  ${target.name} is quickened for ${rounds} round${rounds === 1 ? "" : "s"}`);
    }
}

// The champion (of the target's side) whose reaction this damage triggers:
// an enemy damaging its ally (or, for Selfish Shield and Iron Command, itself),
// all in its aura (taken as in the same Melee).
function championFor(state, target, source) {
    if (!source || source.side === target.side) return null;
    for (const c of state.list) {
        const reaction = c.championReaction;
        if (!reaction || c.side !== target.side || !canReact(c, reaction.name)) continue;
        if (reaction.self ? c !== target : c === target) continue;
        if (!sameMelee(c, source) || (c !== target && !sameMelee(c, target))) continue;
        return c;
    }
    return null;
}

// "Deactivates until the end of its next turn": this turn's end if it hasn't acted this round.
// Whether damage turns a creature's regeneration off: of one of its types, or from a weapon (or spell) of one of its materials or traits
// (the instance's own, or its context's roll options).
function deactivates(instance, types) {
    if (!(instance.amount > 0) || !types.length) return false;
    if (types.includes(instance.type) || (instance.materials ?? []).some((material) => types.includes(material))) return true;
    for (const option of instance.context ?? []) {
        const named = /^(?:damage:material|item:trait):(.+)$/.exec(option);
        if (named && types.includes(named[1])) return true;
    }
    return false;
}

// Whether a Strike's damage would turn regeneration of these types off: its damage's types, or its weapon's material or trait.
export function strikeStops(strike, types) {
    // (A nonlethal one can't kill it down.)
    if (!types?.length || strike.nonlethal || (strike.traits ?? []).includes("nonlethal")) return false;
    const traits = [...(strike.iwr?.traits ?? []), ...(strike.traits ?? []), ...(strike.holy || strike.good ? ["holy"] : []), ...(strike.unholy || strike.evil ? ["unholy"] : [])];
    return (strike.damage ?? []).some((part) => types.includes(part.type)) || (strike.iwr?.materials ?? []).some((material) => types.includes(material)) || traits.some((trait) => types.includes(trait));
}

// Whether a spell's damage would turn regeneration of these types off and kill it down: a damage of one of them (its formulas' and
// parts' types), or a damaging spell of one of its traits (holy); not a nonlethal one.
export function spellStops(spell, types) {
    const resolution = spell?.plan?.resolution;
    // (A nonlethal one — Daze — can't kill it down.)
    if (!types?.length || !resolution || (spell.plan.traits ?? []).includes("nonlethal")) return false;
    const damage = JSON.stringify([resolution.sharedDamage ?? null, ...Object.values(resolution.outcomes ?? {}).map((row) => row?.damage ?? null)]);
    if (!/"(?:mode|formula|components)"/.test(damage) || /"mode":"none"/.test(damage) && !/"formula"/.test(damage)) return false;
    return types.some((type) => new RegExp(`[\\[",]${type}[\\]",]`).test(damage)) || (spell.plan.traits ?? []).some((trait) => types.includes(trait));
}

// (2026-10-23) Finishing a downed creature whose regeneration this Strike turns off: the hit turns it off, and the creature, down, dies.
export function finishRegenerating(state, c, target, strike) {
    if (!target || target.status !== DOWN || !strike) return null;
    log(state, `  ${c.name} goes to finish ${target.name}`);
    return performStrike(state, c, target, strike, { finishing: true });
}

function turnOffRegeneration(state, c) {
    c.regenerationOff = true;
    const round = c.round === state.round ? state.round + 1 : state.round;
    c.timers = (c.timers ?? []).filter((timer) => !timer.regenerationOff);
    c.timers.push({ regenerationOff: true, round, turnOf: c.id, at: "end" });
    log(state, `  ${c.name}'s regeneration stops`);
}

// Swallow Whole: the creature comes out (Escape, Rupture, or the swallower dropping or leaving).
export function releaseSwallowed(state, c, how) {
    const swallower = state.byId.get(c.swallowedBy);
    const swallow = c.swallow;
    c.swallowedBy = null;
    c.swallow = null;
    c.cond.grabbed = false;
    c.grabbedBy = null;
    if (swallow?.slowed) c.cond.slowed = Math.max(0, (c.cond.slowed ?? 0) - 1);
    if (swallower) swallower.offGuardTo = (swallower.offGuardTo ?? []).filter((entry) => entry !== swallow?.offGuard);
    if (c.status === "active" && swallower && isActive(swallower)) engage(state, c, swallower);
    else c.band = "near";
    log(state, `  ${c.name} ${how} from ${swallower?.name ?? "the swallower"}`);
}

function releaseAllSwallowed(state, swallower, how) {
    for (const other of state.list) if (other.swallowedBy === swallower.id) releaseSwallowed(state, other, how);
}

// (2026-10-21: credit — whose damage its ticks are, for damageBy: the side that put it on, and whether the foes made the party do it. The
// higher of a type applies, so a stronger one's source takes it over.)
export function addPersistent(target, instance, source = null) {
    if ((target.immunities ?? []).includes(instance.type)) return;
    const existing = target.persistent.find((entry) => entry.type === instance.type);
    const credit = source ? { side: source.side, induced: foesInduced(source, target) } : null;
    const candidate = { type: instance.type, dice: instance.dice, die: instance.die, bonus: instance.bonus ?? 0, multiplier: instance.multiplier ?? 1, amount: instance.amount, ...(instance.materials?.length ? { materials: instance.materials } : {}), credit };
    if (!existing) target.persistent.push(candidate);
    else if ((candidate.amount ?? 0) > (existing.amount ?? 0)) Object.assign(existing, candidate);
}

// (2026-10-21: a persistent damage tick counts for whoever put it on — the danger score's damage share. The tick itself still has no source,
// so what a source sets off — a confused creature's flat check, Vital Luminance, the damage-dealt report — is as before.)
export function creditPersistent(state, entry, dealt) {
    if (!state.damageBy || !entry.credit || dealt <= 0) return;
    state.damageBy[entry.credit.side] += dealt;
    if (entry.credit.induced) state.damageBy.foesInduced += dealt;
}

// (2026-10-21: damage the foes made the party deal itself — a confused member's on its own side, or the party's on a member the foes control
// (Dominate). The danger score counts it as the foes', src/engine/danger-scale.js. Ordinary friendly fire — a party Fireball catching an
// ally — stays out; a controlled member's own damage is on the foes' side already.)
const homeSide = (c) => c.originalSide ?? c.side;
const turned = (c) => !!c.originalSide && c.originalSide !== c.side;
export const foesInduced = (source, target) => source.side === "party" && homeSide(source) === "party" && homeSide(target) === "party" && (!!source.cond?.confused || turned(target));

// Applies already-adjusted damage.
export function dealDamage(state, target, amount, { source = null, critical = false, nonlethal = false } = {}) {
    if (amount <= 0) return 0;
    if (target.cond.asleep) {
        target.cond.asleep = false;
        log(state, `  ${target.name} wakes up`);
    }
    if (target.status === DEAD) return 0;
    // Confused: damage from an attack or spell gives a DC 11 flat check to snap out of it.
    if (target.cond.confused && source && flatCheck(state.rng, 11) >= SUCCESS) {
        target.cond.confused = false;
        target.timers = (target.timers ?? []).filter((timer) => timer.key !== "confused");
        log(state, `  ${target.name} is no longer confused`);
    }
    if (target.status === DOWN) {
        if (target.kind === "pc") increaseDying(state, target, critical ? 2 : 1);
        // Regeneration: dying never goes past 3 while it works.
        else if (regenerating(target, state)) target.cond.dying = Math.min(3, (target.cond.dying ?? 0) + (critical ? 2 : 1));
        else if (!nonlethal) kill(state, target);
        return 0;
    }
    // (Eidolon: one area effect that damages a summoner and its eidolon both — only the greater amount applies to their shared Hit Points.)
    if (state.sharedHits && (target.sharesHpWith || state.list?.some((other) => other.sharesHpWith === target.id))) {
        const taken = state.sharedHits.get(target.hp) ?? 0;
        state.sharedHits.set(target.hp, Math.max(taken, amount));
        if (amount <= taken) {
            log(state, `  ${target.name} shares the hit (only the greater amount applies)`);
            return 0;
        }
        amount -= taken;
    }
    let remaining = amount;
    if (target.hp.temp > 0) {
        const absorbed = Math.min(target.hp.temp, remaining);
        target.hp.temp -= absorbed;
        remaining -= absorbed;
        // (B196, Reef Armor: an effect that lasts while its temporary Hit Points do.)
        if (target.hp.temp <= 0) for (const effect of (target.effects ?? []).filter((entry) => entry.model?.endsWithTempHp)) {
            removeEffect(target, effect);
            log(state, `  ${target.name}'s ${effect.model.name} ends`);
        }
    }
    // (C33, Hero's Defiance: an attack that would drop it — its Hit Points first.)
    if (target.heroesDefiance && remaining >= target.hp.value) heroesDefiance(state, target, remaining, source);
    const before = target.hp.value;
    const dealt = Math.min(before, remaining);
    target.hp.value -= remaining;
    if (source) {
        source.damageDealt += dealt;
        // (2026-11-07: not the hits a summoned creature takes — a feat's Summon Elemental soaking them was scored as the party's harm.)
        if (state.damageBy && !target.summonedBy) {
            state.damageBy[source.side] += dealt;
            if (foesInduced(source, target)) state.damageBy.foesInduced += dealt;
        }
    }
    if (before > target.hp.max / 2 && target.hp.value <= target.hp.max / 2 && target.hp.value > 0) {
        state.pendingEvents.push({ type: "halfHp", victim: target });
    }
    // (M41: wounded from full, for a cowardly creature's first blood.)
    if (before >= target.hp.max && target.hp.value < target.hp.max && target.hp.value > 0) state.pendingEvents.push({ type: "hurt", victim: target });
    // (C35, Vital Luminance: an undead that damaged its caster in its light takes half the reservoir.)
    if (target.luminance && dealt > 0 && source) luminanceStrikesBack(state, target, source, { applyDamage });
    // (B298: a summon set off by damage on it, Splinter Sycophant's.)
    if (target.hp.value > 0 && target.summons?.length) summonsOnDamage(state, target, amount);
    // (B302: Construct Armor breaking below half its Hit Points, or on a critical hit.)
    if (target.constructArmor) constructArmorDamaged(state, target, critical);
    // (C33, Immortal Bastion: 1 Hit Point and 100 temporary ones instead, once a day.)
    if (target.hp.value <= 0 && !(target.lastStand && lastStand(state, target))) {
        const overwhelming = amount >= target.hp.max * state.moraleRules.measures.overwhelmingFraction;
        const massive = amount >= target.hp.max * 2;
        knockOut(state, target, { source, critical, nonlethal, overwhelming, massive, before });
        // (2026-11-05, triggers.js: a feat's free action or reaction as a creature drops — Victorious Vigor, Final Spite, Bleak Humorist.)
        if (source && target.hp.value <= 0 && (state.anyFeatTriggers ??= state.list.some((other) => other.featTriggers || other.bloodPool || other.prideInArms || other.noNoNo || other.portents))) dropTriggers(state, target, source);
    } else if (dealt > 0 && target.featTriggers && source && source.side !== target.side) featTriggers(state, target, "damaged", { by: source });
    return dealt;
}

// Who a creature is grabbing or restraining lets go when it moves, drops or dies.
export function releaseGrabs(state, grabber) {
    for (const other of state.list) {
        // A swallowed creature stays inside when its swallower moves.
        if (other.grabbedBy !== grabber.id || other.swallowedBy) continue;
        other.grabbedBy = null;
        other.cond.grabbed = false;
        other.cond.restrained = false;
        other.timers = (other.timers ?? []).filter((timer) => timer.key !== "grabbed" && timer.key !== "restrained");
    }
}

function knockOut(state, target, { source, critical, nonlethal, overwhelming, massive, before = null }) {
    // (2026-11-24, an automatic stand's Undying Program: destroyed, it reforms at the start of its next turn — down till then, it holds the
    // fight open; classes.js autonomousStand.)
    if (target.undyingProgram && !target.unmanifested) {
        releaseGrabs(state, target);
        target.hp.value = 0;
        target.status = DOWN;
        target.reforming = true;
        target.destroyedCount = (target.destroyedCount ?? 0) + 1;
        log(state, `  ${target.name} is destroyed (Undying Program: it reforms at its next turn)`);
        return;
    }
    // Ferocity's kin (B95): Orc Ferocity once a day, Mythic Ferocity at half its Hit Points for a Mythic Point, Never Fall at 25 (and not
    // wounded), Indomitable Beast's Strike after.
    // (B286, Fractions of Life: only from 1 Hit Point — atOne — and once on each creature's turn — perTurn.)
    // (2026-11-02: a PC's own — Orc Ferocity, The Cycle Continues, tools/lib/feat-power.mjs zeroHpEntry —, marked pc.)
    const rule = target.kind !== "pc" || target.ferocityRule?.pc ? target.ferocityRule : null;
    const turnKey = `${state.round}:${state.acting ?? ""}`;
    // (B294, Bravo's Determination: never from 1 Hit Point — notAtOne.)
    // (2026-11-24, a Heaven stand's Eternal Will as Undying Myth: once a fight for the user and its stand — their one pool of Hit Points.)
    const allowed = rule && !(rule.oncePerPool && target.hp.undyingUsed) && (!rule.atOne || before === 1) && (!rule.notAtOne || before !== 1) && (!rule.perTurn || target.ferocityTurn !== turnKey);
    if (rule && allowed && !massive && (rule.free || canReact(target, rule.name)) && (!rule.wounded || (target.cond.wounded ?? 0) < 3) && (target.ferocityUsed ?? 0) < (rule.uses ?? Infinity) && (!rule.mythic || (target.mythicPoints ?? 0) > 0)) {
        if (rule.perTurn) target.ferocityTurn = turnKey;
        const hp = rule.hp === "half" ? Math.floor(target.hp.max / 2) : typeof rule.hp === "string" ? rollCount(state, rule.hp) : Number(rule.hp) || 1;
        target.hp.value = Math.max(1, Math.min(target.hp.max, hp));
        if (rule.wounded) target.cond.wounded = (target.cond.wounded ?? 0) + 1;
        // (Undying Ferocity: temporary Hit Points as it stays up.)
        if (rule.tempHp > 0) target.hp.temp = Math.max(target.hp.temp ?? 0, rule.tempHp);
        if (!rule.free) spendReaction(target, rule.name);
        if (rule.mythic) target.mythicPoints--;
        if (rule.spendAllMythic) target.mythicPoints = 0;
        if (rule.oncePerPool) target.hp.undyingUsed = true;
        target.ferocityUsed = (target.ferocityUsed ?? 0) + 1;
        log(state, `  ${target.name} uses ${rule.name} and stays up at ${target.hp.value} HP`);
        if (target.critUpgrade?.ferocityRecharges) target.critUpgradesUsed = 0;
        if (rule.strike) {
            const foe = (source && source.side !== target.side && isActive(source) && sameMelee(source, target) ? source : null) ?? engagedEnemies(state, target)[0] ?? null;
            const named = strikeNamed(target, rule.strike);
            if (foe && named >= 0) performStrike(state, target, foe, target.strikes[named], { reaction: true });
        }
        return;
    }
    // Ferocity (a monster's reaction): it stays at 1 HP, wounded +1, until wounded 3.
    if (target.kind !== "pc" && target.reactions?.ferocity && !target.ferocityRule && canReact(target, "Ferocity") && (target.cond.wounded ?? 0) < 3 && !massive) {
        target.hp.value = 1;
        target.cond.wounded = (target.cond.wounded ?? 0) + 1;
        spendReaction(target, "Ferocity");
        log(state, `  ${target.name} uses Ferocity and stays up at 1 HP`);
        // (B118: Flash of Brutality's "recharges when the great cyclops uses Ferocity".)
        if (target.critUpgrade?.ferocityRecharges) target.critUpgradesUsed = 0;
        return;
    }
    // Undying Myth (B72): all its Mythic Points, and it stays standing with half its Hit Points (or the number it names).
    if (target.kind !== "pc" && target.mythic?.undying && (target.mythicPoints ?? 0) > 0) {
        const undying = target.mythic.undying;
        target.mythicPoints = 0;
        target.hp.value = Math.max(1, Math.min(target.hp.max, undying.amount ?? Math.floor(target.hp.max * (undying.fraction ?? 0.5))));
        log(state, `  ${target.name} uses ${undying.name} and stays up at ${target.hp.value} HP`);
        return;
    }
    // (B124: You Don't Have My Permission to Die!, Soul Anchor, Recall the Fallen — an ally's reaction keeps it up: at 1 HP (Soul Anchor's
    // doomed too), or back at the Hit Points it restores, prone and wounded as one who dropped and was healed.)
    for (const friend of state.list) {
        const rule = friend.rescue;
        if (!rule || friend === target || friend.side !== target.side || !isActive(friend) || !canReact(friend, rule.name) || !canAct(friend) || massive) continue;
        if ((rule.uses ?? Infinity) <= (friend.rescuesUsed ?? 0) || (rule.oncePerTarget && friend.rescued?.has(target.id))) continue;
        if (rule.living && (target.traits ?? []).some((trait) => trait === "undead" || trait === "construct")) continue;
        // (B195: as it dies — a creature dropping at 0 is a PC that isn't dead.)
        if (rule.onDeath && target.kind === "pc") continue;
        if (!(rule.within >= 60 || sameMelee(friend, target) || (rule.within > 10 && target.band !== "far") || friend.band === target.band)) continue;
        spendReaction(friend, rule.name);
        friend.rescuesUsed = (friend.rescuesUsed ?? 0) + 1;
        (friend.rescued ??= new Set()).add(target.id);
        state.stats.reactions++;
        if (rule.heal) {
            target.hp.value = Math.max(1, Math.min(target.hp.max, rollCount(state, rule.heal)));
            target.cond.prone = true;
            target.cond.wounded = (target.cond.wounded ?? 0) + 1;
        } else target.hp.value = rule.hp === "half" ? Math.max(1, Math.floor(target.hp.max / 2)) : 1;
        if (rule.doomed) target.cond.doomed = Math.max(target.cond.doomed ?? 0, rule.doomed);
        log(state, `  ${friend.name} uses ${rule.name}: ${target.name} ${rule.onDeath ? "returns to life" : "stays up"} at ${target.hp.value} HP`);
        return;
    }
    // Death Frenzy: a last Strike as it drops.
    // (2026-11-05, Deliberate Death: a PC's, once — only at the creature that downed it, in its reach.)
    if (target.deathStrike && (target.kind !== "pc" || (target.deathStrike.pc && !target.deathStrikeUsed)) && canReact(target, target.deathStrike.name)) {
        const foe = (source && source.side !== target.side && isActive(source) && sameMelee(source, target) ? source : null) ?? (target.deathStrike.pc ? null : engagedEnemies(state, target)[0] ?? null);
        if (foe && target.deathStrike.pc) target.deathStrikeUsed = true;
        const named = strikeNamed(target, target.deathStrike.strike);
        const strike = named >= 0 ? target.strikes[named] : foe ? bestMeleeStrike(target, foe) : null;
        if (foe && strike) {
            spendReaction(target, target.deathStrike.name);
            log(state, `  ${target.name} uses ${target.deathStrike.name}`);
            performStrike(state, target, foe, strike, { reaction: true });
        }
    }
    releaseGrabs(state, target);
    releaseAllSwallowed(state, target, "is freed");
    target.hp.value = 0;
    // (2026-12-02, a mythic foe slain: Mythic Points to the party's mythic PCs — mythic.js.)
    if (target.kind !== "pc") mythicSlain(state, target, source);
    // (2026-11-24, a Heaven stand's mythic regeneration: a Mythic Point back, 3 at most, when it drops a foe.)
    if (source?.mythicRegen && source.side !== target.side && (source.mythicPoints ?? 0) < 3) {
        source.mythicPoints = (source.mythicPoints ?? 0) + 1;
        log(state, `  ${source.name} regains a Mythic Point (${source.mythicPoints})`);
    }
    // (A summoner and its eidolon share their Hit Points: both drop — the eidolon unmanifests, the summoner falls unconscious.)
    const linked = state.list.find((other) => other !== target && isActive(other) && (other.sharesHpWith === target.id || target.sharesHpWith === other.id));
    if (linked && !target.linkedFalling) {
        linked.linkedFalling = true;
        knockOut(state, linked, { source, critical: false, nonlethal, overwhelming: false, massive: false });
        linked.linkedFalling = false;
    }
    if (source && target.kind === "pc") source.downedCount++;
    // (You're Next, B79: the reaction of the creature that downed it.)
    if (source && source !== target && source.side !== target.side && isActive(source)) downsAnswers(state, source, target);
    // (2026-11-06, Commitment to Justice: each of the PC's allies saw who dropped it, until that ally's turn ends.)
    if (source && source.side !== target.side && target.kind === "pc") for (const ally of state.list) if (ally !== target && ally.side === target.side && isActive(ally)) (ally.downedBy ??= new Set()).add(source.id);
    // (2026-11-06, Frightful Attrition: each of the fallen one's allies within 30 feet a Will save against its class DC — frightened 1, 2,
    // or 3 and fleeing 1 round; incapacitation, so a higher-level one's degree goes up a step; then immune for the fight.)
    if (source?.frightfulAttrition && source !== target && source.side !== target.side) {
        for (const other of state.list.filter((each) => each !== target && each.side === target.side && isActive(each) && !each.thrallOf && distanceBetween(target, each) <= 30)) {
            const immune = (source.attritionImmune ??= new Set());
            if (immune.has(other.id) || (other.immunities ?? []).some((each) => ["fear-effects", "mental", "emotion"].includes(each))) continue;
            immune.add(other.id);
            const natural = state.rng.d20();
            let saved = degreeOf(natural + saveModifier(other, "will"), source.classDC ?? 10 + (source.level ?? 1) + 3, natural);
            if ((other.level ?? 0) > (source.level ?? 0) && saved < CRITICAL_SUCCESS) saved += 1;
            const value = [3, 2, 1, 0][saved];
            if (value && applyCondition(state, other, "frightened", value, null, source)) log(state, `  Frightful Attrition: ${other.name} is frightened ${value}`);
            if (saved === 0 && applyCondition(state, other, "fleeing", null, { mode: "fixed", value: 1, unit: "rounds" }, source)) log(state, `  ${other.name} is fleeing`);
        }
    }
    // (B123, Deadly Cleave: its named Strike downed it — another at a different creature once the action ends, at that Strike's penalty.)
    const cleave = source && source !== target && source.side !== target.side ? (source.reactionStrikes ?? []).find((entry) => entry.triggers.includes("downs")) : null;
    if (cleave && source.lastStrike && String(source.lastStrike.strike ?? "").toLowerCase().includes(String(cleave.strike ?? "")) && source.lastStrike.targetId === target.id) {
        (state.afterAction ??= []).push({ kind: "cleave", sourceId: source.id, targetId: target.id, attacks: Math.max(0, (source.attacksThisTurn ?? 1) - 1) });
    }
    state.pendingEvents.push({ type: "dropped", victim: target, by: source, critical, overwhelming });
    if (massive && !nonlethal) {
        kill(state, target);
        return;
    }
    // Rage ends when the creature falls unconscious, and its temporary HP with it; so does a stance.
    if (target.activeBuffs?.length) target.activeBuffs = [];
    for (const entry of (target.selfEffects ?? []).filter((self) => self.stance)) for (const effect of (target.effects ?? []).filter((active) => active.key === `self:${entry.name}`)) removeEffect(target, effect);
    // (B305: who was beside it as it fell, for "an adjacent creature … is reduced to 0 Hit Points".)
    const besideIt = new Set(target.meleeId !== null && target.meleeId !== undefined ? state.melees?.get(target.meleeId) ?? [] : []);
    if (target.kind === "pc") {
        target.status = DOWN;
        target.everDown = true;
        target.downRound = state.round;
        target.cond.unconscious = true;
        target.cond.prone = true;
        removeFromSpace(state, target);
        // (Nonlethal damage, B88's Bully's Bludgeon: unconscious, not dying.)
        if (nonlethal) {
            log(state, `  ${target.name} is knocked out`);
            return;
        }
        log(state, `  ${target.name} is down`);
        increaseDying(state, target, (critical ? 2 : 1) + target.cond.wounded);
        // (B305: a reaction to a creature reduced to 0 Hit Points nearby — Preserve Prey; dying from it is kill's.)
        if (target.status !== DEAD) nearbyDeathAnswers(state, target, { died: false, melee: besideIt });
        return;
    }
    // Regeneration: a monster at 0 HP is dying (at most 3) and gets back up at the start of its turn.
    if (regenerating(target, state) && !nonlethal) {
        target.status = DOWN;
        target.cond.unconscious = true;
        target.cond.prone = true;
        target.cond.dying = Math.min(3, (critical ? 2 : 1) + (target.cond.wounded ?? 0));
        removeFromSpace(state, target);
        log(state, `  ${target.name} is down (regenerating)`);
        return;
    }
    if (nonlethal) {
        target.status = DOWN;
        target.captured = true;
        target.cond.unconscious = true;
        removeFromSpace(state, target);
        log(state, `  ${target.name} is knocked out`);
        return;
    }
    kill(state, target);
}

function kill(state, target) {
    // Who's in its Melee as it dies: its death throes' nearest victims (B42).
    const melee = new Set(target.meleeId !== null && target.meleeId !== undefined ? state.melees?.get(target.meleeId) ?? [] : []);
    releaseGrabs(state, target);
    releaseAllSwallowed(state, target, "is freed");
    target.status = DEAD;
    target.cond.unconscious = true;
    removeFromSpace(state, target);
    log(state, `  ${target.name} dies`);
    // (B305: reactions to a creature dying nearby — Soul Feast, Absorb Soul.)
    nearbyDeathAnswers(state, target, { died: true, melee });
    if (target.kind !== "pc") deathThroes(state, target, melee);
    // (B298: a summon as it dies, Final Spite's horn; the creatures that go with it.)
    if (target.kind !== "pc") summonsOnDeath(state, target);
    // (2026-11-27, Invisible Dead V1 "rise on death": a free reaction raises the creature that just died as a zombie, once a round.)
    for (const maker of state.list) {
        if (maker.side === target.side || !(maker.summons ?? []).some((entry) => entry.riseOnDeath)) continue;
        const entry = maker.summons.find((each) => each.riseOnDeath);
        if (maker.risenRound === state.round || !canReact(maker) || !canSummon(state, maker, entry)) continue;
        spendReaction(maker, "Rise on Death");
        maker.risenRound = state.round;
        log(state, `  ${maker.name} raises ${target.name} as a zombie (reaction)`);
        activateSummons(state, maker, entry, { reaction: true, single: true, body: target });
    }
    summonerFalls(state, target);
    // (2026-11-06: a necromancer's thrall body destroyed — its count follows, thralls.js.)
    if (target.thrallOf) thrallKilled(state, target);
    else if (target.kind !== "pc") inevitableReturn(state, target, melee);
}

export function increaseDying(state, c, amount) {
    const threshold = deathThreshold(c);
    if (c.cond.dying + amount >= threshold) {
        // (2026-11-07, Breath of Life from a feat — Miraculous Medic, Arise, Ye Worthy!: "Trigger A living creature within 60 feet of you would
        // die. Effect … the creature … isn't dying and regains 4d8 + your spellcasting modifier Hit Points": an ally's reaction, before a
        // hero point. Its range not held: the fallen are off the map.)
        const breather = state.list.find((other) => other !== c && other.side === c.side && other.breathOfLife && (other.breathUses ?? 0) < other.breathOfLife.uses && canReact(other, "Breath of Life"));
        if (breather) {
            spendReaction(breather, "Breath of Life");
            breather.breathUses = (breather.breathUses ?? 0) + 1;
            log(state, `  ${breather.name} casts Breath of Life (${breather.breathOfLife.from})`);
            let amount = breather.breathOfLife.bonus ?? 0;
            for (let index = 0; index < 4; index++) amount += state.rng.die(8);
            c.cond.dying = 0;
            applyHeal(state, c, Math.max(1, amount));
            return;
        }
        // (2026-12-02, mythic: doomed +1 and stable at 0 HP instead of death, till doomed 4 — mythic.js.)
        if (mythicDeathSave(state, c)) return;
        if (state.options.heroPoints && c.heroPoints > 0) {
            state.stats.heroPointsSpent += c.heroPoints;
            c.heroPoints = 0;
            c.cond.dying = 0;
            c.stable = true;
            log(state, `  ${c.name} uses Heroic Recovery and stabilizes`);
            return;
        }
        c.cond.dying = threshold;
        kill(state, c);
        return;
    }
    c.cond.dying += amount;
    c.stable = false;
}

// Recovery check at the start of a dying PC's turn.
export function recoveryCheck(state, c) {
    if (c.cond.dying <= 0) return;
    const degree = flatCheck(state.rng, 10 + c.cond.dying);
    if (degree === CRITICAL_SUCCESS) c.cond.dying -= 2;
    else if (degree === SUCCESS) c.cond.dying -= 1;
    else if (degree === FAILURE) increaseDying(state, c, 1);
    else increaseDying(state, c, 2);
    if (c.status === DEAD) return;
    if (c.cond.dying <= 0) {
        c.cond.dying = 0;
        c.cond.wounded++;
        c.stable = true;
        log(state, `  ${c.name} stabilizes`);
    }
}

// Attack of Opportunity from every engaged enemy that has it.
// kind: "move" | "ranged" | "manipulate". Returns true if a manipulate action was disrupted.
// Also the Strikes some monsters make when a creature moves by them (Twisting
// Tail), which disrupt the move when they hit.
// (B225: an auditory or a healing action — Auditory Swipe, Disruptive Screech, Clinch Victory: only the reaction Strikes that name it. B227: a
// concentrate action and Standing up too.)
const OWN_KINDS = new Set(["auditory", "healing", "concentrate", "stand", "linguistic", "emotion"]);

// (B227: a hit that disrupts the action unless the creature passes a save.)
function disruptedBy(state, reaction, result, mover) {
    if (!reaction?.disrupts || !(result?.degree >= (reaction.disrupts === "critical" ? CRITICAL_SUCCESS : SUCCESS))) return false;
    if (!reaction.disruptSave) return true;
    const rolled = rollCheck(state.rng, saveModifier(mover, reaction.disruptSave.statistic), reaction.disruptSave.dc);
    const roll = { ...rolled, degree: adjustedSaveDegree(mover, reaction.disruptSave.statistic, rolled.degree) };
    log(state, `  ${mover.name} ${roll.degree >= SUCCESS ? "keeps" : "loses"} its action (${reaction.disruptSave.statistic} save ${roll.total} vs DC ${reaction.disruptSave.dc})`);
    return roll.degree < SUCCESS;
}

// (A melee-built creature: its best melee Strike out-hits its best ranged one.)
export const meleeBuilt = (c) => {
    const best = (melee) => Math.max(0, ...(c.strikes ?? []).filter((strike) => !!strike.melee === melee).map((strike) => strike.bonus + (strike.damage ?? []).reduce((sum, part) => sum + (part.dice ?? 0) * ((part.die ?? 0) + 1) / 2 + (part.bonus ?? 0), 0)));
    return best(true) > best(false);
};

// The front line off the grid (2026-11-01, the user: "the fighter should have reactive strikes which would make getting to other PCs
// riskier"): a Stride to engage a creature that isn't melee-built — a caster, an archer, at the back — goes past its side's melee-built
// ones with a Reactive Strike that are free to stand in the way (in no Melee, or in the mover's own, as it Steps off and goes around):
// the move leaves squares in their reach (B123). Not those already beside the target, nor a flier past those on the ground. On the grid,
// the squares themselves say (grid-fight.js).
// (At the back: one not melee-built, or a caster — two or more spells of its own, the wizard with a staff.)
// (2026-11-03: not the spells a feat gives — Infernal Magic's innate Divine Lance and Fear, a devotion spell —: a fighter with them is still a
// fighter, and stood at the back it lost about a quarter of a level against a boss, on every such feat's rating.)
// (2026-11-03, the user: "Melee magus in front. Ranged Magus in back" — by its weapon: meleeBuilt decides, not its spells.)
export const backRow = (c) => !meleeBuilt(c) || (!c.spellstrike && (c.spells ?? []).filter((entry) => (!entry.kind || entry.kind === "spell") && !entry.fromFeat).length >= 2);
export function screenGuards(state, mover, target) {
    if (state.grid || !target || !backRow(target)) return [];
    const flier = fliesNow(mover);
    return state.list.filter((guard) => guard.side === target.side && guard !== target && isActive(guard) && canAct(guard) && !guard.cond?.fleeing
        && (guard.reactions?.aoo || (guard.reactionStrikes ?? []).length) && !backRow(guard) && !(flier && !fliesNow(guard))
        && (guard.meleeId === null || guard.meleeId === undefined || guard.meleeId === mover.meleeId)
        && !(target.meleeId !== null && target.meleeId !== undefined && guard.meleeId === target.meleeId));
}

export function provoke(state, mover, kind, among = null) {
    let disrupted = false;
    // (2026-11-05, Bone Burst: a necromancer's reaction as a foe beside one of its thralls moves, manipulates or shoots — a thrall destroyed
    // for its basic Reflex save of piercing. 2026-11-06: thralls are bodies (thralls.js): one beside the foe, the necromancer within
    // 30 feet of it; or, with no bodies (a count only), any foe within 30 feet.)
    if (["move", "manipulate", "ranged"].includes(kind) && !state.inBoneBurst) for (const c of state.list) {
        if (!c.boneBurst || c.side === mover.side || !isActive(c) || !canAct(c) || !(c.thralls > 0) || !canReact(c, "Bone Burst") || !isActive(mover) || distanceBetween(c, mover) > 30) continue;
        const bodies = thrallBodies(state, c);
        const beside = bodies.find((body) => sameMelee(body, mover) || distanceBetween(body, mover) <= 5);
        if (bodies.length && !beside) continue;
        const index = (c.spells ?? []).findIndex((entry) => entry.name === "Bone Burst");
        if (index < 0) continue;
        spendReaction(c, "Bone Burst");
        state.stats.reactions++;
        log(state, `  ${c.name} uses Bone Burst (a thrall destroyed)`);
        if (beside) destroyBody(state, beside); else c.thralls -= 1;
        state.inBoneBurst = true;
        castSpell(state, c, index, [mover.id]);
        state.inBoneBurst = false;
    }
    const own = OWN_KINDS.has(kind);
    // (A concentrate action provokes only the reactions that say so, B51: no Reactive Strike.)
    // (among: on the grid, the foes whose reach a move leaves — grid-fight.js.)
    for (const enemy of among ?? engagedEnemies(state, mover)) {
        if (!canAct(mover)) break;
        // (B302–B303: a reaction kept for Reactive Strikes, or another it has, counts — spent on its own reaction first.)
        if (!canReact(enemy, "*") || enemy.cond.fleeing) continue;
        // (2026-11-05, forced-use ratings: the rated feat's own reaction Strike ahead of Reactive Strike — a fighter's Hunting Snag rated
        // 0.00, never used.)
        const fits = (entry) => entry.triggers.includes(kind) || (kind === "move" && entry.triggers.includes("leave"));
        const forcedFirst = (enemy.reactionStrikes ?? []).some((entry) => entry.featForced && fits(entry) && canReact(enemy, entry.name));
        if (enemy.reactions?.aoo && !own && !forcedFirst) {
            const strike = bestMeleeStrike(enemy, mover);
            if (!strike || !canReact(enemy, "Reactive Strike")) continue;
            spendReaction(enemy, "Reactive Strike");
            state.stats.reactions++;
            log(state, `  ${enemy.name} Attack of Opportunity`);
            // (2026-11-07, Reactive Interference: a PC beside the foe disrupts its reaction — at once for a foe of its level or lower, else an
            // attack roll against its AC (reaction).)
            const interferer = state.list.find((other) => other.reactiveInterference && other.side !== enemy.side && isActive(other) && sameMelee(other, enemy) && canReact(other, "Reactive Interference"));
            if (interferer) {
                spendReaction(interferer, "Reactive Interference");
                const own = bestMeleeStrike(interferer, enemy) ?? (interferer.strikes ?? [])[0];
                const natural = state.rng.d20();
                const stops = (enemy.level ?? 0) <= (interferer.level ?? 0) || (own && degreeOf(natural + attackModifier(state, interferer, enemy, own, 0, { history: [] }), armorClass(enemy, { ranged: !own.melee }), natural) >= SUCCESS);
                log(state, `  ${interferer.name} uses Reactive Interference${stops ? `: ${enemy.name}'s reaction is disrupted` : " (fails)"}`);
                if (stops) continue;
            }
            // (B176, Call to Arms: an ally that uses the Reactive Strike it gave is immune to it afterward.)
            if (enemy.grantedAoo?.usedOnce) (state.byId.get(enemy.grantedAoo.by).grantAooImmune ??= new Set()).add(enemy.id);
            const result = performStrike(state, enemy, mover, strike, { reaction: true, trigger: kind });
            if (result?.degree === CRITICAL_SUCCESS && kind === "manipulate") disrupted = true;
            continue;
        }
        // (B123: "attempts to move away", "leaves a square within its reach": a move out of its Melee.)
        const reaction = (enemy.reactionStrikes ?? []).find((entry) => fits(entry) && (!forcedFirst || entry.featForced));
        const result = reaction ? reactionStrikeAt(state, enemy, mover, reaction, kind) : null;
        // (B96: "If the attack is a critical hit …, it disrupts that action": a critical hit only.)
        if (disruptedBy(state, reaction, result, mover)) disrupted = true;
    }
    // (B225: from afar, a ranged Strike within its distance — Disruptive Screech's 30 feet: the bands, as a trigger's.)
    // (B242, Lurking Death: a teleport to the creature first, then a melee Strike — any kind it names, from within its distance.)
    for (const enemy of state.list) {
        if (!canAct(mover)) break;
        if (enemy.side === mover.side || !isActive(enemy) || sameMelee(enemy, mover) || !canReact(enemy, "*") || enemy.cond.fleeing) continue;
        const reaction = (enemy.reactionStrikes ?? []).find((entry) => entry.within > 10 && (entry.teleport ? entry.triggers.includes(kind) || (kind === "move" && entry.triggers.includes("leave")) : own && entry.triggers.includes(kind)));
        if (!reaction || !(reaction.within >= 60 || mover.band !== "far" || enemy.band === "far")) continue;
        const result = reactionStrikeAt(state, enemy, mover, reaction.teleport ? { ...reaction, step: true } : { ...reaction, ranged: true }, kind);
        if (disruptedBy(state, reaction, result, mover)) disrupted = true;
    }
    // Tentacle Trip, Ectoplasmic Filaments, Baleful Gaze: a reaction with results of its own (B51). One that leaves the creature
    // unable to act, or held, stops what it was doing.
    for (const enemy of state.list) {
        if (enemy.side === mover.side || !isActive(enemy) || !canAct(mover)) continue;
        if (provokedReaction(state, enemy, mover, kind) && (!canAct(mover) || mover.cond.grabbed || mover.cond.restrained || mover.cond.immobilized || (kind === "move" && mover.cond.prone))) disrupted = true;
    }
    return disrupted;
}

export function bestMeleeStrike(attacker, target) {
    let best = null;
    let bestValue = -Infinity;
    for (const strike of attacker.strikes ?? []) {
        if (!strike.melee || !strikeUsable(attacker, strike)) continue;
        const value = strike.bonus * 2 + expectedHitDamage(attacker, strike, target, false);
        if (value > bestValue) {
            bestValue = value;
            best = strike;
        }
    }
    return best;
}

// Movement. move: { kind: "engage", targetId } | { kind: "toNear" } | { kind: "toFar" } | { kind: "leave" }
// A stance that lasts until it moves (B137: Cower's "until the pusk moves from its current space", Entrench's "… as soon as the bastion
// archon uses another move action"): ended as it moves.
function endMoveEffects(state, c) {
    for (const entry of (c.selfEffects ?? []).filter((self) => self.endsOnMove)) {
        for (const effect of (c.effects ?? []).filter((active) => active.key === `self:${entry.name}`)) {
            removeEffect(c, effect);
            log(state, `  ${c.name}'s ${entry.name} ends as it moves`);
        }
    }
}

export function stride(state, c, move) {
    if (!canMove(c)) return;
    // (A Stride, Fly or Swim this turn — Agitate's.)
    c.movedThisTurn = true;
    // (Dispelling Globe: immobile — left behind.)
    for (const entry of c.defences ?? []) if (entry.kind === "globe") entry.left = true;
    // (Incorporeal, space.js: out of the floor with its first move — rising where it is, or on to where it goes.)
    if (c.insideObject) emerge(state, c);
    if (move.kind === "rise") return;
    if (state.grid && c.square && GRID_MOVES.has(move.kind)) return gridStride(state, c, move);
    endMoveEffects(state, c);
    // Grapple: "unless you move".
    releaseGrabs(state, c);
    // (Agitate, 2026-10-22: a Stride to another space beside the same foes — it stays in its Melee; the reactions to a move from beside them,
    // as any Stride's.)
    if (move.kind === "around") {
        if (!(move.safe || mobileStride(c, move)) && c.meleeId !== null && c.meleeId !== undefined) provoke(state, c, "move");
        if (canAct(c)) log(state, `  ${c.name} Strides around its foes`);
        return;
    }
    const leavingMelee = c.meleeId !== null && !(move.kind === "engage" && state.byId.get(move.targetId)?.meleeId === c.meleeId);
    // (B117: those it moves away from, for No Escape.)
    // (B302, Mobility: a short Stride triggers no reactions.)
    const safe = move.safe || mobileStride(c, move);
    const left = leavingMelee && !safe ? engagedEnemies(state, c) : [];
    if (leavingMelee && !safe) {
        const disrupted = provoke(state, c, "move");
        if (!canAct(c)) return;
        if (disrupted) {
            log(state, `  ${c.name}'s move is disrupted`);
            return;
        }
    }
    if (move.kind === "sink") {
        sinkInto(state, c);
        return;
    }
    if (left.length && move.kind !== "leave") {
        strideTo(state, c, move);
        followAnswers(state, c, left);
        return;
    }
    strideTo(state, c, move);
}

// A Stride on the square grid (2026-10-21, grid-fight.js): its way, as far as its Speed takes it — toward a creature until it reaches it,
// out of the foes' reach, or as far off as it gets. Each foe whose reach it leaves on the way (where it stands, and each square it passes)
// gets its reactions as it leaves that square, once; a hit that disrupts the move, or one that drops it, stops it there.
const GRID_MOVES = new Set(["engage", "approach", "toNear", "toFar", "vantage"]);
function gridStride(state, c, move) {
    // (2026-10-22, under water without a swim Speed: Swim — Athletics, how far on a success; void.js.)
    const swum = swimCheck(state, c);
    if (swum === null) return;
    let plan = planStride(state, c, move, swum);
    const start = c.square.join(",");
    // (2026-10-22, the battlefields: the next step a closed gate — forced or broken —, or a climb — up or down a ledge, onto an incline —:
    // that, not a Stride.)
    if (plan?.next && !fliesNow(c) && (!plan.end || plan.end === start) && obstacleNext(state, c, plan) === "breach") {
        breachGate(state, c, gateOnStep(state, c, plan.next));
        return;
    }
    if (plan?.next && !fliesNow(c) && (!plan.end || plan.end === start) && climbStep(state, c, start, plan.next)) {
        climb(state, c, start, plan.next);
        return;
    }
    if (!plan?.end || plan.end === start) {
        log(state, `  ${c.name} finds no way to move`);
        return;
    }
    // (Uneven ground or a narrow surface on its way, or under it: a Balance first.)
    if (state.grid.footing?.size && !fliesNow(c)) {
        plan = balanceAlong(state, c, plan);
        if (!plan) return;
    }
    endMoveEffects(state, c);
    releaseGrabs(state, c);
    const left = engagedEnemies(state, c);
    const safe = move.safe || mobileStride(c, move);
    const provoked = new Set();
    for (const square of plan.way.slice(0, -1)) {
        if (safe) break;
        c.square = squareOf(square);
        const threats = state.list.filter((enemy) => enemy.side !== c.side && isActive(enemy) && enemy.square && !provoked.has(enemy) && gridReaches(enemy, c));
        if (!threats.length) continue;
        regroup(state);
        for (const enemy of threats) provoked.add(enemy);
        const disrupted = provoke(state, c, "move", threats);
        if (!canAct(c) || !isActive(c) || disrupted) {
            if (disrupted && isActive(c)) log(state, `  ${c.name}'s move is disrupted`);
            regroup(state);
            return;
        }
    }
    const target = move.targetId ? state.byId.get(move.targetId) : null;
    moveOnGrid(state, c, plan.end, plan.z);
    // (The sky: this Stride its Fly — the hover's action back.)
    flewThisTurn(c);
    const feet = (plan.way.length - 1) * 5;
    log(state, `  ${c.name} Strides${target ? ` toward ${target.name}` : move.kind === "toFar" ? " away" : " off"} (${plan.end}${target && sameMelee(c, target) ? ", in reach" : ""}, about ${feet} feet)`);
    if (target && sameMelee(c, target)) {
        approachAnswers(state, c);
        for (const enemy of engagedEnemies(state, c)) if (isActive(c) && canAct(c)) withdrawAnswer(state, enemy, c, { approach: true });
    }
    const behind = left.filter((enemy) => !sameMelee(enemy, c));
    if (behind.length && !safe) followAnswers(state, c, behind);
}

// --- Battlefields (2026-10-22, the user's battlefields: battlefields.js makes them, grid.js and grid-fight.js the geometry) -----------------

// A fall of `feet` (PF2e: half the distance in bludgeoning damage, prone when it takes any). A flier doesn't fall (it flies). Off an edge
// (edge: the square it fell from), Grab an Edge first — its reaction, the better of Acrobatics and Reflex against the Climb DC: caught, back
// on the edge, prone. Further than the battlefield lets it come back from this fight (map.fallOut — Dropoff's chasm): out of the fight.
export function fall(state, c, feet, { edge = null } = {}) {
    if (!isActive(c) || !(feet > 5) || fliesNow(c)) return;
    const dc = Number(state.grid?.climbDC) || 15;
    if (edge && canReact(c, "Grab an Edge") && !c.cond.grabbed && !c.cond.restrained) {
        spendReaction(c, "Grab an Edge");
        const natural = state.rng.d20();
        const caught = degreeOf(natural + Math.max(skillValue(c, "acrobatics"), saveModifier(c, "reflex")), dc, natural) >= SUCCESS;
        log(state, `  ${c.name} tries to Grab an Edge: ${caught ? "caught" : "misses"}`);
        if (caught) {
            moveOnGrid(state, c, edge.join(","));
            applyCondition(state, c, "prone", null, null, null);
            return;
        }
    }
    const damage = Math.floor(feet / 2);
    log(state, `  ${c.name} falls ${feet} feet`);
    applyDamage(state, c, [{ type: "bludgeoning", amount: damage, persistent: false, precision: false }], {});
    if (isActive(c)) applyCondition(state, c, "prone", null, null, null);
    if (feet > (Number(state.grid?.fallOut) || Infinity) && c.status === ACTIVE) leaveField(state, c, { fell: true });
}

// Hit, or a failed save, on uneven ground or a narrow surface: a Reflex save at its Balance DC, or it falls — prone on uneven ground, off a
// narrow surface (dropOffEdge: down beside it).
export function footingShaken(state, c) {
    const footing = c.footing;
    if (!footing || !isActive(c) || fliesNow(c)) return;
    const natural = state.rng.d20();
    if (degreeOf(natural + saveModifier(c, "reflex"), Number(footing.dc) || 15, natural) >= SUCCESS) return;
    if (footing.kind === "narrow") {
        const from = [...c.square];
        const drop = dropOffEdge(state, c);
        log(state, `  ${c.name} loses its footing`);
        if (drop) fall(state, c, drop, { edge: from });
        else applyCondition(state, c, "prone", null, null, null);
        return;
    }
    log(state, `  ${c.name} loses its footing`);
    applyCondition(state, c, "prone", null, null, null);
}

// A step that takes a Climb: more than 5 feet up or down, or onto an incline.
function climbStep(state, c, from, to) {
    const [fx, fy] = squareOf(from);
    const [tx, ty] = squareOf(to);
    const n = spaceOfGrid(c);
    return isClimb(groundZ(state.grid, fx, fy, n), groundZ(state.grid, tx, ty, n)) || footingAt(state.grid, tx, ty, n)?.kind === "incline";
}

// A Climb (PF2e): Athletics against the Climb DC (an incline's own), 5 feet up or down — 10 on a critical success, and 5 more for each 20
// feet of Speed past 20 —; a critical failure a fall (prone, from as high as it got). Halfway up a ledge it hangs in the square below it,
// that high (c.elevation, off-guard: combatant.js); at the top, on it.
function climb(state, c, from, to) {
    c.movedThisTurn = true;
    const [fx, fy] = squareOf(from);
    const [tx, ty] = squareOf(to);
    const n = spaceOfGrid(c);
    const low = groundZ(state.grid, fx, fy, n);
    const high = groundZ(state.grid, tx, ty, n);
    const incline = footingAt(state.grid, tx, ty, n)?.kind === "incline" ? footingAt(state.grid, tx, ty, n) : null;
    // (A square's own Climb DC — a gate's — else the battlefield's.)
    const own = Math.max(Number(state.grid.climbDCs?.get(from)) || 0, Number(state.grid.climbDCs?.get(to)) || 0);
    const dc = Number(incline?.dc ?? (own || state.grid.climbDC)) || 15;
    const natural = state.rng.d20();
    const degree = degreeOf(natural + skillValue(c, "athletics") - statusPenalty(c, "skill"), dc, natural);
    const reach = 5 + Math.max(0, Math.floor(((Number(c.speed) || 25) - 20) / 20)) * 5 + (degree === CRITICAL_SUCCESS ? 5 : 0);
    if (degree === CRITICAL_FAILURE) {
        const height = Number(c.elevation) || 0;
        c.elevation = 0;
        c.climbing = null;
        log(state, `  ${c.name} Climbs: critical failure, it falls`);
        regroup(state);
        if (height > 5) fall(state, c, height);
        else applyCondition(state, c, "prone", null, null, null);
        return;
    }
    if (degree === FAILURE) {
        log(state, `  ${c.name} Climbs: no headway`);
        return;
    }
    // (An incline: one Climb onto it.)
    if (incline || Math.abs(high - low) <= 5) {
        c.climbing = null;
        moveOnGrid(state, c, to);
        log(state, `  ${c.name} Climbs onto ${to}`);
        return;
    }
    // (A ledge: up from the bottom square, or down from the top — hanging in the lower of the two squares meanwhile.)
    const up = high > low;
    const bottom = up ? from : to;
    const top = up ? to : from;
    const rise = Math.abs(high - low);
    const progress = (c.climbing?.top === top ? c.climbing.progress : up ? 0 : rise) + (up ? reach : -reach);
    if (up ? progress >= rise : progress <= 0) {
        c.climbing = null;
        c.elevation = 0;
        moveOnGrid(state, c, up ? top : bottom);
        log(state, `  ${c.name} Climbs ${up ? "up onto" : "down to"} ${up ? top : bottom}`);
        return;
    }
    c.climbing = { top, bottom, progress };
    c.elevation = progress;
    moveOnGrid(state, c, bottom);
    log(state, `  ${c.name} Climbs (${progress} of ${rise} feet)`);
}

// A closed gate in a creature's way: Force Open (Athletics against its DC — 2 harder once jammed —, the attack trait: success, open;
// critical failure, jammed) or a Strike at it (its best melee Strike, against AC 0; past its Hardness, off its Hit Points: at 0, broken),
// whichever does more toward getting through.
export function breachGate(state, c, gate) {
    if (!gate?.closed || !canAct(c)) return;
    const { force, strike } = breachOdds(c, gate);
    const weapon = (c.strikes ?? []).filter((option) => option.melee && strikeUsable(c, option)).sort((a, b) => expectedStrikeDamage(b, { critical: true }).reduce((sum, part) => sum + part.amount, 0) - expectedStrikeDamage(a, { critical: true }).reduce((sum, part) => sum + part.amount, 0))[0];
    if (weapon && strike > force) {
        strikeObject(state, c, gate, weapon);
        return;
    }
    const penalty = multipleAttackPenalty({}, c.attacksThisTurn ?? 0);
    c.attacksThisTurn = (c.attacksThisTurn ?? 0) + 1;
    c.tookCover = false;
    const natural = state.rng.d20();
    const degree = degreeOf(natural + skillValue(c, "athletics") - penalty - statusPenalty(c, "skill") - (gate.jammed ? 2 : 0), gate.forceDC, natural);
    if (degree >= SUCCESS) {
        openGate(state, gate, `  ${c.name} Forces Open the ${gate.name}`);
        return;
    }
    if (degree === CRITICAL_FAILURE) gate.jammed = true;
    log(state, `  ${c.name} tries to Force Open the ${gate.name}: ${degree === CRITICAL_FAILURE ? "critical failure, it jams" : "failure"}`);
}

// A Strike at a battlefield's object (a gate, a pillar): against its AC, past its Hardness, off its Hit Points — at 0, a gate breaks
// open, a pillar falls (away from the striker).
export function strikeObject(state, c, object, strike) {
    const attacks = c.attacksThisTurn ?? 0;
    c.attacksThisTurn = attacks + 1;
    c.tookCover = false;
    const natural = state.rng.d20();
    const degree = degreeOf(natural + strike.bonus - multipleAttackPenalty(strike, attacks) - statusPenalty(c, "melee"), object.ac ?? 0, natural);
    if (degree < SUCCESS) {
        log(state, `  ${c.name} ${strike.name} → the ${object.name}: misses`);
        return;
    }
    const damage = rollStrikeDamage(state.rng, strike, { critical: degree === CRITICAL_SUCCESS }).reduce((sum, part) => sum + (part.persistent ? 0 : part.amount), 0);
    const taken = Math.max(0, damage - (object.hardness ?? 0));
    object.hp = Math.max(0, object.hp - taken);
    log(state, `  ${c.name} ${strike.name} → the ${object.name}: ${degree === CRITICAL_SUCCESS ? "critically hits" : "hits"} for ${taken} (${object.hp}/${object.maxHp})`);
    if (object.hp > 0) return;
    if (object.kind === "gate") openGate(state, object, `  The ${object.name} breaks`);
    else if (object.kind === "pillar") pillarFalls(state, object, pillarLine(state.grid, c.square, object), c);
}

// A gate open (forced or broken): its squares passage, on the ground.
function openGate(state, gate, line) {
    gate.closed = false;
    for (const square of gate.squares) {
        state.grid.heights?.delete(square);
        state.grid.climbDCs?.delete(square);
    }
    log(state, line);
    regroup(state);
}

// Knocking over a pillar (Pillars): Athletics against its DC, the attack trait; on a success it falls away from the creature.
export function toppleObject(state, c, pillar) {
    if (!pillar || pillar.fallen || !canAct(c)) return;
    const penalty = multipleAttackPenalty({}, c.attacksThisTurn ?? 0);
    c.attacksThisTurn = (c.attacksThisTurn ?? 0) + 1;
    c.tookCover = false;
    const natural = state.rng.d20();
    const degree = degreeOf(natural + skillValue(c, "athletics") - penalty - statusPenalty(c, "skill"), pillar.dc, natural);
    if (degree < SUCCESS) {
        log(state, `  ${c.name} tries to knock over the ${pillar.name}: ${degree === CRITICAL_FAILURE ? "critical failure" : "failure"}`);
        return;
    }
    log(state, `  ${c.name} knocks over the ${pillar.name}`);
    pillarFalls(state, pillar, pillarLine(state.grid, c.square, pillar), c);
}

// A pillar falling (the user: "fall in a line as long as they're tall"): everyone in the line, a basic Reflex save at the level's
// DC for twice a moderate Strike's damage of its level, bludgeoning; the pillar and the line rubble (difficult terrain).
export function pillarFalls(state, pillar, line, by = null) {
    pillar.fallen = true;
    pillar.hp = 0;
    const [square] = pillar.squares;
    state.grid.blocked.delete(square);
    for (const rubble of [square, ...line]) state.grid.difficult.set(rubble, Math.max(state.grid.difficult.get(rubble) ?? 1, 2));
    const level = Number(state.grid.level) || 1;
    const dc = levelDC(level);
    const damage = 2 * moderate("damage", level);
    const struck = new Set(line);
    for (const target of state.list) {
        if (!isActive(target) || !target.square || !squaresOf(target).some((square) => struck.has(square)) || fliesNow(target)) continue;
        const natural = state.rng.d20();
        const degree = adjustedSaveDegree(target, "reflex", degreeOf(natural + saveModifier(target, "reflex"), dc, natural));
        const amount = Math.floor(damage * [2, 1, 0.5, 0][degree]);
        log(state, `  The ${pillar.name} falls on ${target.name}: ${["critical failure", "failure", "success", "critical success"][degree]}`);
        if (amount > 0) applyDamage(state, target, [{ type: "bludgeoning", amount, persistent: false, precision: false }], { source: by });
    }
    regroup(state);
}

// Uneven ground or a narrow surface on a Stride's way (or under it): a Balance — Acrobatics against the hardest's DC. Success: on its way
// (paths count such ground as difficult terrain already); failure: it stops short of it (or stays put, on it); critical failure: it falls
// at the first such square — prone on uneven ground, off a narrow surface —, and its turn ends. The plan to carry on, or null.
function balanceAlong(state, c, plan) {
    const footing = (square) => {
        const here = state.grid.footing.get(square);
        return here && here.kind !== "incline" ? here : null;
    };
    const ahead = plan.way.slice(1);
    const first = ahead.findIndex((square) => footing(square));
    if (first < 0 && !c.footing) return plan;
    const dc = Math.max(Number(c.footing?.dc) || 0, ...ahead.map((square) => Number(footing(square)?.dc) || 0));
    const natural = state.rng.d20();
    const degree = degreeOf(natural + skillValue(c, "acrobatics") - statusPenalty(c, "skill"), dc, natural);
    if (degree >= SUCCESS) return plan;
    if (degree === FAILURE) {
        log(state, `  ${c.name} Balances: failure, it keeps still`);
        if (c.footing || first <= 0) return null;
        const way = plan.way.slice(0, first + 1);
        return { ...plan, way, end: way[way.length - 1] };
    }
    const at = first >= 0 ? ahead[first] : c.square.join(",");
    const from = [...c.square];
    moveOnGrid(state, c, at);
    log(state, `  ${c.name} Balances: critical failure, it falls`);
    c.actionsLeft = 0;
    if (footing(at)?.kind === "narrow" || c.footing?.kind === "narrow") {
        const drop = dropOffEdge(state, c);
        if (drop) fall(state, c, drop, { edge: from });
        else applyCondition(state, c, "prone", null, null, null);
    } else applyCondition(state, c, "prone", null, null, null);
    return null;
}

// No Escape, Reactive Pursuit (B117): a creature that moved away from monsters with one, followed — each Strides after it and stays in its
// reach, when it's as fast and holds no one (Pursuing Strike's Strike after). A Step too; not a move that triggers no reactions.
function followAnswers(state, mover, left) {
    for (const enemy of left) {
        const rule = enemy.follow;
        if (!rule || !isActive(enemy) || !isActive(mover) || sameMelee(enemy, mover)) continue;
        if (!canReact(enemy, rule.name) || !canAct(enemy) || !canMove(enemy) || enemy.cond.fleeing || (rule.prey && enemy.prey !== mover.id)) continue;
        // (B242, Primal Hunt: a teleport, whatever its Speed.)
        if ((!rule.teleport && (enemy.speed ?? 25) < (mover.speed ?? 25)) || state.list.some((other) => other.grabbedBy === enemy.id)) continue;
        spendReaction(enemy, rule.name);
        log(state, `  ${enemy.name} uses ${rule.name}`);
        if (rule.teleport) {
            engage(state, enemy, mover);
            log(state, `  ${enemy.name} teleports to ${mover.name}`);
        } else stride(state, enemy, { kind: "engage", targetId: mover.id });
        const strike = rule.strike && sameMelee(enemy, mover) && canAct(enemy) ? bestMeleeStrike(enemy, mover) : null;
        if (strike) performStrike(state, enemy, mover, strike, { reaction: true });
    }
}

function strideTo(state, c, move) {
    if (move.kind === "engage") {
        const target = state.byId.get(move.targetId);
        if (!target || !isActive(target)) return;
        // (The front line, screenGuards': a Stride past the guards to one behind them sets off their Reactive Strikes.)
        const screen = screenGuards(state, c, target);
        if (screen.length) {
            const disrupted = provoke(state, c, "move", screen);
            if (!isActive(c) || !canAct(c)) return;
            if (disrupted) {
                log(state, `  ${c.name}'s move is disrupted`);
                return;
            }
        }
        engage(state, c, target);
        log(state, `  ${c.name} Strides to engage ${target.name}`);
        // (Telekinetic Defense, Wing Rebuff, B81: a reaction Strike as it comes into their reach.)
        approachAnswers(state, c);
        // (B116, Scurry, Flit Back: a reaction that moves off as it comes beside them.)
        for (const enemy of engagedEnemies(state, c)) if (isActive(c) && canAct(c)) withdrawAnswer(state, enemy, c, { approach: true });
        // Map objectives: it's where the target is now.
        if (isMapObjective(state.objective)) {
            moveTo(c, target);
            leftItem(state, c);
        }
        // Escalation Regions (E1, E3): in or out of them as the target is.
        if (c.regionFeet && target.regionFeet) c.regionFeet = structuredClone(target.regionFeet);
    } else if (move.kind === "approach") {
        // Toward a creature, or a dropped item (targetId "item"), too far to reach this Stride.
        const item = state.objective?.item;
        const target = move.targetId === "item" ? (item?.dropped ? { name: "the item", areaFeet: item.area, exitFeet: item.exit } : null) : state.byId.get(move.targetId);
        if (!target || (move.targetId !== "item" && !isActive(target))) return;
        leaveMelee(state, c, c.band === "engaged" ? "near" : c.band);
        approach(state, c, target);
        leftItem(state, c);
    } else if (move.kind === "outOf") {
        leaveMelee(state, c, c.band === "engaged" ? "near" : c.band);
        strideOutOf(state, c, move.region);
    } else if (move.kind === "toGong") {
        leaveMelee(state, c, c.band === "engaged" ? "near" : c.band);
        strideToGong(state, c);
    } else if (move.kind === "toArea" || move.kind === "toExit") {
        leaveMelee(state, c, c.band === "engaged" ? "near" : c.band);
        moveToward(state, c, move.kind === "toArea" ? "area" : "exit");
        leftItem(state, c);
    } else if (move.kind === "toItem") {
        const item = state.objective?.item;
        if (!item?.dropped) return;
        // The Melee where the item fell, if it's still there; otherwise its band.
        const foe = item.meleeId !== null ? [...(state.melees.get(item.meleeId) ?? [])].map((id) => state.byId.get(id)).find((other) => other.side !== c.side && isActive(other)) : null;
        if (foe) engage(state, c, foe);
        else leaveMelee(state, c, item.band);
        reachItem(state, c);
    } else if (move.kind === "toNear") {
        leaveMelee(state, c, "near");
        log(state, `  ${c.name} Strides to near`);
    } else if (move.kind === "toFar") {
        leaveMelee(state, c, "far");
        log(state, `  ${c.name} Strides to far`);
    } else if (move.kind === "leave") {
        leaveField(state, c);
    }
}

// Incorporeal (space.js): into the floor — out of its Melee and everyone's reach, its turn over (it can't affect anything outside).
function sinkInto(state, c) {
    releaseGrabs(state, c);
    c.insideObject = { round: state.round };
    leaveMelee(state, c, c.band === "far" ? "far" : "near");
    c.actionsLeft = 0;
    log(state, `  ${c.name} sinks into the floor (incorporeal: out of reach)`);
}

// Out of the floor again, where it is (on the grid, in the Melee of any foe beside its square).
export function emerge(state, c) {
    c.insideObject = null;
    c.emerging = false;
    log(state, `  ${c.name} rises out of the floor`);
    if (state.grid && c.square) regroup(state);
}

// (2026-10-22, Foresight: the caster's reaction as a foe's hostile roll comes at its creature — made twice, the worse kept for an attack,
// the better for the creature's save.)
export function foresightReact(state, target, hostile) {
    const entry = defenceOf(target, "foresight");
    const warder = entry ? state.byId.get(entry.by) : null;
    if (!entry || !hostile || hostile.side === target.side || !warder || !isActive(warder) || !canAct(warder) || !canReact(warder, entry.spell)) return false;
    spendReaction(warder, entry.spell);
    log(state, `  ${warder.name} reacts with ${entry.spell} for ${target.name}`);
    return true;
}

// (2026-10-22, Bewilder: a flat check before each hostile action — DC 6, 11 on a critical failure —; failed, the action's lost.)
export function bewilderFails(state, c) {
    const held = (c?.hindrances ?? []).filter((entry) => entry.kind === "bewildered");
    if (!held.length) return false;
    const dc = Math.max(...held.map((entry) => entry.flat ?? 6));
    if (flatCheck(state.rng, dc) >= SUCCESS) return false;
    log(state, `  ${c.name} is bewildered and holds back (DC ${dc} flat check)`);
    return true;
}

export function leaveField(state, c, { banished = false, fell = false, drowned = false } = {}) {
    releaseGrabs(state, c);
    releaseAllSwallowed(state, c, "is freed");
    leaveMelee(state, c, "gone");
    c.status = FLED;
    // (2026-10-22, Banishment: sent to its home plane — gone, not run off: no help fetched, no rout. A fall it won't climb back from this
    // fight — a battlefield's chasm — the same.)
    if (banished || fell) c.banished = true;
    log(state, `  ${c.name} ${banished ? "is banished" : drowned ? "sinks, unconscious, out of the fight" : fell ? "falls out of the fight" : "leaves the battlefield"}`);
    // A runner (E1): gone to fetch help.
    if (!banished && !fell && c.alarm === "runner" && state.escalation && !state.escalation.alarm.raised) {
        c.ranForHelp = true;
        raiseAlarm(state, c);
    }
    state.pendingEvents.push({ type: "fled", who: c });
}

export function step(state, c) {
    if (!canMove(c) || !canStepOut(state, c)) return false;
    endMoveEffects(state, c);
    releaseGrabs(state, c);
    const left = engagedEnemies(state, c);
    // (On the grid: to a square 5 feet off out of every foe's reach.)
    if (state.grid && c.square) moveOnGrid(state, c, planStep(state, c)?.end);
    else leaveMelee(state, c, "near");
    log(state, `  ${c.name} Steps away`);
    followAnswers(state, c, left);
    return true;
}

export function stand(state, c) {
    // (B227, Tail Sweep: a reaction Strike at Standing up.)
    const disrupted = provoke(state, c, "move") || (canAct(c) && provoke(state, c, "stand"));
    if (!canAct(c)) return;
    if (disrupted) {
        log(state, `  ${c.name} fails to stand`);
        return;
    }
    c.cond.prone = false;
    log(state, `  ${c.name} Stands`);
}

export function raiseShield(state, c) {
    if (c.shield && !c.shield.broken) {
        c.shield.raised = true;
        log(state, c.shield.spell ? `  ${c.name} casts ${c.shield.name}` : `  ${c.name} Raises a Shield`);
        // (Mounted Shield: its mount behind it too.)
        const mount = c.mountedShield && c.mountId ? state.byId?.get(c.mountId) : null;
        if (mount) mount.borrowedShield = c.shield;
    }
}

export { kill as killCreature, log };

// Rend: the listed Strike's damage again, automatically, after two hits with it on the same enemy this round.
export function performRend(state, attacker, target, strike) {
    const instances = rollStrikeDamage(state.rng, strike, { critical: false, penalty: (strike.melee ? attacker.cond.enfeebled : 0) - effectBonus(attacker, "damage") }).map((instance) => ({ ...instance, context: strikeContext(attacker, strike) }));
    const dealt = applyDamage(state, target, instances, { source: attacker, physical: true });
    log(state, `  ${attacker.name} rends ${target.name} for ${dealt}`);
    attacker.rendUsed = true;
}

// Interact to pick up a dropped weapon, or to change grip after a Disarm weakened it.
export function interact(state, c, what, strikeName) {
    provoke(state, c, "manipulate");
    if (!canAct(c)) return;
    if (what === "pickup") {
        c.dropped?.delete(strikeName);
        log(state, `  ${c.name} picks up its ${strikeName}`);
    } else if (what === "regrip") {
        c.weakGrip?.delete(strikeName);
        log(state, `  ${c.name} gets a firm grip on its ${strikeName}`);
    }
}

// (2026-11-27) A damage formula's roll ("3d8+4[bludgeoning]", "2d6"), for the NCFILL2 fills.
export function rollFormula(state, formula) {
    let total = 0;
    for (const m of String(formula).replace(/\[[^\]]*\]/g, "").matchAll(/([+-]?)\s*(\d+)(?:d(\d+))?/g)) {
        const sign = m[1] === "-" ? -1 : 1;
        if (m[3]) { for (let i = 0; i < Number(m[2]); i++) total += sign * (1 + Math.floor(state.rng.next() * Number(m[3]))); }
        else total += sign * Number(m[2]);
    }
    return Math.max(0, total);
}
