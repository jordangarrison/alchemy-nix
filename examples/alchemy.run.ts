import * as Alchemy from "alchemy";
import { Effect } from "effect";
import * as Nix from "alchemy-nix";

export default Alchemy.Stack(
  "Demo",
  { providers: Nix.providers(), state: Alchemy.localState() },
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
