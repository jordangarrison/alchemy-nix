{ pkgs }:
pkgs.writeShellScriptBin "start" ''
  exec ${pkgs.bun}/bin/bun --no-env-file --no-install ${./demo.ts}
''
