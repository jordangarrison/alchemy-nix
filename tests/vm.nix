{ pkgs, ... }:
let
  good = import ../nix/demo.nix { inherit pkgs; };
  bad = pkgs.writeShellScriptBin "start" "exit 1";
in {
  name = "alchemy-release";
  nodes.machine = {
    imports = [ ../nix/module.nix ];
    services.alchemy = { enable = true; deployUsers = [ "deploy" ]; };
    users.users.deploy.isNormalUser = true;
    virtualisation.additionalPaths = [ good bad ];
    virtualisation.writableStore = true;
    specialisation.rebuilt.configuration.environment.etc."rebuilt".text = "yes";
  };
  testScript = ''
    def cli(args):
        return "su - deploy -c 'sudo -n /run/current-system/sw/bin/alchemy-nix " + args + "'"

    def healthy(port):
        machine.wait_until_succeeds(f"curl -fsS http://127.0.0.1:{port}/health")

    def reboot():
        machine.shutdown()
        machine.start()
        machine.wait_for_unit("multi-user.target")

    machine.wait_for_unit("multi-user.target")
    machine.succeed(cli("activate alpha ${good} 18123"))
    machine.succeed(cli("activate alpha ${good} 18123"))
    machine.succeed(cli("activate beta ${good} 18124 /health"))
    machine.fail(cli("activate gamma ${good} 18126 https://invalid"))
    machine.succeed(cli("activate gamma ${good} 18126 /"))
    assert machine.succeed(cli("status gamma")).splitlines()[-1] == "/"
    machine.succeed(cli("remove gamma ${good} 18126"))
    machine.fail(cli("activate gamma ${good} 18124"))
    invocation = "systemctl show -p InvocationID --value alchemy@alpha"
    before = machine.succeed(invocation)
    machine.fail(cli("activate alpha ${bad} 18125"))
    healthy(18123)
    assert machine.succeed(invocation) != before
    machine.succeed("touch /var/lib/alchemy-data-alpha/retained")
    reboot()
    healthy(18123)
    healthy(18124)
    machine.succeed("nix-store --gc")
    machine.succeed("nix-store --query --roots ${good} | grep alchemy-nix/alpha-current")
    machine.succeed("/run/current-system/specialisation/rebuilt/bin/switch-to-configuration test")
    machine.succeed("test -f /etc/rebuilt")
    healthy(18123)
    healthy(18124)
    machine.succeed(cli("activate alpha ${good} 18125"))
    healthy(18125)
    machine.succeed(cli("rollback alpha"))
    healthy(18123)
    machine.succeed(cli("list"), cli("logs alpha"), cli("generations alpha"))
    machine.fail(cli("remove alpha ${good} 18125"))
    machine.succeed(cli("remove alpha ${good} 18123"))
    machine.succeed(cli("remove alpha ${good} 18123"))
    reboot()
    healthy(18124)
    machine.fail("systemctl is-active alchemy@alpha")
    machine.succeed("test -f /var/lib/alchemy-data-alpha/retained")
    assert machine.succeed(cli("status alpha")).strip() == "absent"
  '';
}
