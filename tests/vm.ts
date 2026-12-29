import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const { GOOD: good, BAD: bad, PHASE: phase } = process.env;
assert(good && bad);

function run(args: string[], success = true) {
  const result = spawnSync(args[0], args.slice(1), { encoding: "utf8" });
  if (result.error) throw result.error;
  assert.equal(
    result.status === 0,
    success,
    args.join(" ") + "\n" + result.stderr,
  );
  return result.stdout.trim();
}
const cli = (args: string[], success = true) =>
  run(
    [
      "runuser",
      "-u",
      "deploy",
      "--",
      "/run/wrappers/bin/sudo",
      "-n",
      "/run/current-system/sw/bin/alchemy-nix",
      ...args,
    ],
    success,
  );

async function healthy(port: string) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const response = await fetch("http://127.0.0.1:" + port + "/health", {
      signal: AbortSignal.timeout(2000),
    }).catch(() => undefined);
    if (response?.ok && (await response.text()) === "ok") return;
    await sleep(500);
  }
  assert.fail("No healthy response on port " + port);
}

const retained = "/var/lib/alchemy-data-alpha/retained";
const invocation = () =>
  run(["systemctl", "show", "-p", "InvocationID", "--value", "alchemy@alpha"]);
const route = ["alpha.example.org", "alpha", "a".repeat(64)];
const routed = (host = route[0]) =>
  run([
    "curl",
    "-sS",
    "-o",
    "/dev/null",
    "-w",
    "%{http_code}",
    "-H",
    "Host: " + host,
    "http://127.0.0.1:18000/health",
  ]);
switch (phase) {
  case "1": {
    cli(["activate", "../alpha", good, "18123"], false);
    cli(["worker", "activate", "alpha", good, "80"], false);
    cli(["activate", "alpha", good, "18123", "/health", "extra"], false);
    cli(["activate", "alpha", good, "18123"]);
    const before = invocation();
    cli(["route", "put", ...route]);
    cli(["route", "put", ...route]);
    assert.equal(routed(), "200");
    assert.equal(routed("unknown.example.org"), "404");
    cli(["route", "remove", route[0], "alpha", "b".repeat(64)], false);
    cli(["route", "put", route[0], "alpha", "b".repeat(64)], false);
    cli(["route", "put", "../escape", "alpha", route[2]], false);
    cli(["activate", "alpha", good, "18123"]);
    assert.equal(invocation(), before);
    cli(["activate", "beta", good, "18124", "/health"]);
    cli(["activate", "gamma", good, "18126", "https://invalid"], false);
    cli(["activate", "gamma", good, "18126", "/"]);
    assert.equal(
      cli(["status", "gamma"]),
      [good, "active", "18126", "/"].join("\n"),
    );
    cli(["remove", "gamma", good, "18126"]);
    cli(["activate", "gamma", good, "18124"], false);
    cli(["activate", "alpha", bad, "18125"], false);
    await healthy("18123");
    assert.notEqual(invocation(), before);
    writeFileSync(retained, "keep");
    // A pre-upgrade registry uses spaced JSON and omits the default health path.
    writeFileSync(
      "/var/lib/alchemy-nix/beta",
      JSON.stringify([{ path: good, port: 18124 }], null, 2),
    );
    break;
  }
  case "2": {
    await healthy("18123");
    await healthy("18124");
    run(["nix-store", "--gc"]);
    assert.equal(routed(), "200");
    assert.match(
      run(["nix-store", "--query", "--roots", good]),
      /alchemy-nix\/alpha-current/,
    );
    run([
      "/run/current-system/specialisation/rebuilt/bin/switch-to-configuration",
      "test",
    ]);
    assert(existsSync("/etc/rebuilt"));
    await healthy("18123");
    await healthy("18124");
    cli(["activate", "alpha", good, "18125"]);
    await healthy("18125");
    assert.equal(routed(), "200");
    cli(["rollback", "alpha"]);
    await healthy("18123");
    assert.match(cli(["list"]), /alpha active 18123/);
    cli(["logs", "alpha"]);
    assert.deepEqual(JSON.parse(cli(["generations", "alpha"])), [
      { path: good, port: 18123 },
      { path: good, port: 18125 },
    ]);
    cli(["remove", "alpha", good, "18125"], false);
    cli(["remove", "alpha", good, "18123"], false);
    cli(["route", "remove", ...route]);
    cli(["route", "remove", ...route]);
    assert.equal(routed(), "404");
    cli(["remove", "alpha", good, "18123"]);
    cli(["remove", "alpha", good, "18123"]);
    break;
  }
  case "3":
    assert.equal(routed(), "404");
    await healthy("18124");
    run(["systemctl", "is-active", "alchemy@alpha"], false);
    assert(existsSync(retained));
    assert.equal(cli(["status", "alpha"]), "absent");
    break;
  default:
    assert.fail("Unknown boot phase");
}
