# alchemy-nix

Deploy a Nix package to a NixOS host with Alchemy v2. Install the host module
once. Each app declares its name, package and port in its own Alchemy stack.
The host starts committed releases at boot without contacting the deployer.

## Prepare a host

Import this flake's `nixosModules.default` and configure a trusted account.

```nix
services.alchemy = {
  enable = true;
  deployUsers = [ "deploy" ];
};
```

Apply this change through your normal NixOS process. Provide SSH access, a
verified host key and permission to import the closure via `nix copy`. For
local builds arrange signing and trust the signing public key on the target.
The module neither signs builds nor adds Nix trusted users.

Every deployer can deploy code to every app and read its logs and data.
Use a single trust domain. Reserve the `an-` user and group prefix for the
dynamic service identities. Keep untrusted PRs off this host. This prototype
does not sandbox network traffic, enforce resource quotas or manage secrets.

This replaces the prototype's per-app module and helper. Migrate both ends
together. Inventory old services and back up their data before migration.
The new registry does not import old GC roots, units or state directories.

## Public HTTP endpoints

Use [PublicEndpoint](examples/cloudflare/README.md) to bind a hostname to a
service and manage its Cloudflare DNS record. Routing is disabled by default.
Existing SSH-only stacks need no tunnel or Cloudflare credentials.

## Deploy from this repository

Use Bun and Nix with flakes enabled on x86_64-linux. Configure the SSH alias
`demo-server` for the deployment account. Run from the repository root.

```sh
bun install --frozen-lockfile
bun run build
bun alchemy plan examples/alchemy.run.ts
bun alchemy deploy examples/alchemy.run.ts
ssh demo-server curl -fsS http://127.0.0.1:18123/health
```

See [the demo stack](examples/alchemy.run.ts). Choose a unique app name per
host across all stacks and stages. Use 1–22 lowercase ASCII letters, digits
or hyphens starting with a letter. Assign a free port from 1024 to 65535.
The flake package needs one output with executable `bin/start`. Read `PORT`
and listen on loopback. Use `STATE_DIRECTORY` for durable files.
The default example uses local state. Keep it on the deployment machine.
For multiple machines or CI, follow the [PostgreSQL setup and migration
guide](examples/postgres/README.md).

## Health checks

The activation check sends a GET request to `127.0.0.1` on the app port.
It defaults to `/health`. Set `healthPath` to use an existing readiness endpoint.

```ts
yield* Nix.Service("Hub", {
  host: "demo-server",
  name: "hub",
  package: ".#hub",
  port: 18124,
  healthPath: "/api/hub/health",
});
```

Use a path starting with a slash, up to 256 characters, with ASCII letters,
digits, slashes, dots, underscores or hyphens. URLs and query strings are
rejected. The probe checks HTTP success with curl, without inspecting the
response body. Use an endpoint that returns a 4xx or 5xx when unready.
Changing the path triggers a release. Rollback reuses the previous path.
Update the host module and provider together before using a custom path.

## Operate directly on the host

```sh
sudo alchemy-nix list
sudo alchemy-nix status demo
sudo alchemy-nix logs demo
sudo alchemy-nix generations demo
sudo alchemy-nix rollback demo
```

Status prints the store path, systemd state and port, followed by any custom health path, or `absent`. Generations
lists current then previous. Rollback swaps them after a successful health
check. Update your stack too or the next deploy can reapply the newer release.

The host serializes changes and restarts only the selected unit. A failed
health check triggers an attempt to restart the old release. Expect brief
downtime. Rollback cannot reverse changes to application data. The host stores
committed releases in `/var/lib/alchemy-nix` and keeps current and previous
outputs rooted under `/nix/var/nix/gcroots/alchemy-nix`. The restore service
reconstructs runtime files and queues systemd instances at boot.

## Destroy and recovery

```sh
bun alchemy destroy examples/alchemy.run.ts
```

Destroy removes the app from boot restoration, stops its unit and releases
its package roots. The registry keeps a removed marker. The directory
`/var/lib/alchemy-data-demo` remains. **Deploying the same name again gives
the new app access to that data.** Use distinct names for unrelated apps.
There is no automatic purge, backup or database restore. Back up application
data independently, using consistent database snapshots where appropriate.

## Preview and CI design ideas

These features are future work.

- Allocate a distinct name, port and Alchemy stage per repository and PR.
  Remove the proxy route before stopping the app. A wildcard DNS record and
  a default 404 handler can answer retired URLs without pointing to a reused
  port. Use 410 for an explicit expired page, or remove DNS for no resolution.
- On PR close, run a trusted cleanup workflow. Add an expiry sweep for missed
  events. Give preview data a separate retention policy and verify backups
  before purging anything.
- Build in disposable GitHub Actions runners. Deploy approved revisions from
  a protected environment with shared Alchemy state and serialized updates.
  Isolate preview hosts from production. Never run untrusted PR code with
  production deployment privileges.

## Host CLI development

The host CLI uses Effect CLI and Bun. Nix builds a standalone JavaScript
bundle from `cli/main.ts` using `cli/package-lock.json`. The wrapper runs it
from a fixed directory with a clean environment. The deployer still calls
the same commands over SSH. Existing registry files and release roots work
without migration.

Keep the CLI dependencies aligned with the root Bun project. After changing
`cli/package.json`, run `npm install --package-lock-only --ignore-scripts` in
`cli/`, then run `nix build .#cli` at the repository root.

## Tests

```sh
bun install --frozen-lockfile
bun run build
bun run typecheck
bun test
nix flake check
```

The Bun tests cover provider commands and host input validation. The VM runs
the TypeScript checks in `tests/vm.ts` over three boots of one disk. It needs
KVM. It boots two apps again, runs Nix garbage collection, activates a second
NixOS configuration, tests rollback, removes one app and checks the surviving
app and retained data after another boot.
