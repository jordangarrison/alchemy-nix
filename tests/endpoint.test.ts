import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Stack } from "alchemy";
import { Service, PublicEndpoint } from "../src/index";
import { routeLifecycle } from "../src/endpoint";

const props = {
  host: "target",
  name: "demo",
  hostname: "preview.example.com",
  release: "/nix/store/example",
};
const tunnelId = "12345678-1234-1234-1234-123456789abc";

test.each([false, true])(
  "bind the release before publishing DNS (adopt %s)",
  async (adoptDns) => {
    const stack = {
      name: "Example",
      stage: "test",
      resources: {},
      actions: {},
      bindings: {},
    };
    const declaration = Effect.gen(function* () {
      const service = yield* Service("App", {
        host: props.host,
        name: props.name,
        port: 18123,
        package: ".#demo",
      });
      return yield* PublicEndpoint("Preview", {
        service,
        hostname: props.hostname,
        zoneId: "a".repeat(32),
        tunnelId,
        adoptDns,
      });
    }).pipe(Effect.provideService(Stack, stack));
    // Only collect declarations. No provider operations or credentials are needed.
    await Effect.runPromise(declaration as Effect.Effect<unknown>);
    const resources = stack.resources as Record<
      string,
      { Adopt?: boolean; Props: Record<string, unknown> }
    >;
    expect(Object.keys(resources)).toEqual([
      "App",
      "PreviewRoute",
      "PreviewDNS",
    ]);
    expect(resources.PreviewRoute.Props).toMatchObject({
      host: "target",
      name: "demo",
      hostname: props.hostname,
    });
    expect(resources.PreviewDNS.Props).toMatchObject({
      type: "CNAME",
      proxied: true,
      ttl: "1",
      content: tunnelId + ".cfargotunnel.com",
    });
    expect(resources.PreviewDNS.Adopt).toBe(adoptDns);
    expect(resources.PreviewRoute.Adopt).toBeUndefined();
    expect(resources.PreviewDNS.Props.name).toMatchObject({
      identifier: "hostname",
      expr: { src: { LogicalId: "PreviewRoute" } },
    });
    expect(resources.PreviewRoute.Props.release).toMatchObject({
      identifier: "storePath",
      expr: { src: { LogicalId: "App" } },
    });
  },
);

test("route lifecycle scopes SSH changes to one owner and hostname", async () => {
  const calls: string[][] = [];
  const p = routeLifecycle(async (_, args) => {
    calls.push(args);
    return args[6] === "status" ? "demo" : "";
  });
  const args = { news: props, olds: props, instanceId: "instance" };
  await Effect.runPromise(p.reconcile(args as never));
  expect(await Effect.runPromise(p.read!(args as never))).toEqual({
    name: "demo",
    hostname: props.hostname,
  });
  await Effect.runPromise(p.delete!(args as never));
  expect(calls.map((a) => a[6])).toEqual(["put", "status", "remove"]);
  expect(new Set(calls.map((a) => a[9])).size).toBe(1);
  expect(calls[0].slice(7, 9)).toEqual([props.hostname, props.name]);
});

test("reject wildcards, shell syntax and path traversal before SSH", async () => {
  let called = false;
  const p = routeLifecycle(async () => {
    called = true;
    return "";
  });
  for (const hostname of [
    "*.example.org",
    "bad;id.example.org",
    "../etc/passwd",
    "a..org",
    "-a.example.org",
  ]) {
    const result = await Effect.runPromise(
      Effect.exit(
        p.reconcile({
          news: { ...props, hostname },
          instanceId: "id",
        } as never),
      ),
    );
    expect(result._tag).toBe("Failure");
  }
  expect(called).toBe(false);
});
