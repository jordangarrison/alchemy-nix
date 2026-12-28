import { expect, test } from "bun:test";
import { Effect } from "effect";
import { lifecycle } from "../src/index";

const props = { port: 18123, name: "demo", host: "target", package: ".#demo" };
const path = "/nix/store/" + "a".repeat(32) + "-demo";
const output = {
  storePath: path,
  active: true,
  port: 18123,
  healthPath: "/health",
};

test("copy before activation, verify, then skip unchanged releases", async () => {
  const calls: string[] = [];
  let state = "absent";
  const provider = lifecycle(async (cmd, args) => {
    const action = cmd === "ssh" ? args[5] : args[0];
    calls.push(action);
    if (action === "activate") state = path + "\nactive\n18123";
    return action === "status" ? state : path;
  });
  const deploy = () =>
    Effect.runPromise(provider.reconcile({ news: props } as never));
  expect(await deploy()).toEqual(output);
  expect(await deploy()).toEqual(output);
  expect(calls).toEqual([
    "status",
    "build",
    "copy",
    "activate",
    "status",
    "status",
    "build",
  ]);
});

test("plan notices a changed output behind the same flake reference", async () => {
  const provider = lifecycle(async () => path + "-new");
  expect(
    await Effect.runPromise(
      provider.diff!({
        olds: props,
        news: props,
        output,
      } as never),
    ),
  ).toEqual({ action: "update" });
});

test("connection errors do not mean missing releases", async () => {
  const provider = lifecycle(async () => {
    throw new Error("offline");
  });
  await expect(
    Effect.runPromise(provider.read!({ olds: props } as never)),
  ).rejects.toThrow();
});

test("reject unsafe names before SSH", async () => {
  let called = false;
  const provider = lifecycle(async () => {
    called = true;
    return "absent";
  });
  await expect(
    Effect.runPromise(
      provider.read!({
        olds: { ...props, name: "bad;name" },
      } as never),
    ),
  ).rejects.toThrow();
  expect(called).toBe(false);
});

test("port changes trigger updates without rebuilding the package identity", async () => {
  const provider = lifecycle(async () => path);
  expect(
    await Effect.runPromise(
      provider.diff!({
        olds: props,
        news: { ...props, port: 18124 },
        output,
      } as never),
    ),
  ).toEqual({ action: "update" });
});

test("destroy identifies the exact deployment and leaves data to the host", async () => {
  const provider = lifecycle(async (cmd, args) => {
    expect(cmd).toBe("ssh");
    expect(args.slice(4)).toEqual([
      "/run/current-system/sw/bin/alchemy-nix",
      "remove",
      "demo",
      path,
      "18123",
    ]);
    return "";
  });
  await Effect.runPromise(provider.delete({ olds: props, output } as never));
});

test("health path changes trigger deployment and reach the host", async () => {
  const news = { ...props, healthPath: "/api/hub/health" };
  let active = false;
  const provider = lifecycle(async (cmd, args) => {
    if (cmd !== "ssh") return path;
    if (args[5] === "activate") {
      expect(args.slice(6)).toEqual(["demo", path, "18123", news.healthPath]);
      active = true;
    }
    return active
      ? path + "\nactive\n18123\n/api/hub/health"
      : path + "\nactive\n18123";
  });
  expect(
    await Effect.runPromise(
      provider.diff!({ olds: props, news, output } as never),
    ),
  ).toEqual({ action: "update" });
  const result = await Effect.runPromise(provider.reconcile({ news } as never));
  expect(result.healthPath).toBe(news.healthPath);
});

test("health paths reject URLs and shell syntax before SSH", async () => {
  const provider = lifecycle(async () => "absent");
  for (const healthPath of ["https://example.org", "/ok;true", "/bad path"]) {
    await expect(
      Effect.runPromise(
        provider.read!({ olds: { ...props, healthPath } } as never),
      ),
    ).rejects.toThrow();
  }
});
