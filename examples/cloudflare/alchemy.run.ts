import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Nix from "alchemy-nix";
import { Config, Effect, Layer } from "effect";

export default Alchemy.Stack(
  "PublicDemo",
  {
    providers: Layer.merge(Nix.providers(), Cloudflare.providers()),
    state: Alchemy.localState(),
  },
  Effect.gen(function* () {
    const service = yield* Nix.Service("App", {
      host: "demo-server",
      name: "demo",
      port: 18123,
      package: ".#demo",
    });
    return yield* Nix.PublicEndpoint("Website", {
      service,
      hostname: "demo.apps.example.com",
      zoneId: yield* Config.String("CLOUDFLARE_ZONE_ID"),
      tunnelId: yield* Config.String("CLOUDFLARE_TUNNEL_ID"),
    });
  }),
);
