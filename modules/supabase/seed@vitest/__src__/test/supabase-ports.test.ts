// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// From 32768 up, Linux picks the ports of outgoing connections (`ip_local_port_range`): a local
// database listening there fails to start at random (`address already in use`), in CI as on the
// machine. Every port of supabase/config.toml stays below (.claude/kit/supabase.md).
const FIRST_EPHEMERAL_PORT = 32768;

// The ports the Supabase CLI opens on the machine. One missing from the file takes the CLI's
// default value, which is in the ephemeral range.
const CLI_PORTS = [
  "api.port",
  "db.port",
  "db.shadow_port",
  "db.pooler.port",
  "studio.port",
  "local_smtp.port",
  "analytics.port",
];

/** The `*port` keys of the file, by section: `{ "db.port": 24322, … }`. Commented lines are left out. */
function configPorts(config: string): Record<string, number> {
  const ports: Record<string, number> = {};
  let section = "";
  for (const line of config.split("\n")) {
    section = /^\s*\[([\w.]+)\]/.exec(line)?.[1] ?? section;
    const [, key, value] = /^\s*(\w*port)\s*=\s*(\d+)/.exec(line) ?? [];
    if (key) ports[`${section}.${key}`] = Number(value);
  }
  return ports;
}

describe("supabase/config.toml", () => {
  const ports = configPorts(readFileSync("supabase/config.toml", "utf8"));

  it("sets every port the CLI opens on the machine", () => {
    const missing = CLI_PORTS.filter((key) => !(key in ports));
    expect(missing, "ports left to the CLI's default").toEqual([]);
  });

  it("keeps every port below the ephemeral range of Linux", () => {
    const ephemeral = Object.entries(ports).filter(([, port]) => port >= FIRST_EPHEMERAL_PORT);
    const message = `ports in the ephemeral range of Linux (${FIRST_EPHEMERAL_PORT} and up)`;
    expect(ephemeral, message).toEqual([]);
  });
});
