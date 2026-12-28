{ pkgs }:
let
  bundle = import ./bundle.nix { inherit pkgs; };
in pkgs.writeShellApplication {
  name = "alchemy-nix";
  runtimeInputs = [ pkgs.systemd pkgs.nix pkgs.curl pkgs.util-linux ];
  inheritPath = false;
  text = ''
    cd /
    exec ${pkgs.coreutils}/bin/env -i PATH="$PATH" HOME=/root \
      ALCHEMY_NIX_CLI=${builtins.placeholder "out"}/bin/alchemy-nix \
      ${pkgs.bun}/bin/bun --no-env-file --no-install ${bundle}/main.js "$@"
  '';
}
