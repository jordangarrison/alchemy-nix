import { createHash } from "node:crypto";
import { Resource } from "alchemy";
import { adopt } from "alchemy/AdoptPolicy";
import { isResolved } from "alchemy/Diff";
import { Effect } from "effect";
import type { Service } from "./index.js";

interface Binding {
  host: string;
  name: string;
  hostname: string;
  release: string;
}
export interface Route extends Resource<
  "Nix.Route",
  Binding,
  { hostname: string; name: string }
> {}
export const Route = Resource<Route>("Nix.Route");

function validateHostname(host: string) {
  if (
    host.length > 243 ||
    !host.includes(".") ||
    !host
      .split(".")
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  )
    throw new Error("Expected an exact lowercase hostname");
}

export function routeLifecycle(
  exec: (command: string, args: string[]) => Promise<string>,
) {
  function remote(action: string, props: Binding, instanceId: string) {
    const { host, hostname, name } = props;
    validateHostname(hostname);
    if (
      !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(host) ||
      !/^[a-z][a-z0-9-]{0,21}$/.test(name) ||
      !instanceId
    )
      throw new Error("Invalid endpoint target");
    const owner = createHash("sha256").update(instanceId).digest("hex");
    return exec("ssh", [
      "-oBatchMode=yes",
      host,
      "sudo",
      "-n",
      "/run/current-system/sw/bin/alchemy-nix",
      "route",
      action,
      hostname,
      name,
      owner,
    ]);
  }
  return Route.Provider.of({
    list: () => Effect.succeed([]),
    read: ({ olds, instanceId }) =>
      Effect.tryPromise(async () => {
        const name = await remote("status", olds, instanceId);
        if (name === "-") return undefined;
        if (!/^[a-z][a-z0-9-]{0,21}$/.test(name))
          throw new Error("Invalid route response");
        return { name, hostname: olds.hostname };
      }),
    diff: ({ olds, news, output }) =>
      Effect.tryPromise(async () => {
        if (!isResolved(news)) return;
        if (olds.host !== news.host || olds.hostname !== news.hostname)
          return { action: "replace" };
        return { action: output?.name === news.name ? "noop" : "update" };
      }),
    reconcile: ({ news, instanceId }) =>
      Effect.tryPromise(async () => {
        await remote("put", news, instanceId);
        return { name: news.name, hostname: news.hostname };
      }),
    delete: ({ olds, instanceId }) =>
      Effect.tryPromise(async () => {
        await remote("remove", olds, instanceId);
      }),
  });
}

export interface EndpointProps {
  service: Service;
  hostname: string;
  zoneId: string;
  tunnelId: string;
  /** Take ownership of an existing CNAME after verifying its target. */
  adoptDns?: boolean;
}

export function PublicEndpoint(id: string, props: EndpointProps) {
  return Effect.gen(function* () {
    const { service, hostname, zoneId, tunnelId } = props;
    validateHostname(hostname);
    if (
      !/^[a-f0-9]{32}$/.test(zoneId) ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(tunnelId)
    )
      throw new Error("Invalid Cloudflare zone or tunnel ID");
    const DNS = yield* Effect.promise(
      () => import("@alchemy.run/cloudflare/DNS"),
    );
    const route = yield* Route(id + "Route", {
      host: service.Props.host,
      name: service.Props.name,
      hostname,
      release: service.storePath,
    });
    const record = yield* DNS.Record(id + "DNS", {
      zoneId,
      name: route.hostname,
      type: "CNAME",
      content: tunnelId + ".cfargotunnel.com",
      proxied: true,
      ttl: "1",
    }).pipe(adopt(props.adoptDns ?? false));
    return { recordId: record.recordId, url: "https://" + hostname };
  });
}
