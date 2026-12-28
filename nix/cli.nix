{ pkgs }:
pkgs.writeShellApplication {
    name = "alchemy-nix";
    runtimeInputs = [ pkgs.systemd pkgs.nix pkgs.curl ];
    text = ''
      export ALCHEMY_NIX_CLI=${builtins.placeholder "out"}/bin/alchemy-nix
      exec ${pkgs.python3}/bin/python3 -I ${./runtime.py} "$@"
    '';
  }
