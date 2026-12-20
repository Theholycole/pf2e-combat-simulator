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
            await assert.rejects(optionalSibling("item", "src/compiler/index.js"), SyntaxError);
            assert.equal(requireSibling("item"), dir);
        });
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
