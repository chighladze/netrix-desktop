import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertE2eIdentifier } from "./lib/desktop-profile.mjs";

const root = path.resolve(import.meta.dirname, "..");
const devConfig = path.join(root, "scripts/console-dev.json");

async function developmentArgs(args) {
  // Tauri accepts a single config. Merge the identifier into partial overlays
  // and leave arguments for the app or Cargo after "--" untouched.
  const separator = args.indexOf("--");
  const options = args.slice(0, separator === -1 ? args.length : separator);
  const tail = args.slice(options.length);
  const index = options.findIndex((arg) => /^--config(?:=|$)|^-c/.test(arg));
  if (index === -1) return [...options, "--config", devConfig, ...tail];

  const flag = options[index];
  const separate = flag === "--config" || flag === "-c";
  const value = separate ? options[index + 1] : flag.replace(/^(?:--config=|-c=?)/, "");
  if (!value) throw new Error("Supply a JSON object or file with --config");
  const json = value.trimStart().startsWith("{") ? value : await readFile(path.resolve(root, value), "utf8");
  const overlay = JSON.parse(json.replace(/^\uFEFF/, ""));
  if (!overlay || typeof overlay !== "object" || Array.isArray(overlay)) {
    throw new Error("The development config must be a JSON object");
  }
  const defaults = JSON.parse(await readFile(devConfig, "utf8"));
  const config = { ...defaults, ...overlay };
  if (config.identifier !== defaults.identifier && config.identifier !== "com.netrix.terminal-smoke") {
    assertE2eIdentifier(config.identifier);
  }
  options.splice(index, separate ? 2 : 1, "--config", JSON.stringify(config));
  return [...options, ...tail];
}

async function runTool(command, args) {
  const child = spawn(command, args, { cwd: root, stdio: "inherit", windowsHide: true });
  const code = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  if (code !== 0) {
    const error = new Error(`${command} exited with code ${code ?? "unknown"}`);
    error.exitCode = typeof code === "number" && code > 0 ? code : 1;
    throw error;
  }
}

export async function runTauri(args, { run = runTool, npmExecPath = process.env.npm_execpath } = {}) {
  const command = args.find((arg) => !/^(-v+|--verbose)$/.test(arg));
  if (command === "dev") {
    if (!npmExecPath) throw new Error("Start development with npm run tauri dev");
    args = await developmentArgs(args);
    // Finish the build before the CLI starts its frontend-server wait/watcher.
    await run(process.execPath, [npmExecPath, "run", "build:sidecar:debug"]);
  }
  await run(process.execPath, [path.join(root, "node_modules/@tauri-apps/cli/tauri.js"), ...args]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await runTauri(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = error.exitCode ?? 1;
  }
}
