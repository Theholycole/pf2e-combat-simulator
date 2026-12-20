// Which module repositories the tools use (2026-12-20 suite review): an explicit choice wins and must exist; an optional module that's
// absent is null, one that's there but broken is an error.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { optionalSibling, requireSibling, siblingRoot } from "../tools/lib/siblings.mjs";

const withEnv = async (name, value, run) => {
    const before = process.env[name];
    process.env[name] = value;
    try { return await run(); } finally { if (before === undefined) delete process.env[name]; else process.env[name] = before; }
};

test("an explicitly chosen module folder is used, and a missing one is an error", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sim-sibling-"));
    try {
        await withEnv("ITEM_MODULE", dir, () => assert.equal(siblingRoot("item"), dir));
        await withEnv("ITEM_MODULE", path.join(dir, "nope"), () => assert.throws(() => siblingRoot("item"), /ITEM_MODULE=.*no such folder/));
        assert.throws(() => siblingRoot("nonsense"), /No module kind/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("an optional module: absent → null; present but broken → its error", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sim-sibling-"));
    try {
        fs.mkdirSync(path.join(dir, "src/compiler"), { recursive: true });
        await withEnv("ITEM_MODULE", dir, async () => {
            assert.equal(await optionalSibling("item", "src/compiler/index.js"), null, "no such file: absent");
            fs.writeFileSync(path.join(dir, "src/compiler/index.js"), "export const x = ;\n");
            // (Its error names the module, its folder and the variable, the cause kept.)
            await assert.rejects(optionalSibling("item", "src/compiler/index.js"), (error) => /item module at .*\(ITEM_MODULE\) failed to load src\/compiler\/index\.js/.test(error.message) && error.cause instanceof SyntaxError);
            assert.equal(requireSibling("item"), dir);
        });
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// (2026-12-20, Astra's review 2: the consumers, not only the helper — a file named as a module's folder, and feat-power with a chosen
// kineticist module that isn't there, each fail naming the variable, in a fresh process.)
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
const SIM = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fresh = (env, code) => spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd: SIM, env: { ...process.env, ...env }, encoding: "utf8" });

test("a file named as a module's folder is refused", async () => {
    await withEnv("ITEM_MODULE", path.join(SIM, "README.md"), () => assert.throws(() => requireSibling("item"), /ITEM_MODULE=.*no such folder/));
});

test("feat-power with a chosen kineticist module that isn't there fails, naming it", { skip: !siblingRoot("feat") && "no feat module" }, () => {
    const run = fresh({ KINETICIST_MODULE: path.join(SIM, "no-such-kineticist-folder") }, `await import(${JSON.stringify(pathToFileURL(path.join(SIM, "tools/lib/feat-power.mjs")).href)});`);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /KINETICIST_MODULE=.*no such folder/);
});
