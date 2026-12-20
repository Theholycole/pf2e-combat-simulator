// (2026-12-20, Astra's simulator review 2: a new import made an import cycle that broke loading fight.js on its own — "Cannot access DOWN
// before initialization".) Each engine module imported first, in a fresh process.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ENGINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/engine");
// (worker.js runs only as a Web Worker.)
const files = fs.readdirSync(ENGINE).filter((name) => name.endsWith(".js") && name !== "worker.js");

test("every engine module loads first in a fresh process", () => {
    const failed = [];
    for (const name of files) {
        const run = spawnSync(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(path.join(ENGINE, name)).href)});`], { encoding: "utf8" });
        if (run.status !== 0) failed.push(`${name}: ${(run.stderr.match(/\w*Error[^\n]*/) ?? [run.stderr.trim().split("\n").pop()])[0]}`);
    }
    assert.deepEqual(failed, []);
});
