{ pkgs }:
pkgs.writeShellScriptBin "start" ''
  exec ${pkgs.python3}/bin/python -m http.server "$PORT" \
    --bind 127.0.0.1 --directory ${pkgs.writeTextDir "health" "ok"}
''
