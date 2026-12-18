import { describe, expect, test } from "vitest";
import { managerCommand } from "../../../src/utils/package-manager-command.js";

describe("managerCommand", () => {
  test.each(["npm", "npx", "yarn", "pnpm"])("%s is launched as a .cmd shim through a shell on win32", (name) => {
    expect(managerCommand(name, "win32")).toEqual({ command: `${name}.cmd`, shell: true });
  });

  test("bun and other commands are left alone on win32", () => {
    expect(managerCommand("bun", "win32")).toEqual({ command: "bun", shell: false });
    expect(managerCommand("git", "win32")).toEqual({ command: "git", shell: false });
  });

  test.each(["linux", "darwin"] as const)("nothing changes on %s", (platform) => {
    expect(managerCommand("npm", platform)).toEqual({ command: "npm", shell: false });
  });

  test("defaults to the current platform", () => {
    expect(managerCommand("npm").command).toBe(process.platform === "win32" ? "npm.cmd" : "npm");
  });
});
