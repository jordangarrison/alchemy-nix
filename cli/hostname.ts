export function validHostname(host: string) {
  return (
    host.length <= 253 &&
    host.includes(".") &&
    host
      .split(".")
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  );
}
