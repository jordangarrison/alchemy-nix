import { validHostname } from "./hostname.js";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

const registry = "/var/lib/alchemy-nix";
const roots = "/nix/var/nix/gcroots/alchemy-nix";
const runtime = "/run/alchemy-nix";

interface Release {
  path: string;
  port: number;
  healthPath?: string;
}

export function check(
  condition: unknown,
  message = "invalid arguments",
): asserts condition {
  if (!condition) throw new Error(message);
}

export function command(program: string, ...args: string[]) {
  const result = spawnSync(program, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  check(result.status === 0, program + " failed");
}

export function unit(name: string) {
  check(/^[a-z][a-z0-9-]{0,21}$/.test(name));
  return `alchemy@${name}.service`;
}

function state(name: string) {
  const result = spawnSync("systemctl", ["is-active", unit(name)], {
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  return result.stdout.trim();
}

export async function locked(work: () => void | Promise<void>) {
  for (const dir of [registry, roots, runtime])
    fs.mkdirSync(dir, { recursive: true });
  const fd = fs.openSync(runtime + "/lock", "w");
  try {
    // flock locks the shared open file description until we close our copy.
    const lock = spawnSync("flock", ["-x", "0"], {
      stdio: [fd, "inherit", "inherit"],
    });
    if (lock.error) throw lock.error;
    check(lock.status === 0, "cannot lock registry");
    await work();
  } finally {
    fs.closeSync(fd);
  }
}

function names() {
  return fs
    .readdirSync(registry)
    .filter((name) => !name.includes("."))
    .sort();
}

function load(name: string): Release[] {
  const file = registry + "/" + name;
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
}

function save(
  name: string,
  value: Release[] | { name: string; owner: string },
) {
  const file = registry + "/" + name;
  const tmp = registry + "/.tmp-" + name;
  const fd = fs.openSync(tmp, "w");
  try {
    fs.writeFileSync(fd, JSON.stringify(value));
    fs.fchmodSync(fd, 0o644);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
  const dir = fs.openSync(registry, fs.constants.O_DIRECTORY);
  try {
    fs.fsyncSync(dir);
  } finally {
    fs.closeSync(dir);
  }
}

function unlink(file: string) {
  fs.rmSync(file, { force: true });
}

function link(file: string, path: string) {
  unlink(file + ".tmp");
  fs.symlinkSync(path, file + ".tmp");
  fs.renameSync(file + ".tmp", file);
}

function pin(name: string, releases: Release[]) {
  for (const [index, key] of ["current", "previous"].entries()) {
    const file = `${roots}/${name}-${key}`;
    if (releases[index]) link(file, releases[index].path);
    else unlink(file);
  }
  unlink(`${roots}/${name}-pending`);
}

function prepare(name: string, release: Release) {
  const folder = runtime + "/" + name;
  fs.mkdirSync(folder, { recursive: true });
  link(folder + "/current", release.path);
  fs.writeFileSync(folder + "/environment", `PORT=${release.port}\n`);
}

async function start(name: string, release: Release) {
  prepare(name, release);
  spawnSync("systemctl", ["reset-failed", unit(name)]);
  command("systemctl", "restart", unit(name));
  const url = `http://127.0.0.1:${release.port}${release.healthPath ?? "/health"}`;
  for (let attempt = 0; attempt < 15; attempt++) {
    if (
      state(name) === "active" &&
      spawnSync("curl", [
        "--disable",
        "--noproxy",
        "*",
        "-fs",
        "--max-time",
        "2",
        "-o",
        "/dev/null",
        url,
      ]).status === 0
    )
      return;
    await sleep(1000);
  }
  throw new Error(name + " failed its health check");
}

function probe(port: number) {
  return new Promise<void>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => server.close(() => resolve()));
  });
}

export type Change =
  | { action: "remove"; name: string; path: string; port: string }
  | { action: "activate"; name: string; release: Release }
  | { action: "rollback"; name: string };

export async function change(request: Change) {
  const { name } = request;
  const old = load(name);
  const current = old[0];
  if (request.action === "remove") {
    check(
      !current ||
        (request.path === current.path &&
          request.port === String(current.port)),
      "stale removal",
    );
    for (const file of fs.readdirSync(registry)) {
      if (file.startsWith(".route-")) {
        const binding = JSON.parse(
          fs.readFileSync(registry + "/" + file, "utf8"),
        );
        check(binding.name !== name, "remove public endpoints first");
      }
    }
    save(name, []);
    command("systemctl", "stop", unit(name));
    unlink(`${runtime}/${name}/environment`);
    unlink(`${runtime}/${name}/current`);
    pin(name, []);
    return;
  }

  if (request.action === "rollback")
    check(old.length === 2, "no previous generation");
  const next = request.action === "activate" ? request.release : old[1];
  const same =
    current?.path === next.path &&
    current.port === next.port &&
    current.healthPath === next.healthPath;
  if (same && state(name) === "active") return;
  for (const other of names()) {
    if (other !== name) check(load(other)[0]?.port !== next.port, "port taken");
  }
  if (current?.port !== next.port || state(name) !== "active")
    await probe(next.port);
  if (!current) save(name, []);
  link(`${roots}/${name}-pending`, next.path);
  try {
    command("nix-store", "--query", "--hash", next.path);
    try {
      fs.accessSync(next.path + "/bin/start", fs.constants.X_OK);
    } catch {
      throw new Error("missing bin/start");
    }
    try {
      await start(name, next);
    } catch (error) {
      if (current) await start(name, current);
      else {
        command("systemctl", "stop", unit(name));
        unlink(`${runtime}/${name}/current`);
      }
      throw error;
    }
    save(name, same ? old : [next, ...old.slice(0, 1)]);
  } finally {
    pin(name, load(name));
  }
}

export function all(action: "restore" | "list") {
  for (const name of names()) {
    const service = unit(name);
    const releases = load(name);
    const current = releases[0];
    if (action === "restore") {
      pin(name, releases);
      if (current) {
        prepare(name, current);
        command("systemctl", "--no-block", "start", service);
      }
    } else if (current)
      console.log(name, state(name), current.port, current.path);
    else console.log(name, "removed");
  }
}

export function inspect(action: "generations" | "status", name: string) {
  unit(name);
  const releases = load(name);
  const current = releases[0];
  if (action === "generations") console.log(JSON.stringify(releases, null, 2));
  else if (!current) console.log("absent");
  else {
    console.log([current.path, state(name), current.port].join("\n"));
    if (current.healthPath) console.log(current.healthPath);
  }
}

// Dot-prefixed registry entries are excluded from boot restoration.
export function route(
  action: string,
  hostname: string,
  name: string,
  owner: string,
) {
  check(validHostname(hostname), "invalid hostname");
  unit(name);
  check(/^[a-f0-9]{64}$/.test(owner), "invalid owner");
  const key = ".route-" + hostname;
  check(key.length <= 250, "hostname too long");
  const file = registry + "/" + key;
  const previous = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, "utf8"))
    : undefined;
  check(
    !previous || previous.owner === owner,
    "hostname owned by another endpoint",
  );
  if (action === "remove") {
    check(!previous || previous.name === name, "stale route removal");
    unlink(file);
    return;
  }
  if (action === "status") {
    console.log(previous?.name ?? "-");
    return;
  }
  check(action === "put");
  check(load(name).length && state(name) === "active", "service unavailable");
  check(stateRouter(), "endpoint router is disabled or unavailable");
  save(key, { name, owner });
}

function stateRouter() {
  return (
    spawnSync("systemctl", ["is-active", "--quiet", "alchemy-router.service"])
      .status === 0
  );
}
