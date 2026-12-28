import { expect, test } from "bun:test";
import { validateTarget } from "../cli/arguments";
import { unit } from "../cli/registry";

const store = "/nix/store/" + "a".repeat(32) + "-app-1.0";

test("the host accepts existing release arguments and optional health paths", () => {
  expect(unit("app-1")).toBe("alchemy@app-1.service");
  validateTarget("app-1", store, "1024");
  validateTarget("app-1", store, "65535", "/");
  validateTarget("app-1", store, "8080", "/api/v1/health_check");
});

test("reject paths outside the store and nested executables", () => {
  for (const path of [
    "/tmp/bin",
    store + "/bin/start",
    store + "/..",
    "/nix/store/app",
  ])
    expect(() => validateTarget("app", path, "8080")).toThrow(
      "invalid store path",
    );
});

test("reject invalid unit names and non-decimal or reserved ports", () => {
  for (const name of ["", "A", "../app", "x".repeat(23), "app@other", "x\n"])
    expect(() => unit(name)).toThrow();
  for (const port of ["1023", "65536", "1e4", "8080 ", "0x1000", "+8080"])
    expect(() => validateTarget("app", store, port)).toThrow("invalid port");
});

test("the host validates health paths independently of the provider", () => {
  for (const path of [
    "",
    "http://example.org",
    "/x?y",
    "/a b",
    "/;id",
    "/" + "a".repeat(256),
  ])
    expect(() => validateTarget("app", store, "8080", path)).toThrow(
      "invalid health path",
    );
});
