{ pkgs, ... }:
let
  good = import ../nix/demo.nix { inherit pkgs; };
  bad = pkgs.writeShellScriptBin "start" "exit 1";
  machine = pkgs.nixos ({ modulesPath, ... }: {
    imports = [ (modulesPath + "/virtualisation/qemu-vm.nix") ../nix/module.nix ];
    system.stateVersion = "25.11";
    services.alchemy = { enable = true; routerPort = 18000; deployUsers = [ "deploy" ]; };
    users.users.deploy.isNormalUser = true;
    virtualisation = {
      additionalPaths = [ good bad ];
      writableStore = true;
      graphics = false;
      memorySize = 2048;
      cores = 2;
    };
    specialisation.rebuilt.configuration.environment.etc."rebuilt".text = "yes";
    systemd.services."serial-getty@ttyS0".enable = false;
    systemd.services.release-test = {
      wantedBy = [ "multi-user.target" ];
      after = [ "alchemy-restore.service" "alchemy-router.service" "nix-daemon.socket" "systemd-user-sessions.service" ];
      restartIfChanged = false;
      unitConfig = { SuccessAction = "poweroff"; FailureAction = "poweroff"; };
      path = [ pkgs.nix pkgs.util-linux pkgs.curl ];
      script = ''
        exec >/dev/ttyS0 2>&1
        export GOOD=$(cat /tmp/shared/good)
        export BAD=$(cat /tmp/shared/bad)
        phase=1
        if test -f /var/lib/test-phase; then phase=$(cat /var/lib/test-phase); fi
        PHASE=$phase ${pkgs.bun}/bin/bun ${./vm.ts}
        echo "$((phase + 1))" > /var/lib/test-phase
        echo "release-phase-$phase-passed"
      '';
    };
  });
in pkgs.runCommand "alchemy-release" { requiredSystemFeatures = [ "kvm" ]; } ''
  set -o pipefail
  export NIX_DISK_IMAGE=$PWD/machine.qcow2
  # Pass paths outside the system closure so the registry must root the release.
  export SHARED_DIR=$PWD/fixtures
  mkdir "$SHARED_DIR"
  echo ${good} > "$SHARED_DIR/good"
  echo ${bad} > "$SHARED_DIR/bad"
  for phase in 1 2 3; do
    timeout 180 ${machine.config.system.build.vm}/bin/run-*-vm | tr -d "\r" | tee boot.log
    grep -q "release-phase-$phase-passed" boot.log
  done
  touch "$out"
''
