import { validateTarget } from "./arguments.js";
import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Effect, Option } from "effect";
import { Argument, Command } from "effect/cli";
import {
  all,
  change,
  check,
  command,
  inspect,
  route,
  locked,
  unit,
  type Change,
} from "./registry.js";

function run(work: () => void | Promise<void>) {
  return Effect.tryPromise({
    try: async () => work(),
    catch: (error) => error,
  });
}

const name = Argument.String("name");
const target = {
  name,
  path: Argument.String("path"),
  port: Argument.String("port"),
};
const health = Argument.optional(Argument.String("health-path"));

function dispatch(worker: boolean, request: Change, args: string[]) {
  return run(() => {
    if (request.action === "rollback") unit(request.name);
    else validateTarget(request.name, args[0], args[1], args[2]);
    if (worker) return locked(() => change(request));
    const cli = process.env.ALCHEMY_NIX_CLI;
    check(cli, "missing ALCHEMY_NIX_CLI");
    command(
      "systemd-run",
      "--quiet",
      "--wait",
      "--",
      cli,
      "worker",
      request.action,
      request.name,
      ...args,
    );
  });
}

function mutations(worker: boolean) {
  return [
    Command.make(
      "activate",
      { ...target, health },
      ({ name, path, port, health }) => {
        const healthPath = Option.getOrElse(health, () => "/health");
        const release = {
          path,
          port: Number(port),
          ...(healthPath === "/health" ? {} : { healthPath }),
        };
        return dispatch(worker, { action: "activate", name, release }, [
          path,
          port,
          ...Option.toArray(health),
        ]);
      },
    ),
    Command.make("remove", target, (args) =>
      dispatch(worker, { action: "remove", ...args }, [args.path, args.port]),
    ),
    Command.make("rollback", { name }, ({ name }) =>
      dispatch(worker, { action: "rollback", name }, []),
    ),
  ] as const;
}

const cli = Command.make("alchemy-nix").pipe(
  Command.withSubcommands([
    ...mutations(false),
    Command.make(
      "route",
      {
        action: Argument.String("action"),
        hostname: Argument.String("hostname"),
        name,
        owner: Argument.String("owner"),
      },
      ({ action, hostname, name, owner }) =>
        run(() => locked(() => route(action, hostname, name, owner))),
    ),
    Command.make("worker").pipe(Command.withSubcommands(mutations(true))),
    Command.make("list", {}, () => run(() => locked(() => all("list")))),
    Command.make("restore", {}, () => run(() => locked(() => all("restore")))),
    Command.make("status", { name }, ({ name }) =>
      run(() => locked(() => inspect("status", name))),
    ),
    Command.make("generations", { name }, ({ name }) =>
      run(() => locked(() => inspect("generations", name))),
    ),
    Command.make("logs", { name }, ({ name }) =>
      run(() =>
        command("journalctl", "--no-pager", "-n", "100", "-u", unit(name)),
      ),
    ),
  ]),
);

// The privileged interface accepts only positional arguments. Disable global CLI flags.
const args = process.argv.slice(2);
const program = Effect.gen(function* () {
  yield* run(() => {
    check(process.geteuid?.() === 0, "run with sudo");
    check(args.length > 0 && !args.some((arg) => arg.startsWith("-")));
    check(args[0] !== "worker" || args.length > 1);
  });
  yield* Command.runWith(cli, { version: "0.0.1", renderErrors: false })(args);
});
BunRuntime.runMain(
  program.pipe(
    Effect.provide(BunServices.layer),
    Effect.catch((error) =>
      Effect.sync(() => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }),
    ),
  ),
);
