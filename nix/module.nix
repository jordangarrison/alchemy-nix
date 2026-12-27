{ config, lib, pkgs, ... }:
let
  inherit (lib) mkOption types;
  cfg = config.services.alchemy;
  cli = pkgs.writeShellApplication {
    name = "alchemy-nix";
    runtimeInputs = [ pkgs.systemd pkgs.nix pkgs.curl ];
    text = ''
      exec ${pkgs.python3}/bin/python3 -I ${./runtime.py} "$@"
    '';
  };
in {
  options.services.alchemy = {
    enable = lib.mkEnableOption "persistent Alchemy applications";
    deployUsers = mkOption { type = types.listOf types.str; default = []; };
  };

  config = lib.mkIf cfg.enable {
    environment.systemPackages = [ cli ];
    security.sudo.extraRules = lib.optional (cfg.deployUsers != []) {
      users = cfg.deployUsers;
      commands = [{
        command = "/run/current-system/sw/bin/alchemy-nix";
        options = [ "NOPASSWD" ];
      }];
    };

    systemd.services."alchemy@" = {
      description = "Alchemy application %i";
      unitConfig.ConditionPathExists = "/run/alchemy-nix/%i/current/bin/start";
      serviceConfig = {
        ExecStart = "/run/alchemy-nix/%i/current/bin/start";
        EnvironmentFile = "/run/alchemy-nix/%i/environment";
        DynamicUser = true;
        User = "an-%i";
        StateDirectory = "alchemy-data-%i";
        StateDirectoryMode = "0700";
        Restart = "on-failure";
        RestartSec = 2;
        NoNewPrivileges = true;
        ProtectSystem = "strict";
        PrivateTmp = true;
      };
    };

    systemd.services.alchemy-restore = {
      description = "Restore committed Alchemy applications";
      wantedBy = [ "multi-user.target" ];
      after = [ "local-fs.target" ];
      serviceConfig = {
        Type = "oneshot";
        RemainAfterExit = true;
        ExecStart = "${lib.getExe cli} restore";
      };
    };
  };
}
