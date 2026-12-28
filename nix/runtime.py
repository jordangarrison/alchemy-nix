"""Host registry. Only successful releases are eligible for boot restoration."""

import fcntl
import json
import os
import re
import socket
import sys
import time
from pathlib import Path
from subprocess import run

registry = Path("/var/lib/alchemy-nix")
roots = Path("/nix/var/nix/gcroots/alchemy-nix")
runtime = Path("/run/alchemy-nix")


def check(condition, message="invalid arguments"):
    if not condition:
        raise SystemExit(message)


def command(*args):
    run(args, check=True)


def unit(name):
    check(re.fullmatch("[a-z][a-z0-9-]{0,21}", name))
    return f"alchemy@{name}.service"


def state(name):
    return run(
        ["systemctl", "is-active", unit(name)],
        check=False,
        capture_output=True,
        text=True,
    ).stdout.strip()


def load(name):
    file = registry / name
    return json.loads(file.read_text()) if file.exists() else []


def save(name, releases):
    tmp = registry / (name + ".tmp")
    with tmp.open("w") as stream:
        json.dump(releases, stream)
        stream.flush()
        os.fsync(stream)
    tmp.replace(registry / name)
    fd = os.open(registry, os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def link(file, path):
    tmp = file.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    tmp.symlink_to(path)
    tmp.replace(file)


def pin(name, releases):
    for slot, key in enumerate(["current", "previous"]):
        file = roots / f"{name}-{key}"
        if slot < len(releases):
            link(file, releases[slot]["path"])
        else:
            file.unlink(missing_ok=True)
    (roots / f"{name}-pending").unlink(missing_ok=True)


def prepare(name, release):
    folder = runtime / name
    folder.mkdir(exist_ok=True)
    link(folder / "current", release["path"])
    (folder / "environment").write_text(f"PORT={release['port']}\n")


def start(name, release):
    prepare(name, release)
    run(["systemctl", "reset-failed", unit(name)], check=False, capture_output=True)
    command("systemctl", "restart", unit(name))
    for _ in range(15):
        if (
            state(name) == "active"
            and run(
                [
                    "curl",
                    "--disable",
                    "--noproxy",
                    "*",
                    "-fs",
                    "--max-time",
                    "2",
                    "-o",
                    "/dev/null",
                    f"http://127.0.0.1:{release['port']}{release.get('healthPath', '/health')}",
                ],
                check=False,
            ).returncode
            == 0
        ):
            return
        time.sleep(1)
    raise RuntimeError(f"{name} failed its health check")


def change(action, name, args, old):
    if action == "remove":
        check(len(args) == 2)
        if old:
            check(args == [old[0]["path"], str(old[0]["port"])], "stale removal")
        save(name, [])
        command("systemctl", "stop", unit(name))
        for file in ["environment", "current"]:
            (runtime / name / file).unlink(missing_ok=True)
        pin(name, [])
        return

    if action == "rollback":
        check(not args and len(old) == 2, "no previous generation")
        new = old[1]
    else:
        check(action == "activate")
        path, port, *health = args
        new = {"path": path, "port": int(port)}
        if health and health[0] != "/health":
            new["healthPath"] = health[0]
    if old and old[0] == new and state(name) == "active":
        return
    for other in registry.iterdir():
        if other.name != name and "." not in other.name:
            current = load(other.name)
            check(not current or current[0]["port"] != new["port"], "port taken")
    if not old or old[0]["port"] != new["port"] or state(name) != "active":
        with socket.socket() as probe:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            probe.bind(("127.0.0.1", new["port"]))
    if not old:
        save(name, [])
    link(roots / f"{name}-pending", new["path"])
    try:
        command("nix-store", "--query", "--hash", new["path"])
        check(os.access(new["path"] + "/bin/start", os.X_OK), "missing bin/start")
        try:
            start(name, new)
        except Exception:
            if old:
                start(name, old[0])
            else:
                command("systemctl", "stop", unit(name))
                (runtime / name / "current").unlink(missing_ok=True)
            raise
        save(name, old if old and old[0] == new else [new] + old[:1])
    finally:
        pin(name, load(name))


def validate(action, args):
    check(action in ("activate", "remove", "rollback"))
    if action == "activate" and len(args) == 4:
        check(re.fullmatch(r"/[a-zA-Z0-9._/-]{0,255}", args[3]), "invalid health path")
        args = args[:3]
    check(len(args) == (1 if action == "rollback" else 3))
    unit(args[0])
    if len(args) == 3:
        check(re.fullmatch(r"/nix/store/[0-9a-z]{32}-[a-zA-Z0-9+._=-]+", args[1]))
        check(args[2].isdecimal() and 1024 <= int(args[2]) <= 65535)


def main(action, *args):
    check(os.geteuid() == 0, "run with sudo")
    if action in ("activate", "remove", "rollback"):
        validate(action, args)
        command(
            "systemd-run",
            "--quiet",
            "--wait",
            "--",
            os.environ["ALCHEMY_NIX_CLI"],
            "worker",
            action,
            *args,
        )
        return
    if action == "logs":
        check(len(args) == 1)
        command("journalctl", "--no-pager", "-n", "100", "-u", unit(args[0]))
        return
    for folder in (registry, roots, runtime):
        folder.mkdir(exist_ok=True)
    with (runtime / "lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if action in ("list", "restore"):
            check(not args)
            for file in sorted(registry.iterdir()):
                name = file.name
                if "." in name:
                    continue
                service = unit(name)
                releases = load(name)
                if action == "restore":
                    pin(name, releases)
                    if releases:
                        prepare(name, releases[0])
                        command("systemctl", "--no-block", "start", service)
                elif releases:
                    print(name, state(name), releases[0]["port"], releases[0]["path"])
                else:
                    print(name, "removed")
            return
        if action == "worker":
            validate(args[0], args[1:])
            operation, name, *params = args
            unit(name)
            change(operation, name, params, load(name))
            return
        check(len(args) == 1)
        name = args[0]
        unit(name)
        releases = load(name)
        if action == "generations":
            print(json.dumps(releases, indent=2))
        elif action == "status":
            if releases:
                print(releases[0]["path"], state(name), releases[0]["port"], sep="\n")
                if "healthPath" in releases[0]:
                    print(releases[0]["healthPath"])
            else:
                print("absent")
        else:
            raise SystemExit(
                "use list, status, logs, generations, rollback, activate or remove"
            )


if __name__ == "__main__":
    main(*sys.argv[1:])
