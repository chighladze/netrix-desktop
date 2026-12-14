// Disposable Portable QA only. No installed profile, real servers or filesystem downloads.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { lstat, readFile, readdir } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { evaluate, invoke, until, views } from "./lib/webview-smoke.mjs";

const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const [directory, ...extra] = process.argv.slice(2);
assert.equal(process.platform, "win32");
assert.ok(directory && path.isAbsolute(directory) && extra.length === 0,
  "Usage: node scripts/portable-restore-smoke.mjs <absolute path to a fresh Portable extraction>");
assert.ok((await lstat(directory)).isDirectory(), "Expected an extracted directory");
for (const name of ["Netrix.exe", "netrix_backend.exe", "Netrix.portable"]) {
  assert.ok((await lstat(path.join(directory, name))).isFile(), "Expected a regular " + name);
}
const dataDir = path.join(directory, "Data");
assert.ok((await lstat(dataDir)).isDirectory(), "Expected a regular Portable Data directory");
assert.equal((await readdir(dataDir)).length, 0, "Refusing to open a non-empty Portable profile");

const master = randomBytes(32).toString("hex");
const archivePassword = randomBytes(32).toString("hex");
const fixture = randomBytes(5).toString("hex");
const host = (name) => ({
  name: name + " " + fixture, hostname: name.toLowerCase() + ".example.invalid",
  port: 2227, username: "portable-qa", connection_type: "ssh",
});
const retained = host("Retained");
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const port = socket.address().port;
await new Promise(resolve => socket.close(resolve));
const started = performance.now();
const child = spawn(path.join(directory, "Netrix.exe"), [], {
  cwd: directory, stdio: "ignore", windowsHide: true,
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
    `--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1` },
});
const stopped = once(child, "exit");
let main;
const js = source => evaluate(main, source, 30_000);
const json = JSON.stringify;
const present = selector => js(`Boolean(document.querySelector(${json(selector)}))`);
const wait = (label, check, ms = 60_000) => until(label, check, ms);
const ready = "[data-workspace-ready=true]";
const choose = 'input[aria-label="Choose encrypted backup"]';
const form = ".connections-workspace .ui-card:has(input[type=file])";
const enabledButton = label => `[...document.querySelectorAll('button:enabled')].find(b =>
  [b.textContent.trim(), b.title, b.getAttribute("aria-label")].includes(${json(label)}) && b.getClientRects().length > 0)`;
const click = async label => {
  await wait("Enabled " + label, () => js(`Boolean(${enabledButton(label)})`));
  await js(`(${enabledButton(label)}).click()`);
};
const change = (selector, value) => js(`(() => {
  const input = document.querySelector(${json(selector)});
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${json(value)});
  input.dispatchEvent(new Event("input", { bubbles: true }));
})()`);

// Keep the launch token inside this fixture's own WebView2, like portable-workspace-smoke.
const api = (route, body) => js(`(async () => {
  if (window.__NETRIX_PORTABLE__ !== true) throw new Error("Wrong profile");
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const res = await fetch("http://127.0.0.1:" + await invoke("get_backend_port") + ${json(route)}, {
    method: ${json(body === undefined ? "GET" : "POST")},
    headers: { "Content-Type": "application/json", "X-API-Token": await invoke("get_api_token") },
    body: ${body === undefined ? "undefined" : json(json(body))}
  });
  if (!res.ok) throw new Error("Fixture API failed with status " + res.status);
  return res.json();
})()`);

async function attach(fresh) {
  main = await wait("Portable main webview", async () => {
    if (child.exitCode !== null || child.signalCode !== null) return { stopped: true };
    const page = (await views(port)).find(item => !new URL(item.url).search);
    if (!page) return false;
    const loaded = await evaluate(page, `window.__NETRIX_PORTABLE__ === true &&
      !window.__restoreUiFixture && Boolean(document.querySelector("#workspace-master-password, ${ready}"))`);
    return loaded ? page : false;
  }, 150_000);
  assert.ok(!main.stopped, "Portable exited before loading the expected window");
  assert.equal((await js(invoke("get_problem_report_diagnostics"))).app_version, version);
  if (fresh) console.log("First workspace form visible after " + Math.round(performance.now() - started) + " ms");
  if (fresh) assert.ok(await present("#workspace-confirm-password"), "Fresh setup required");
  if (await present("#workspace-master-password")) {
    assert.equal(await present("#workspace-confirm-password"), fresh, "Unexpected workspace mode");
    await change("#workspace-master-password", master);
    if (fresh) await change("#workspace-confirm-password", master);
    const submit = '.workspace-lock-form button[type="submit"]:enabled';
    await wait("Enabled master password form", () => present(submit));
    await js(`document.querySelector(${json(submit)}).click()`);
  }
  await wait("Ready workspace", () => present(ready), 150_000);
  if (fresh) await click("Close guide");
  assert.equal((await api("/security/status")).database_encrypted, true);
  assert.equal((await api("/vault/status")).unlocked, true);
}

async function checkHosts(expected) {
  const hosts = await api("/hosts");
  assert.deepEqual(hosts.map(item => item.name).sort(), expected.map(item => item.name).sort());
  for (const record of expected) {
    const saved = hosts.find(item => item.name === record.name);
    for (const [key, value] of Object.entries(record)) assert.equal(saved[key], value, key);
  }
  await click("Hosts");
  await wait("Hosts dashboard", () => present('button[aria-label="Refresh hosts"]:enabled'));
  await js(`document.querySelector('button[aria-label="Refresh hosts"]').click()`);
  await wait("Host list refresh", () => js(`document.querySelector(".hosts-status-bar")?.innerText.includes(
    "${expected.length} of ${expected.length} hosts") && ${json(expected.map(item => item.name))}.every(
      name => document.querySelector("main")?.innerText.includes(name))`));
  await click("Connections");
  await click("Keys & identities");
  const names = hosts.map(item => item.name);
  await wait("Current credential assignment choices", () => js(`(() => {
    const select = [...document.querySelectorAll(".connections-workspace select")].find(
      field => field.querySelector("option")?.textContent.trim() === "Choose host");
    if (!select) return false;
    const options = [...select.options].slice(1).map(option => option.textContent.trim());
    return options.length === ${names.length} && ${json(names)}.every(name => options.includes(name));
  })()`));
  return hosts;
}

async function exportFixture() {
  await click("Backup & restore");
  await wait("Backup form", () => present(choose));
  // Intercept the real encrypted Blob at the download boundary. No Downloads folder or picker.
  await js(`(() => {
    const qa = window.__restoreUiFixture = { attempts: 0 };
    const create = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = function (value) {
      if (value instanceof Blob && value.type === "application/json") qa.blob = value;
      return create.call(this, value);
    };
    HTMLAnchorElement.prototype.click = function () {
      if (!this.download) return click.call(this);
      qa.filename = this.download;
      URL.createObjectURL = create;
      HTMLAnchorElement.prototype.click = click;
    };
  })()`);
  await change(form + ' input[type="password"]', archivePassword);
  await change(form + ' label:nth-of-type(2) input[type="password"]', archivePassword);
  await click("Export encrypted backup");
  await wait("Generated encrypted backup", () => js(`(async () => {
    const qa = window.__restoreUiFixture;
    if (!qa?.blob || !qa.filename?.endsWith(".netrix-backup.json")) return false;
    const text = await qa.blob.text(), archive = JSON.parse(text);
    return archive.version === 1 && !!archive.salt && !!archive.ciphertext &&
      !text.includes(${json(retained.name)}) && document.body.innerText.includes("Encrypted backup prepared.");
  })()`));
}

async function restoreFixture(staleId, injectFailure) {
  await click("Backup & restore");
  await wait("Backup picker", () => present(choose));
  await js(`(() => {
    const qa = window.__restoreUiFixture;
    const field = document.querySelector(${json(choose)});
    const files = new DataTransfer();
    files.items.add(new File([qa.blob], qa.filename, { type: "application/json" }));
    field.files = files.files;
    field.dispatchEvent(new Event("change", { bubbles: true }));
    localStorage.setItem("netrix_layout", JSON.stringify({ tabs: [{ hostId: ${staleId} }], activeHostId: ${staleId} }));
  })()`);
  await wait("Selected backup file", () => js('document.body.innerText.includes("Selected: " + window.__restoreUiFixture.filename)'));
  await change(form + ' input[type="password"]', archivePassword);
  await change(form + ' input:not([type])', "RESTORE BACKUP");
  if (injectFailure) {
    await js(`(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (this === localStorage && key === "definedGroups") {
          Storage.prototype.setItem = original;
          window.__restoreUiFixture.attempts++;
          throw new DOMException("Disposable QA write failure", "QuotaExceededError");
        }
        return original.call(this, key, value);
      };
    })()`);
  }
  await click("Replace workspace from backup");
  if (injectFailure) {
    await wait("Post-commit recovery screen", () => js(`document.body.innerText.includes(
      "Workspace restored, but local preferences could not be saved")`));
    assert.equal(await js("window.__restoreUiFixture.attempts"), 1);
    assert.equal(await present(".connections-workspace, [data-workspace-ready], input[type=file]"), false);
    assert.equal(await js('localStorage.getItem("netrix_layout")'), null);
    assert.deepEqual((await api("/hosts")).map(item => item.name), [retained.name]);
    console.log("PASS  Synthetic preference failure left the restored database intact and old editors inaccessible.");
    // Let the automation response leave the old page before it is destroyed.
    await js(`setTimeout(() => (${enabledButton("Reload workspace")}).click(), 50)`);
  }
  await attach(false);
  assert.equal(await js('localStorage.getItem("netrix_layout")'), null);
  assert.equal(await present('[aria-label="Choose encrypted backup"]'), false);
  await checkHosts([retained]);
  console.log("PASS  " + (injectFailure ? "Recovery button" : "Automatic reload") +
    " restored only the archived host in the API, Hosts and credential assignment list.");
}

try {
  await attach(true);
  assert.deepEqual(await api("/hosts"), []);
  await api("/hosts", retained);
  await checkHosts([retained]);
  for (const injectFailure of [true, false]) {
    await exportFixture();
    const stale = host(injectFailure ? "Discarded" : "DiscardedAgain");
    await api("/hosts", stale);
    const rows = await checkHosts([retained, stale]);
    await restoreFixture(rows.find(row => row.name === stale.name).id, injectFailure);
  }
  await js(`(void ${invoke("quit_app")}, true)`).catch(() => {});
  const [code] = await Promise.race([stopped, new Promise((_, reject) =>
    setTimeout(() => reject(new Error("Portable did not exit cleanly")), 35_000).unref())]);
  assert.equal(code, 0);
  console.log("PASS  Portable restore UI and clean exit.");
} finally {
  if (child.exitCode === null && child.signalCode === null) {
    child.kill();
    await stopped;
  }
}
