{ pkgs }:
let
  src = pkgs.lib.cleanSource ../cli;
in pkgs.buildNpmPackage {
  pname = "alchemy-nix-tools";
  version = "0.0.1";
  inherit src;
  npmDeps = pkgs.importNpmLock { npmRoot = src; };
  npmConfigHook = pkgs.importNpmLock.npmConfigHook;
  npmFlags = [ "--ignore-scripts" ];
  nativeBuildInputs = [ pkgs.bun ];
  buildPhase = ''
    bun build main.ts router.ts --target=bun --outdir="$out"
  '';
  dontInstall = true;
}
