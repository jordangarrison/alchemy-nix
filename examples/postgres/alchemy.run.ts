import { postgresState } from "@alchemy.run/sql/PostgresState";
import * as Alchemy from "alchemy";
import { Config, Effect } from "effect";
import * as Nix from "alchemy-nix";

export default Alchemy.Stack(
  "Demo",
  {
    providers: Nix.providers(),
    state: postgresState({ url: Config.Redacted("STATE_DATABASE_URL") }),
  },
  Effect.gen(function* () {
    const demo = yield* Nix.Service("Demo", {
      host: "demo-server",
      name: "demo",
      port: 18123,
      package: ".#demo",
    });
    return { release: demo.storePath };
  }),
);
