// One simulated fight from a snapshot.

import { createRng } from "./rng.js";
import { CRITICAL_FAILURE, CRITICAL_SUCCESS, FAILURE, degreeOf, flatCheck, rollCheck, SUCCESS } from "./checks.js";
import { removeFromSpace as removeFromSpaceIL } from "./space.js";
import { ACTIVE, DEAD, DOWN, FLED, PENDING, SURRENDERED, canAct, canMove, createCombatant, effectBonus, isActive, isOffGuard, keepPermanent, saveModifier, statusPenalty, strikeUsable } from "./combatant.js";
import { distanceBetween, engage, engagedEnemies, isIncorporeal, leaveMelee, sameMelee, stridesToEngage } from "./space.js";
import { reaches as gridReach } from "./grid.js";
import { gridStrides, placeArrival, pullSquare, regroup, setUpGrid } from "./grid-fight.js";
import { parseDamage } from "../../../pf2e-resolution-core/src/index.js";
import { rollFormula, applyDamage, castAnswers, creditPersistent, dealDamage, expectedHitDamage, interact, finishRegenerating, spellStops, strikeStops, takeCover, toppleObject, killCreature, leaveField, performRend, performStrike, provoke, raiseShield, recoveryCheck, releaseGrabs, stand, step, stride, turnEndAnswers, turnStartAnswers } from "./actions.js";
import { featTriggers } from "./triggers.js";
import { canReact, hasOwnEffect, spendReaction, chargeOn, chargeStrike, deltasFor, ducksFromCoverFire, grantAooAllies, multiStrikeOrder, fastHealingNow, isUndead, regenerating, rolledStrikes, strikeNamed, sweepActionIndex, withExtraDamage } from "./abilities.js";
import { adjustInstance, adjustPart, rollPersistent, rollStrikeDamage, strikeContext } from "./damage.js";
import { MORALE_RULES, mergeMoraleRules } from "./morale-rules.js";
import { checkCantAffect, defaultMoraleProfile, fleeingAtTurnStart, helpArrives, initMorale, moraleRecovery, partyAdvantage, processMorale, routReady } from "./morale.js";
import { createObjective, endOfRoundObjective, performTask, settleObjectiveAfterLoss, settleObjectiveAfterWin, updateObjective } from "./objectives.js";
import { bestCastNow, bestOffense, chooseAction, computeThreats, guessRole } from "./planner.js";
import { canCast, rageTriggers, outsideTargets, poolReady, agitationTurnEnd, atCastRank, duplicateTurnEnd, heldTurnStart, hinderTurnEnd, markTurnStart, regretTurnEnd, spellReactions, spendPool, applyAuras, provokedReaction, touchRetaliation, applyCondition, saveEndsAtTurnEnd, applyConstantSpells, applyHeal, applyStrikeRider, battleMedicine, bothHitRider, castPlan, castSpell, conditionLostAnswers, describeSpell, endConditions, endWhileConditions, expireTimers, exploitVulnerability, grabTurnAnswers, hexSustains, initiativeReactions, overdrive, ownTurnStart, retch, rollCount, rollInstances, triggerRiders, turnStartReactions } from "./spells.js";
import { applyEffect, removeEffect } from "./effects.js";
import { chooseToggles } from "./toggles.js";
import { allyAdvance, bannersInspiration, pincerAttack, setUp, strikeHard } from "./commander.js";
import { shiftImmanence, sparkAtInitiative, transcend } from "./exemplar.js";
import { isMapObjective, mapOutcome, pickUpItem, placeOnMap } from "./map-objectives.js";
import { checkEscalations, dangerAtRoundEnd, setUpEscalations, soundGong, startDanger } from "./escalations.js";
import { activateHazard, disableHazard, isHazard, setUpHazards, triggererOf } from "./hazards.js";
import { zoneTurn } from "./zones.js";
import { activateSummons, summonTurnStart } from "./summons.js";
import { spawnThrallField, thrallsAtStart, amalgamate, spendThrall, thrallAuraTurnEnd, thrallForSpell, thrallStrikes } from "./thralls.js";
import { lastingTurnStart } from "./lasting.js";
import { noteStatesTurnStart } from "./note-states.js";
import { floorOf } from "./floors.js";
import { buildEnvironment, covenCast, covenTurnStart, hiddenAtTurnStart, lightAtStart, sunlightTurnEnd, terrainTurn } from "./environment.js";
import { lightTurnStart } from "./light.js";
import { deviantEntryOf, deviantTurnStart, deviantUsed } from "./deviant.js";
import { attachedTurnStart, berserkTurnStart, followAttached, headsMend, hydraRegrow, inexorableTurnEnd, proteanTurnEnd } from "./creature-rules.js";
import { controlTurnStart } from "./control.js";
import { familiarFocus, familiarKeepsUp } from "./familiars.js";
import { dismount, keepMounted } from "./companions.js";
import { championOpening, marchOfLaw, shatterDefenses, zealCritical } from "./champion.js";
import { castLuminance, dismissLuminance, luminanceTurnStart } from "./luminance.js";
import { initiativeFortune } from "./fortune-items.js";
import { ownAttacks, ownerDCs } from "./consumables.js";
import { airLost, breathTurnEnd, hoverTurnStart, skyFalls, voidJoin, voidStart } from "./void.js";
import { strikeDisaster, weatherJoin, weatherRoundEnd, weatherTurnEnd, weatherTurnStart } from "./weather.js";

export const DEFAULT_OPTIONS = Object.freeze({
    morale: true,
    heroPoints: true,
    objective: true,
    retreat: true,
    // The party retreats once retreatDowns PCs are down and its strength is below retreatRatio times the foes'
    // (retreatBy: "potential", what it can still deal, as morale's gate; "thisRound", the damage it deals this round).
    // Potential and half (user, 2026-10-14; was this round's damage and 1×): needless retreats from fights the party
    // would have won 2.6% → 1.5% of fights, the same parties saved from a wipe.
    retreatDowns: 2,
    retreatRatio: 0.5,
    retreatBy: "potential",
    roundCap: 20,
    flankChances: [0, 0, 0.5, 0.75, 0.9],
    // (2026-10-21, the user: "Let players delay so the enemy moves closer then the player can stride and strike in the same turn".)
    delay: true
});

const MAX_ACTIONS_PER_TURN = 6;

// Fills in the defaults the engine derives from the snapshot: morale
// profiles, roles and party level. Overrides already on a combatant win.
export function prepareSnapshot(snapshot) {
    const combatants = snapshot.combatants.map((spec) => ({ ...spec }));
    const pcs = combatants.filter((c) => c.kind === "pc");
    const partyLevel = snapshot.partyLevel ?? (pcs.length ? Math.round(pcs.reduce((sum, c) => sum + c.level, 0) / pcs.length) : 1);
    const foes = combatants.filter((c) => c.side === "foes" && c.kind !== "object");
    const objective = snapshot.setup?.objective ?? null;
    for (const c of combatants) {
        if (!c.role) c.role = guessRole(c);
        if (c.side === "foes" && c.kind !== "pc") {
            const auto = defaultMoraleProfile(c, { foes, partyLevel, objective });
            c.morale = { ...auto, ...(c.morale ?? {}) };
        }
        c.reactions = { aoo: false, shieldBlock: false, ...(c.reactions ?? {}) };
        // (U14: a spellgun's attack, the creature's better spell or firearm attack.)
        if (c.spells?.some((spell) => spell.ownAttack)) c.spells = ownAttacks(c);
        // (U19: a save against its owner's own DC.)
        if (c.spells?.some((spell) => spell.ownerDC)) c.spells = ownerDCs(c);
        // (2026-10-22: a heightened entry's targets at the spell's rank — Fear's 5 creatures at 3rd.)
        if (c.spells?.some((spell) => spell.plan?.heightenedTargets)) c.spells = c.spells.map(atCastRank);
        // A self-effect's extra damage, on the Strikes it names (B69).
        if (c.selfEffects?.some((entry) => entry.model?.strikeParts)) c.selfEffects = c.selfEffects.map((entry) => (entry.model?.strikeParts ? { ...entry, model: { ...entry.model, strikeDeltas: deltasFor(c.strikes ?? [], entry.model.strikeParts) } } : entry));
    }
    return { ...snapshot, partyLevel, combatants };
}

// A prepared fight state without initiative, for tests that set up exact situations.
export function createFightState(snapshot, options = {}, seed = 1) {
    const merged = { ...DEFAULT_OPTIONS, ...options, moraleRules: options.moraleRules ?? mergeMoraleRules(snapshot.moraleRules) };
    const state = createState(prepareSnapshot(snapshot), merged, seed, true);
    state.round = 1;
    computeThreats(state);
    return state;
}

// A spell's outcomes on one target at each degree don't change from one fight of a snapshot to the next (its creatures and
// spells are the same), so the fights of a batch share them (spells.js outcomesFor).
const OUTCOME_CACHES = new WeakMap();
function outcomeCache(snapshot) {
    let cache = OUTCOME_CACHES.get(snapshot);
    if (!cache) {
        cache = new WeakMap();
        OUTCOME_CACHES.set(snapshot, cache);
    }
    return cache;
}

function spreadPick(state, c) {
    const turnHash = () => {
        let h = 2166136261;
        for (const ch of `${state.seed}:${state.round}:${c.id}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
        return h;
    };
    // (2026-11-07, the feat ratings: the PC holding the rated feat — drawsFire, on both sides of the comparison — the one a foe goes after
    // one turn in three, beside it or a Stride away; before, foes chased the wizard and cleric and a fighter's defensive feat never counted.)
    const holder = state.list.find((other) => other.side === "party" && other.drawsFire && isActive(other));
    if (holder) return turnHash() % 3 === 0 ? holder.id : null;
    // (The PCs beside it. A Stride away too made the foes too easy — a level-1 extreme fight won 95% of the time.)
    const engaged = state.list.filter((other) => other.side === "party" && isActive(other) && !other.familiar && other.kind !== "object" && !other.summonedBy && sameMelee(c, other));
    if (engaged.length < 2) return null;
    const h = turnHash();
    if (h % 3 !== 0) return null;
    return engaged[Math.floor(h / 3) % engaged.length].id;
}

function createState(snapshot, options, seed, withLog) {
    const list = snapshot.combatants.map(createCombatant);
    for (const c of list) keepPermanent(c);
    // (2026-11-05: a self-effect's Strike deltas for a snapshot that wasn't prepared — the feat ratings' fights call simulate directly.)
    for (const c of list) {
        if (c.selfEffects?.some((entry) => entry.model?.strikeParts && !entry.model.strikeDeltas)) c.selfEffects = c.selfEffects.map((entry) => (entry.model?.strikeParts && !entry.model.strikeDeltas ? { ...entry, model: { ...entry.model, strikeDeltas: deltasFor(c.strikes ?? [], entry.model.strikeParts) } } : entry));
    }
    // (2026-11-02, classes.js: a summoner and its eidolon share one pool of Hit Points — the same object, so damage and healing to either is to both.)
    for (const c of list) {
        const partner = c.sharesHpWith ? list.find((other) => other.id === c.sharesHpWith) : null;
        if (partner) c.hp = partner.hp;
        // (2026-11-24, a Heaven stand: its user's Mythic Points, one pool.)
        // (2026-11-27, STAND_SHARED_MAP (default on; AoN Summoner: "You and your eidolon share your actions and multiple attack penalty"): a
        // stand user and its stand count one multiple attack penalty — one box, reset at the first of their turns each round (startTurn).)
        // (AUTO_SHARED_MAP=0: an automatic stand's program actions keep their own penalty; an Autonomous stand out of the user's sight has no
        // sharesHpWith, so its own always.)
        if (partner && globalThis.process?.env?.STAND_SHARED_MAP !== "0" && !(c.standType === "automatic" && globalThis.process?.env?.AUTO_SHARED_MAP === "0")) {
            const box = partner.mapBox ?? (partner.mapBox = { n: partner.attacksThisTurn ?? 0, round: -1 });
            c.mapBox = box;
            for (const each of [c, partner]) Object.defineProperty(each, "attacksThisTurn", { get: () => box.n, set: (value) => { box.n = value; }, enumerable: true, configurable: true });
        }
        if (partner && c.sharedMythic) Object.defineProperty(c, "mythicPoints", { get: () => partner.mythicPoints ?? 0, set: (value) => { partner.mythicPoints = value; }, enumerable: true, configurable: true });
    }
    const state = {
        rng: createRng(seed),
        seed,
        round: snapshot.round ?? 0,
        list,
        byId: new Map(list.map((c) => [c.id, c])),
        melees: new Map(),
        nextMeleeId: 1,
        options,
        setup: snapshot.setup ?? {},
        moraleRules: options.moraleRules ?? MORALE_RULES,
        objective: options.objective ? createObjective(snapshot.setup?.objective, snapshot.partyLevel) : null,
        pendingEvents: [],
        // (2026-11-03: or a sink of its own — an object with push(line) — that counts lines instead of keeping them: the feat ratings' uses.)
        log: withLog ? (typeof withLog === "object" ? withLog : []) : null,
        damageBy: { party: 0, foes: 0, foesInduced: 0 },
        stats: { moraleChecks: 0, moraleFailures: 0, moraleBreaks: 0, moraleRecoveries: 0, moraleGated: 0, heroPointsSpent: 0, reactions: 0, partyItemsUsed: 0, foeItemsUsed: 0 },
        outcome: null,
        spellOutcomes: outcomeCache(snapshot),
        surprisedSide: null,
        // The party's level (the morale DC in "partyLevel" mode).
        partyLevel: snapshot.partyLevel ?? Math.max(1, Math.round(list.filter((c) => c.kind === "pc").reduce((sum, c, _, pcs) => sum + c.level / pcs.length, 0)))
    };
    if (!options.heroPoints) for (const c of list) c.heroPoints = 0;
    // Grab, Knockdown and Push after a hit (spells.js resolves them).
    state.onStrikeHit = (attacker, target, strike, degree) => triggerRiders(state, attacker, target, strike, degree);
    // (B118, Hellish Revenge: an ability used out of its turn, at the targets the planner likes best.)
    state.pickCastNow = (c, spellIndices) => bestCastNow(state, c, spellIndices);
    // Poison Weapon (B72): the poison's affliction on the creature hit.
    state.onPoison = (attacker, target) => {
        state.log?.push(`  ${attacker.poisonWeapon.spell.name} from ${attacker.name}'s weapon`);
        // (2026-11-05, a rogue's simple poison: its poison damage, no save — Improved and Deadly Poison Weapon's more.)
        if (attacker.poisonWeapon.damage) {
            const dealt = applyDamage(state, target, rollInstances(state, parseDamage(attacker.poisonWeapon.damage)), { source: attacker });
            state.log?.push(`  ${target.name} takes ${dealt} poison`);
            return;
        }
        castPlan(state, attacker, attacker.poisonWeapon.spell, [target.id]);
    };
    // (B298: a summon's creatures join the turns as it says.)
    state.joinInitiative = (c) => insertArrival(state, c);
    // Before placing: an escalation's creatures wait off the field, and so do hazards not yet set off.
    setUpEscalations(state, snapshot.setup?.escalations);
    setUpHazards(state, snapshot.setup?.escalations);
    placeCombatants(state);
    placeOnMap(state);
    // (2026-10-21: on the square grid, an option of the run — its layout, or the scene's map and squares; not with a map objective's
    // distances, which have their own.)
    const grid = options.grid ?? snapshot.setup?.grid ?? null;
    if (grid && !isMapObjective(state.objective)) setUpGrid(state, grid);
    // (L1–L5: the fight's light, weather and ground — before the void: under water by the weather, void.js.)
    state.environment = buildEnvironment(snapshot.setup?.environment);
    // (2026-10-22, Sky and Underwater: void.js.)
    voidStart(state, { leaveField });
    // (2026-10-25, GM Core's environment: its wind, breath and ground on each creature — weather.js.)
    for (const c of state.list) if (c.status !== PENDING) weatherJoin(state, c);
    initMorale(state);
    // (Light blindness and sunlight as it starts.)
    lightAtStart(state, { applyCondition });
    const strongest = list.filter((c) => c.side === "foes" && c.kind !== "object").sort((a, b) => b.level - a.level || b.hp.max - a.hp.max)[0];
    state.strongestFoeId = strongest?.id ?? null;
    return state;
}

// Rebuilds Melees from the snapshot's engagement groups.
function placeCombatants(state) {
    const groups = new Map();
    for (const c of state.list) {
        if (c.status === PENDING) {
            c.band = c.arrivesBand ?? "near";
            continue;
        }
        if (c.engagement !== undefined && c.engagement !== null && isActive(c)) {
            if (!groups.has(c.engagement)) groups.set(c.engagement, []);
            groups.get(c.engagement).push(c);
        } else if (c.band === "engaged") {
            c.band = "near";
        }
    }
    for (const members of groups.values()) {
        const sides = new Set(members.map((c) => c.side));
        if (sides.size < 2) {
            for (const c of members) c.band = "near";
            continue;
        }
        const [first, ...rest] = members;
        const opponent = rest.find((c) => c.side !== first.side);
        engage(state, first, opponent);
        for (const c of rest) if (c !== opponent) engage(state, c, first);
    }
}

// (B303: the skill its abilities name for its own initiative — "rolls Deception or Stealth for initiative" — that's best and better than its
// Perception: { stat, value }, or null.)
export function initiativeSkill(c) {
    let best = null;
    for (const stat of c.initiativeSkills ?? []) {
        const value = stat === "stealth" ? c.stealth ?? c.skills?.stealth : c.skills?.[stat];
        if (typeof value === "number" && value > (c.perception ?? 0) && (!best || value > best.value)) best = { stat, value };
    }
    return best;
}

function rollInitiative(state, snapshot) {
    const ambush = snapshot.setup?.ambush ?? null;
    if (ambush === "party") state.surprisedSide = "foes";
    else if (ambush === "foes") state.surprisedSide = "party";
    state.stealthInitiative = new Set();
    // What each rolls: Stealth for an ambushing side; else the best skill its abilities name for its initiative (Surprise Attack's Deception,
    // Roaring Initiative's Intimidation; B303) when it's better than its Perception; else Perception.
    const usesStealth = (c) => ambush && ambush === c.side && typeof c.stealth === "number";
    state.initiativeStat = new Map(state.list.map((c) => [c.id, usesStealth(c) ? { stat: "stealth", value: c.stealth } : initiativeSkill(c) ?? { stat: "perception", value: c.perception ?? 0 }]));
    // (2026-11-01: a passive feat's initiative bonus — Incredible Initiative's —, its PF2e rules: the best of each type.)
    for (const c of state.list) {
        const best = {};
        for (const modifier of (c.passiveEffects ?? []).flatMap((model) => model.modifiers ?? []).filter((each) => each.on === "initiative")) best[modifier.type] = Math.max(best[modifier.type] ?? 0, Number(modifier.value) || 0);
        // (2026-11-27, Book Pages 9th — NCFILL2: "acts quickly", written before the fight: +2 status to initiative.)
        if (c.bookOrder) best.status = Math.max(best.status ?? 0, c.bookOrder);
        const bonus = Object.values(best).reduce((sum, value) => sum + value, 0);
        if (bonus) state.initiativeStat.set(c.id, { ...state.initiativeStat.get(c.id), value: state.initiativeStat.get(c.id).value + bonus });
    }
    // (B170, Guide's Warning: its allies' initiative rolls a circumstance bonus higher, when it rolls Perception (or a skill it names) — its
    // reaction, or a free action.)
    const warned = new Map();
    for (const c of state.list) {
        const stat = state.initiativeStat.get(c.id).stat;
        if (!c.initiativeWarning || (stat !== "perception" && !(c.initiativeWarning.skills ?? []).includes(stat)) || (!c.initiativeWarning.free && !canReact(c, c.initiativeWarning.name))) continue;
        if (!c.initiativeWarning.free) spendReaction(c, c.initiativeWarning.name);
        state.log?.push(`  ${c.name} uses ${c.initiativeWarning.name}: +${c.initiativeWarning.value} to its ${c.initiativeWarning.self ? "own" : "allies'"} initiative`);
        // (B260, All This Has Happened Before: its own roll.)
        if (c.initiativeWarning.self) {
            warned.set(c.id, Math.max(warned.get(c.id) ?? 0, c.initiativeWarning.value));
            continue;
        }
        // (B178, Warning Ears: within 10 feet, the allies in its melee.)
        const near = (ally) => !c.initiativeWarning.within || c.initiativeWarning.within > 10 || sameMelee(ally, c);
        for (const ally of state.list) if (ally !== c && ally.side === c.side && near(ally)) warned.set(ally.id, Math.max(warned.get(ally.id) ?? 0, c.initiativeWarning.value));
    }
    // (U11: whose side is the weaker, for a PC's initiative talisman.)
    if (state.list.some((c) => c.fortuneItems?.some((entry) => entry.selector === "initiative"))) computeThreats(state);
    const rolled = state.list.map((c) => {
        const roll = state.initiativeStat.get(c.id);
        if (roll.stat === "stealth") state.stealthInitiative.add(c.id);
        if (roll.stat !== "perception" && !usesStealth(c)) state.log?.push(`  ${c.name} rolls ${roll.stat.replace(/-/g, " ")} for initiative`);
        // Ten Paces: +2 circumstance to the initiative roll (C18); not with another circumstance bonus.
        // (2026-10-22: an effect's initiative bonus — Anticipate Peril's.)
        const modifier = roll.value + Math.max(c.initiativeBonus ?? 0, warned.get(c.id) ?? 0) + effectBonus(c, "initiative");
        // (U11, Eye of Apprehension: Perception for initiative rolled twice, the higher kept.)
        const twice = roll.stat === "perception" && c.fortuneItems?.length && initiativeFortune(state, c);
        // (2026-11-07, Big Debut: "You don't roll initiative. Instead, you voluntarily go last" — c.goesLast.)
        if (c.goesLast) return { c, total: -1000, modifier };
        // (2026-11-07, Chronoskimmer Dedication: its timestream destabilized — a DC 11 flat check, 19 or 1 plus its modifier; ties won.)
        if (c.chronoskimmer) {
            const high = state.rng.d20() >= 11;
            state.log?.push(`  ${c.name} destabilizes its timestream: initiative ${high ? 19 : 1} + ${modifier}`);
            return { c, total: (high ? 19 : 1) + modifier + 0.5, modifier };
        }
        return { c, total: (twice ? Math.max(state.rng.d20(), state.rng.d20()) : state.rng.d20()) + modifier, modifier };
    });
    rolled.sort((a, b) => (b.total - a.total) || ((a.c.side === "foes" ? 0 : 1) - (b.c.side === "foes" ? 0 : 1)) || (b.modifier - a.modifier));
    state.order = rolled.map((entry) => entry.c.id);
    state.initiative = new Map(rolled.map((entry) => [entry.c.id, entry.total]));
}

// Gunslinger deeds when initiative is rolled (C18): Living Fortification's AC until
// the end of its first turn; One Shot, One Kill after a Stealth initiative; Energy Shot's three Strikes.
function initiativeDeeds(state) {
    for (const c of state.list) {
        if (c.status !== ACTIVE) continue;
        // (2026-11-01: a passive feat's own PF2e rules — tools/lib/feat-power.mjs passiveRulesEntry —, on it from the start, all fight.)
        for (const model of c.passiveEffects ?? []) applyEffect(state, c, { ...model, rounds: Infinity }, c, { key: `passive:${model.name}` });
        if (c.livingFortification) {
            const effect = applyEffect(state, c, { name: "Living Fortification", rounds: Infinity, modifiers: [{ on: "ac", type: "circumstance", value: c.livingFortification }], tempHp: 0, fastHealing: 0, resistances: [], weaknesses: [], immunities: [], conditions: [], unsupported: [], situational: 0 }, c, { key: "living-fortification" });
            (c.timers ??= []).push({ effect, round: state.round, turnOf: c.id, at: "end" });
            state.log?.push(`  ${c.name} uses Living Fortification (+${c.livingFortification} AC until the end of its first turn)`);
        }
        if (c.firstShot && state.stealthInitiative?.has(c.id)) c.firstShotReady = c.firstShot.dice;
        // An exemplar's free Shift Immanence (C25).
        if (c.exemplar) sparkAtInitiative(state, c);
        if (c.energyShots) c.energyShotsLeft = c.energyShots;
        // (2026-11-07, After You: panache as the fight begins.)
        if (c.thrallsAtStart > 0) thrallsAtStart(state, c, c.thrallsAtStart);
        // (2026-11-07, Defensive Needles: a body's own retaliation, the whole fight — effects.js model.retaliation's shape.)
        for (const entry of c.retaliationsAtStart ?? []) c.retaliations = [...(c.retaliations ?? []).filter((held) => held.name !== entry.name), { ...structuredClone(entry), until: Infinity }];
        // (2026-11-07, Hair Trigger: its initial deed's draw a Strike with its firearm instead — a hit off-guard till the end of its first turn.)
        if (c.hairTrigger) {
            const gun = (c.strikes ?? []).find((entry) => !entry.melee && strikeUsable(c, entry));
            const foe = gun && state.list.filter((other) => other.side !== c.side && isActive(other)).sort((a, b) => (a.hp.value - b.hp.value))[0];
            if (foe) {
                state.log?.push(`  ${c.name} uses Hair Trigger`);
                const result = performStrike(state, c, foe, gun, { reaction: true });
                if (result?.degree >= SUCCESS && isActive(foe) && applyCondition(state, foe, "off-guard", null, { mode: "fixed", value: 1, unit: "rounds", expiry: "turn-end", anchor: "source-turn" }, c)) state.log?.push(`  ${foe.name} is off-guard (Hair Trigger)`);
            }
        }
        // (2026-11-08, Reflexive Stance: a stance it knows, entered free as initiative is rolled — its best one: the first it has.)
        if (c.stanceAtStart) {
            const entry = (c.selfEffects ?? []).find((self) => self.stance && !self.afterCast && !self.whileRaging && !self.needsPanache && !self.requiresEffect);
            if (entry) {
                applyEffect(state, c, entry.model, c, { applyCondition, key: `self:${entry.name}` });
                if (entry.model?.shieldUp && c.shield && !c.shield.broken) c.shield.raised = true;
                state.log?.push(`  ${c.name} uses ${c.stanceAtStart}: ${entry.name}`);
            }
        }
        // (2026-11-08, Scurry!: a Stride into cover as initiative is rolled — +2 circumstance AC till it leaves it, played as till the end of
        // its first turn.)
        if (c.coverAtStart) {
            const effect = applyEffect(state, c, { name: c.coverAtStart, rounds: Infinity, modifiers: [{ on: "ac", type: "circumstance", value: 2 }], tempHp: 0, fastHealing: 0, resistances: [], weaknesses: [], immunities: [], conditions: [], unsupported: [], situational: 0 }, c, { key: "cover-at-start" });
            (c.timers ??= []).push({ effect, round: state.round, turnOf: c.id, at: "end" });
            state.log?.push(`  ${c.name} uses ${c.coverAtStart} (cover: +2 AC until the end of its first turn)`);
        }
        if (c.panacheAtStart) {
            c.panache = true;
            state.log?.push(`  ${c.name} gains panache (${c.panacheAtStart})`);
        }
        // (2026-11-07, All This Has Happened Before: a feat's reaction as initiative is rolled — triggers.js.)
        if (c.featTriggers) featTriggers(state, c, "initiative");
    }
}

function insertArrival(state, c) {
    const total = state.rng.d20() + (c.perception ?? 0);
    state.initiative.set(c.id, total);
    state.order = state.order.filter((id) => id !== c.id);
    let index = state.order.findIndex((id) => (state.initiative.get(id) ?? 0) < total);
    if (index < 0) index = state.order.length;
    state.order.splice(index, 0, c.id);
}

function arrivals(state) {
    let foesArrived = false;
    for (const c of state.list) {
        if (c.status === PENDING && c.arrivesRound <= state.round) {
            c.status = ACTIVE;
            c.band = c.arrivesBand === "engaged" ? "near" : (c.arrivesBand ?? "near");
            // At a Region (an escalation's arrival): its place on the map.
            if (c.arrivePlace && c.areaFeet !== undefined) {
                c.areaFeet = c.arrivePlace.area ?? c.areaFeet;
                c.exitFeet = c.arrivePlace.exit ?? c.exitFeet;
            }
            insertArrival(state, c);
            placeArrival(state, c);
            // (Under water by the weather, in the bands — the grid's arrivals join the water as they're placed; GM Core's environment.)
            if (!c.square) voidJoin(state, c);
            weatherJoin(state, c);
            state.log?.push(`  ${c.name} arrives (${c.band})`);
            if (c.side === "foes" && c.kind !== "object") foesArrived = true;
        }
    }
    // Help arriving steadies wavering foes (E2).
    if (foesArrived) helpArrives(state);
}

// What a rule does besides bringing creatures (danger, hazards: E3, E4).
const ESCALATION_EFFECTS = {
    danger: startDanger,
    // (2026-10-25: GM Core's natural disasters — weather.js.)
    disaster: (state, rule) => strikeDisaster(state, rule, { applyDamage, applyCondition, leaveField }),
    hazard: (state, rule) => activateHazard(state, state.byId.get(rule.then.hazardId), triggererOf(state, rule), { castPlan, describeSpell, performStrike, joinInitiative: insertArrival })
};

function pcs(state) {
    return state.list.filter((c) => c.side === "party" && c.kind === "pc");
}

// Whether a creature's active foes can turn its regeneration off and finish it, down: a Strike of one of its types (its damage, or the
// weapon's material or trait — silver, cold iron, holy; actions.js strikeStops), or a damaging spell of one they can cast now (spellStops) —
// what they finish a downed one with (planner.js). (A hydra's goes on while it has a head or an uncauterized stump, whatever turns it off:
// one down isn't finished that way — never.)
export function canStopRegeneration(state, c) {
    if (c.regeneration?.hydra) return false;
    const stops = c.regeneration?.deactivatedBy ?? [];
    // (Up three times already, its foes haven't managed it: they leave it down.)
    if ((c.regrewCount ?? 0) >= 3) return false;
    return stops.length > 0 && state.list.some((foe) => foe.side !== c.side && foe.status === ACTIVE && ((foe.strikes ?? []).some((strike) => strikeUsable(foe, strike) && strikeStops(strike, stops)) || (foe.spells ?? []).some((spell) => canCast(foe, spell) && poolReady(foe, spell) && spellStops(spell, stops) && !outsideTargets(foe, c, spell))));
}

function checkEnd(state) {
    if (state.outcome) return true;
    updateObjective(state);
    checkEscalations(state, ESCALATION_EFFECTS);
    // Holding the area, or getting away with the escort or the item, ends the fight.
    if (isMapObjective(state.objective) && state.objective.status === "success") {
        finish(state, mapOutcome(state.objective));
        return true;
    }
    // (2026-10-13: a PC swallowed or engulfed is still in the fight — it can cut itself free or Escape; the party is beaten only when none is
    // up, inside a creature or out. 2026-10-22: or in a Containment field.)
    // (2026-11-24: an Autonomous stand of the party's, its user hidden, fights on while it's up or reforming.)
    const loose = state.list.some((c) => c.program && c.side === "party" && !c.unmanifested && (isActive(c) || (c.status === DOWN && c.reforming)));
    if (!loose && !pcs(state).some((c) => isActive(c) || (c.status === ACTIVE && (c.swallowedBy || c.insideObject || c.contained || (c.hindrances ?? []).some((entry) => entry.kind === "mazed"))))) {
        finish(state, "defeat");
        return true;
    }
    // Hazards don't hold a fight open once the creatures are beaten, unless they're all there is.
    const creatures = state.list.filter((c) => c.side === "foes" && c.kind !== "object" && !isHazard(c));
    const foes = creatures.length ? creatures : state.list.filter((c) => c.side === "foes" && isHazard(c));
    // Creatures waiting on an escalation rule that hasn't fired may never come: they don't hold a fight open.
    const coming = (c) => c.status === PENDING && c.arrivesRound != null;
    // (2026-10-23, the user: a downed creature whose regeneration is on — or only turned off till its next turn's end — gets back up at its
    // turn, as PF2e has it: it holds the fight open, while its foes can turn its regeneration off; one they can't stop, they leave down.)
    const regrowing = (c) => c.status === DOWN && c.kind !== "pc" && Boolean(c.regeneration) && (c.regenerationOff || regenerating(c, state)) && canStopRegeneration(state, c);
    const remaining = foes.filter((c) => c.status === ACTIVE || coming(c) || regrowing(c) || (c.status === DOWN && c.reforming));
    if (!remaining.length) {
        finish(state, foes.some((c) => c.status === FLED && !c.banished) ? "rout" : "decisive");
        return true;
    }
    if (state.options.morale) {
        const surviving = foes.filter((c) => c.status === ACTIVE);
        let broken = surviving.filter((c) => c.cond.fleeing || c.moraleState.broken).length;
        let survivors = surviving.length;
        // M30: those who already gave up (surrendered, or fled on a failed check) are surviving and broken too.
        if (state.moraleRules.routCountsGivenUp) {
            const gaveUp = foes.filter((c) => c.status === SURRENDERED || (c.status === FLED && c.moraleState?.broken)).length;
            broken += gaveUp;
            survivors += gaveUp;
        }
        if (surviving.length && !foes.some(coming) && routReady(state, broken, survivors)) {
            // M38: those fighting to the death hold out; the rest flee, and the fight goes on.
            const holdouts = surviving.filter((c) => c.moraleState?.toTheDeath && !c.cond.fleeing);
            if (!holdouts.length) {
                pursuit(state, surviving);
                finish(state, "rout");
                return true;
            }
            for (const c of surviving) {
                if (holdouts.includes(c) || c.cond.fleeing || c.moraleState?.broken || !c.moraleState) continue;
                c.moraleState.broken = true;
                c.cond.fleeing = true;
                state.log?.push(`  ${c.name} flees with the rout; ${holdouts.map((each) => each.name).join(", ")} fight${holdouts.length === 1 ? "s" : ""} on to the death`);
            }
        }
    }
    return false;
}

// A group rout: each active PC gets one Strike at a fleeing foe it can reach,
// then every foe still standing escapes.
function pursuit(state, surviving) {
    state.log?.push(`Round ${state.round}: the foes rout; pursuit`);
    state.stats.groupRout = true;
    const objectiveTarget = state.objective?.kind === "target" ? state.objective.targetId : null;
    for (const pc of pcs(state)) {
        if (!canAct(pc)) continue;
        const fleeing = surviving.filter((c) => c.status === ACTIVE && (c.cond.fleeing || c.moraleState.broken));
        fleeing.sort((a, b) => (b.id === objectiveTarget) - (a.id === objectiveTarget) || a.hp.value - b.hp.value);
        for (const target of fleeing) {
            const strike = (pc.strikes ?? []).find((s) => (s.melee ? engagedEnemies(state, pc).includes(target) : true));
            if (!strike) continue;
            performStrike(state, pc, target, strike, { reaction: true });
            break;
        }
    }
    for (const c of surviving) {
        if (c.status === ACTIVE) {
            leaveMelee(state, c, "gone");
            c.status = FLED;
        }
    }
    state.pendingEvents = [];
}

function finish(state, outcome) {
    state.outcome = outcome;
    if (["decisive", "rout", "survived", "held", "escaped"].includes(outcome)) settleObjectiveAfterWin(state);
    else settleObjectiveAfterLoss(state);
    state.log?.push(`Outcome: ${outcome}${state.objective ? `; objective ${state.objective.status}` : ""}`);
}

// Frenzied Slashes (B62): "The pusk gains the Clumsy 2 condition until the beginning of its next turn."
function multiStrikeAfter(state, c, ability) {
    for (const entry of ability.after ?? []) {
        // (B200, Power Through: Fatigued until it saves — for the rest of the fight here.)
        const duration = entry.until === "save" ? null : { mode: "fixed", value: 1, unit: "rounds", expiry: "turn-start", anchor: "source-turn" };
        if (applyCondition(state, c, entry.slug, entry.value ?? null, duration, c)) state.log?.push(`  ${c.name} is ${entry.slug}${Number.isFinite(entry.value) ? ` ${entry.value}` : ""}`);
    }
}

function startTurn(state, c) {
    keepPermanent(c);
    // (2026-10-20: a new save at the start of its turn, the item module's.)
    if (c.saveEnds?.some((entry) => entry.timing === "start") && c.status === ACTIVE) saveEndsAtTurnEnd(state, c, "start");
    c.reactionUsed = false;
    c.spareUsed = null;
    // (Whether it Strides, Flies or Swims this turn — Agitate's.)
    c.movedThisTurn = false;
    // (Warrior's Regret: the creatures it damages this turn.)
    c.damagedThisTurn = new Set();
    // (Vindicator's Judgment's critical failure: its first Strike this round at the creature off-guard.)
    markTurnStart(state, c);
    // (Vibrant Thorns' damage after a vitality spell: until the start of its next turn — spells.js planRetaliation's boost.)
    for (const entry of c.retaliations ?? []) if (entry.boosted) entry.boosted = false;
    // (C30: Divine Fervor's extra reaction is gone as its turn starts; C33: temporary HP that last to its next turn — Immortal Bastion's.)
    if (c.spareReactions?.some((entry) => entry.untilTurn)) c.spareReactions = c.spareReactions.filter((entry) => !entry.untilTurn);
    if (c.tempHpUntilTurn) {
        c.hp.temp = 0;
        c.tempHpUntilTurn = false;
    }
    if (!c.mapBox) c.attacksThisTurn = 0;
    else if (c.mapBox.round !== state.round) { c.mapBox.round = state.round; c.attacksThisTurn = 0; }
    c.round = state.round;
    // (Earthbind: brought down, it can take off again on its turn — unless grounded.)
    if (c.cond.landed && !c.cond.grounded) c.cond.landed = false;
    c.riderReady = null;
    c.rendUsed = false;
    c.withdrewThisTurn = false;
    // (B313: a grip a Disarm weakened is firm again at the start of the creature's turn, as PF2e has it. Before, it stayed weak until the
    // creature spent an action to regrip.)
    c.weakGrip?.clear();
    // Flourishes (Flurry of Blows): once a turn. A finisher ends Strikes for the turn.
    c.usedThisTurn = new Set();
    // (2026-11-10, Cole: "get them working" — a psychic's Unleash Psyche as PF2e has it: as its turn begins, having Cast a Spell on its
    // previous turn and not stupefied, its psyche unleashed for 2 rounds — twice the rank more damage on its damaging spells —; then
    // stupefied 1 for 2 rounds, and not again for 2 rounds. Before, the fight's average, its rank more on every spell, all fight.)
    if (c.unleashPsyche) {
        if (c.psycheUntil != null && state.round > c.psycheUntil) {
            c.psycheUntil = null;
            c.spellDamageBonus = null;
            c.psycheAgain = state.round + 2;
            applyCondition(state, c, "stupefied", 1, { mode: "fixed", value: 2, unit: "rounds" }, c);
            state.log?.push(`  ${c.name}'s unleashed psyche subsides; it is stupefied 1`);
        }
        if (c.psycheUntil == null && state.round >= (c.psycheAgain ?? 0) && c.castRound === state.round - 1 && !(c.cond.stupefied > 0) && c.status === ACTIVE) {
            c.psycheUntil = state.round + 1;
            c.spellDamageBonus = { perRank: 2, slotsOnly: false };
            state.stats.unleashed = (state.stats.unleashed ?? 0) + 1;
            state.log?.push(`  ${c.name} uses Unleash Psyche`);
        }
    }
    if (c.actTogether) {
        c.actTogetherDone = false;
        eidolonBoost(state, c, true);
    }
    // (2026-11-10, Quick Alchemy: a quick vial lasts to the end of the turn it's made, so none is ready at a turn's start.)
    // (And an item made with Quick Alchemy only until the start of its next turn: a bomb in hand with no stock of it left was made, so it's
    // inert now.)
    for (const strike of c.strikes ?? []) if (strike.quickVial || (strike.ammo?.reagents && !((c.spellPools?.[strike.ammo.pool] ?? 0) > 0))) (c.unloaded ??= new Set()).add(strike.name);
    c.bombsThisTurn = 0;
    // (What it Sustains as the turn starts — a hex its familiar answers.)
    c.sustainedNow = [];
    // (C35: Vital Luminance's reservoir grows.)
    if (c.luminance) luminanceTurnStart(state, c);
    // (Its familiar beside it.)
    familiarKeepsUp(state, c);
    // (A rider whose mount is down is on foot — companions.js.)
    keepMounted(state, c);
    // (S22: a wand it may overcharge, only while the fight goes badly for its side.)
    if (c.spells?.some((spell) => spell.overcharge)) c.desperate = desperate(state, c);
    // Actions this turn, and its last hit (Strike, Breathe, Rend needs one just before).
    c.actionCount = 0;
    c.lastHit = null;
    c.lastStrike = null;
    c.noAttacksThisTurn = false;
    c.turnAttacks = [];
    // (2026-11-03, Paragon's Guard, Buckler Dance: a stance that keeps its shield raised.)
    if (c.shield) c.shield.raised = Boolean(!c.shield.broken && (c.effects ?? []).some((effect) => effect.model?.shieldUp));
    // (2026-11-05, Quick Vengeance: after its Intercept Attack or Shield Block, one more action this turn — a Stride or Strike, the engine's
    // quickened's own limit.)
    let vengeance = Boolean(c.vengeful) && !c.cond.quickened;
    // (2026-11-07, Clockwork Celerity: quickened at its turn's start, an unstable action — a DC 17 flat check after each use keeps it
    // usable.)
    if (c.unstableQuicken && !c.cond.quickened && !vengeance && !c.unstableSpent) {
        vengeance = true;
        state.log?.push(`  ${c.name} is quickened (${c.unstableQuicken})`);
        if (state.rng.d20() < 17) c.unstableSpent = true;
    }
    // (2026-11-07, Ringmaster's Introduction: an ally's first turn of the fight — the bard's reaction, quickened for it.)
    if (!c.cond.quickened && !vengeance && c.lastTurnRound == null && c.side === "party") {
        const ringmaster = state.list.find((other) => other.ringmaster && other !== c && other.side === c.side && isActive(other) && canReact(other, "Ringmaster's Introduction"));
        if (ringmaster) {
            spendReaction(ringmaster, "Ringmaster's Introduction");
            vengeance = true;
            state.log?.push(`  ${ringmaster.name} uses Ringmaster's Introduction: ${c.name} is quickened`);
        }
    }
    // (2026-11-07, Meddling Futures: a free action each turn, a d4 spirit — the Warrior's (1) a Strike next with +1 status to its attack and +2 to
    // its damage; the other spirits' actions not played (rolled and let go).)
    if (c.meddlingFutures && c.status === ACTIVE && state.rng.die(4) === 1) {
        applyEffect(state, c, { name: "Meddling Futures", rounds: 1, modifiers: [{ on: "attack", type: "status", value: 1 }, { on: "damage", type: "status", value: 2 }], tempHp: 0, fastHealing: 0, resistances: [], weaknesses: [], immunities: [], conditions: [], unsupported: [], situational: 0 }, c, { key: "meddling-futures" });
        state.log?.push(`  ${c.name} uses Meddling Futures: the Warrior`);
    }
    // (2026-11-08, Secondary Detonation Array: its circle bursts — a d6 a rank, basic Reflex against its spell DC.)
    if (c.detonationArray) {
        const array = c.detonationArray;
        c.detonationArray = null;
        for (const other of array.ids.map((id) => state.byId.get(id)).filter((o) => o && isActive(o))) {
            const natural = state.rng.d20();
            const degree = degreeOf(natural + saveModifier(other, "reflex"), array.dc, natural);
            let amount = 0;
            for (let die = 0; die < array.dice; die++) amount += state.rng.die(6);
            amount = degree === CRITICAL_SUCCESS ? 0 : degree === SUCCESS ? Math.floor(amount / 2) : degree === FAILURE ? amount : amount * 2;
            const dealt = amount > 0 ? applyDamage(state, other, [{ type: array.type, amount, persistent: false, precision: false }], { source: c }) : 0;
            state.log?.push(`  Secondary Detonation Array: ${other.name} takes ${dealt}`);
        }
    }
    // (2026-11-07, Get Used to Disappointment: a foe that missed it on its last turn — a free Demoralize at it (bravado), once each foe.)
    if (c.disappointment && c.status === ACTIVE && c.missedBy?.size) {
        const foe = [...c.missedBy].map((id) => state.byId.get(id)).find((other) => other && isActive(other) && !(c.disappointed ??= new Set()).has(other.id));
        c.missedBy.clear();
        if (foe) {
            c.disappointed.add(foe.id);
            state.log?.push(`  ${c.name} uses Get Used to Disappointment`);
            const spell = (c.spells ?? []).find((entry) => entry.kind === "basic" && entry.plan?.source?.slug === "demoralize");
            if (spell) castPlan(state, c, spell, [foe.id]);
        }
    }
    if (c.vengeful) {
        c.vengeful = false;
        state.log?.push(`  ${c.name} is quickened (${c.swiftRetribution ? "Swift Retribution" : "Quick Vengeance"})`);
    }
    // A complex hazard: its routine's actions.
    let actions = isHazard(c) ? (c.hazard?.routineActions ?? 1) : 3 + (c.cond.quickened || vengeance ? 1 : 0);
    // (2026-11-24, a Heaven stand's user: Universal Acceleration — 1 action and a Mythic Point, quickened for the fight from its next turn.)
    if (c.universalAcceleration && !c.cond.quickened && c.status === ACTIVE && (c.mythicPoints ?? 0) > 0 && actions >= 1 && state.list.some((foe) => foe.side !== c.side && isActive(foe))) {
        c.mythicPoints--;
        c.cond.quickened = true;
        actions -= 1;
        state.log?.push(`  ${c.name} uses Universal Acceleration: quickened`);
    }
    // (2026-11-24, a Heaven stand: Mythic Stand — a Mythic Point at its turn, its Strikes at mythic proficiency till its next turn.)
    if (c.mythicStand) {
        if (c.mythicStandOn) {
            c.strikes = c.strikes.map((strike) => ({ ...strike, bonus: strike.bonus - c.mythicStand }));
            c.mythicStandOn = false;
        }
        const keep = (c.heavenReserve ?? 0) + (c.infiniteRotation && !state.list.some((foe) => foe.side !== c.side && isActive(foe) && foe.persistent?.some((entry) => entry.rotation)) ? 1 : 0);
        if (c.status === ACTIVE && (c.mythicPoints ?? 0) > keep && state.list.some((foe) => foe.side !== c.side && isActive(foe))) {
            c.mythicPoints--;
            c.strikes = c.strikes.map((strike) => ({ ...strike, bonus: strike.bonus + c.mythicStand }));
            c.mythicStandOn = true;
            state.log?.push(`  ${c.name} uses Mythic Stand`);
        }
    }
    // (2026-11-08, Recover Spell: an action of this turn spent recovering a disrupted spell.)
    if (c.lostActions) {
        actions = Math.max(0, actions - c.lostActions);
        c.lostActions = 0;
    }
    // (2026-11-07, Blanket Defense: 3 actions — its shield raised, and allies beside it get its bonus till its next turn (played when two or
    // more allies stand beside it with a foe at them, the turn begins).)
    if (c.blanketDefense && c.status === ACTIVE && actions >= 3 && c.shield && !c.shield.broken) {
        const covered = state.list.filter((other) => other !== c && other.side === c.side && isActive(other) && sameMelee(other, c) && state.list.some((foe) => foe.side !== c.side && isActive(foe) && sameMelee(foe, other)));
        if (covered.length >= 2) {
            actions -= 3;
            raiseShield(state, c);
            c.blanketRound = state.round;
            state.log?.push(`  ${c.name} uses Blanket Defense`);
        }
    }
    // (2026-11-07, Seasoned Command: 1 action, an ally beside a foe Aided — +1 to its next attack at that foe (+2 on a critical success; the
    // hard DC taken as met, its extra reaction as the Aid) —, each ally once a fight.)
    if (c.seasonedCommand && c.status === ACTIVE && actions >= 3) {
        const ally = state.list.find((other) => other !== c && other.side === c.side && isActive(other) && other.kind !== "object" && !(c.seasonedAllies ??= new Set()).has(other.id) && (other.strikes ?? []).length && state.list.some((foe) => foe.side !== c.side && isActive(foe) && sameMelee(foe, other)));
        const foe = ally && state.list.find((other) => other.side !== c.side && isActive(other) && sameMelee(other, ally));
        if (foe) {
            c.seasonedAllies.add(ally.id);
            actions -= 1;
            const bonus = state.rng.d20() >= 16 ? 2 : 1;
            foe.offGuardTo = [...(foe.offGuardTo ?? []), { attacker: ally.id, attacks: "any", uses: 1, bonus }];
            state.log?.push(`  ${c.name} uses Seasoned Command: +${bonus} to ${ally.name}'s next attack at ${foe.name}`);
        }
    }
    // (2026-11-07, Impose Order (Psychic): 1 action, its damage dice their averages rounded up this turn — played on a turn it has a damaging
    // slot spell left and three actions.)
    if (c.imposeOrderPsychic && c.status === ACTIVE && actions >= 3 && (c.spells ?? []).some((entry) => !entry.kind && entry.pool && !/:focus$/.test(entry.pool) && (c.spellPools?.[entry.pool] ?? 0) > 0 && !(entry.plan?.traits ?? []).includes("cantrip") && /"damage"/.test(JSON.stringify(entry.plan?.resolution ?? {})))) {
        actions -= 1;
        c.orderActive = true;
        state.log?.push(`  ${c.name} uses Impose Order: its damage dice average this turn`);
    }
    // (2026-11-07, Shared Focus: an ally with an empty focus pool gets a Focus Point (1 action, once a fight; its use before the wizard's next
    // turn taken as made).)
    if (c.sharedFocus && !c.sharedFocusUsed && c.status === ACTIVE && actions >= 2) {
        const ally = state.list.find((other) => other !== c && other.side === c.side && isActive(other) && Object.keys(other.spellPools ?? {}).some((key) => /:focus$/.test(key) && other.spellPools[key] <= 0));
        if (ally) {
            const key = Object.keys(ally.spellPools).find((name) => /:focus$/.test(name) && ally.spellPools[name] <= 0);
            ally.spellPools[key] = 1;
            c.sharedFocusUsed = true;
            actions -= 1;
            state.log?.push(`  ${c.name} uses Shared Focus: ${ally.name} gains a Focus Point`);
        }
    }
    // (2026-11-10, Consume Thrall, a puppeteer necromancer's action: once a day, out of Focus Points with a thrall within 30 feet — the thrall
    // destroyed, a Focus Point for a grave spell. Taken as its turn begins while it has a thrall for the grave spell to come.)
    if (c.consumeThrall && !c.consumeThrallUsed && c.status === ACTIVE && actions >= 3 && (c.spellPools?.[c.consumeThrall] ?? 1) === 0 && (c.thralls ?? 0) >= 2) {
        c.consumeThrallUsed = true;
        actions -= 1;
        spendThrall(state, c);
        c.spellPools[c.consumeThrall] = 1;
        state.log?.push(`  ${c.name} uses Consume Thrall: a Focus Point`);
    }
    // (2026-11-07, My Kingdom, My Blood: its first turn's three actions — a Stride, its fist in the ground —, the 60-foot aura for the fight.)
    if (c.kingdomBlood && !c.kingdomActive && c.status === ACTIVE && actions >= 3) {
        c.kingdomActive = true;
        actions -= 3;
        state.log?.push(`  ${c.name} uses My Kingdom, My Blood`);
    }
    // (2026-11-24, an integrated stand's Full Merge: a stand action that costs no action, once a turn — one more.)
    if (c.extraActions && !isHazard(c)) actions += c.extraActions;
    // (A summoner and its eidolon: three actions between them and Act Together's one more — two each, classes.js.)
    if (c.actionsPerTurn) actions = Math.min(actions, c.actionsPerTurn + (c.cond.quickened ? 1 : 0));
    if (c.cond.stunned > 0) {
        const lost = Math.min(c.cond.stunned, actions);
        c.cond.stunned -= lost;
        actions -= lost;
    }
    actions -= Math.min(actions, c.cond.slowed);
    c.actionsLeft = Math.min(actions, isHazard(c) ? 9 : MAX_ACTIONS_PER_TURN);
    // (2026-10-22, the sky: an action to Fly — void.js.)
    hoverTurnStart(state, c);
    c.freeSustainLeft = c.freeSustain ?? 0;
    // (2026-11-07: a GM spreads its foes' attacks — a foe beside a PC sometimes goes after that PC, not only the one it rates best: one
    // turn in three, one of the PCs engaged with it, at random. Drawn from its own hash of the fight's seed, the round and the foe, so the
    // fight's dice stay as they were. Before, foes never Struck the champion — 0 of ~400 Strikes in 16 fights —, and its Shield Block
    // feats never fired.)
    c.spreadTarget = c.side !== "party" && !c.summonedBy ? spreadPick(state, c) : null;
    // (2026-11-07, Even the Odds: flanked as its turn begins — two foes beside it — panache, once a fight (once per 10 minutes).)
    if (c.evenTheOdds && !c.evenUsed && !c.panache && c.status === ACTIVE && state.list.filter((other) => other.side !== c.side && isActive(other) && sameMelee(c, other)).length >= 2) {
        c.evenUsed = true;
        c.panache = true;
        state.log?.push(`  ${c.name} gains panache (Even the Odds)`);
    }
    // (2026-11-07, Bonekeeper's Bane: a foe starting its turn beside one — a Will save against its class or spell DC, once a fight each foe;
    // on a failure -1 status to its attacks while beside it (played for the fight).)
    if (c.status === ACTIVE) {
        for (const keeper of state.list) {
            if (!keeper.bonekeeperBane || keeper.side === c.side || !isActive(keeper) || !sameMelee(c, keeper) || (keeper.baneTried ??= new Set()).has(c.id)) continue;
            keeper.baneTried.add(c.id);
            const natural = state.rng.d20();
            const failed = natural + saveModifier(c, "will") < keeper.bonekeeperBane && natural !== 20;
            state.log?.push(`  ${c.name} Will save against Bonekeeper's Bane: ${failed ? "failure" : "success"}`);
            if (failed) applyEffect(state, c, { name: "Bonekeeper's Bane", rounds: 10, modifiers: [{ on: "attack", type: "status", value: -1 }], tempHp: 0, fastHealing: 0, resistances: [], weaknesses: [], immunities: [], conditions: [], unsupported: [], situational: 0 }, keeper, { applyCondition, key: "bonekeepers-bane" });
        }
    }
    if (c.foretold) {
        const { amount, by } = c.foretold;
        c.foretold = null;
        const dealt = applyDamage(state, c, [{ type: "untyped", amount, persistent: false, precision: false }], { source: state.byId.get(by) ?? null });
        state.log?.push(`  ${c.name} takes ${dealt} (Foretell Harm)`);
    }
    // (2026-11-07, Unrelenting Terror: the immunity its Demoralize left ends as its turn begins.)
    if (c.immuneUntilTurn?.length) {
        for (const { spell, id } of c.immuneUntilTurn) c.immuneTargets?.get(spell)?.delete(id);
        c.immuneUntilTurn = [];
    }
    // (2026-11-07, Double Prey: its prey down, the other it hunts already its prey — no action.)
    if (c.prey && c.preyQueue?.length && !isActive(state.byId.get(c.prey) ?? {})) {
        const next = c.preyQueue.map((id) => state.byId.get(id)).find((foe) => foe && isActive(foe));
        if (next) {
            c.prey = next.id;
            c.preyQueue = c.preyQueue.filter((id) => id !== next.id);
            state.log?.push(`  ${c.name}'s other prey, ${next.name}, is now its prey`);
        }
    }
    // (B298: a minion's two actions; its summons' time, and a sustained one's action.)
    summonTurnStart(state, c);
    if ((globalThis.process?.env?.INTATK_V ?? "full") === "full") internalAttackTurnStart(state, c);
    // (2026-11-27, Devouring Flesh 9th — NCFILL2: acid that won't end by a flat check; once it has burned it a turn, the creature spends 2
    // actions scraping it off, taking it once more.)
    const slime = c.status === ACTIVE && (c.actionsLeft ?? 0) >= 2 ? (c.persistent ?? []).find((entry) => entry.noFlat && (entry.ticks ?? 0) >= 1) : null;
    if (slime) {
        c.actionsLeft -= 2;
        const amount = adjustInstance(c, slime.type, rollPersistent(state.rng, slime));
        state.log?.push(`  ${c.name} scrapes off the slime (2 actions), taking ${amount} acid`);
        c.persistent.splice(c.persistent.indexOf(slime), 1);
        dealDamage(state, c, amount);
    }
    // (Calm, the charm spells, a condition floor: those that ran out end; a sustained one, an action.)
    lastingTurnStart(state, c);

    // (Command's actions, a dance's: spent as its turn starts.)
    noteStatesTurnStart(state, c);
    // (B308: coming out of its shell takes an action.)
    if (c.inShell) {
        c.inShell = false;
        if (c.actionsLeft > 0) c.actionsLeft -= 1;
        state.log?.push(`  ${c.name} comes out of its shell`);
    }
    // Collapsed (B59): it re-forms with its first action.
    if (c.collapsed && c.actionsLeft > 0 && isActive(c)) {
        c.actionsLeft -= 1;
        c.collapsed = false;
        c.cond.immobilized = false;
        c.cond.offGuard = false;
        state.log?.push(`  ${c.name} re-forms`);
    }
    // Fast healing (the creature's own, or from spell effects) and regeneration.
    const fastHealing = fastHealingNow(state, c);
    if (fastHealing > 0) applyHeal(state, c, fastHealing);
    // (2026-11-05, Rejuvenating Touch: temporary Hit Points renewed at each of its turns while the effect lasts — model.tempHpEachTurn.)
    const renewed = Math.max(0, ...(c.effects ?? []).map((effect) => Number(effect.model?.tempHpEachTurn) || 0));
    if (renewed > 0 && c.hp) c.hp.temp = Math.max(c.hp.temp ?? 0, renewed);
    if (regenerating(c, state) && c.regeneratedRound !== state.round) applyHeal(state, c, c.regeneration.value);
    // (High-Speed Regeneration, a deviant ability: at the start of its turn — deviant.js.)
    if (c.deviantClassification) deviantTurnStart(state, c);
    // (H1: a hydra's stumps regrow heads after it regenerates.)
    if (c.hydra?.stumps && regenerating(c, state)) hydraRegrow(state, c);
}

// Regeneration: a downed monster regains its HP at the start of its turn, loses
// dying (wounded +1) and gets back into the fight, prone.
function regenerateUp(state, c) {
    c.status = ACTIVE;
    c.hp.value = Math.min(c.hp.max, c.regeneration.value);
    c.cond.dying = 0;
    c.cond.wounded = (c.cond.wounded ?? 0) + 1;
    c.cond.unconscious = false;
    c.cond.prone = true;
    c.band = "near";
    c.regeneratedRound = state.round;
    c.regrewCount = (c.regrewCount ?? 0) + 1;
    state.log?.push(`${c.name} regenerates and wakes (${c.hp.value}/${c.hp.max})`);
}

// Confused: every action is a Strike at a random creature it can reach, friend
// or foe; with no one in reach it Strides to a random creature (or babbles, unable to move).
// (T4) Berserk: it attacks the nearest living creature, whichever side — one in its Melee (Berserk Slam when it has it), or it moves to one.
function berserkTurn(state, c) {
    let guard = 0;
    const living = (other) => other !== c && isActive(other) && !isUndead(other) && !(other.traits ?? []).includes("construct");
    const pick = (list) => list[Math.floor(state.rng.next() * list.length)];
    while (c.actionsLeft > 0 && canAct(c) && guard++ < 8) {
        const near = state.list.filter((other) => living(other) && sameMelee(c, other));
        const melee = (c.strikes ?? []).filter((strike) => strike.melee && strikeUsable(c, strike));
        const slam = (c.strikeActivities ?? []).findIndex((activity) => activity.requires === "berserk" && activity.actions <= c.actionsLeft);
        // (Its Berserk Slam needs a Strike to make: none left, none to slam with.)
        if (near.length && slam >= 0 && melee.length) {
            const activity = c.strikeActivities[slam];
            const strikeIndex = activity.strike ? strikeNamed(c, activity.strike) : c.strikes.indexOf(melee[0]);
            c.actionsLeft -= activity.actions;
            act(state, c, { type: "strikeActivity", index: slam, targetId: pick(near).id, strikeIndex: Math.max(0, strikeIndex) });
        } else if (near.length && melee.length) {
            c.actionsLeft--;
            performStrike(state, c, pick(near), melee.reduce((best, strike) => (strike.bonus > best.bonus ? strike : best), melee[0]));
        } else {
            const others = state.list.filter(living);
            const nearest = others.filter((other) => other.band !== "far");
            if (!others.length || !canMove(c)) break;
            c.actionsLeft--;
            stride(state, c, { kind: "engage", targetId: pick(nearest.length ? nearest : others).id });
        }
        afterAction(state);
        processMorale(state);
        if (checkEnd(state)) return;
    }
}

function confusedTurn(state, c) {
    let guard = 0;
    while (c.actionsLeft > 0 && canAct(c) && c.cond.confused && guard++ < 8) {
        const others = state.list.filter((other) => other !== c && isActive(other));
        const near = others.filter((other) => sameMelee(c, other));
        const melee = (c.strikes ?? []).filter((strike) => strike.melee && strikeUsable(c, strike));
        const ranged = (c.strikes ?? []).filter((strike) => !strike.melee && strikeUsable(c, strike));
        const pick = (list) => list[Math.floor(state.rng.next() * list.length)];
        c.actionsLeft--;
        if (near.length && melee.length) performStrike(state, c, pick(near), pick(melee));
        else if (others.length && ranged.length) performStrike(state, c, pick(others), pick(ranged));
        else if (others.length && canMove(c)) stride(state, c, { kind: "engage", targetId: pick(others).id });
        else state.log?.push(`  ${c.name} babbles, confused`);
        processMorale(state);
        if (checkEnd(state)) return;
    }
}

// Swallowed: it can only Escape or attack its swallower with an unarmed attack
// or a light weapon. It attacks when a hit would cut it free (Rupture), and
// otherwise tries to Escape.
function swallowedTurn(state, c) {
    const escape = (c.spells ?? []).findIndex((spell) => describeSpell(spell.plan).escape);
    let guard = 0;
    while (c.actionsLeft > 0 && canAct(c) && c.swallowedBy && guard++ < 8) {
        const swallower = state.byId.get(c.swallowedBy);
        let strikeIndex = -1;
        let best = 0;
        for (const [index, strike] of (c.strikes ?? []).entries()) {
            if (!strike.melee || (strike.held && !strike.light)) continue;
            const damage = expectedHitDamage(c, strike, swallower, false);
            if (damage > best) {
                best = damage;
                strikeIndex = index;
            }
        }
        const cutting = strikeIndex >= 0 && ["piercing", "slashing"].includes(c.strikes[strikeIndex].damage[0]?.type) && best >= (c.swallow?.rupture ?? Infinity);
        if (strikeIndex >= 0 && (cutting || escape < 0)) {
            c.actionsLeft--;
            performStrike(state, c, swallower, c.strikes[strikeIndex]);
        } else if (escape >= 0) {
            c.actionsLeft--;
            castSpell(state, c, escape, [swallower.id]);
        } else break;
        processMorale(state);
        if (checkEnd(state)) return;
    }
}

// The user (2026-10-22): Fiery Body's touch "should trigger if the wizard is grappling a creature. It probably should only trigger once from
// being grappled on their turn and additional times from interacting with the fiery body wizard" — once as each of its turns starts, a
// creature held by a body that burns at a touch, or holding one, takes its damage (spells.js touchRetaliation, "contact").
function contactRetaliation(state, c) {
    const held = (other, by) => other.grabbedBy === by.id && Boolean(other.cond.grabbed || other.cond.restrained) && !other.swallowedBy;
    const holder = c.grabbedBy ? state.byId.get(c.grabbedBy) : null;
    if (holder && held(c, holder) && holder.retaliations?.length) touchRetaliation(state, holder, c, "contact");
    for (const other of state.list) {
        if (!isActive(c)) return;
        if (other !== c && other.retaliations?.length && held(other, c)) touchRetaliation(state, other, c, "contact");
    }
}

// Incorporeal (space.js), starting its turn inside the floor or a wall: slowed 1 for this turn, and out with its first move (the planner's
// first action a move: emerging). Fleeing, or unable to move, it stays in — and staying in from one turn to the next is leaving the fight
// (the user: "Long stay = fled"). True when it's gone.
function insideTurnStart(state, c) {
    if (!c.insideObject) return false;
    // (Slowed 1 until its turn ends: no more than a slowed it has already.)
    if (!(c.cond.slowed >= 1)) c.actionsLeft = Math.max(0, c.actionsLeft - 1);
    state.log?.push(`  ${c.name} is slowed 1 inside the floor`);
    if (c.cond.fleeing || c.moraleState?.broken || !canMove(c) || c.actionsLeft <= 0) {
        staysInside(state, c);
        return true;
    }
    c.startedInside = true;
    c.emerging = true;
    // (Confused: it comes up where it is.)
    if (c.cond.confused) {
        stride(state, c, { kind: "rise" });
        c.actionsLeft--;
    }
    return false;
}

function staysInside(state, c) {
    state.log?.push(`  ${c.name} stays inside the floor: gone from the fight`);
    c.insideObject = null;
    c.emerging = false;
    leaveField(state, c);
    processMorale(state);
}

function endTurn(state, c) {
    c.orderActive = false;
    // (2026-11-27, Iron Loss 3, the ko variant: a Fortitude save at the end of each of its turns, or it falls unconscious.)
    if (c.ironKO && c.status === ACTIVE) {
        const { degree } = rollCheck(state.rng, saveModifier(c, "fortitude"), c.ironDC ?? 25);
        if (degree <= FAILURE) {
            c.status = DOWN; c.cond.unconscious = true;
            state.log?.push(`  ${c.name} blacks out from iron loss`);
            removeFromSpaceIL(state, c);
        }
    }
    // (Iron Loss: sickened and slowed stay while stuck.)
    if (c.ironStuck && c.status === ACTIVE) { c.cond.sickened = Math.max(c.cond.sickened ?? 0, 1); c.cond.slowed = Math.max(c.cond.slowed ?? 0, c.ironVariant === "soft" ? 2 : 1); }
    // (2026-11-07, Desperate Finisher: its last action done, one more press — a melee Strike at its multiple attack penalty (reaction); no
    // reactions until its next turn. Played when a foe stands beside it and the Strike isn't hopeless — its third attack or less.)
    if (c.desperateFinisher && c.status === ACTIVE && canAct(c) && (c.attacksThisTurn ?? 0) >= 1 && (c.attacksThisTurn ?? 0) <= 2 && canReact(c, "Desperate Finisher")) {
        const strike = (c.strikes ?? []).find((entry) => entry.melee && strikeUsable(c, entry));
        const foe = strike && state.list.find((other) => other.side !== c.side && isActive(other) && sameMelee(c, other));
        if (foe) {
            spendReaction(c, "Desperate Finisher");
            state.log?.push(`  ${c.name} uses Desperate Finisher`);
            performStrike(state, c, foe, strike);
            c.reactionLocks = [...(c.reactionLocks ?? []), { by: c.id, spell: "Desperate Finisher", untilRound: state.round + 1, ownTurn: true, sustained: false }];
        }
    }
    c.damagers = null;
    // (2026-10-22, Sky and Underwater: its breath; in the sky, whoever can't fly falls — void.js.)
    // (2026-10-25: or air the weather makes it hold — weather.js.)
    if (state.grid?.void || c.air !== undefined) breathTurnEnd(state, c, { leaveField });
    if (state.grid?.void) skyFalls(state, { leaveField });
    // (Incorporeal: a turn it started inside the floor and ends there — up and back down again or never up — gone from the fight.)
    if (c.insideObject && c.startedInside && c.status === ACTIVE) staysInside(state, c);
    c.emerging = false;
    c.startedInside = false;
    // (C30, C34: who set off its champion's reaction, or took a hostile action against it, since its last turn — counted from this one's end.)
    c.triggeredBy?.clear();
    c.wrongedBy?.clear();
    // (B314: a new save against a condition that allows one.)
    if (c.saveEnds?.length && c.status === ACTIVE) saveEndsAtTurnEnd(state, c);
    // Panache from a failed bravado action lasts only this turn.
    if (c.panache === "turn") c.panache = false;
    // (B167: Attack of Opportunity from Tactical Direction ends with this turn; B176, Call to Arms': with the granter's next turn.)
    const ungrant = (ally) => {
        ally.grantedAoo = null;
        ally.reactions = { ...(ally.reactions ?? {}), aoo: false };
    };
    if (c.grantedAoo && !c.grantedAoo.untilSource) ungrant(c);
    for (const ally of state.list) if (ally.grantedAoo?.untilSource && ally.grantedAoo.by === c.id && ally.grantedAoo.round < state.round) ungrant(ally);
    // Wine-Soaked, Draining Roots: a passive on a creature held as a turn ends (B49).
    grabTurnAnswers(state, c, "end");
    // (B256: the zones it ends its turn in.)
    if (isActive(c)) zoneTurn(state, c, "end");
    // (Agitate: no Stride, Fly or Swim this turn — its damage.)
    agitationTurnEnd(state, c);
    // (Warrior's Regret: its damage for those it hurt this turn.)
    regretTurnEnd(state, c);
    hinderTurnEnd(state, c);
    duplicateTurnEnd(state, c);
    // Swallow Whole's damage at the end of each of the swallowed creature's turns.
    if (c.swallowedBy && c.swallow?.damage?.length) {
        state.log?.push(`  ${c.name} is crushed inside ${state.byId.get(c.swallowedBy)?.name}`);
        applyDamage(state, c, rollInstances(state, c.swallow.damage), { source: state.byId.get(c.swallowedBy) });
    }
    for (const entry of [...c.persistent]) {
        if (c.status === DEAD || c.status === FLED || c.status === SURRENDERED) break;
        // (2026-10-16: with its materials — persistent fire treated as silver.)
        const amount = entry.materials?.length ? adjustPart(c, { type: entry.type, amount: rollPersistent(state.rng, entry), materials: entry.materials }) : adjustInstance(c, entry.type, rollPersistent(state.rng, entry));
        state.log?.push(`  ${c.name} takes ${amount} persistent ${entry.type}`);
        // (2026-11-07: a summoned creature's ticks not the party's harm, as its hits aren't — actions.js.)
        const dealt = dealDamage(state, c, amount);
        if (!c.summonedBy) creditPersistent(state, entry, dealt);
        // (Infinite Rotation: no end but its death.)
        // (2026-11-27, NCFILL2: Devouring Flesh's acid — no flat check; Parasite's bleed — DC 17, and D piercing as it's cut out.)
        if (entry.noFlat) { entry.ticks = (entry.ticks ?? 0) + 1; if (entry.grows && (entry.grown ?? 0) < 3) { entry.dice = (entry.dice ?? 1) + 1; entry.grown = (entry.grown ?? 0) + 1; } continue; }
        if (entry.parasite) {
            if (flatCheck(state.rng, entry.parasite.dc) >= SUCCESS) {
                c.persistent.splice(c.persistent.indexOf(entry), 1);
                const cut = rollFormula(state, entry.parasite.damage);
                state.log?.push(`  the parasite is cut out of ${c.name}: ${cut} piercing`);
                if (cut > 0 && isActive(c)) dealDamage(state, c, adjustInstance(c, "piercing", cut));
            }
            continue;
        }
        if (!entry.rotation && flatCheck(state.rng, 15) >= SUCCESS) c.persistent.splice(c.persistent.indexOf(entry), 1);
    }
    // (Biting Snakes, B82: a Strike at it from a monster beside it.)
    if (isActive(c)) turnEndAnswers(state, c);
    // (2026-11-06, Covering Stance: at the end of its turn, lesser cover (+1 AC) for an adjacent ally — the most hurt — until its next turn.)
    if (isActive(c) && (c.effects ?? []).some((effect) => effect.model?.coversAlly)) {
        const ally = state.list.filter((other) => other !== c && other.side === c.side && isActive(other) && !other.thrallOf && other.kind !== "object" && sameMelee(c, other)).sort((a, b) => a.hp.value / a.hp.max - b.hp.value / b.hp.max)[0]
            ?? state.list.filter((other) => other !== c && other.side === c.side && isActive(other) && !other.thrallOf && other.kind !== "object" && distanceBetween(c, other) <= 5).sort((a, b) => a.hp.value / a.hp.max - b.hp.value / b.hp.max)[0];
        if (ally) {
            applyEffect(state, ally, { name: "Covering Stance", rounds: 1, modifiers: [{ on: "ac", type: "circumstance", value: 1 }], tempHp: 0, fastHealing: 0, resistances: [], weaknesses: [], immunities: [], conditions: [], unsupported: [], situational: 0 }, c, { applyCondition, key: "covering-stance" });
            state.log?.push(`  ${c.name} covers ${ally.name} (Covering Stance)`);
        }
    }
    // (2026-11-06, Bloody Tendrils: ending its turn beside a tendril.)
    if (isActive(c) && state.list.some((other) => other.thrallAura?.on === "turn-end")) thrallAuraTurnEnd(state, c);
    c.hostileFrom = new Set();
    c.downedBy = null;
    // (T2, T4: Inexorable's slowed and stunned gone; Protean Anatomy's new senses.)
    if (isActive(c) && c.inexorable) inexorableTurnEnd(state, c);
    if (isActive(c) && c.protean) proteanTurnEnd(state, c);
    // (H1: a hydra's heads mend what didn't sever them.)
    headsMend(state);
    // (L2–L3: sunlight's slowing grows; the ground's Speed back.)
    if (c.sunlight) sunlightTurnEnd(state, c, { killCreature });
    // (2026-10-25: its Speeds back from the wind and the ground; a current's push; blown away — weather.js.)
    weatherTurnEnd(state, c);
    terrainTurn(state, c, "end");
    // (A floor — Lift Nature's Caul's frightened 1 while stupefied — holds it.)
    if (c.cond.frightened > floorOf(c, "frightened")) {
        // (2026-11-07: Dwarven Doughtiness' and Calm and Centered's "reduce your Frightened condition by 2" — c.frightenedDecay.)
        c.cond.frightened = Math.max(floorOf(c, "frightened"), c.cond.frightened - (c.frightenedDecay ?? 1));
        if ((c.frightenedDecay ?? 1) > 1) state.log?.push(`  ${c.name}'s frightened drops to ${c.cond.frightened}`);
        // (Consume Fear, B76: a monster's reaction to a creature near it no longer frightened.)
        if (c.cond.frightened === 0) conditionLostAnswers(state, c, "frightened");
    }
    // "Fleeing for as long as it's frightened" ends with the frightened.
    endWhileConditions(c);
    if (isActive(c)) moraleRecovery(state, c);
    // Fleeing from a spell or an ability runs out, and the creature comes back; only one that gave up
    // on a morale check leaves the field.
    if (c.cond.fleeing && isActive(c) && c.band === "far" && c.moraleState?.broken) leaveField(state, c);
    processMorale(state);
}

// (U2: a bomb taken out, or made with Quick Alchemy once the stack is gone.)
function reloadWords(c, strike) {
    if (!strike?.ammo) return `reloads ${strike?.name}`;
    // (Magic Stone's: a stone into the holder's sling.)
    if (strike.iwr?.group === "sling") return `loads a ${strike.name} into its sling`;
    return (c.spellPools?.[strike.ammo.pool] ?? 0) > 0 ? `takes out ${strike.name}` : `makes ${strike.name} with Quick Alchemy`;
}

function act(state, c, action) {
    // (2026-11-01: a deviant ability's flat check and backlash, after it's used — deviant.js.)
    const deviant = deviantEntryOf(c, action);
    actOn(state, c, action);
    if (deviant) deviantUsed(state, c, deviant, { affected: [].concat(action.targetIds ?? action.targetId ?? []).map((id) => state.byId.get(id)).filter(Boolean) });
}

function actOn(state, c, action) {
    // A rider (Grab, Knockdown) must follow the Strike straight away.
    const rider = c.riderReady;
    c.riderReady = null;
    switch (action.type) {
        // (B298: a summon.)
        case "summon":
            activateSummons(state, c, c.summons[action.index]);
            break;
        case "strike": {
            const target = state.byId.get(action.targetId);
            const strike = c.strikes[action.strikeIndex];
            // Reloading it first (Interact, the weapon's reload actions), then the shot empties it again.
            if (action.reload) {
                state.log?.push(`  ${c.name} ${reloadWords(c, strike)}`);
                c.unloaded?.delete(strike.name);
            }
            // (A necromancer's thrall: Create Thrall's or Command a Thrall's — thralls.js.)
            if (strike?.thrall) thrallStrikes(state, c, target);
            performStrike(state, c, target, strike);
            if (strike?.reload) (c.unloaded ??= new Set()).add(strike.name);
            if (strike?.ammo) c.bombsThisTurn = (c.bombsThisTurn ?? 0) + 1;
            break;
        }
        case "reload": {
            const strike = c.strikes[action.strikeIndex];
            state.log?.push(`  ${c.name} ${reloadWords(c, strike)}`);
            if (strike) c.unloaded?.delete(strike.name);
            break;
        }
        // An exemplar's spark (C25–C27).
        case "shiftImmanence":
            shiftImmanence(state, c, action.slug);
            break;
        case "transcend":
            transcend(state, c, c.exemplar.transcendences[action.index], action.targetId);
            break;
        // A commander's tactics (C21–C24).
        case "strikeHard":
            strikeHard(state, c, action);
            break;
        // (2026-11-25, the Stand User's Pull to Safety, classes.js STAND_FEAT_PULL: the ally beside the stand, out of every foe's reach — forced
        // movement, no reactions.)
        case "pullToSafety": {
            c.usedThisTurn?.add(c.pullToSafety?.name ?? "Pull to Safety");
            const ally = state.byId.get(action.allyId);
            const square = ally && isActive(ally) ? pullSquare(state, c, ally, c.pullToSafety?.within ?? 15) : null;
            state.log?.push(`  ${c.name} uses ${c.pullToSafety?.name ?? "Pull to Safety"}${ally ? ` on ${ally.name}` : ""}${square ? "" : " (no room)"}`);
            if (square) {
                ally.square = square;
                regroup(state);
            }
            break;
        }
        // (B183, Word of Advice.)
        case "allyAdvance":
            if (c.allyAdvance?.oncePerTurn) c.usedThisTurn?.add(c.allyAdvance.name);
            allyAdvance(state, c, action);
            break;
        case "pincerAttack":
            pincerAttack(state, c);
            break;
        case "bannersInspiration":
            if (c.commander?.inspirationFlourish) c.usedThisTurn?.add("flourish");
            bannersInspiration(state, c);
            break;
        // Spellstrike (C20): the Strike, then the spell it carries; two attacks for the penalty.
        case "spellstrike": {
            const target = state.byId.get(action.targetId);
            const spell = c.spells[action.spellIndex];
            state.log?.push(`  ${c.name} uses ${action.sweepName ?? c.spellstrike.name} with ${spell?.name}`);
            c.spellstrikeCharged = false;
            if (!target || !spell) break;
            // (2026-11-06, Spell Swipe, Whirlwind Spell: a Strike at each, at the same penalty; the spell on those it hit — planner.js.)
            if (action.sweep) {
                const before = c.attacksThisTurn ?? 0;
                const hit = [];
                for (const id of action.sweepIds ?? []) {
                    const foe = state.byId.get(id);
                    if (!foe || !isActive(foe) || !canAct(c)) continue;
                    c.attacksThisTurn = before;
                    const result = performStrike(state, c, foe, c.strikes[action.strikeIndex]);
                    if (result && result.degree >= SUCCESS && !result.image) hit.push({ foe, degree: result.degree });
                }
                c.attacksThisTurn = before + (action.sweep === "swipe" ? 2 : (action.sweepIds ?? []).length);
                const living = hit.filter((entry) => isActive(entry.foe));
                if (!living.length) break;
                const attackSpell = spell.plan?.resolution?.check?.statistic === "spell-attack";
                if (attackSpell) castSpell(state, c, action.spellIndex, [living[0].foe.id], undefined, { forcedDegree: living[0].degree });
                else castSpell(state, c, action.spellIndex, action.caughtIds ? living.map((entry) => entry.foe.id) : [living[0].foe.id], undefined, {});
                break;
            }
            const result = performStrike(state, c, target, c.strikes[action.strikeIndex]);
            const attackSpell = spell.plan?.resolution?.check?.statistic === "spell-attack";
            // A save spell doesn't add to the penalty by itself; the Spellstrike still counts as two attacks.
            if (!attackSpell) c.attacksThisTurn++;
            if (!result) break;
            // (2026-11-06, Expansive Spellstrike: an area spell on the foes about the target — planner.js spellstrikeCaught; none on a critical
            // miss.)
            const caughtIds = action.caughtIds?.filter((id) => isActive(state.byId.get(id))) ?? [target.id];
            // (2026-11-06, Overwhelming Spellstrike: the same two actions, its spell ignoring resistance to acid, cold, electricity, fire and
            // sonic up to its level — taken whenever the target resists one of them.)
            const overwhelming = c.overwhelmingSpellstrike && (target.resistances ?? []).some((entry) => ["acid", "cold", "electricity", "fire", "sonic", "all-damage"].includes(entry.type));
            const kept = c.spells[action.spellIndex];
            if (overwhelming) {
                state.log?.push(`  (Overwhelming Spellstrike)`);
                c.spells[action.spellIndex] = { ...kept, plan: { ...kept.plan, resolution: { ...kept.plan.resolution, ignoreResistance: [...[kept.plan.resolution?.ignoreResistance ?? []].flat(), { value: c.overwhelmingSpellstrike, types: ["acid", "cold", "electricity", "fire", "sonic"] }] } } };
            }
            try {
            if (attackSpell) castSpell(state, c, action.spellIndex, [target.id], undefined, { forcedDegree: result.degree });
            else castSpell(state, c, action.spellIndex, result.degree === 0 ? [target.id] : caughtIds.length ? caughtIds : [target.id], undefined, { disrupted: result.degree === 0 });
            } finally {
                if (overwhelming) c.spells[action.spellIndex] = kept;
            }
            // (2026-11-06, Sustaining Steel: a spell from a slot heals it the spell's rank, double in Arcane Cascade.)
            if (c.sustainingSteel && spell.pool && !(spell.plan?.traits ?? []).includes("cantrip") && !String(spell.pool).endsWith(":focus") && isActive(c)) {
                const rank = Number(spell.castRank) || 1;
                const inCascade = (c.effects ?? []).some((effect) => effect.key === "self:Arcane Cascade");
                const healed = applyHeal(state, c, inCascade ? 2 * rank : rank);
                if (healed) state.log?.push(`  ${c.name} regains ${healed} HP (Sustaining Steel)`);
            }
            break;
        }
        case "rechargeSpellstrike":
            c.spellstrikeCharged = true;
            state.log?.push(`  ${c.name} recharges ${c.spellstrike?.name ?? "Spellstrike"}`);
            break;
        // A slinger's reload (C17): reloading, and a Shove, a melee Strike, or Demoralize or Create a Diversion.
        case "slingersReload": {
            const strike = c.strikes[action.strikeIndex];
            state.log?.push(`  ${c.name} uses ${c.slingersReload.name}, reloading ${strike?.name}`);
            if (strike) c.unloaded?.delete(strike.name);
            const target = action.targetId ? state.byId.get(action.targetId) : null;
            if (!target || !isActive(target)) break;
            if (action.side === "strike") performStrike(state, c, target, c.strikes[action.sideIndex]);
            else if (action.side) castSpell(state, c, action.sideIndex, [target.id]);
            break;
        }
        case "stride":
            // (Speed Surge, B72: both moves in this action.)
            if (action.surge) {
                c.surgesUsed = (c.surgesUsed ?? 0) + 1;
                if (c.speedSurge?.recharge) c.surgeUntil = state.round + rollCount(state, c.speedSurge.recharge);
                state.log?.push(`  ${c.name} uses ${c.speedSurge?.name ?? "Speed Surge"}`);
            }
            stride(state, c, action.move);
            if (action.move.kind !== "engage") c.withdrewThisTurn = true;
            break;
        case "step":
            step(state, c);
            c.withdrewThisTurn = true;
            break;
        // Mythic (B72): a Mythic Point to end its worst condition, or to regain a spent spell (or Quickened Casting, or a recharge).
        case "mythicRemove":
            if ((c.mythicPoints ?? 0) > 0 && action.slug) {
                c.mythicPoints--;
                endConditions(c, [action.slug]);
                state.log?.push(`  ${c.name} uses ${c.mythic["remove-condition"].name}: no longer ${action.slug}`);
            }
            break;
        case "mythicRecharge":
            if ((c.mythicPoints ?? 0) > 0) {
                c.mythicPoints--;
                if (action.pool) c.spellPools[action.pool] = (c.spellPools[action.pool] ?? 0) + 1;
                else if (action.quickened) c.quickenedUsed = false;
                else if (Number.isInteger(action.spellIndex)) c.rechargeUntil?.delete(c.spells[action.spellIndex]?.rechargeGroup ?? c.spells[action.spellIndex]);
                state.log?.push(`  ${c.name} uses ${c.mythic.recharge.name}`);
            }
            break;
        // Poison Weapon (B72): an Interact (it provokes), then its weapon carries the poison.
        case "poisonWeapon":
            provoke(state, c, "manipulate");
            if (!canAct(c)) break;
            c.weaponPoisoned = true;
            c.poisonDoses = Math.max(0, (c.poisonDoses ?? c.poisonWeapon.doses) - 1);
            state.log?.push(`  ${c.name} uses ${c.poisonWeapon.name} (${c.poisonWeapon.spell.name})`);
            break;
        // Swift Leap, Jet (B70): out of the Melee without provoking.
        case "safeMove":
            if (canMove(c)) {
                releaseGrabs(state, c);
                leaveMelee(state, c, "near");
                state.log?.push(`  ${c.name} uses ${c.safeMove.name}`);
                c.withdrewThisTurn = true;
                if (c.safeMove.recharge) c.safeMoveUntil = state.round + rollCount(state, c.safeMove.recharge);
            }
            break;
        case "raiseShield":
            raiseShield(state, c);
            break;
        case "familiarFocus":
            familiarFocus(state, c);
            break;
        case "luminance":
            castLuminance(state, c);
            break;
        case "dismissLuminance":
            dismissLuminance(state, c, state.byId.get(action.targetId), { applyHeal, applyDamage });
            break;
        case "marchOfLaw":
            marchOfLaw(state, c, state.byId.get(action.targetId), { applyCondition, stride });
            break;
        case "stand":
            stand(state, c);
            break;
        case "task":
            performTask(state, c);
            break;
        case "pickUp":
            pickUpItem(state, c, provoke);
            break;
        case "soundGong":
            soundGong(state, c, provoke);
            break;
        case "disableHazard":
            disableHazard(state, c, state.byId.get(action.targetId), { provoke, performStrike });
            break;
        // (S22: a stowed scroll or wand taken out, for a cast that doesn't fit after it this turn.)
        case "drawItem": {
            const spell = c.spells[action.spellIndex];
            if (!spell?.draw) break;
            state.log?.push(`  ${c.name} takes out ${spell.from ?? spell.name} (${spell.draw.actions} action${spell.draw.actions === 1 ? "" : "s"})`);
            (c.itemsAtHand ??= new Set()).add(spell.item);
            break;
        }
        case "cast": {
            if (action.rider && !(rider && (rider.index === action.spellIndex || rider.also?.includes(action.spellIndex)))) break;
            if (action.quickened) {
                c.quickenedUsed = true;
                state.log?.push(`  ${c.name} uses ${c.quickenedCasting?.name ?? "Quickened Casting"}`);
            }
            // Casting with the manipulate trait provokes (S12; Reactive Strike's critical hit disrupts it), and with the
            // concentrate trait, the reactions that say so (B51).
            const spell = c.spells[action.spellIndex];
            // (A spell cast through one of its thralls: Create Thrall first when it has none; the thrall spent — thralls.js.)
            thrallForSpell(state, c, spell, action, action.targetId ? state.byId.get(action.targetId) : null);
            // (2026-10-22, under water: speaking — a linguistic action — loses all its air.)
            if (c.air !== undefined && (spell?.plan?.traits ?? []).includes("linguistic")) airLost(state, c, { all: true });
            // (S22: Trick Magic Item first. A failure costs its own action, not the cast's, and the item can't be tried again this turn;
            // a critical failure, not again this fight.)
            // (S22: a stowed item taken out first; it's at hand after, until a scroll is used up.)
            if (action.draw && spell?.draw) {
                state.log?.push(`  ${c.name} takes out ${spell.from ?? spell.name} (${spell.draw.actions} action${spell.draw.actions === 1 ? "" : "s"})`);
                (c.itemsAtHand ??= new Set()).add(spell.item);
            }
            if (action.trick && spell?.trick) {
                const { total, degree } = rollCheck(state.rng, spell.trick.modifier, spell.trick.dc);
                state.log?.push(`  ${c.name} tries Trick Magic Item on ${spell.from} (${spell.trick.skill}): ${total} vs ${spell.trick.dc} → ${["critical failure", "failure", "success", "critical success"][degree]}`);
                if (degree < SUCCESS) {
                    c.actionsLeft += castActions(c, action);
                    (c.usedThisTurn ??= new Set()).add(`trick:${spell.item}`);
                    if (degree === CRITICAL_FAILURE) (c.itemsLocked ??= new Set()).add(spell.item);
                    break;
                }
                (c.usedThisTurn ??= new Set()).add(`tricked:${spell.item}`);
            }
            // (B133, Tackle: its move first, to the creature.)
            const goal = spell?.plan?.approach?.strides ? state.byId.get(action.targetIds?.[0]) : null;
            if (goal && isActive(goal) && !sameMelee(c, goal) && canMove(c)) stride(state, c, { kind: "engage", targetId: goal.id });
            if (goal && (!isActive(goal) || !sameMelee(c, goal))) break;
            const traits = spell?.plan?.activation?.traits ?? spell?.plan?.traits ?? [];
            // (Deafened: an auditory action needs a DC 5 flat check, or it's lost — a spell's slot with it.)
            if (c.cond.deafened && traits.includes("auditory") && flatCheck(state.rng, 5) < SUCCESS) {
                spendPool(c, spell);
                state.log?.push(`  ${c.name} loses ${spell?.name ?? "the action"} (deafened)`);
                break;
            }
            let disrupted = traits.includes("manipulate") ? provoke(state, c, "manipulate") : false;
            if (canAct(c) && traits.includes("concentrate")) disrupted = provoke(state, c, "concentrate") || disrupted;
            // (B225: an auditory or a healing action, the reaction Strikes that say so.)
            // (B254, Objection!: a linguistic one too; B287, Protect the Scene: an emotion one.)
            for (const kind of ["auditory", "healing", "linguistic", "emotion"]) if (canAct(c) && traits.includes(kind)) disrupted = provoke(state, c, kind) || disrupted;
            // (B122, Spell Interception: a spell, not an ability.)
            if (canAct(c) && spell && (!spell.kind || spell.castsSpell)) disrupted = castAnswers(state, c) || disrupted;
            // (B265, Elegy of the Faithless: a spell cast near a foe whose reaction it sets off — its save card at the caster.)
            if (spell && (!spell.kind || spell.castsSpell)) for (const enemy of state.list) if (canAct(c) && enemy.side !== c.side && isActive(enemy)) provokedReaction(state, enemy, c, "cast", { tradition: spell.tradition ?? null });
            if (!canAct(c)) break;
            // Steady Spellcasting (B55): a flat check, and on a success the spell isn't disrupted.
            if (disrupted && c.steadySpellcasting && flatCheck(state.rng, c.steadySpellcasting) >= SUCCESS) {
                disrupted = false;
                state.log?.push(`  ${c.name} keeps casting (Steady Spellcasting)`);
            }
            // (A follow-up by the Strike's degree, "Enfeebled 2 (or Enfeebled 3 on a critical hit)": that Strike's degree, B68.)
            const byStrike = action.rider && spell?.plan?.resolution?.check?.statistic === "strike" && Number.isFinite(rider?.degree);
            // (2026-11-06, Defensive Recovery and Martyr: a cleric's spellshape on a single-target Heal or Harm — the action before it, taken
            // whenever it has one left; +2 status to AC and saves for a round, or its own Hit Points, 1d8 a rank, given to the ally too.)
            const shapes = action.healShape && !disrupted ? c.healShapes ?? [] : [];
            const healed = shapes.length ? state.byId.get(action.targetIds?.[0]) : null;
            const hpBefore = healed?.hp.value ?? 0;
            if (healed && healed !== c && healed.side === c.side) {
                state.log?.push(`  ${c.name} uses ${shapes.map((shape) => shape.name).join(" and ")}`);
            }
            // (2026-11-06, Ki Cutting Sight: a Perception check against the target's Fortitude DC; a success marks it — the monk's next
            // damaging Strike on it deals the spell's slashing dice more (actions.js). Its ki spells' damage isn't played.)
            if (spell?.kiCut && !disrupted) {
                const cut = state.byId.get(action.targetIds?.[0]);
                spendPool(c, spell);
                if (cut && isActive(cut)) {
                    const natural = state.rng.d20();
                    const degree = degreeOf(natural + (Number(c.perception) || 0) - statusPenalty(c, "perception"), 10 + saveModifier(cut, "fortitude"), natural);
                    state.log?.push(`  ${c.name} casts ${spell.name} at ${cut.name}: ${degree >= SUCCESS ? "the flow is found" : "nothing"}`);
                    if (degree >= SUCCESS) cut.kiCutBy = { by: c.id, dice: spell.kiCut };
                }
                break;
            }
            const drained = (spell?.vampiric || spell?.forcible || spell?.detonating || spell?.energyAblation || spell?.splitShot || spell?.detonationArray || spell?.touchFocus || spell?.infuseVoid || (c.foretellHarm && (!spell?.kind || spell?.castsSpell) && !(spell?.plan?.traits ?? []).includes("cantrip") && c.foretoldRound !== state.round) || ((!spell?.kind || spell?.castsSpell) && state.list.some((other) => other.covenSpell && other !== c && other.side === c.side))) && !disrupted ? new Map(state.list.filter((other) => other.side !== c.side).map((other) => [other.id, other.hp.value + (other.hp.temp ?? 0)])) : null;
            state.critSaves = null;
            castSpell(state, c, action.spellIndex, action.targetIds, action.actions, { ...(disrupted ? { disrupted: true } : {}), ...(byStrike ? { forcedDegree: rider.degree } : {}), ...(action.finishing ? { evenDown: true } : {}) });
            // (2026-11-10, an inventor's unstable action — Explode: a DC 17 flat check after it, its unstable pool back on a success; else
            // none until it Refocuses.)
            if (spell?.unstable && spell.pool) {
                const flat = state.rng.d20();
                if (flat >= 17) c.spellPools[spell.pool] = (c.spellPools[spell.pool] ?? 0) + 1;
                state.log?.push(`  ${c.name}'s unstable flat check: ${flat} (${flat >= 17 ? "still stable" : "unstable until it Refocuses"})`);
            }
            // (2026-11-08, Recover Spell: a disrupted spell's slot regained, to be cast again next turn — played as the slot given back, an
            // action of its next turn spent on it.)
            if (disrupted && c.recoverSpell && spell?.pool && !spell.kind && isActive(c)) {
                c.spellPools[spell.pool] = (c.spellPools[spell.pool] ?? 0) + 1;
                c.lostActions = (c.lostActions ?? 0) + 1;
                state.log?.push(`  ${c.name} will Recover Spell (${spell.name})`);
            }
            // (2026-11-07, Second Thoughts: its single-target mental spell critically saved against — cast again at another foe, no slot
            // (reaction; its "until the end of your next turn" taken as at once).)
            // (2026-11-08, Foreseen Failure: once a day, a slot spell every target critically saved against — the slot's gone, but the
            // actions come back: played as that many actions more next turn.)
            if (c.foreseenFailure && !c.foreseenUsed && spell?.pool && !disrupted && (!spell.kind || spell.castsSpell) && action.targetIds?.length && action.targetIds.every((id) => state.critSaves?.has(id)) && isActive(c)) {
                c.foreseenUsed = true;
                c.lostActions = (c.lostActions ?? 0) - (Number(action.actions) || Number(spell.plan?.activation?.time) || 2);
                state.log?.push(`  ${c.name} uses Foreseen Failure`);
            }
            if (c.secondThoughts && spell && !disrupted && (!spell.kind || spell.castsSpell) && (spell.plan?.traits ?? []).includes("mental") && action.targetIds?.length === 1 && state.critSaves?.has(action.targetIds[0]) && isActive(c) && canReact(c, "Second Thoughts")) {
                const other = state.list.find((foe) => foe.side !== c.side && isActive(foe) && foe.id !== action.targetIds[0]);
                if (other) {
                    spendReaction(c, "Second Thoughts");
                    state.log?.push(`  ${c.name} uses Second Thoughts: ${spell.name} at ${other.name}`);
                    castPlan(state, c, spell, [other.id]);
                }
            }
            // (2026-11-07, Accompany: an ally's slot spell — a bard's slot a rank higher spent in its stead, a Performance check against a very
            // high DC of the ally's level; on a success the ally's slot comes back (reaction).)
            if (spell?.pool && c.side === "party" && (!spell.kind || spell.castsSpell) && !(spell.plan?.traits ?? []).includes("cantrip") && !/:focus$/.test(spell.pool)) {
                const rank = Number(spell.castRank) || 1;
                for (const bard of state.list) {
                    if (!bard.accompany || bard === c || bard.side !== c.side || !isActive(bard) || !canReact(bard, "Accompany") || (bard.band === "far" && c.band === "far")) continue;
                    const slot = Object.keys(bard.spellPools ?? {}).filter((key) => /^[^:]+:(\d+):\d+$/.test(key) && Number(key.split(":")[1]) > rank && bard.spellPools[key] > 0).sort((a, b) => Number(a.split(":")[1]) - Number(b.split(":")[1]))[0];
                    if (!slot) continue;
                    spendReaction(bard, "Accompany");
                    bard.spellPools[slot] -= 1;
                    const natural = state.rng.d20();
                    const made = degreeOf(natural + (bard.skills?.performance ?? (bard.level ?? 1) + 4), 14 + (c.level ?? 1) + Math.floor((c.level ?? 1) / 3) + 5, natural) >= SUCCESS;
                    if (made) c.spellPools[spell.pool] = (c.spellPools[spell.pool] ?? 0) + 1;
                    state.log?.push(`  ${bard.name} uses Accompany for ${c.name}${made ? ": its slot is kept" : " (fails)"}`);
                    break;
                }
            }
            // (2026-11-07, Maiden's Mending: a non-cantrip spell — temporary Hit Points of half its level, once a fight (a minute; reaction).)
            if (c.maidensMending && !c.mended && spell && (!spell.kind || spell.castsSpell) && !(spell.plan?.traits ?? []).includes("cantrip") && isActive(c) && canReact(c, "Maiden's Mending")) {
                spendReaction(c, "Maiden's Mending");
                c.mended = true;
                c.hp.temp = Math.max(c.hp.temp ?? 0, c.maidensMending);
                state.log?.push(`  ${c.name} gains ${c.maidensMending} temporary Hit Points (Maiden's Mending)`);
            }
            // (2026-11-07, Align Qi: a spell with the monk trait — its level + Wisdom in Hit Points, once a fight (an hour; reaction).)
            if (c.alignQi && !c.alignedQi && spell && (spell.plan?.traits ?? []).includes("monk") && isActive(c) && canReact(c, "Align Qi") && c.hp.value < c.hp.max) {
                spendReaction(c, "Align Qi");
                c.alignedQi = true;
                const healed = Math.min(c.alignQi, c.hp.max - c.hp.value);
                c.hp.value += healed;
                state.log?.push(`  ${c.name} uses Align Qi: regains ${healed} HP`);
            }
            // (2026-11-07, Shining Runes: a spell of more than one action — concealed from its foes until its next turn starts.)
            if (c.shiningRunes && spell && (!spell.kind || spell.castsSpell) && castActions(c, action) >= 2 && isActive(c) && !c.cond.concealed && applyCondition(state, c, "concealed", null, { mode: "fixed", value: 1, unit: "rounds", expiry: "turn-start" }, c)) state.log?.push(`  ${c.name} is concealed (Shining Runes)`);
            // (2026-11-06, Vampiric Spell: half the most damage one creature took, as temporary Hit Points — the higher of these and its own.)
            // (2026-11-06, Forcible Energy: weakness 5 to the spell's energy on the creature it hurt most, to the end of the caster's next turn.)
            // (2026-11-06, Infuse Void: void damage of the spell's rank on each creature it damaged.)
            if (drained && spell.infuseVoid) {
                for (const other of state.list.filter((each) => drained.has(each.id) && isActive(each) && drained.get(each.id) - Math.max(0, each.hp.value) - (each.hp.temp ?? 0) > 0)) {
                    const dealt = applyDamage(state, other, [{ type: "void", amount: spell.castRank ?? 1, persistent: false, precision: false }], { source: c });
                    state.log?.push(`  ${other.name} takes ${dealt} void (Infuse Void)`);
                }
            }
            // (2026-11-07, Foretell Harm: once a round, the creature its non-cantrip spell hurt most takes twice the spell's rank at its next turn's start.)
            // (2026-11-10: a cursebound ability — not at its curse's limit; its target immune to it after (24 hours: the fight) — and its
            // oracle's curse a step worse, oracleCurse.)
            if (drained && c.foretellHarm && (!spell.kind || spell.castsSpell) && !(spell.plan?.traits ?? []).includes("cantrip") && c.foretoldRound !== state.round && (!c.curse || (c.cursebound ?? 0) < c.curse.max)) {
                const hurt = state.list.filter((other) => drained.has(other.id) && isActive(other) && !other.foretoldBy?.has(c.id)).map((other) => [other, drained.get(other.id) - Math.max(0, other.hp.value) - (other.hp.temp ?? 0)]).filter(([, lost]) => lost > 0).sort((a, b) => b[1] - a[1])[0]?.[0];
                if (hurt) {
                    c.foretoldRound = state.round;
                    hurt.foretold = { amount: 2 * (spell.castRank ?? 1), by: c.id };
                    (hurt.foretoldBy ??= new Set()).add(c.id);
                    state.log?.push(`  ${c.name} foretells harm to ${hurt.name} (Foretell Harm)`);
                    if (c.curse) oracleCurse(state, c);
                }
            }
            // (2026-11-07, Coven Spell: an ally's damaging spell — the witch's reaction, a status bonus to its damage equal to its rank on each
            // creature it hurt (its spellshape option not played).)
            if (drained && (!spell.kind || spell.castsSpell)) {
                const witch = state.list.find((other) => other.covenSpell && other !== c && other.side === c.side && isActive(other) && canReact(other, "Coven Spell") && (other.band !== "far" || c.band !== "far"));
                const hurt = witch ? state.list.filter((other) => drained.has(other.id) && isActive(other) && drained.get(other.id) - Math.max(0, other.hp.value) - (other.hp.temp ?? 0) > 0) : [];
                if (hurt.length) {
                    spendReaction(witch, "Coven Spell");
                    state.log?.push(`  ${witch.name} uses Coven Spell`);
                    for (const other of hurt) applyDamage(state, other, [{ type: "untyped", amount: spell.castRank ?? 1, persistent: false, precision: false }], { source: c });
                }
            }
            if (drained && spell.forcible) {
                const hurt = state.list.filter((other) => drained.has(other.id) && isActive(other)).map((other) => [other, drained.get(other.id) - Math.max(0, other.hp.value) - (other.hp.temp ?? 0)]).filter(([, lost]) => lost > 0).sort((a, b) => b[1] - a[1])[0]?.[0];
                if (hurt) {
                    applyEffect(state, hurt, { name: "Forcible Energy", rounds: 2, modifiers: [], tempHp: 0, fastHealing: 0, resistances: [], weaknesses: [{ type: spell.forcible, value: 5 }], immunities: [], conditions: [], unsupported: [], situational: 0 }, c, { applyCondition, key: `forcible:${c.id}` });
                    state.log?.push(`  ${hurt.name} gains weakness 5 to ${spell.forcible} (Forcible Energy)`);
                }
            }
            // (2026-11-08, Detonating Spell: the single target it damaged — splash of the spell's rank on the other foes beside it.)
            if (drained && spell.detonating) {
                const hurt = state.list.find((other) => action.targetIds?.includes(other.id) && drained.has(other.id) && drained.get(other.id) - Math.max(0, other.hp.value) - (other.hp.temp ?? 0) > 0);
                if (hurt) for (const other of state.list.filter((o) => o !== hurt && o.side === hurt.side && isActive(o) && sameMelee(o, hurt))) {
                    const dealt = applyDamage(state, other, [{ type: spell.detonating, amount: spell.castRank ?? 1, persistent: false, precision: false }], { source: c });
                    state.log?.push(`  Detonating Spell: ${other.name} takes ${dealt}`);
                }
            }
            // (2026-11-08, Secondary Detonation Array: the circle — the two foes the spell hurt most, at the start of its next turn.)
            if (drained && spell.detonationArray) {
                const hurt = state.list.filter((other) => drained.has(other.id) && isActive(other)).map((other) => [other, drained.get(other.id) - Math.max(0, other.hp.value) - (other.hp.temp ?? 0)]).filter(([, lost]) => lost > 0).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([other]) => other.id);
                if (hurt.length) c.detonationArray = { ids: hurt, dice: spell.castRank ?? 1, type: spell.detonationArray, dc: spell.dc ?? 10 };
            }
            // (2026-11-08, Echoing Spell: every other cast of its copies gives the slot back; Painful Spell: its own nonlethal mental damage.)
            if (spell?.echoing && !disrupted && spell.pool) {
                c.echoed = !c.echoed;
                if (!c.echoed) {
                    c.spellPools[spell.pool] = (c.spellPools[spell.pool] ?? 0) + 1;
                    state.log?.push(`  ${c.name} casts the echo (Echoing Spell): no slot`);
                }
            }
            if (spell?.painful && !disrupted && isActive(c)) {
                let amount = 0;
                for (let die = 0; die < spell.painful; die++) amount += state.rng.die(4);
                amount = Math.min(amount, Math.max(0, c.hp.value - 1));
                c.hp.value -= amount;
                state.log?.push(`  ${c.name} takes ${amount} mental (Painful Spell)`);
            }
            // (2026-11-08, Touch Focus: the target it hurt is knocked prone.)
            if (drained && spell.touchFocus) {
                const hurt = state.list.find((other) => action.targetIds?.includes(other.id) && drained.has(other.id) && isActive(other) && drained.get(other.id) - Math.max(0, other.hp.value) - (other.hp.temp ?? 0) > 0);
                if (hurt && applyCondition(state, hurt, "prone", null, null, c)) state.log?.push(`  ${hurt.name} is knocked prone (Touch Focus)`);
            }
            // (2026-11-08, Split Shot: the first target hit — a second foe with no higher AC takes half what it lost.)
            if (drained && spell.splitShot) {
                const hurt = state.list.find((other) => action.targetIds?.includes(other.id) && drained.has(other.id));
                const lost = hurt ? drained.get(hurt.id) - Math.max(0, hurt.hp.value) - (hurt.hp.temp ?? 0) : 0;
                const second = lost > 0 ? state.list.filter((other) => other !== hurt && other.side === hurt.side && isActive(other) && other.kind !== "object" && (other.ac ?? 99) <= (hurt.ac ?? 0)).sort((a, b) => a.hp.value - b.hp.value)[0] : null;
                if (second) {
                    const type = spell.plan?.resolution?.sharedDamage?.components?.[0]?.type ?? "untyped";
                    const dealt = applyDamage(state, second, [{ type, amount: Math.floor(lost / 2), persistent: false, precision: false }], { source: c });
                    state.log?.push(`  Split Shot: ${second.name} takes ${dealt}`);
                }
            }
            // (2026-11-08, Energy Ablation: resistance of the spell's rank till the end of its next turn — to the foes' main energy type.)
            if (spell?.energyAblation && !disrupted && isActive(c)) {
                const counts = new Map();
                for (const foe of state.list.filter((o) => o.side !== c.side && isActive(o))) for (const strike of foe.strikes ?? []) for (const part of strike.damage ?? []) if (["acid", "cold", "electricity", "fire", "sonic", "force", "vitality", "void"].includes(part.type)) counts.set(part.type, (counts.get(part.type) ?? 0) + 1);
                const type = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "fire";
                applyEffect(state, c, { name: "Energy Ablation", rounds: 2, modifiers: [], tempHp: 0, fastHealing: 0, resistances: [{ type, value: spell.castRank ?? 1, exceptions: [] }], weaknesses: [], immunities: [], conditions: [], unsupported: [], situational: 0 }, c, { applyCondition, key: `ablation:${c.id}` });
                state.log?.push(`  ${c.name} gains resistance ${spell.castRank ?? 1} to ${type} (Energy Ablation)`);
            }
            if (drained && spell.vampiric && isActive(c)) {
                const most = Math.max(0, ...state.list.filter((other) => drained.has(other.id)).map((other) => drained.get(other.id) - Math.max(0, other.hp.value) - (other.hp.temp ?? 0)));
                const gained = Math.floor(most / 2);
                if (gained > (c.hp.temp ?? 0)) {
                    c.hp.temp = gained;
                    state.log?.push(`  ${c.name} gains ${gained} temporary Hit Points (Vampiric Spell)`);
                }
            }
            if (healed && healed !== c && healed.side === c.side && isActive(healed)) {
                for (const shape of shapes) {
                    if (shape.kind === "defensive" && healed.hp.value > hpBefore) {
                        applyEffect(state, healed, { name: shape.name, rounds: 1, modifiers: [{ on: "ac", type: "status", value: 2 }, { on: "saving-throw", type: "status", value: 2 }], tempHp: 0, fastHealing: 0, resistances: [], weaknesses: [], immunities: [], conditions: [], unsupported: [], situational: 0 }, c, { applyCondition, key: `shape:${shape.name}` });
                        state.log?.push(`  ${healed.name} gains +2 AC and saves (${shape.name})`);
                    }
                    if ((shape.kind === "infusion" || shape.kind === "heroic") && healed.hp.value > hpBefore) {
                        const modifiers = shape.kind === "infusion" ? [{ on: "damage", type: "untyped", value: 3 }] : [{ on: "attack", type: "status", value: 1 }, { on: "damage", type: "status", value: 1 }];
                        applyEffect(state, healed, { name: shape.name, rounds: 1, modifiers, tempHp: 0, fastHealing: 0, resistances: [], weaknesses: [], immunities: [], conditions: [], unsupported: [], situational: 0 }, c, { applyCondition, key: `shape:${shape.name}` });
                        state.log?.push(`  ${healed.name} gains ${shape.kind === "infusion" ? "1d6 more Strike damage" : "+1 to attacks and damage"} (${shape.name})`);
                    }
                    if (shape.kind === "cleansing" && (c.mythicPoints ?? 0) > 0 && healed.hp.value > hpBefore) {
                        c.mythicPoints--;
                        const amount = Math.min(Number(c.level) || 1, healed.hp.max - healed.hp.value);
                        healed.hp.value += amount;
                        state.log?.push(`  ${healed.name} regains ${amount} HP more (${shape.name})`);
                    }
                    if (shape.kind === "echoing") {
                        const second = state.list.filter((other) => other !== healed && other.side === c.side && isActive(other) && other.kind !== "object" && other.hp.value < other.hp.max && (other.band === "far") === (c.band === "far")).sort((a, b) => (a.hp.value / a.hp.max) - (b.hp.value / b.hp.max))[0];
                        if (second) {
                            let amount = 0;
                            for (let die = 0; die < (spell.castRank ?? 1); die++) amount += state.rng.die(8);
                            amount = Math.min(amount, second.hp.max - second.hp.value);
                            second.hp.value += amount;
                            state.log?.push(`  ${second.name} regains ${amount} HP (${shape.name})`);
                        }
                    }
                    if (shape.kind === "martyr") {
                        let amount = 0;
                        for (let die = 0; die < (spell.castRank ?? 1); die++) amount += state.rng.die(8);
                        amount = Math.min(amount, c.hp.value - 1, healed.hp.max - healed.hp.value);
                        if (amount > 0) {
                            c.hp.value -= amount;
                            healed.hp.value += amount;
                            state.log?.push(`  ${c.name} gives ${amount} of its own Hit Points to ${healed.name} (${shape.name})`);
                        }
                    }
                }
            }
            if (spell?.draw?.each) c.itemsAtHand?.delete(spell.item);
            // (2026-11-06, Courageous Assault: an ally the anthem reached — one in a Melee with a foe and a reaction left — makes a melee Strike
            // as its reaction.)
            // (2026-11-08, Vigorous Anthem: the composer and each ally the anthem reached — not far apart — gain its temporary Hit Points.)
            if (spell?.anthemTempHp && !disrupted) for (const ally of state.list.filter((other) => other.side === c.side && isActive(other) && other.kind !== "object" && (other === c || (other.band === "far") === (c.band === "far") || sameMelee(other, c)))) {
                if ((ally.hp.temp ?? 0) < spell.anthemTempHp) ally.hp.temp = spell.anthemTempHp;
            }
            if (spell?.anthemTempHp && !disrupted) state.log?.push(`  Vigorous Anthem: ${spell.anthemTempHp} temporary Hit Points`);
            if (spell?.allyStrike && !disrupted) {
                const ally = state.list.filter((other) => other !== c && other.side === c.side && isActive(other) && canAct(other) && canReact(other) && (other.strikes ?? []).some((strike) => strike.melee && strikeUsable(other, strike)) && engagedEnemies(state, other).some(isActive)).sort((a, b) => (b.strikes?.[0]?.bonus ?? 0) - (a.strikes?.[0]?.bonus ?? 0))[0];
                const foe = ally ? engagedEnemies(state, ally).filter(isActive).sort((a, b) => a.hp.value - b.hp.value)[0] : null;
                if (ally && foe) {
                    spendReaction(ally, spell.name);
                    state.stats.reactions++;
                    state.log?.push(`  ${ally.name} Strikes (${spell.allyStrike})`);
                    const struck = performStrike(state, ally, foe, ally.strikes.find((strike) => strike.melee && strikeUsable(ally, strike)), { reaction: true });
                    // (2026-11-06, Shared Assault: its critical hit — another ally the anthem reached Strikes as a reaction too, no further.)
                    if (c.sharedAssault && struck?.degree === CRITICAL_SUCCESS) {
                        const second = state.list.filter((other) => other !== c && other !== ally && other.side === c.side && isActive(other) && canAct(other) && canReact(other) && (other.strikes ?? []).some((strike) => strike.melee && strikeUsable(other, strike)) && engagedEnemies(state, other).some(isActive))[0];
                        const at = second ? engagedEnemies(state, second).filter(isActive).sort((a, b) => a.hp.value - b.hp.value)[0] : null;
                        if (second && at) {
                            spendReaction(second, "Shared Assault");
                            state.stats.reactions++;
                            state.log?.push(`  ${second.name} Strikes (Shared Assault)`);
                            performStrike(state, second, at, second.strikes.find((strike) => strike.melee && strikeUsable(second, strike)), { reaction: true });
                        }
                    }
                }
            }
            // (L5: a coven spell — the coven's one this round, and its helpers' actions.)
            if (spell?.coven) {
                covenCast(state, c);
                c.covenReady = false;
            }
            // (B147: a spell just cast, for what needs it as its last action — Residual Force, Primal Weapon.)
            if (spell && (!spell.kind || spell.castsSpell)) c.lastCast = { round: state.round, action: c.actionCount ?? 0, cantrip: (spell.plan?.traits ?? []).includes("cantrip") };
            break;
        }
        case "interact":
            interact(state, c, action.what, action.strikeName);
            break;
        // (2026-10-23: finishing a downed creature whose regeneration its Strike turns off.)
        case "finish":
            finishRegenerating(state, c, state.byId.get(action.targetId), c.strikes?.[action.strikeIndex]);
            break;
        // (2026-10-22, the battlefields: Take Cover.)
        case "takeCover":
            takeCover(state, c);
            break;
        // (2026-10-22, Pillars: knocking one over.)
        case "topple":
            toppleObject(state, c, state.grid?.objects?.find((object) => object.id === action.objectId));
            break;
        case "retch":
            retch(state, c);
            break;
        // Wrestle, Rhinoceros Charge: Stride if it must, Strike, then what a hit adds.
        case "strikeActivity": {
            const activity = c.strikeActivities[action.index];
            const target = state.byId.get(action.targetId);
            state.log?.push(`  ${c.name} uses ${activity.name}`);
            // (U7: an item used by Striking is used up.)
            if (activity.pool) {
                c.spellPools[activity.pool] = Math.max(0, (c.spellPools[activity.pool] ?? 0) - 1);
                if (activity.item && state.stats) state.stats[c.side === "party" ? "partyItemsUsed" : "foeItemsUsed"]++;
            }
            // (2026-10-15, its own traits — Fear Gem's concentrate activation, Hunter's Aim: as a spell's, a deafened creature's auditory one
            // needs a DC 5 flat check, and it provokes the reactions its traits set off (a manipulate one, Reactive Strike). Disrupted, it
            // ends with nothing more: its actions and its item are spent, as PF2e has it.)
            const activityTraits = activity.traits ?? [];
            if (c.cond.deafened && activityTraits.includes("auditory") && flatCheck(state.rng, 5) < SUCCESS) {
                state.log?.push(`  ${c.name} loses ${activity.name} (deafened)`);
                break;
            }
            let disrupted = activityTraits.includes("manipulate") ? provoke(state, c, "manipulate") : false;
            for (const kind of ["concentrate", "auditory", "linguistic", "emotion"]) if (canAct(c) && activityTraits.includes(kind)) disrupted = provoke(state, c, kind) || disrupted;
            if (!canAct(c)) break;
            if (disrupted) {
                state.log?.push(`  ${c.name}'s ${activity.name} is disrupted`);
                break;
            }
            if (activity.oncePerFight) (c.activitiesUsed ??= new Set()).add(action.index);
            // (2026-11-07, a mythic Strike — Finish Their Story!: a Mythic Point spent.)
            if (activity.mythic) c.mythicPoints = Math.max(0, (c.mythicPoints ?? 0) - 1);
            if (activity.flourish) c.usedThisTurn?.add("flourish");
            if (activity.oncePerTurn) (c.usedThisTurn ??= new Set()).add(activity.name);
            if (!target || !isActive(target)) break;
            if (activity.strides && !sameMelee(c, target)) {
                stride(state, c, { kind: "engage", targetId: action.targetId });
                if (!canAct(c) || !isActive(target) || !sameMelee(c, target)) break;
            }
            // Cover Fire (C19): the target ducks (+2 AC against it) unless its best attack is ranged; then +1 to hit.
            const fired = c.strikes[action.strikeIndex];
            if (activity.coverFire) {
                c.usedThisTurn?.add("cover-fire");
                state.log?.push(`  ${target.name} ${ducksFromCoverFire(target) ? "ducks" : "stands firm"}`);
            }
            // "This Strike ignores their multiple attack penalty and doesn't count toward that penalty."
            const attacksBefore = c.attacksThisTurn;
            if (activity.noMap) c.attacksThisTurn = 0;
            // "using the previous Strike's multiple attack penalty" (B68): that Strike's penalty, and no more after it.
            if (activity.previousMap) c.attacksThisTurn = Math.max(0, attacksBefore - 1);
            // (C34, Shatter Defenses: whether it was off-guard to it before the hit.)
            const offGuardBefore = activity.shatter ? isOffGuard(target) : false;
            // (2026-11-03, Furious Finish: "a circumstance bonus to damage equal to the number of rounds remaining in your Rage (maximum 10)" —
            // a minute's Rage, the rounds since it began taken off.)
            // (2026-11-06, Gorilla Pound: a Demoralize at the target first — its own basic action —, then the Strike with a circumstance
            // bonus to damage of three times the target's frightened value.)
            if (activity.beforeStrike && isActive(target)) {
                const basic = (c.spells ?? []).findIndex((spell) => spell.kind === "basic" && spell.plan?.source?.slug === activity.beforeStrike);
                if (basic >= 0) castSpell(state, c, basic, [target.id]);
                if (!isActive(target) || !canAct(c)) break;
            }
            const frightBonus = activity.frightBonus ? activity.frightBonus * (target.cond?.frightened ?? 0) : 0;
            const rageLeft = activity.rageFinish ? Math.max(0, Math.min(10, 10 - (state.round - (c.buffRounds?.get("Rage") ?? state.round)))) : 0;
            // (2026-11-05, United Assault: +1 damage for each other creature that damaged the target since the end of its last turn, up to +4.)
            const united = activity.united ? Math.min(4, [...(target.damagers ?? [])].filter((id) => id !== c.id).length) : 0;
            const charged = activity.rageFinish || united || frightBonus ? { ...activity, damageBonus: (activity.damageBonus ?? 0) + rageLeft + united + frightBonus } : activity;
            // (2026-11-06, Thrall Charge: its thrall Strike made or Commanded as any thrall Strike, the thrall destroyed after it — thralls.js.)
            if (fired?.thrall) thrallStrikes(state, c, target);
            // (2026-11-06, Headshot: only on a target it has already damaged.)
            if (activity.headshot) c.headshotOn = c.hurtFoes?.has(target.id) ? target.id : null;
            // (2026-11-06, Underhanded Assault: a Sneak first, Stealth with its penalty against the target's Perception DC as though hidden —
            // on a success the Strike at the end, the target off-guard to it as hidden from it; on a failure no Strike.)
            if (activity.sneakFirst) {
                const natural = state.rng.d20();
                const sneak = degreeOf(natural + (c.skills?.stealth ?? c.level ?? 0) - activity.sneakFirst - statusPenalty(c, "skill"), 10 + (target.perception ?? 0), natural);
                state.log?.push(`  ${c.name} Sneaks up on ${target.name}: ${sneak >= SUCCESS ? "unseen" : "seen"}`);
                if (sneak < SUCCESS) break;
                (target.offGuardTo ??= []).push({ attacker: c.id, attacks: "all", uses: 1 });
            }
            const result = performStrike(state, c, target, chargeStrike(fired, activity.coverFire ? { ...charged, attackBonus: ducksFromCoverFire(target) ? -2 : 1 } : charged));
            c.headshotOn = null;
            if (activity.spendThrall && fired?.thrall) spendThrall(state, c, target);
            // (2026-11-06, Draining Strike: a hit spends a thrall for its dice of spirit damage more, the necromancer healed that much — the
            // thrall nearest the target, else any.)
            if (activity.drainThrall && result?.degree >= SUCCESS && !result.image && isActive(target) && (c.thralls ?? 0) > 0 && spendThrall(state, c, target)) {
                let amount = 0;
                for (let die = 0; die < activity.drainThrall; die++) amount += state.rng.die(6);
                const dealt = applyDamage(state, target, [{ type: "spirit", amount, persistent: false, precision: false }], { source: c });
                state.log?.push(`  ${target.name} takes ${dealt} spirit (Draining Strike)`);
                if (dealt > 0) applyHeal(state, c, dealt);
            }
            // ("After this Strike, your Rage immediately ends, and you are Fatigued until you rest for at least 10 minutes.")
            if (activity.rageFinish) {
                c.activeBuffs = (c.activeBuffs ?? []).filter((buff) => !buff.noConcentrate);
                c.effects = (c.effects ?? []).filter((effect) => !effect.model?.noConcentrate);
                if (applyCondition(state, c, "fatigued", null, null, c)) state.log?.push(`  ${c.name}'s Rage ends; it is fatigued`);
            }
            if (activity.noMap || activity.previousMap) c.attacksThisTurn = attacksBefore;
            if (fired?.reload) (c.unloaded ??= new Set()).add(fired.name);
            // A finisher spends panache, and no more attacks this turn; Confident Finisher's miss still deals half its dice (all of them with
            // Precise Finisher).
            if (activity.finisher) {
                c.panache = false;
                c.noAttacksThisTurn = true;
                if (activity.finisher === "confident" && result?.degree === 1 && !result.image && isActive(target)) {
                    let amount = 0;
                    for (let die = 0; die < (c.panacheStyle?.finisherDice ?? 2); die++) amount += state.rng.die(6);
                    const dealt = applyDamage(state, target, [{ type: c.strikes[action.strikeIndex].damage[0].type, amount: c.preciseFinisher ? amount : Math.floor(amount / 2), persistent: false, precision: true, context: strikeContext(c, c.strikes[action.strikeIndex]) }], { source: c });
                    state.log?.push(`  ${target.name} takes ${dealt} from the finisher's miss`);
                }
                // (2026-11-06, Finishing Follow-Through: panache back when the finisher brings its target to 0 HP.)
                if (c.finishingFollowThrough && target.hp.value <= 0) {
                    c.panache = true;
                    state.log?.push(`  ${c.name} keeps its panache (Finishing Follow-Through)`);
                }
            }
            // Vicious Swing counts as two attacks; Exacting Strike's miss doesn't count.
            if (result && activity.countsAs > 1) c.attacksThisTurn += (c.hydra?.count === activity.countsAs ? Math.max(1, c.hydra.heads) : activity.countsAs) - 1;
            if (result && activity.exacting && result.degree === 1) c.attacksThisTurn = Math.max(0, c.attacksThisTurn - 1);
            // Focused Assault (B74): a failure (not a critical one) still deals the Strike's damage, as a hit's.
            // (Not one Mirror Image's image took: "no additional effect".)
            if (result && activity.failureDamage && result.degree === FAILURE && !result.image && isActive(target)) {
                const instances = rollStrikeDamage(state.rng, fired, { critical: false, penalty: fired.melee ? c.cond.enfeebled ?? 0 : 0 }).map((instance) => ({ ...instance, context: strikeContext(c, fired) }));
                const dealt = applyDamage(state, target, instances, { source: c, physical: true });
                state.log?.push(`  ${target.name} takes ${dealt} from the failed ${activity.name}`);
            }
            if (result && result.degree >= SUCCESS && isActive(target)) applyStrikeRider(state, c, target, activity, result.degree === 3, fired);
            // (2026-11-06, Sympathetic Strike: a hit, −1 to the target's saves against its hexes until its next turn — −2 on a critical hit.)
            if (activity.sympathy && result && result.degree >= SUCCESS && !result.image && isActive(target)) {
                target.sympathyFrom = { by: c.id, value: result.degree === CRITICAL_SUCCESS ? 2 : 1 };
                state.log?.push(`  ${target.name} takes −${target.sympathyFrom.value} to saves against ${c.name}'s hexes`);
            }
            // (C30: Instrument of Zeal's critical hit with Blessed Counterstrike.)
            if (activity.zeal && result?.degree === CRITICAL_SUCCESS && isActive(target)) zealCritical(state, c, target, fired, { applyDamage, applyCondition });
            // (2026-10-16: Big Rock Bullet's failure — not a critical one — still deals its own damage.)
            if (activity.instead?.failure && result?.degree === FAILURE && !result.image && isActive(target)) {
                const part = activity.instead.failure;
                let amount = part.bonus ?? 0;
                for (let die = 0; die < part.dice; die++) amount += state.rng.die(part.die);
                const dealt = applyDamage(state, target, [{ type: part.type, amount, persistent: false, precision: false, context: strikeContext(c, fired) }], { source: c, physical: true });
                state.log?.push(`  ${target.name} takes ${dealt} from the failed ${activity.name}`);
            }
            // (C34, Brutal Finish: a failure still deals a die or two of the weapon's; then its turn ends.)
            if (activity.failureDice && result?.degree === FAILURE && !result.image && isActive(target) && fired?.damage?.[0]?.die) {
                let amount = 0;
                for (let die = 0; die < activity.failureDice; die++) amount += state.rng.die(fired.damage[0].die);
                const dealt = applyDamage(state, target, [{ type: fired.damage[0].type, amount, persistent: false, precision: false, context: strikeContext(c, fired) }], { source: c, physical: true });
                state.log?.push(`  ${target.name} takes ${dealt} from the failed ${activity.name}`);
            }
            // (2026-11-06, Chain Infusion: each hit sends the blast on from the creature it hit to another foe within its range of it, at the
            // next multiple attack penalty — on until one misses.)
            if (activity.chainHits) {
                let from = target;
                let last = result;
                const struck = new Set([target.id]);
                while (last && last.degree >= SUCCESS && isActive(c) && canAct(c)) {
                    const next = state.list.filter((other) => other.side !== c.side && isActive(other) && !other.thrallOf && !struck.has(other.id) && distanceBetween(from, other) <= (fired.increment ?? 30)).sort((a, b) => distanceBetween(from, a) - distanceBetween(from, b))[0];
                    if (!next) break;
                    struck.add(next.id);
                    state.log?.push(`  ${activity.name}: the blast goes on to ${next.name}`);
                    last = performStrike(state, c, next, fired);
                    from = next;
                }
            }
            // (2026-11-06, Twin Weakness: any result but a critical failure, its Exploit Vulnerability's damage again from the implement; two
            // attacks for its multiple attack penalty.)
            if (activity.twinWeakness && result && !result.image) {
                c.attacksThisTurn = (c.attacksThisTurn ?? 0) + 1;
                if (result.degree >= FAILURE && isActive(target) && c.exploited) {
                    const dealt = applyDamage(state, target, [{ type: "untyped", amount: c.exploited.value, persistent: false, precision: false }], { source: c });
                    state.log?.push(`  ${target.name} takes ${dealt} from ${activity.name}'s implement`);
                }
            }
            // (2026-11-03, Certain Strike: a failure deals a hit's damage without any of its dice — its flat parts.)
            if (activity.failureFlat && result?.degree === FAILURE && !result.image && isActive(target)) {
                const flat = (fired?.damage ?? []).filter((part) => !part.persistent && !part.precision).reduce((sum, part) => sum + (part.bonus ?? 0), 0);
                if (flat > 0) {
                    const dealt = applyDamage(state, target, [{ type: fired.damage[0].type, amount: flat, persistent: false, precision: false, context: strikeContext(c, fired) }], { source: c, physical: true });
                    state.log?.push(`  ${target.name} takes ${dealt} from the failed ${activity.name}`);
                }
            }
            // (C34, Shatter Defenses: a hit that deals damage leaves it off-guard while it's frightened; already off-guard to it, its frightened
            // can't drop below 1 until the attacker's next turn.)
            if (activity.shatter && result?.degree >= SUCCESS && (result.damage ?? 1) > 0 && isActive(target)) shatterDefenses(state, c, target, offGuardBefore, { applyCondition });
            if (activity.offGuardNext && result && isActive(target)) {
                const entry = { attacker: c.id, attacks: "all", uses: 1 };
                target.offGuardTo = [...(target.offGuardTo ?? []), entry];
                (target.timers ??= []).push({ offGuardTo: entry, round: state.round, turnOf: c.id, at: "end" });
                state.log?.push(`  ${target.name} is off-guard to ${c.name}'s next Strike this turn`);
            }
            if (activity.endsTurn) c.actionsLeft = 0;
            // (B156, Battering Blow: "then Shoves the same creature" — hit or miss.)
            if (result && activity.afterStrike && isActive(target) && canAct(c)) bothHitRider(state, c, target, { follow: activity.afterStrike }, { said: null });
            // (2026-11-03, Taunting Strike: "Regardless of whether the Strike hits, you Taunt the target" — as a guardian's Taunt.)
            if (result && activity.taunt && isActive(target)) {
                for (const other of state.list) if (other.tauntedBy === c.id) other.tauntedBy = null;
                target.tauntedBy = c.id;
                (target.timers ??= []).push({ taunt: c.id, round: state.round + 1, turnOf: c.id, at: "start" });
                state.log?.push(`  ${c.name} taunts ${target.name}`);
            }
            // Set-Up Strike: its hit leaves the target off-guard to an ally's next attack.
            // (2026-11-06, Targeting Strike: Set-Up Strike's or Guiding Shot's hit — the next creature but it to attack the target before its
            // next turn deals its Intelligence modifier in precision damage more; actions.js.)
            if (c.targetingStrike && (activity.setUp || /^(Set-Up Strike|Guiding Shot)$/.test(activity.name)) && result && result.degree >= SUCCESS && !result.image && isActive(target)) target.targetedBy = { by: c.id, side: c.side, amount: c.targetingStrike, round: state.round };
            if (activity.setUp && result && result.degree >= SUCCESS && isActive(target)) setUp(state, c, target, activity.setUp === "aid" ? (result.degree === CRITICAL_SUCCESS ? 2 : 1) : 0);
            // (B139: Off-Guard or a guard on itself until its next turn starts.)
            // (2026-11-05, Everstand Strike: its Raise a Shield only if the Strike hits — selfAfterHit.)
            if (activity.selfAfter?.length && isActive(c) && (!activity.selfAfterHit || (result?.degree ?? 0) >= SUCCESS)) {
                multiStrikeAfter(state, c, { after: activity.selfAfter.filter((entry) => entry.slug) });
                const guards = activity.selfAfter.filter((entry) => entry.ac);
                if (guards.length) {
                    applyEffect(state, c, { name: activity.name, rounds: 1, modifiers: guards.map((entry) => ({ on: "ac", type: entry.type ?? "circumstance", value: entry.ac })), tempHp: 0, fastHealing: 0, resistances: [], weaknesses: [], immunities: [], conditions: [], unsupported: [], situational: 0 }, c, { applyCondition, key: `self:${activity.name}` });
                    state.log?.push(`  ${c.name} gains +${guards[0].ac} AC until its next turn`);
                }
            }
            break;
        }
        // Battle Medicine: a Medicine check against the Treat Wounds DC it chose.
        case "battleMedicine": {
            const target = state.byId.get(action.targetId);
            // (B225: a healing action, Clinch Victory's trigger; disrupted, it's lost.)
            const disrupted = target ? provoke(state, c, "healing") : false;
            if (target && !disrupted && canAct(c)) battleMedicine(state, c, target, action.tier);
            break;
        }
        case "rend": {
            const target = state.byId.get(action.targetId);
            if (target && isActive(target)) performRend(state, c, target, c.strikes[action.strikeIndex]);
            break;
        }
        // Knocking Sweep (B75): its basic action at each enemy in its Melee, each at the penalty it started with when it doesn't rise.
        case "skillSweep": {
            const sweep = c.skillSweeps[action.index];
            state.log?.push(`  ${c.name} uses ${sweep.name}`);
            if (sweep.oncePerTurn) (c.usedThisTurn ??= new Set()).add(sweep.name);
            const index = sweepActionIndex(c, sweep);
            const attacks = c.attacksThisTurn;
            const foes = engagedEnemies(state, c);
            for (const foe of foes) {
                if (!canAct(c) || index < 0) break;
                if (sweep.sameMap) c.attacksThisTurn = attacks;
                if (isActive(foe)) castSpell(state, c, index, [foe.id]);
            }
            if (sweep.sameMap) c.attacksThisTurn = attacks + foes.length;
            break;
        }
        // Draconic Frenzy, Flurry of Blows, Double Slice: its Strikes in turn, at another
        // enemy within reach if the first drops. Double Slice: both at the current
        // multiple attack penalty (then it counts as two), the second -2 unless agile.
        case "multiStrike": {
            const ability = c.multiStrikes[action.ability];
            state.log?.push(`  ${c.name} uses ${ability.name}`);
            if (ability.oncePerTurn) c.usedThisTurn?.add(ability.name);
            if (ability.flourish) c.usedThisTurn?.add("flourish");
            // (B153, Heads Will Roll!: once a minute — once a fight.)
            if (ability.oncePerFight) (c.multiUsed ??= new Set()).add(ability.name);
            if (ability.pool) c.spellPools[ability.pool] = Math.max(0, (c.spellPools[ability.pool] ?? 0) - 1);
            if (ability.recharge) (c.multiUntil ??= new Map()).set(ability.name, state.round + rollCount(state, ability.recharge));
            let target = state.byId.get(action.targetId);
            // (B108, Chase Prey: a Stride to the creature first; B109, Mauling Rush: to its Melee, then a Strike at each there.)
            if (ability.strides && target && isActive(target) && !sameMelee(c, target) && canMove(c)) {
                stride(state, c, { kind: "engage", targetId: target.id });
                if (!canAct(c)) break;
            }
            const attacks = c.attacksThisTurn;
            // (B155, Enraged Charge: these Strikes don't recharge its Breath Weapon through Draconic Momentum.)
            if (ability.noMomentum) c.suppressMomentum = true;
            // A Strike at every enemy in its Melee (Vine Lash, Thrash), or at that many of them (Dual Tusks, Swipe); a ranged
            // one at any enemies (Cannonade).
            if (ability.each) {
                const order = multiStrikeOrder(c, ability) ?? [];
                const ranged = order.length > 0 && c.strikes[order[0]] && !c.strikes[order[0]].melee;
                // (H1: a hydra's Strikes up to its heads now.)
                // (2026-11-05, Implement's Assault, Devastating Weaponry: each enemy within 30 feet, a melee weapon thrown at those out of reach.)
                const foes = (ability.within ? state.list.filter((other) => other.side !== c.side && isActive(other) && other.band !== "gone" && distanceBetween(c, other) <= ability.within) : ranged ? state.list.filter((other) => other.side !== c.side && isActive(other) && other.band !== "gone") : engagedEnemies(state, c)).filter((other) => !(ability.notGrabbed && other.grabbedBy === c.id)).slice(0, Math.min(ability.max ?? Infinity, c.hydra?.count ? c.hydra.heads : Infinity));
                for (const [step, foe] of foes.entries()) {
                    // (Three-Headed Strike, B74: a different Strike at each creature, in turn.)
                    const index = order[Math.min(step, order.length - 1)];
                    if (!canAct(c) || index === undefined) break;
                    // Each at the penalty it started with, when it doesn't rise until all are made.
                    if (ability.sameMap) c.attacksThisTurn = attacks;
                    // (Hungry Flurry, Double Shot: each at a -2 penalty, B62.)
                    const strike = withExtraDamage(c.strikes[index], ability.extraDamage);
                    // (2026-11-06, Multishot Stance: Double Shot's penalty −1, Triple Shot's −2, in the stance.)
                    const multishot = ability.penalty && /^(Double|Triple) Shot$/.test(ability.name) && hasOwnEffect(c, "Multishot Stance") ? (ability.name === "Double Shot" ? 1 : 2) : null;
                    const penalty = multishot ?? ability.penalty;
                    const result = isActive(foe) ? performStrike(state, c, foe, penalty ? { ...strike, bonus: strike.bonus - penalty } : strike) : null;
                    // (B152, Fan of Daggers: what each critical hit brings.)
                    if (ability.critical && result?.degree === CRITICAL_SUCCESS) bothHitRider(state, c, foe, ability.critical, { said: "Critical hit on" });
                    // (B213, Hundred-Handed Whirlwind: damage even on a failed attack, not a critical failure.)
                    if (ability.missDamage?.length && result?.degree === FAILURE && !result.image) bothHitRider(state, c, foe, { conditions: [], damage: ability.missDamage }, { said: "A failed attack still hurts" });
                    // (B220, Cleanse the Forest: the next only after a hit.)
                    if (ability.chain && (result?.degree ?? 0) < SUCCESS) break;
                }
                // ("These Strikes count as only one attack for its multiple attack penalty", B74.)
                if (ability.sameMap) c.attacksThisTurn = attacks + (ability.countsAs ?? foes.length);
                c.suppressMomentum = false;
                multiStrikeAfter(state, c, ability);
                break;
            }
            let grabbed = false;
            let firstHit = false;
            // (B104: what both hits bring, on the creature they both hit.)
            let made = 0;
            let hits = 0;
            let struck = null;
            const distinctStruck = [];
            // (B255: a random multi-Strike's dice pick its Strikes.)
            for (const [step, index] of ((ability.random ? rolledStrikes(state, c, ability) : multiStrikeOrder(c, ability)) ?? []).entries()) {
                if (!canAct(c)) break;
                // (B106, Pike and Strike: the second only after a first that hit.)
                if (ability.ifFirstHits && step > 0 && !firstHit) break;
                let strike = withExtraDamage(c.strikes[index], ability.extraDamage);
                if (ability.sameTarget ? !target || !isActive(target) : !target || !isActive(target) || (strike.melee && !sameMelee(c, target))) target = ability.sameTarget ? null : engagedEnemies(state, c)[0] ?? null;
                // (2026-11-06, Double Shot's "each against a separate target": a foe not yet struck — in reach for a melee Strike —, the most
                // hurt; none, and the rest isn't made.)
                if (ability.distinct && step > 0) {
                    const done = new Set(distinctStruck);
                    target = state.list.filter((other) => other.side !== c.side && isActive(other) && other.band !== "gone" && !other.thrallOf && !done.has(other.id) && (!strike.melee || sameMelee(c, other))).sort((a, b) => a.hp.value / a.hp.max - b.hp.value / b.hp.max)[0] ?? null;
                }
                if (!target) break;
                if (ability.distinct) distinctStruck.push(target.id);
                if (ability.sameMap) c.attacksThisTurn = attacks;
                // (B112, Claw Rake: each at its highest attack bonus.)
                if (ability.noMap) c.attacksThisTurn = 0;
                // Double Slice's second Strike: -2 unless agile (C4). A monster's that doesn't raise the penalty: none (B62).
                if (ability.secondPenalty && step > 0 && !strike.agile) strike = { ...strike, bonus: strike.bonus - 2 };
                if (ability.penalty) strike = { ...strike, bonus: strike.bonus - ability.penalty };
                // (B107, Eviscerate: each Strike's own penalty, "the next two with a -4 penalty …, and the last one with a -8 penalty".)
                if (ability.penalties?.[step]) strike = { ...strike, bonus: strike.bonus - ability.penalties[step] };
                // (B137, Tentacle Stab: "can't Grab with them" — the Strike without its Grab.)
                if (ability.noGrab) strike = { ...strike, attackEffects: (strike.attackEffects ?? []).filter((effect) => !/^(?:improved-)?grab$/.test(String(effect))) };
                // Twin Feint (B74): the target is off-guard against the second attack (or only after a first that hit).
                if (step === 1 && (ability.secondOffGuard === true || (ability.secondOffGuard === "hit" && firstHit))) (target.offGuardTo ??= []).push({ attacker: c.id, attacks: "all", uses: 1 });
                const result = performStrike(state, c, target, strike);
                if (ability.critical && result?.degree === CRITICAL_SUCCESS) bothHitRider(state, c, target, ability.critical, { said: "Critical hit on" });
                if (step === 0) firstHit = (result?.degree ?? 0) >= SUCCESS;
                made++;
                if ((result?.degree ?? 0) >= SUCCESS) {
                    hits++;
                    struck = struck === null || struck === target ? target : false;
                }
                // "If either Strike hits, the dragon can attempt to Grab the target … as a free action" (Coiling Frenzy): its Grab, once.
                if (ability.grab && !grabbed && result?.degree >= SUCCESS && isActive(target)) {
                    const grab = (c.spells ?? []).findIndex((spell) => ["grab", "improved-grab"].includes(spell.plan?.source?.slug) || spell.plan?.trigger?.attackEffect === "grab");
                    if (grab >= 0) {
                        castSpell(state, c, grab, [target.id]);
                        grabbed = true;
                    }
                }
            }
            if (ability.sameMap || ability.noMap) c.attacksThisTurn = attacks + (ability.countsAs ?? multiStrikeOrder(c, ability)?.length ?? 0);
            c.suppressMomentum = false;
            // (B212, a Battlezoo creature's bites: at least that many hits on one creature, not every Strike.)
            // (B213, Frightening Flurry: Frightened as many as the Strikes that hit it.)
            // (C34, Infernal Interference: what one hit brings, and what both do.)
            for (const entry of ability.hitRiders ?? []) if (struck && hits >= entry.atLeast) bothHitRider(state, c, struck, entry, { said: entry.atLeast > 1 ? undefined : `${ability.name} hits` });
            const rider = ability.bothHit?.perHit ? { ...ability.bothHit, conditions: ability.bothHit.conditions.map((entry) => ({ ...entry, value: hits })) } : ability.bothHit;
            if (ability.bothHit && struck && (ability.bothHit.atLeast ? hits >= ability.bothHit.atLeast : made >= 2 && hits === made)) bothHitRider(state, c, struck, rider, ability.bothHit.atLeast ? { said: `${hits} Strike${hits === 1 ? "" : "s"} hit` } : {});
            // (B152, Haunting Assault: "…, then Demoralizes that creature" — its basic action after the Strikes.)
            if (ability.then && made > 0 && target && isActive(target)) bothHitRider(state, c, target, { follow: ability.then }, { said: null });
            // (2026-11-05, Pack Movement, Tandem Strike: its companion or eidolon beside the same foe Strikes it too — companionStrike.)
            if (ability.companionStrike && target && isActive(target)) {
                const partner = state.list.find((other) => (other.companionOf === c.id || other.sharesHpWith === c.id) && isActive(other) && canAct(other));
                const beside = partner && (state.grid && partner.square && target.square ? gridReach(partner, target) : sameMelee(partner, target));
                const strike = beside ? (partner.strikes ?? []).find((each) => each.melee) : null;
                if (strike) {
                    state.log?.push(`  ${partner.name} Strikes with it (${ability.name})`);
                    performStrike(state, partner, target, strike);
                }
            }
            // (Dismounting Strike: off its mount after the Strike.)
            if (ability.dismount) dismount(state, c);
            multiStrikeAfter(state, c, ability);
            break;
        }
        // Rage and the like: a buff on itself for the rest of the fight.
        case "selfBuff": {
            const buff = c.selfBuffs[action.index];
            state.log?.push(`  ${c.name} uses ${buff.name}`);
            (c.activeBuffs ??= []).push(buff);
            c.buffsUsed = new Set([...(c.buffsUsed ?? []), buff.name]);
            if (buff.tempHp) c.hp.temp = Math.max(c.hp.temp ?? 0, buff.tempHp);
            if (buff.name === "Rage") rageTriggers(state, c);
            (c.buffRounds ??= new Map()).set(buff.name, state.round);
            break;
        }
        // A stance or another action that puts an effect on itself (Tiger Stance):
        // the effect, a Strike it gives, and a new stance ends the old one.
        case "selfEffect": {
            const entry = c.selfEffects[action.index];
            state.log?.push(`  ${c.name} uses ${entry.name}`);
            if (entry.pool) c.spellPools[entry.pool] = Math.max(0, (c.spellPools[entry.pool] ?? 0) - 1);
            if (entry.stance) {
                for (const other of c.selfEffects.filter((self) => self.stance && self !== entry)) for (const effect of (c.effects ?? []).filter((active) => active.key === `self:${other.name}`)) removeEffect(c, effect);
            }
            // (2026-11-10, one mutagen at a time: a new one ends the old.)
            if (entry.mutagen && (c.mutagensAtOnce ?? 1) <= 1) for (const other of c.selfEffects.filter((self) => self.mutagen && self !== entry)) for (const effect of (c.effects ?? []).filter((active) => active.key === `self:${other.name}`)) removeEffect(c, effect);
            const effect = applyEffect(state, c, entry.model, c, { applyCondition, key: `self:${entry.name}` });
            // (B308: shut in its shell for the rest of its turn; coming out costs an action at its next.)
            if (entry.shell) c.inShell = true;
            // (2026-11-06, a thrall spell's own thralls — thralls.js.)
            if (entry.thrallField) spawnThrallField(state, c, entry.thrallField);
            if (entry.amalgamate) amalgamate(state, c, { make: !!action.makeThrall });
            // (2026-11-05, Burning Cascade: entering Arcane Cascade, its extra damage on each enemy beside it, once a fight each;
            // Resounding Cascade: the stance's extra damage for the allies beside it as it enters.)
            if (entry.name === "Arcane Cascade" && c.arcaneCascade) {
                for (const other of state.list.filter((o) => isActive(o) && o !== c && sameMelee(c, o))) {
                    if (other.side !== c.side && c.burningCascade && !(c.burnedByCascade ??= new Set()).has(other.id)) {
                        c.burnedByCascade.add(other.id);
                        const dealt = applyDamage(state, other, [{ type: "force", amount: c.arcaneCascade, persistent: false, precision: false }], { source: c });
                        state.log?.push(`  Burning Cascade: ${other.name} takes ${dealt}`);
                    }
                    if (other.side === c.side && c.resoundingCascade) {
                        applyEffect(state, other, { ...entry.model, name: "Resounding Cascade" }, c, { applyCondition, key: `resounding:${c.id}` });
                        state.log?.push(`  Resounding Cascade: on ${other.name}`);
                    }
                }
            }
            if (entry.model?.shieldUp && c.shield && !c.shield.broken) c.shield.raised = true;
            if (entry.strikes?.length) c.strikes = [...(c.strikes ?? []).filter((strike) => strike.fromEffect !== effect.key), ...entry.strikes.map((strike) => ({ ...strike, fromEffect: effect.key }))];
            break;
        }
        // Exploit Vulnerability, Devise a Stratagem, Taunt, Overdrive.
        case "exploit": {
            const target = state.byId.get(action.targetId);
            c.usedThisTurn?.add("exploit");
            if (target && isActive(target)) exploitVulnerability(state, c, target);
            break;
        }
        case "stratagem":
            c.stratagem = { targetId: action.targetId, natural: state.rng.d20(), round: state.round, used: false };
            // (2026-11-07, Just as Planned: once a fight (an hour), the d20 rolled twice, the higher kept — taken on its first stratagem below 11.)
            if (c.justAsPlanned && !c.justPlannedUsed && c.stratagem.natural < 11) {
                c.justPlannedUsed = true;
                c.stratagem.natural = Math.max(c.stratagem.natural, state.rng.d20());
                state.log?.push(`  ${c.name} uses Just as Planned (${c.stratagem.natural})`);
            }
            state.log?.push(`  ${c.name} uses ${c.stratagemFeature.name} on ${state.byId.get(action.targetId)?.name} (rolls ${c.stratagem.natural})`);
            break;
        case "taunt": {
            const target = state.byId.get(action.targetId);
            if (!target || !isActive(target)) break;
            for (const other of state.list) if (other.tauntedBy === c.id) other.tauntedBy = null;
            // (2026-11-05, Group Taunt: up to three foes within 30 feet, the chosen one first.)
            const others = (c.taunt?.max ?? 1) > 1 ? state.list.filter((other) => other !== target && other.side !== c.side && isActive(other) && other.band !== "gone" && distanceBetween(c, other) <= 30).slice(0, c.taunt.max - 1) : [];
            for (const foe of [target, ...others]) {
                foe.tauntedBy = c.id;
                (foe.timers ??= []).push({ taunt: c.id, round: state.round + 1, turnOf: c.id, at: "start" });
                state.log?.push(`  ${c.name} taunts ${foe.name}`);
            }
            // (Shielding Taunt: its shield raised with it.)
            if (c.taunt?.raise && c.shield && !c.shield.broken && !c.shield.raised) raiseShield(state, c);
            break;
        }
        case "overdrive":
            c.usedThisTurn?.add("overdrive");
            overdrive(state, c);
            break;
        // (B167, Tactical Direction: its allies of that trait near it gain Attack of Opportunity until the end of their next turn.)
        case "grantAoo": {
            state.log?.push(`  ${c.name} uses ${c.grantAoo.name}`);
            for (const ally of grantAooAllies(state, c)) {
                ally.reactions = { ...(ally.reactions ?? {}), aoo: true };
                ally.grantedAoo = { by: c.id, round: state.round, ...(c.grantAoo.untilSource ? { untilSource: true } : {}), ...(c.grantAoo.usedOnce ? { usedOnce: true } : {}) };
                state.log?.push(`  ${ally.name} gains Attack of Opportunity`);
            }
            break;
        }
        // Hunt Prey: the creature its hunter's edge works against.
        case "huntPrey": {
            const target = state.byId.get(action.targetId);
            if (target && isActive(target)) {
                c.prey = target.id;
                // (2026-11-07, Double Prey and Triple Threat: one or two more creatures its prey too — the next taken, for no action, once the
                // first is down; planner.js.)
                if (c.extraPrey) {
                    c.preyQueue = state.list.filter((foe) => foe.side !== c.side && foe.id !== target.id && isActive(foe)).slice(0, c.extraPrey).map((foe) => foe.id);
                    if (c.preyQueue.length) state.log?.push(`  ${c.name} also hunts ${c.preyQueue.map((id) => state.byId.get(id).name).join(" and ")}`);
                }
                // (C31: Smite by its name.)
                state.log?.push(c.huntPrey?.name ? `  ${c.name} uses ${c.huntPrey.name} on ${target.name}` : `  ${c.name} hunts ${target.name} as its prey`);
            }
            break;
        }
        // Pounce: Stride, then Strike.
        case "charge": {
            const target = state.byId.get(action.targetId);
            state.log?.push(`  ${c.name} uses ${c.charges[action.ability].name}`);
            if (c.charges[action.ability].oncePerTurn) c.usedThisTurn?.add(c.charges[action.ability].name);
            if (c.charges[action.ability].flourish) c.usedThisTurn?.add("flourish");
            if (c.charges[action.ability].oncePerFight) (c.chargesUsed ??= new Set()).add(c.charges[action.ability].name);
            // (B98: "can't use Leap Attack for 1 round"; off-guard only to a creature that hasn't seen it before.)
            const used = chargeOn(c, c.charges[action.ability], action.targetId);
            if (used.recharge) (c.chargeUntil ??= new Map()).set(used.name, state.round + rollCount(state, used.recharge));
            if (used.offGuard !== c.charges[action.ability].offGuard) {
                c.chargeSeen ??= new Map();
                if (!c.chargeSeen.has(used.name)) c.chargeSeen.set(used.name, new Set());
                c.chargeSeen.get(used.name).add(action.targetId);
            }
            // (B90: a charge whose move triggers no reactions.)
            stride(state, c, { kind: "engage", targetId: action.targetId, ...(used.safe ? { safe: true } : {}) });
            if (canAct(c) && target && isActive(target) && sameMelee(c, target)) performStrike(state, c, target, chargeStrike(c.strikes[action.strikeIndex], used));
            break;
        }
        default:
            break;
    }
}

// The escalation rules as the turn loop checks them after each action and as a round begins, for tests.
export function escalate(state) {
    checkEscalations(state, ESCALATION_EFFECTS);
}

// The end of a creature's turn as the turn loop runs it, for tests.
export function turnEnd(state, c) {
    endTurn(state, c);
}

// Whether the fight is over (state.outcome says how), checked as after each action, for tests.
export function fightOver(state) {
    return checkEnd(state);
}

// One action as the turn loop takes it, for tests that set up exact situations.
export function performAction(state, c, action) {
    act(state, c, action);
    afterAction(state);
}

// A cast's own actions (Quickened Casting, B72: one fewer).
function castActions(c, action) {
    return Math.max(1, (action.actions ?? describeSpell(c.spells[action.spellIndex].plan).actions ?? 2) - (action.quickened || action.fastChannel ? 1 : 0));
}

function actionCost(c, action) {
    if (action.type === "strike") return 1 + (action.reload ?? 0);
    if (action.type === "reload") return action.actions;
    if (action.type === "slingersReload" || action.type === "rechargeSpellstrike") return 1;
    if (action.type === "spellstrike") return action.sweep ? 3 : 2;
    if (action.type === "strikeHard") return 2;
    if (action.type === "pincerAttack" || action.type === "bannersInspiration" || action.type === "shiftImmanence" || action.type === "transcend") return 1;
    if (action.type === "disableHazard") return 2;
    if (action.type === "drawItem") return action.actions ?? 1;
    if (action.type === "multiStrike" || action.type === "skillSweep" || action.type === "charge" || action.type === "strikeActivity" || action.type === "selfBuff" || action.type === "selfEffect" || action.type === "safeMove" || action.type === "mythicRemove" || action.type === "mythicRecharge" || action.type === "poisonWeapon" || action.type === "grantAoo" || action.type === "allyAdvance" || action.type === "summon") return action.actions ?? 1;
    // (Quickened Casting, B72: one action fewer.)
    // (S22: Trick Magic Item first, an action more; a stowed item taken out, its retrieve actions.)
    if (action.type === "cast") return castActions(c, action) + (action.trick ? 1 : 0) + (action.makeThrall ? 1 : 0) + (action.healShape ? 1 : 0) + (action.draw ? c.spells[action.spellIndex].draw?.actions ?? 1 : 0);
    return action.type === "task" ? 2 : 1;
}

// The escorted creature (O2) spends its actions getting to the exit: out of a
// Melee (a Step if it can), then Strides. It never attacks.
function escortTurn(state, c) {
    let guard = 0;
    while (c.actionsLeft > 0 && canAct(c) && state.objective.status === "open" && guard++ < 8) {
        if (c.cond.prone) stand(state, c);
        else if (!canMove(c)) break;
        else if (c.meleeId !== null && step(state, c)) {
            // stepped out
        } else stride(state, c, { kind: "toExit" });
        c.actionsLeft--;
        processMorale(state);
        if (checkEnd(state)) return;
    }
}

// A fleeing creature spends its actions getting away.
function fleeTurn(state, c) {
    // (Incorporeal: into the floor, its way out — staying in from one turn to the next is leaving the fight.)
    if (isIncorporeal(c) && !c.insideObject && c.actionsLeft > 0 && canAct(c) && canMove(c)) {
        stride(state, c, { kind: "sink" });
        return;
    }
    while (c.actionsLeft > 0 && canAct(c) && c.status === ACTIVE && canMove(c)) {
        if (c.band === "engaged") {
            if (!step(state, c)) stride(state, c, { kind: "toNear" });
        } else if (c.band === "near") {
            stride(state, c, { kind: "toFar" });
        } else {
            break;
        }
        c.actionsLeft--;
        processMorale(state);
        if (checkEnd(state)) return;
    }
}

export function takeTurn(state, c) {
    // (A turn it Delayed through the whole round: lost.)
    if (c.delaying) c.delaying = null;
    // Conditions this creature's spells timed end at the start of its turn, whatever its state.
    expireTimers(state, c);
    // (Dominate: whoever's no longer controlled is back on its own side.)
    controlTurnStart(state);
    if (c.status === DOWN && c.kind !== "pc" && regenerating(c, state)) regenerateUp(state, c);
    // (2026-11-24, an automatic stand on its own — classes.js autonomousStand: Undying Program reforms it at its turn's start; its user out
    // of the fight unmanifests it; a starved program leaves it dormant, two dormant turns unmanifest it.)
    if (c.program) {
        const user = c.autonomousOf ? state.byId.get(c.autonomousOf) : null;
        const gone = (why) => {
            c.unmanifested = true;
            c.reforming = false;
            c.status = DEAD;
            state.log?.push(`${c.name} unmanifests (${why})`);
        };
        if (user && (user.status === DOWN || user.status === DEAD)) gone("its user is knocked out");
        if (c.status === DOWN && c.reforming) {
            c.status = ACTIVE;
            c.reforming = false;
            c.hp.value = Math.max(1, Math.round(c.hp.max * (c.reformHp ?? 1)));
            c.persistent = [];
            for (const slug of ["dying", "wounded", "unconscious", "prone", "offGuard", "frightened", "sickened", "clumsy", "enfeebled", "stupefied", "drained", "blinded", "dazzled", "deafened", "immobilized", "fleeing"]) if (c.cond[slug]) c.cond[slug] = typeof c.cond[slug] === "number" ? 0 : false;
            state.log?.push(`${c.name} reforms (Undying Program, ${c.hp.value} HP)`);
        }
        if (c.status === ACTIVE && state.round >= (c.program.starvedFrom ?? Infinity)) {
            c.program.dormant++;
            state.log?.push(`${c.name} is dormant (nothing matches its program)`);
            if (c.program.dormant >= 2) gone("its program starved two turns");
            endTurn(state, c);
            return;
        }
        c.program.dormant = 0;
    }
    if (c.status === DOWN) {
        state.log?.push(`${c.name} (down)`);
        lastingTurnStart(state, c, { canSustain: false });
        if (c.kind === "pc" && c.cond.dying > 0) recoveryCheck(state, c);
        endTurn(state, c);
        return;
    }
    // (B314: a paralyzed or sleeping creature's turn still ends — its persistent damage, a new save against the condition.)
    if (!canAct(c)) {
        lastingTurnStart(state, c, { canSustain: false });
        if (c.status === ACTIVE && c.acts !== false) {
            state.log?.push(`${c.name} (${c.cond.paralyzed ? "paralyzed" : c.cond.asleep ? "asleep" : "unconscious"})`);
            endTurn(state, c);
        }
        return;
    }
    startTurn(state, c);
    state.log?.push(`${c.name} (${c.hp.value}/${c.hp.max} HP, ${c.insideObject ? "inside the floor" : c.band})`);
    if (insideTurnStart(state, c)) {
        if (!checkEnd(state)) endTurn(state, c);
        return;
    }
    // (2026-11-07, Escape Timeline: once a fight (a day), as its turn begins below a third of its Hit Points — out of time until its next
    // turn, harmed by nothing (as Indestructibility), its turn ending at once.)
    if (c.escapeTimeline && !c.escapedTimeline && c.status === ACTIVE && c.hp.value < c.hp.max / 2 && state.list.some((foe) => foe.side !== c.side && isActive(foe) && sameMelee(foe, c))) {
        c.escapedTimeline = true;
        c.defences = [...(c.defences ?? []), { by: c.id, spell: "Escape Timeline", kind: "indestructible", untilRound: state.round + 1, sustained: false, ownTurn: true }];
        state.log?.push(`  ${c.name} uses Escape Timeline`);
        if (!checkEnd(state)) endTurn(state, c);
        return;
    }
    // (2026-11-07, Lingering Bomb's flame: its turn begun in it — taken as while it's still engaged — that much damage.)
    if (c.lingeringFlame && c.status === ACTIVE) {
        if (c.lingeringFlame.untilRound < state.round || !engagedEnemies(state, c).length) c.lingeringFlame = null;
        else {
            const dealt = applyDamage(state, c, [{ type: c.lingeringFlame.type, amount: c.lingeringFlame.amount }], { source: state.byId.get(c.lingeringFlame.by) ?? null });
            state.log?.push(`  ${c.name} takes ${dealt} from the lingering flame`);
        }
    }
    // (A body that burns at a touch — Fiery Body —: a creature in a grapple with it, held by it or holding it, once as its turn starts.)
    contactRetaliation(state, c);
    // (2026-11-05, triggers.js: a feat's free action or reaction as its turn begins — Blazing Aura, High-Speed Regeneration.)
    if (c.featTriggers) featTriggers(state, c, "turn-start");
    // (2026-10-22, family 4: in Containment's field — its turn at the field —; Overwhelming Presence's tribute.)
    if (heldTurnStart(state, c)) {
        if (!checkEnd(state)) endTurn(state, c);
        return;
    }
    if (!canAct(c) || c.status !== ACTIVE) {
        if (!checkEnd(state)) endTurn(state, c);
        return;
    }
    // Petrifying Glance: an enemy's reaction to this turn starting near it (B47). Mind-Numbing Grasp: its holder's passive (B49).
    state.acting = c.id;
    turnStartReactions(state, c);
    for (const other of state.list) if (other.sympathyFrom?.by === c.id) other.sympathyFrom = null;
    // (B245, Whirling Hands: a Strike at a creature starting its turn in its Melee.)
    turnStartAnswers(state, c);
    grabTurnAnswers(state, c, "start");
    // (B256: the zones it starts its turn in.)
    zoneTurn(state, c, "start");
    // (A hex it Sustained: its familiar's patron ability.)
    if (c.sustainedNow?.length) hexSustains(state, c);
    // Shrieking Frenzy: its own free action as its turn begins (B53).
    ownTurnStart(state, c);
    // (2026-11-06, Rapid Recharge: a free action once a day — a fight — to recharge its Spellstrike, as its turn begins.)
    if (c.spellstrike && !c.spellstrikeCharged && c.rapidRecharge > 0 && isActive(c) && canAct(c)) {
        c.rapidRecharge -= 1;
        c.spellstrikeCharged = true;
        state.log?.push(`  ${c.name} uses Rapid Recharge`);
    }
    // (T4: a flesh golem's Berserk; an attached creature's Strike damage, the pickled punk's.)
    berserkTurnStart(state, c);
    // (L3–L5: the ground's difficult terrain; Hidden Movement; a coven's readiness and the actions it lent.)
    terrainTurn(state, c, "start");
    // (2026-10-25: GM Core's weather and ground as its turn starts — weather.js.)
    weatherTurnStart(state, c, { applyDamage, applyCondition });
    // (A spell's bright light on a light-blind creature — light.js.)
    if (state.lit) lightTurnStart(state, c, { applyCondition });
    hiddenAtTurnStart(state, c);
    covenTurnStart(state, c);
    if (c.attach?.strike) attachedTurnStart(state, c, { applyDamage, rollStrikeDamage, strikeNamed });
    if (!canAct(c)) {
        endTurn(state, c);
        return;
    }
    if (state.round === 1 && state.surprisedSide === c.side && c.side === "foes" && !state.surpriseRaised) {
        state.surpriseRaised = true;
        state.pendingEvents.push({ type: "surprised" });
        processMorale(state);
    }
    fleeingAtTurnStart(state, c);
    if (c.side === "foes" && !c.cantAffect && state.options.morale) {
        const offense = bestOffense(state, c);
        checkCantAffect(state, c, offense.hit, offense.damage);
        processMorale(state);
    }
    if (c.swallowedBy) {
        swallowedTurn(state, c);
        if (state.outcome) return;
    }
    // (2026-10-20: out by an Escape with actions left — it plays the rest of its turn.)
    if (c.swallowedBy) {
        // (Still inside: its turn was its tries to get out.)
    } else if (c.cond.confused) {
        confusedTurn(state, c);
        if (state.outcome) return;
    } else if (c.cond.fleeing) {
        fleeTurn(state, c);
    } else if (c.goneBerserk) {
        berserkTurn(state, c);
        if (state.outcome) return;
    } else if (state.objective?.kind === "escort" && state.objective.escortId === c.id && state.objective.status === "open") {
        escortTurn(state, c);
    } else {
        // (Delay: a PC that would only walk up to be struck first waits for the foe to come to it.)
        const waiting = state.options.delay ? delayFor(state, c) : null;
        if (waiting) {
            c.delaying = waiting;
            state.log?.push(`  ${c.name} Delays, for ${state.byId.get(waiting.foeId)?.name ?? "a foe"} to come to it`);
            return;
        }
        if (!playActions(state, c)) return;
    }
    if (state.outcome) return;
    endTurn(state, c);
}

// (2026-11-10, Cole: "get them working" — an oracle's curse: each cursebound ability it uses makes it cursebound 1 more, to its limit (2; 3
// with Major Curse at 11th, 4 with Extreme Curse at 17th), the curse's effects by that value for the fight (no Refocus in one). The
// tempest mystery's Curse of Inclement Headwinds: weakness 2 to electricity (5 + its level from cursebound 3), −2 circumstance to its
// ranged attack rolls from 2, −10-foot status penalty to its Speeds at 4.)
function oracleCurse(state, c) {
    c.cursebound = Math.min(c.curse.max, (c.cursebound ?? 0) + 1);
    const value = c.cursebound;
    for (const effect of (c.effects ?? []).filter((entry) => entry.key === "oracle:cursebound")) removeEffect(c, effect);
    const model = {
        name: `Cursebound ${value}`, rounds: Infinity, modifiers: value >= 4 ? [{ on: "speed", type: "status", value: -10 }] : [],
        conditional: value >= 2 ? [{ on: "attack", type: "circumstance", value: -2, predicate: ["item:ranged"] }] : [],
        tempHp: 0, fastHealing: 0, resistances: [], weaknesses: [{ type: "electricity", value: value >= 3 ? 5 + (c.level ?? 1) : 2, exceptions: [] }], immunities: [], conditions: [], unsupported: [], situational: 0
    };
    applyEffect(state, c, model, c, { applyCondition, key: "oracle:cursebound" });
    state.log?.push(`  ${c.name} is cursebound ${value}`);
}

// (2026-11-10) A summoner's Boost Eidolon on its eidolon's Strikes, or not (a turn it spent both its actions on one activity).
function eidolonBoost(state, c, on) {
    const eidolon = state.list.find((other) => other.sharesHpWith === c.id);
    if (!eidolon) return;
    for (const strike of eidolon.strikes ?? []) {
        strike.boostPart ??= (strike.damage ?? []).find((part) => part.source === "Boost Eidolon") ?? null;
        if (!strike.boostPart) continue;
        const has = strike.damage.includes(strike.boostPart);
        if (on && !has) strike.damage = [...strike.damage, strike.boostPart];
        if (!on && has) strike.damage = strike.damage.filter((part) => part !== strike.boostPart);
    }
}

// Its turn's actions, as the planner picks them; false when the fight ended in them.
function playActions(state, c) {
    let guard = 0;
    // (2026-11-07, Kip Up: "You stand up. This movement doesn't trigger reactions." — a free action, as its turn's actions start.)
    // (Call to Battle, Hop Up: only once it has been knocked out — kipUpRevived.)
    if (c.kipUp && c.cond.prone && canAct(c) && (!c.kipUpRevived || c.everDown)) {
        c.cond.prone = false;
        state.log?.push(`  ${c.name} uses ${c.kipUp}: Stands (free, no reactions)`);
    }
    while (c.actionsLeft > 0 && canAct(c) && !c.cond.fleeing && guard++ < 8) {
        const action = chooseAction(state, c);
        if (!action) break;
        const cost = actionCost(c, action);
        c.actionsLeft -= cost;
        // (2026-11-10, Act Together: one action of the summoner's own, or a 2-action activity — its eidolon's Boost lost till its next turn.)
        if (c.actTogether && !c.actTogetherDone) {
            c.actTogetherDone = true;
            if (cost <= 1) c.actionsLeft = 0;
            else eidolonBoost(state, c, false);
        }
        act(state, c, action);
        afterAction(state);
        c.actionCount = (c.actionCount ?? 0) + 1;
        processMorale(state);
        if (checkEnd(state)) return false;
    }
    if (c.cond.fleeing && canAct(c)) fleeTurn(state, c);
    return true;
}

// --- Delay (2026-10-21, the user: "Add the option to delay in case moving closer would allow the enemy to strike you first. Let players
// delay so the enemy moves closer then the player can stride and strike in the same turn") ---------------------------------------------
// PF2e's Delay: as its turn begins, a creature waits, out of the initiative order, and comes back at the end of another creature's turn —
// that place in the order its own from then on. A turn Delayed through a whole round is lost.

// Strides from one creature to reach another: the grid's paths, or the bands'.
const stridesTo = (state, from, to) => (state.grid && from.square && to.square ? gridStrides(state, from, to) : stridesToEngage(from, to));

// Whether a PC Delays as its turn begins: { foeId, round } or null. It does when its best start is a Stride toward a foe it can't reach
// with one (so it would strike once at most, then take the foe's full round first), and a foe with melee Strikes that acts after it
// this round could come to it within two Strides — not with a map objective's errands, nor in a Melee already.
function delayFor(state, c) {
    if (c.kind !== "pc" || c.side !== "party" || c.acts === false || isMapObjective(state.objective) || state.objective?.kind === "escort") return null;
    if (engagedEnemies(state, c).length) return null;
    const foes = state.list.filter((foe) => foe.side !== c.side && isActive(foe));
    if (!foes.length || foes.some((foe) => stridesTo(state, c, foe) < 2)) return null;
    const mine = state.order.indexOf(c.id);
    const coming = foes.filter((foe) => canAct(foe) && canMove(foe) && !foe.cond.fleeing && foe.acts !== false && state.order.indexOf(foe.id) > mine
        && (foe.strikes ?? []).some((strike) => strike.melee && strikeUsable(foe, strike)) && stridesTo(state, foe, c) <= 2);
    if (!coming.length) return null;
    // (Only when its best start is to walk up: not a ranged Strike, a spell, a buff it would rather do now.)
    const first = chooseAction(state, c);
    if (first?.type !== "stride" || !["engage", "approach"].includes(first.move?.kind)) return null;
    const target = state.byId.get(first.move.targetId);
    return { foeId: (coming.includes(target) ? target : coming[0]).id, round: state.round };
}

// Whether a Delaying creature comes back now, at the end of `ended`'s turn: a foe in its reach or a Stride off, the foe it waited for has
// had its turn, or the round is ending.
function returnsNow(state, d, ended, last) {
    if (last || ended?.id === d.delaying.foeId || engagedEnemies(state, d).length) return true;
    return state.list.some((foe) => foe.side !== d.side && isActive(foe) && stridesTo(state, d, foe) <= 1);
}

// After the turn at `index` ends: each Delaying creature that comes back takes its turn now, placed after it in the order. The index of
// the last turn played.
function delayedReturns(state, index) {
    const ended = state.byId.get(state.order[index]);
    const last = index === state.order.length - 1;
    for (const id of [...state.order]) {
        const d = state.byId.get(id);
        if (!d?.delaying || d === ended) continue;
        // (Down, or unable to act, while it waited: its turn is lost.)
        if (!isActive(d) || !canAct(d)) {
            d.delaying = null;
            continue;
        }
        if (!returnsNow(state, d, ended, last)) continue;
        const from = state.order.indexOf(d.id);
        state.order.splice(from, 1);
        if (from < index) index--;
        state.order.splice(index + 1, 0, d.id);
        index++;
        state.initiative?.set(d.id, (state.initiative.get(ended.id) ?? 0) - 0.01);
        d.delaying = null;
        state.acting = d.id;
        state.log?.push(`${d.name} returns from Delay (${d.hp.value}/${d.hp.max} HP, ${d.band})`);
        if (playActions(state, d) && !state.outcome) endTurn(state, d);
        expireTimers(state, d, "end");
        if (state.outcome || checkEnd(state)) return index;
        return delayedReturns(state, index);
    }
    return index;
}

// What waits for the action to end (B70): Fast Swallow on a creature just grabbed (its reaction, its own Swallow Whole).
function afterAction(state) {
    // (T4: an attached creature goes where its creature went.)
    followAttached(state);
    for (const entry of (state.afterAction ?? []).splice(0)) {
        const c = state.byId.get(entry.sourceId);
        const target = state.byId.get(entry.targetId);
        // (B123, Deadly Cleave: another Strike at a different creature in its Melee, at the penalty the downing Strike had; it counts.)
        if (entry.kind === "cleave") {
            const rule = c?.reactionStrikes?.find((each) => each.triggers.includes("downs"));
            const foe = c && isActive(c) && canReact(c, rule?.name) && canAct(c) ? engagedEnemies(state, c).find((other) => other !== target && isActive(other)) : null;
            // (2026-11-05: a PC's Cleave names no Strike — "a melee Strike": the one that downed it, else its best melee one. Before, it
            // found none and never struck; Cleave rated 0.00.)
            const melee = () => {
                const same = (c.strikes ?? []).findIndex((each) => each.melee && String(c.lastStrike?.strike ?? "").startsWith(each.name));
                if (same >= 0) return same;
                const best = (c.strikes ?? []).map((each, at) => ({ each, at })).filter(({ each }) => each.melee && strikeUsable(c, each)).sort((x, y) => (Number(y.each.bonus) || 0) - (Number(x.each.bonus) || 0))[0];
                return best ? best.at : -1;
            };
            const index = foe ? (rule.strike ? strikeNamed(c, rule.strike) : melee()) : -1;
            if (!foe || index < 0) continue;
            spendReaction(c, rule.name);
            state.stats.reactions++;
            state.log?.push(`  ${c.name} uses ${rule.name}`);
            const attacks = c.attacksThisTurn;
            c.attacksThisTurn = entry.attacks;
            performStrike(state, c, foe, c.strikes[index]);
            // (2026-11-05, Great Cleave: while each Strike drops its creature, another at the next one beside it.)
            let last = foe;
            for (let more = 0; c.greatCleave && more < 10 && !isActive(last) && isActive(c) && canAct(c); more++) {
                const next = engagedEnemies(state, c).find((other) => isActive(other));
                if (!next) break;
                state.log?.push(`  ${c.name} cleaves on (Great Cleave)`);
                c.attacksThisTurn = entry.attacks;
                performStrike(state, c, next, c.strikes[index]);
                last = next;
            }
            c.attacksThisTurn = attacks + 1;
            continue;
        }
        // (B197, Deadly Mandibles: its named Strike at the creature it grabbed, as its reaction; it counts toward its multiple attack penalty.)
        if (entry.kind === "grab-strike") {
            const rule = c?.reactionStrikes?.find((each) => each.triggers.includes("grabs"));
            const index = rule && isActive(c) && isActive(target) && canReact(c, rule.name) && canAct(c) && target.grabbedBy === c.id ? strikeNamed(c, rule.strike) : -1;
            if (index < 0) continue;
            spendReaction(c, rule.name);
            state.stats.reactions++;
            state.log?.push(`  ${c.name} uses ${rule.name}`);
            performStrike(state, c, target, c.strikes[index]);
            continue;
        }
        if (entry.kind === "grabbed-strike") {
            const rule = c?.reactionStrikes?.find((each) => each.triggers.includes("grabbed"));
            if (!rule || !isActive(c) || !isActive(target) || !canReact(c, rule.name) || c.grabbedBy !== target.id) continue;
            const named = strikeNamed(c, rule.strike);
            const index = named >= 0 ? named : (c.strikes ?? []).findIndex((each) => each.melee);
            if (index < 0) continue;
            spendReaction(c, rule.name);
            state.stats.reactions++;
            state.log?.push(`  ${c.name} uses ${rule.name}`);
            const attacks = c.attacksThisTurn;
            const result = performStrike(state, c, target, c.strikes[index], { reaction: true });
            if (rule.noMap) c.attacksThisTurn = attacks;
            if (rule.critFree && result?.degree === 3 && c.grabbedBy === target.id) {
                c.cond.grabbed = false;
                c.grabbedBy = null;
                state.log?.push(`  ${c.name} is no longer grabbed`);
            }
            continue;
        }
        if (entry.kind !== "fast-swallow" || !c || !target || !isActive(c) || !isActive(target) || !canReact(c, c.fastSwallow.name) || target.grabbedBy !== c.id || target.swallowedBy) continue;
        const index = (c.spells ?? []).findIndex((spell) => describeSpell(spell.plan).swallow);
        if (index < 0) continue;
        spendReaction(c, c.fastSwallow.name);
        state.log?.push(`  ${c.name} uses ${c.fastSwallow.name}`);
        castSpell(state, c, index, [target.id]);
    }
}

// (B199, Uncanny Pounce: as it rolls initiative, a Stride and its Strike — free — at a foe in its Melee, or one nearby it can reach.)
function initiativeStrikes(state) {
    for (const c of state.list) {
        const index = (c.strikeActivities ?? []).findIndex((activity) => activity.initiative);
        if (index < 0 || !isActive(c) || !canAct(c)) continue;
        const activity = c.strikeActivities[index];
        const strikeIndex = strikeNamed(c, activity.strike);
        const foes = state.list.filter((other) => other.side !== c.side && isActive(other) && other.band !== "gone");
        const target = engagedEnemies(state, c).find((other) => isActive(other)) ?? foes.find((other) => other.band !== "far" || c.band === "far") ?? null;
        if (strikeIndex < 0 || !target) continue;
        act(state, c, { type: "strikeActivity", index, targetId: target.id, strikeIndex });
    }
}

// Whether the party retreats now (exported for tests).
export function shouldRetreat(state) {
    if (!state.options.retreat) return false;
    const down = pcs(state).filter((c) => c.status === DOWN || c.status === DEAD).length;
    if (down < (state.options.retreatDowns ?? 2)) return false;
    // "Failed or can't be completed": an open objective is out of reach once the foes are ahead.
    if (state.objective?.status === "failed") return true;
    return partyAdvantage(state, { potential: state.options.retreatBy === "potential" }) < (state.options.retreatRatio ?? 1);
}

// The fight going badly for a creature's side (S22, when it overcharges a wand): one of its side down or out (fled, surrendered), or
// its side behind on strength (damage potential, as the morale gate weighs it).
export function desperate(state, c) {
    const out = [DOWN, DEAD, FLED, SURRENDERED];
    if (state.list.some((other) => other.side === c.side && other.kind !== "object" && out.includes(other.status))) return true;
    const ratio = partyAdvantage(state, { potential: true });
    return c.side === "party" ? ratio < 1 : ratio > 1;
}

// A fight's state as it starts, its threats computed, for advice that asks the planner what an option is worth (alchemy.js): no initiative,
// no turns.
export function adviceState(snapshot, options = {}, seed = 1) {
    const merged = { ...DEFAULT_OPTIONS, ...options };
    merged.moraleRules = options.moraleRules ?? mergeMoraleRules(snapshot.moraleRules);
    const state = createState(snapshot, merged, seed, false);
    state.round = 1;
    computeThreats(state);
    return state;
}

export function simulate(snapshot, options = {}, seed = 1, { log = false } = {}) {
    const merged = { ...DEFAULT_OPTIONS, ...options };
    if (options.moraleRules) merged.moraleRules = options.moraleRules;
    else merged.moraleRules = mergeMoraleRules(snapshot.moraleRules);
    const state = createState(snapshot, merged, seed, log);
    // (2026-11-27, rating scenarios for the NCFILL2 fills: SCEN_COVER=1 — the foes have standard cover; SCEN_HIDDEN=1 — one foe is
    // invisible, undetected to a viewer without a sense for it (fight-wide).)
    if (globalThis.process?.env?.SCEN_COVER === "1") { state.setup = { ...state.setup, cover: { ...(state.setup?.cover ?? {}), foes: 2 } }; for (const c of state.list) if (c.side !== "party") c.scenCover = 2; }
    if (["1", "2"].includes(globalThis.process?.env?.SCEN_HIDDEN)) {
        const foe = state.list.find((c) => c.side !== "party" && c.kind !== "object" && !c.reserve);
        if (foe) { foe.cond.hidden = true; foe.permanent = [...(foe.permanent ?? []), { slug: "invisible" }]; state.scenHidden = true; }
    }
    const resuming = Array.isArray(snapshot.order) && snapshot.order.length > 0 && snapshot.round > 0;
    if (resuming) {
        state.order = snapshot.order.filter((id) => state.byId.has(id));
        state.initiative = new Map(state.order.map((id, index) => [id, state.order.length - index]));
        for (const c of state.list) if (!state.order.includes(c.id) && c.status !== PENDING) insertArrival(state, c);
    } else {
        rollInitiative(state, snapshot);
        state.round = 1;
    }
    // (Reaction spells played as damage comes — Eat Fire, Shadow Siphon.)
    for (const c of state.list) spellReactions(c);
    // (B307: a choice PF2e holds as a toggle — its best way for this fight, set as it starts.)
    if (!resuming) chooseToggles(state, { applyEffect, applyCondition });
    // (B315: constant spells — Haste, Fly, Fire Shield — on as the fight starts.)
    if (!resuming) applyConstantSpells(state);
    // Frightful Presence and other auras: each enemy in range saves when the fight starts.
    if (!resuming) applyAuras(state);
    if (!resuming) initiativeDeeds(state);
    // (C32: a Dread Blindfold's gaze and Battle Cry's Demoralize as the fight begins.)
    if (!resuming) for (const c of state.list) if (c.dreadGaze || c.battleCry) championOpening(state, c, { applyCondition, castPlan });
    // Chilling Cry, Predestined Defeat: a monster's reaction to rolling initiative (B47).
    if (!resuming) initiativeReactions(state);
    if (!resuming) initiativeStrikes(state);
    let turnIndex = resuming ? Math.max(0, snapshot.turn ?? 0) : 0;
    if (!checkEnd(state)) {
        while (!state.outcome) {
            if (turnIndex === 0) {
                state.log?.push(`— Round ${state.round} —`);
                // Rules for this round fire as it begins, before arrivals.
                checkEscalations(state, ESCALATION_EFFECTS);
                arrivals(state);
            }
            computeThreats(state);
            for (; turnIndex < state.order.length && !state.outcome; turnIndex++) {
                const c = state.byId.get(state.order[turnIndex]);
                takeTurn(state, c);
                // (2026-11-03: the round its last turn ended — "until the end of your next turn" set off its turn.)
                c.lastTurnRound = state.round;
                // "Until the end of your next turn" runs out here (not for one that Delays: its turn hasn't ended).
                if (!c.delaying) expireTimers(state, c, "end");
                if (!state.outcome) checkEnd(state);
                // (A creature that Delayed, back after this turn.)
                if (!state.outcome) turnIndex = delayedReturns(state, turnIndex);
            }
            if (state.outcome) break;
            turnIndex = 0;
            // Danger hurts whoever it covers as the round ends (E3).
            if (state.dangers?.length) {
                dangerAtRoundEnd(state);
                processMorale(state);
                if (checkEnd(state)) break;
            }
            // (2026-10-25: each minute, the weather's — weather.js.)
            if (state.environment?.levels && state.round % 10 === 0) {
                weatherRoundEnd(state, { applyDamage });
                processMorale(state);
                if (checkEnd(state)) break;
            }
            endOfRoundObjective(state);
            if (isMapObjective(state.objective) && state.objective.status === "success") {
                finish(state, mapOutcome(state.objective));
                break;
            }
            if (state.objective?.kind === "survive" && state.objective.status === "open" && state.round >= state.objective.rounds) {
                state.objective.status = "success";
                finish(state, "survived");
                break;
            }
            if (shouldRetreat(state)) {
                finish(state, "retreat");
                break;
            }
            if (checkEnd(state)) break;
            if (state.round >= merged.roundCap) {
                finish(state, "timeout");
                break;
            }
            state.round++;
        }
    }
    return summarize(state);
}

function summarize(state) {
    return {
        seed: state.seed,
        outcome: state.outcome,
        rounds: state.round,
        objective: state.objective ? state.objective.status : null,
        party: state.list.filter((c) => c.side === "party").map((c) => ({
            id: c.id,
            name: c.name,
            kind: c.kind,
            // (2026-11-24: a bystander a stand turned into a weapon — classes.js convert — isn't one of the PCs: its fall isn't the party's.)
            ...(c.sharesHpWith || c.companionOf || c.familiar || c.thrallOf || c.bystander ? { linked: true } : {}),
            down: c.everDown,
            dead: c.status === DEAD,
            hp: Math.max(0, c.hp.value),
            // (A deviation as the fight left it, for the day's next fight — deviant.js.)
            // (Its spell and focus pools as the fight left them, for a day's next fight — tools/lib/e7-power.mjs dayFights.)
            ...(c.spellPools ? { spellPools: { ...c.spellPools } } : {}),
            // (Whom it used Battle Medicine on — a day's immunity, for the next fight — tools/lib/solo-waves.mjs.)
            ...(c.battleMedicineGiven?.size ? { battleMedicineGiven: [...c.battleMedicineGiven] } : {}),
            // (2026-11-25: limited reactions used — the solo tool's carried Stand Points and crit downgrades.)
            ...(c.allyAcUsed ? { allyAcUsed: c.allyAcUsed } : {}),
            ...(Number.isFinite(c.critDowngrade?.uses) ? { critDowngradeLeft: c.critDowngrade.uses } : {}),
            // (2026-11-26, Cole: "sim them across four fights … in one day" — once-a-day pieces played per fight, for tools/stand-day.mjs.)
            ...(Number.isFinite(c.resistUses) ? { resistUsesLeft: c.resistUses } : {}),
            ...(c.saveCurseUsed ? { saveCurseUsed: true } : {}),
            // (2026-12-02, mythic rework: the points and doom a day's next fight carries — tools/mythic-day.mjs.)
            heroPoints: c.heroPoints ?? 0, mythicPoints: c.mythicPoints ?? 0, doomed: c.cond?.doomed ?? 0, mythicGained: c.mythicGained ?? 0, rewriteFates: c.rewriteFates ?? 0, mythicSaves: c.mythicDeathSaves ?? 0,
            ...(c.allySaveRerollsUsed ? { allySaveRerollsUsed: c.allySaveRerollsUsed } : {}),
            ...(c.deviation ? { deviation: { dc: c.deviation.dc, stage: c.deviation.stage, spent: c.deviation.spent, lasting: [...(c.deviation.lasting ?? [])] } } : {})
        })),
        foes: state.list.filter((c) => c.side === "foes").map((c) => ({
            id: c.id,
            name: c.name,
            // A simple hazard that fired is spent, not killed.
            status: c.spent ? "spent" : c.captured && c.status !== SURRENDERED ? "captured" : c.status,
            damageDealt: c.damageDealt,
            pcsDowned: c.downedCount
        })),
        damageBy: state.damageBy,
        stats: { ...state.stats, groupRout: !!state.stats.groupRout },
        log: state.log
    };
}

// (2026-11-27, Internal Attack's full rule — INTATK_V=full: the stand stays inside an infected creature for 1 minute and can't act
// elsewhere meanwhile; the infected creature retches it out with 2 actions (Fortitude against the stand DC; an ally's Medicine isn't
// played); one expulsion in ten finds a container and traps the stand until its user spends 1 action and beats the trapper's Fortitude DC
// with Athletics.)
function internalAttackTurnStart(state, c) {
    const infectedBy = (user) => state.list.filter((o) => o.infectedBy === user.id && o.status === ACTIVE && state.round < (o.infectUntil ?? 0));
    // an infected foe retches
    // (INTATK_RETCH: 2 (default) | 1 — the retch's actions; INTATK_RETCH_ONCE=1: each creature tries once.)
    const retchCost = Number(globalThis.process?.env?.INTATK_RETCH ?? 2), once = globalThis.process?.env?.INTATK_RETCH_ONCE !== "0";  // (2026-11-27: once per infection, adopted)
    if (c.infectedBy && c.status === ACTIVE && (c.actionsLeft ?? 0) >= retchCost && state.round < (c.infectUntil ?? 0) && !(once && c.retchTried)) {
        c.actionsLeft -= retchCost; c.retchTried = true;
        const { degree } = rollCheck(state.rng, saveModifier(c, "fortitude"), c.infectDC ?? 20);
        state.log?.push(`  ${c.name} retches to expel the stand: ${degree >= SUCCESS ? "expelled" : "it stays"}`);
        if (degree >= SUCCESS) {
            const user = state.byId.get(c.infectedBy);
            c.infectedBy = null;
            if (user && state.rng.chance(0.1)) { user.standTrapped = { dc: 10 + saveModifier(c, "fortitude") }; state.log?.push(`  ${c.name} traps the stand in a container`); }
        }
    }
    // a user's stand trapped: 1 action, Athletics against the trapper's Fortitude DC
    if (c.standTrapped && c.status === ACTIVE && (c.actionsLeft ?? 0) >= 1) {
        c.actionsLeft -= 1;
        const athletics = (c.skills?.athletics ?? (c.level ?? 1) + 2);
        const { degree } = rollCheck(state.rng, athletics, c.standTrapped.dc);
        state.log?.push(`  ${c.name} tries to free its stand: ${degree >= SUCCESS ? "free" : "still trapped"}`);
        if (degree >= SUCCESS) c.standTrapped = null;
    }
    // the stand inside (or trapped) can't act
    if (c.sharesHpWith) {
        const user = state.byId.get(c.sharesHpWith);
        if (user && (user.standTrapped || infectedBy(user).length)) { c.actionsLeft = 0; state.log?.push(`  ${c.name} is ${user.standTrapped ? "trapped" : "inside its host"} and can't act`); }
    }
}
