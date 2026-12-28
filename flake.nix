{
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  outputs = { self, nixpkgs }: let
    pkgs = nixpkgs.legacyPackages.x86_64-linux;
  in {
    nixosModules.default = ./nix/module.nix;
    packages.x86_64-linux.cli = import ./nix/cli.nix { inherit pkgs; };
    packages.x86_64-linux.demo = import ./nix/demo.nix { inherit pkgs; };
    checks.x86_64-linux.deploy = pkgs.testers.runNixOSTest (import ./tests/vm.nix);
  };
}
