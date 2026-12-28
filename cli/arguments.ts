import { check, unit } from "./registry.js";

export function validateTarget(
  name: string,
  path: string,
  port: string,
  healthPath?: string,
) {
  unit(name);
  check(
    /^\/nix\/store\/[0-9a-z]{32}-[a-zA-Z0-9+._=-]+$/.test(path),
    "invalid store path",
  );
  check(
    /^[0-9]+$/.test(port) && Number(port) >= 1024 && Number(port) <= 65535,
    "invalid port",
  );
  if (healthPath !== undefined)
    check(/^\/[a-zA-Z0-9._/-]{0,255}$/.test(healthPath), "invalid health path");
}
