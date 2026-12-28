# Shared PostgreSQL state for Alchemy

Use the same database, stack name and stage on every deployer. Alchemy stores
resource records and stack outputs in PostgreSQL and takes an advisory lock per
stack and stage. This is separate from application data and the NixOS release
registry. The host can still boot its committed releases when PostgreSQL is down.

## Prepare PostgreSQL

Start with an existing PostgreSQL server and a working local administrator
connection. Review [setup.sql](setup.sql), then run it once on the database
host. It creates a database and login named `alchemy_state`. A database
administrator owns the database. The login owns a dedicated schema and can
connect to the database. The script stops on name collisions.

```sh
sudo -u postgres psql -X -d postgres -f examples/postgres/setup.sql
```

Configure authentication separately. Use a restricted account and a trusted
network path. The script does not set passwords, change authentication rules
or open ports. For direct TCP connections, supply a verified TLS connection
URL via your secret manager as `STATE_DATABASE_URL`. Keep state and URLs out
of version control. Include the database in backups and test recovery.

## Use a shared stack

Run from this repository with Bun, Nix and your target's SSH alias configured.
The example uses the SQL and Effect PostgreSQL packages in the lockfile.
Set the deployment host in [alchemy.run.ts](alchemy.run.ts). Every machine
needs the same flake, target name, build capability and SSH permissions.

```sh
bun install --frozen-lockfile
bun run build
bun alchemy plan examples/postgres/alchemy.run.ts --stage staging
```

For existing apps, copy the original stage **before** deploying. A missing
database URL must fail the command. Never silently switch to local state.

## Optional SSH transport

[with-state](with-state) forwards a private Unix socket through OpenSSH to
`/run/postgresql/.s.PGSQL.5432`. It does not listen on a TCP port. The SSH
account must be allowed to forward sockets and authenticate to PostgreSQL as
`alchemy_state` through the remote socket, for example via a peer mapping.
Verify the SSH host key first. Use only trusted operators. Forwarding a socket
gives the client the database access of that remote connection. Never enable
broad trust authentication to make this work.

```sh
examples/postgres/with-state db-host \
  bun alchemy plan examples/postgres/alchemy.run.ts --stage staging
```

The wrapper sets the URL for its child and closes the tunnel on exit.
Use the same wrapper for deploy, destroy, state inspection and migration.
Run the command without the wrapper when using a direct database URL.

## Copy one existing local stage

Pause deployments and back up the source and destination first. Run in the
original working directory with the original local state available. This
example handles standard, unencrypted local state only. Do not use it for
secret-bearing stacks without configuring state encryption at both ends.
See [Alchemy state stores](https://alchemy.run/state-store/).

```sh
examples/postgres/with-state db-host \
  bun examples/postgres/copy-stage.ts Demo staging
examples/postgres/with-state db-host \
  bun alchemy state list --config examples/postgres/alchemy.run.ts --recursive
examples/postgres/with-state db-host \
  bun alchemy plan examples/postgres/alchemy.run.ts --stage staging
```

The copy uses Alchemy's local and PostgreSQL store APIs. It refuses an empty
source or a nonempty destination, copies resource records and the stack
output, and verifies the values by reading them back. Writes are sequential,
not transactional. A failure can leave partial state. Inspect it and recover
from the backup before retrying. The original files stay in place.

Check for an unchanged plan from a second machine before resuming deployments.
Keep the local copy as a snapshot only. Once PostgreSQL receives new writes,
the old files are stale and must not drive deployments.
