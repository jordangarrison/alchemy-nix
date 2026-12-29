# Public HTTP endpoints

[Example stack](alchemy.run.ts) uses Alchemy's Cloudflare DNS provider and an
existing locally managed Cloudflare Tunnel. The connector and its credentials
stay on the host. The deployer needs Cloudflare credentials for the target
zone, SSH access and the usual Nix deployment permissions.

## Prepare the host once

Choose a hostname suffix reserved for this router. Verify that the zone and
tunnel belong to the same Cloudflare account and that the edge certificate
covers each hostname. A single-level wildcard certificate for example.com
does not cover demo.apps.example.com.

Add a loopback listener and one ingress entry to the existing tunnel.

```nix
services.alchemy.routerPort = 18000;
services.cloudflared.tunnels."<existing-tunnel-uuid>".ingress = {
  "*.apps.example.com" = "http://127.0.0.1:18000";
};
```

Keep the tunnel's existing credentials, other ingress entries and final 404.
Preserve the incoming Host header. This wildcard is a tunnel rule. Do not
create a wildcard DNS record. Each endpoint gets an exact DNS name.

Cloudflared uses the first matching rule. If any existing hostname overlaps,
keep its exact match ahead of the wildcard. With this flake's nixpkgs, put
the exact match in attribute-set form (`{ service = "http://localhost:4000"; }`)
and the wildcard in string form. Check the generated configuration with
`cloudflared tunnel ingress validate` and `cloudflared tunnel ingress rule`
for both old and new names before switching. See the
[ingress documentation](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/configuration-file/)
and [tunnel DNS routing](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/routing-to-tunnel/dns/).

## Deploy

Use the same alchemy-nix revision on the host and deployer. From the repository
root, install the locked dependencies and build the provider. Configure the
Alchemy Cloudflare provider with zone read and DNS edit access through your
credential manager. Set `CLOUDFLARE_ZONE_ID` and `CLOUDFLARE_TUNNEL_ID` and edit
the example's SSH alias, hostname, service name and port. The example uses
local state. For multiple deployers use [PostgreSQL](../postgres/README.md).

```sh
bun install --frozen-lockfile
bun run build
bun alchemy plan examples/cloudflare/alchemy.run.ts --stage staging
bun alchemy deploy examples/cloudflare/alchemy.run.ts --stage staging
```

The service must activate before the route can bind. The route supplies the
name for a proxied CNAME to `<tunnel-id>.cfargotunnel.com`. The stack never
writes tunnel configuration. Test locally on the host and then through DNS.

```sh
curl -fsS -H 'Host: demo.apps.example.com' http://127.0.0.1:18000/health
curl -fsS https://demo.apps.example.com/health
```

For an existing site, check the zone, record type, proxy status and exact
tunnel target first. Set `adoptDns: true` only on the endpoint you intend to
take over. The provider can repoint an existing CNAME even if its target
differs. Remove the flag after adoption. Keep the old exact ingress rule in
place until the new local route passes its check. Then remove that exception
and verify the public URL. Keep a backup of the previous configuration.

## Lifecycle and limits

- Destroy removes the DNS record (including an adopted record), then the route,
  then the service if the stack also removes it. Persistent app data stays.
  DNS, route and service operations are separate. Check the plan and retry
  after a partial failure.
- Routes follow committed service ports through updates and rollback. Unknown
  names return 404. The CLI rejects conflicting owners, stale route deletes
  and service removal while a hostname is bound. Keep the state store backed up.
- The router handles HTTP on loopback. It does not terminate TLS, authenticate
  users or support WebSocket upgrades. Treat every bound service as public.
  Trusted deployers share the host and can manage all services. Ownership
  checks protect against accidental conflicts between stacks.
