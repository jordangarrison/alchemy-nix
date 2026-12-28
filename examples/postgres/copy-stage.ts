import { makePostgresState } from "@alchemy.run/sql/PostgresState";
import * as BunServices from "@effect/platform-bun/BunServices";
import { makeLocalState } from "alchemy/State/LocalState";
import { Config, Effect } from "effect";
import { isDeepStrictEqual } from "node:util";

const [stack, stage] = process.argv.slice(2);
if (![stack, stage].every((s) => s && /^[A-Za-z0-9_-]+$/.test(s))) {
  throw new Error("Expected a stack name and stage");
}

const copy = Effect.gen(function* () {
  const local = yield* makeLocalState();
  const remote = yield* makePostgresState(
    { url: Config.Redacted("STATE_DATABASE_URL") },
    yield* Effect.scope,
  );
  const key = { stack, stage };
  const names = yield* local.list(key);
  if (!names.length) throw new Error("No local resources found");
  const records = yield* Effect.forEach(names, (fqn) =>
    local.get({ ...key, fqn }),
  );
  if (records.includes(undefined))
    throw new Error("Local state changed during copy");
  const output = yield* local.getOutput(key);

  // Take the destination stage lock before checking for existing records.
  const existing = yield* remote.list(key);
  if (existing.length || (yield* remote.getOutput(key)) !== undefined)
    throw new Error("Destination is not empty. Refusing to overwrite state.");

  for (const [index, fqn] of names.entries()) {
    const record = { ...key, fqn };
    const value = records[index]!;
    yield* remote.set({ ...record, value });
    if (!isDeepStrictEqual(value, yield* remote.get(record)))
      throw new Error("Resource verification failed");
  }
  if (output !== undefined) yield* remote.setOutput({ ...key, value: output });
  if (!isDeepStrictEqual(output, yield* remote.getOutput(key)))
    throw new Error("Stack output verification failed");
  console.log(
    `Verified ${stack}/${stage} (${names.length} resources and stack output)`,
  );
});

await Effect.runPromise(
  copy.pipe(Effect.scoped, Effect.provide(BunServices.layer)),
);
