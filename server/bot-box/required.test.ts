import { afterEach, describe, expect, it, vi } from "vitest";

import { boxedSpawn } from "../procs.ts";
import { startBotBoxAtBoot } from "./boot.ts";
import { BotBox, botBox, type WrappedSpawn } from "./box.ts";

afterEach(() => vi.restoreAllMocks());

function bootWithoutSandbox(box: BotBox, mode: "required" | "1"): Promise<void> {
  const start = box.start.bind(box);
  vi.spyOn(box, "start").mockImplementation((options) => start({
    ...options,
    env: { OMB_BOT_BOX: mode },
    detect: () => ({ box: "off", reason: "no-bwrap", tools: null }),
  }));
  return startBotBoxAtBoot({ box, dataDir: "/fixture", port: 8799, log: () => {}, selfCheck: false });
}

describe("required bot sandbox", () => {
  it("serves diagnostics but refuses bot work when the required sandbox is unavailable", async () => {
    const box = new BotBox();
    await expect(bootWithoutSandbox(box, "required")).resolves.toBeUndefined();
    expect(box.sandboxStatus()).toMatchObject({ state: "refusing", reason: "no-bwrap", required: true });
    expect(() => box.wrap({ command: "/bin/true", args: [], env: {} })).toThrow(/requires the bots' sandbox/);
  });

  it("starts normally when the required sandbox is available", async () => {
    const box = new BotBox();
    vi.spyOn(box, "start").mockResolvedValue({ box: "bwrap", reason: null, tools: { bwrap: "/fixture/bwrap", socat: null } });
    vi.spyOn(box, "enabled").mockReturnValue(true);
    await expect(startBotBoxAtBoot({ box, dataDir: "/fixture", port: 8799, selfCheck: false }))
      .resolves.toBeUndefined();
  });

  it("does not change existing optional sandbox startup", async () => {
    const box = new BotBox();
    await expect(bootWithoutSandbox(box, "1")).resolves.toBeUndefined();
    expect(box.refusing()).toBe(false);
    expect(box.wrap({ command: "/bin/true", args: [], env: {} })).toBeNull();
  });

  it("refuses unboxed or shared-network bot spawns", () => {
    vi.spyOn(botBox, "requiresIsolation").mockReturnValue(true);
    vi.spyOn(botBox, "enabled").mockReturnValue(true);
    const wrap = vi.spyOn(botBox, "wrap").mockReturnValue(null);
    const command = { command: "/bin/true", args: [] };
    expect(() => boxedSpawn(command, { box: false }, "bot")).toThrow(/cannot be bypassed/);
    expect(() => boxedSpawn(command, { box: { net: "shared" } }, "bot")).toThrow(/cannot be bypassed/);
    expect(wrap).not.toHaveBeenCalled();
    expect(() => boxedSpawn(command, {}, "bot")).toThrow(/requires the bots' sandbox/);
    expect(boxedSpawn(command, {}, "openmausbot")).toBeNull();
  });

  it("uses the isolated wrapper for a bot and fails closed if it stops", () => {
    vi.spyOn(botBox, "requiresIsolation").mockReturnValue(true);
    const enabled = vi.spyOn(botBox, "enabled").mockReturnValue(true);
    const wrapped = { command: "/fixture/bwrap" } as WrappedSpawn;
    const wrap = vi.spyOn(botBox, "wrap").mockReturnValue(wrapped);
    const command = { command: "/bin/true", args: [] };
    expect(boxedSpawn(command, {}, "bot")).toBe(wrapped);
    expect(wrap).toHaveBeenCalledOnce();
    enabled.mockReturnValue(false);
    wrap.mockReturnValue(null);
    expect(() => boxedSpawn(command, {}, "bot")).toThrow(/requires the bots' sandbox/);
  });
});
