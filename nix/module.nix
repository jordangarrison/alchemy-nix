{ config, lib, pkgs, ... }:
let
  inherit (lib) mkOption types;
  cfg = config.services.alchemy;
  cli = import ./cli.nix { inherit pkgs; };
in {
  options.services.alchemy = {
    enable = lib.mkEnableOption "persistent Alchemy applications";
    routerPort = mkOption {
      type = types.nullOr types.port;
      default = null;
      description = "Loopback HTTP listener for Alchemy public endpoints. Null disables routing.";
    };
    deployUsers = mkOption { type = types.listOf types.str; default = []; };
  };

  config = lib.mkIf cfg.enable {
    environment.systemPackages = [ cli ];
    systemd.services.alchemy-router = lib.mkIf (cfg.routerPort != null) {
      wantedBy = [ "multi-user.target" ];
      after = [ "alchemy-restore.service" ];
      environment.PORT = toString cfg.routerPort;
      serviceConfig = {
        ExecStart = "${pkgs.bun}/bin/bun --no-env-file --no-install ${import ./bundle.nix { inherit pkgs; }}/router.js";
        Restart = "on-failure";
        DynamicUser = true;
        ProtectSystem = "strict";
        ProtectHome = true;
        PrivateTmp = true;
      };
    };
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
