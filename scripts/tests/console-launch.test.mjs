import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runTauri } from "../tauri.mjs";

test("dev stages its own backend and uses a separate development profile", async () => {
  const calls = [];
  await runTauri(["dev", "--no-watch"], { npmExecPath: "npm-cli.js", run: async (_, args) => calls.push(args) });
  assert.deepEqual(calls[0], ["npm-cli.js", "run", "build:sidecar:debug"]);
  const devConfig = calls[1][calls[1].indexOf("--config") + 1];
  assert.equal(JSON.parse(await readFile(devConfig, "utf8")).identifier, "com.netrix.dev");
  const installed = JSON.parse(await readFile(new URL("../../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  assert.equal(installed.identifier, "com.netrix.app");
});

test("release builds retain the published Tauri configuration", async () => {
  const calls = [];
  await runTauri(["build"], { run: async (_, args) => calls.push(args.slice(1)) });
  assert.deepEqual(calls, [["build"]]);
});

async function devOptions(args) {
  const calls = [];
  await runTauri(["dev", ...args], { npmExecPath: "npm-cli.js", run: async (_, args) => calls.push(args) });
  return calls[1].slice(2);
}

test("partial development configs retain their options and the isolated identity", async () => {
  const build = { devUrl: "http://127.0.0.1:3000" };
  const json = JSON.stringify({ build });
  for (const args of [["--config", json], ["--config=" + json], ["-c", json], ["-c" + json]]) {
    const [flag, config, ...tail] = await devOptions([...args, "--", "-c", "app-argument"]);
    assert.equal(flag, "--config");
    assert.deepEqual(JSON.parse(config), { identifier: "com.netrix.dev", build });
    assert.deepEqual(tail, ["--", "-c", "app-argument"]);
  }
  const [flag, config, ...tail] = await devOptions(["--", "--config", "app-argument"]);
  assert.equal(flag, "--config");
  assert.equal(JSON.parse(await readFile(config, "utf8")).identifier, "com.netrix.dev");
  assert.deepEqual(tail, ["--", "--config", "app-argument"]);
});

test("development rejects installed and unscoped profiles before staging the sidecar", async () => {
  for (const identifier of ["com.netrix.app", "COM.NETRIX.APP", "com.netrix.e2e.invalid", "", null]) {
    const calls = [];
    await assert.rejects(runTauri(["dev", "-c", JSON.stringify({ identifier })], {
      npmExecPath: "npm-cli.js", run: async (_, args) => calls.push(args),
    }));
    assert.deepEqual(calls, []);
  }
});

test("isolated smoke and E2E profiles remain selectable", async () => {
  const [, smoke] = await devOptions(["--config", "scripts/terminal-smoke.tauri.json"]);
  assert.deepEqual(JSON.parse(smoke), { identifier: "com.netrix.terminal-smoke", build: { devUrl: "http://127.0.0.1:3017" } });
  const identifier = "com.netrix.e2e.0123456789abcdef0123456789abcdef";
  const [, e2e] = await devOptions(["-c", JSON.stringify({ identifier })]);
  assert.equal(JSON.parse(e2e).identifier, identifier);
});
