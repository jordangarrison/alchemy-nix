import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Resource } from "alchemy";
import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Effect, Layer } from "effect";
import { Route, routeLifecycle } from "./endpoint.js";
export { PublicEndpoint } from "./endpoint.js";

export interface Props {
  host: string;
  name: string;
  package: string;
  port: number;
  healthPath?: string;
}

interface Release {
  storePath: string;
  active: boolean;
  port: number;
  healthPath?: string;
}

export interface Service extends Resource<"Nix.Service", Props, Release> {}
export const Service = Resource<Service>("Nix.Service");

const execute = promisify(execFile);
type Run = (command: string, args: string[]) => Promise<string>;
const run: Run = async (command, args) =>
  (await execute(command, args, { maxBuffer: 16 * 1024 * 1024 })).stdout.trim();

function checkPath(path: string) {
  if (!/^\/nix\/store\/[a-z0-9]{32}-[a-zA-Z0-9+._=-]+$/.test(path))
    throw new Error("Expected a single Nix store path");
  return path;
}

export function lifecycle(exec: Run) {
  function remote(
    { host, name, port, healthPath = "/health" }: Props,
    action: string,
    path?: string,
  ) {
    if (
      !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(host) ||
      !/^[a-z][a-z0-9-]{0,21}$/.test(name)
    )
      throw new Error("Invalid SSH alias or application name");
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw new Error("Expected a port from 1024 to 65535");
    if (!/^\/[a-zA-Z0-9._/-]{0,255}$/.test(healthPath))
      throw new Error("Invalid health path");
    return exec("ssh", [
      "-oBatchMode=yes",
      host,
      "sudo",
      "-n",
      "/run/current-system/sw/bin/alchemy-nix",
      action,
      name,
      ...(path ? [checkPath(path), String(port)] : []),
      ...(action === "activate" && healthPath !== "/health"
        ? [healthPath]
        : []),
    ]);
  }

  async function inspect(props: Props) {
    const status = await remote(props, "status");
    if (status === "absent") return undefined;
    const [path, state, port, healthPath = "/health"] = status.split("\n");
    return {
      storePath: checkPath(path),
      active: state === "active",
      port: Number(port),
      healthPath,
    };
  }

  return Service.Provider.of({
    list: () => Effect.succeed([]),
    read: ({ olds }) => Effect.tryPromise(() => inspect(olds)),
    diff: ({ olds, news, output }) =>
      Effect.tryPromise(async () => {
        if (!isResolved(news)) return;
        if (olds.host !== news.host || olds.name !== news.name)
          return { action: "replace" as const };
        const path = await exec("nix", [
          "eval",
          "--raw",
          "--apply",
          "pkg: pkg.outPath",
          "--",
          news.package,
        ]);
        return {
          action:
            output?.active &&
            output.port === news.port &&
            (output.healthPath ?? "/health") ===
              (news.healthPath ?? "/health") &&
            output.storePath === checkPath(path)
              ? ("noop" as const)
              : ("update" as const),
        };
      }),
    reconcile: ({ news }) =>
      Effect.tryPromise(async () => {
        const current = await inspect(news);
        const path = checkPath(
          await exec("nix", [
            "build",
            "--no-link",
            "--print-out-paths",
            "--",
            news.package,
          ]),
        );
        if (
          current?.active &&
          current.port === news.port &&
          (current.healthPath ?? "/health") ===
            (news.healthPath ?? "/health") &&
          current.storePath === path
        )
          return current;
        await exec("nix", ["copy", "--to", `ssh://${news.host}`, path]);
        await remote(news, "activate", path);
        const result = await inspect(news);
        if (
          !result?.active ||
          result.port !== news.port ||
          (result.healthPath ?? "/health") !== (news.healthPath ?? "/health") ||
          result.storePath !== path
        )
          throw new Error("Release verification failed");
        return result;
      }),
    delete: ({ olds, output }) =>
      Effect.tryPromise(async () => {
        await remote(olds, "remove", output.storePath);
      }),
  });
}

export const providers = () =>
  Layer.merge(
    Provider.succeed(Service, lifecycle(run)),
    Provider.succeed(Route, routeLifecycle(run)),
  );
