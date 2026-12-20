// Where the other modules' repositories are. Each can be chosen explicitly: SPELL_MODULE, ABILITY_MODULE, ITEM_MODULE, FEAT_MODULE,
// KINETICIST_MODULE (a folder; a missing one is an error, never a quiet fallback). Otherwise the folder beside the simulator's, under its
// repository name or its old one ("PF2e AUTOMATIC SPELL RESOLUTION").
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BESIDE = path.resolve(HERE, "../../..");
const KINDS = { spell: "SPELL_MODULE", ability: "ABILITY_MODULE", item: "ITEM_MODULE", feat: "FEAT_MODULE", kineticist: "KINETICIST_MODULE" };

// The folder of a module's repository, or null when none is beside the simulator's and none was chosen.
export function siblingRoot(kind) {
    const variable = KINDS[kind];
    if (!variable) throw new Error(`No module kind "${kind}"`);
    const chosen = process.env[variable];
    if (chosen) {
        const root = path.resolve(chosen);
        // (2026-12-20, Astra's simulator review 2: a file named there isn't a module's folder.)
        if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`${variable}=${chosen}: no such folder`);
        return root;
    }
    for (const name of [`pf2e-automatic-${kind}-resolution`, `PF2e AUTOMATIC ${kind.toUpperCase()} RESOLUTION`]) {
        const root = path.join(BESIDE, name);
        if (fs.existsSync(root)) return root;
    }
    return null;
}
// Its folder, or an error naming the variable to set.
export function requireSibling(kind) {
    const root = siblingRoot(kind);
    if (!root) throw new Error(`The ${kind} module's repository wasn't found beside the simulator's (pf2e-automatic-${kind}-resolution); set ${KINDS[kind]} to its folder.`);
    return root;
}
// A file in it, as an import URL.
export const siblingURL = (kind, file) => pathToFileURL(path.join(requireSibling(kind), file)).href;
// What was used, for a run's log.
export const siblingsUsed = () => Object.fromEntries(Object.keys(KINDS).map((kind) => [kind, siblingRoot(kind)]));
// An optional module's file: null when the module isn't there at all (or lacks that file); a module that's there but fails to load is an error.
export async function optionalSibling(kind, file) {
    const root = siblingRoot(kind);
    if (!root || !fs.existsSync(path.join(root, file))) return null;
    return importNamed(kind, root, file);
}
// A module's file imported, a failure naming the module, its folder and how it was chosen.
export async function importNamed(kind, root, file) {
    try {
        return await import(pathToFileURL(path.join(root, file)).href);
    } catch (error) {
        throw new Error(`The ${kind} module at ${root}${process.env[KINDS[kind]] ? ` (${KINDS[kind]})` : ""} failed to load ${file}: ${error.message}`, { cause: error });
    }
}
// For tests: a file's import URL, or (no such module) one that doesn't exist, so an existsSync check skips.
export const siblingHref = (kind, file) => { const root = siblingRoot(kind); return pathToFileURL(path.join(root ?? path.join(BESIDE, `missing-${kind}-module`), file)).href; };
