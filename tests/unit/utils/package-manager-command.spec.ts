import path from "node:path";
import { describe, expect, test } from "vitest";
import { commandLine, managerCommand, programPath, type ManagerLookup } from "../../../src/utils/package-manager-command.js";

const NODE_EXE = "C:\\Program Files\\nodejs\\node.exe";

function lookup(files: readonly string[], PATH: string, key: "PATH" | "Path" = "Path"): ManagerLookup {
  const present = new Set(files);
  return { env: { [key]: PATH }, execPath: NODE_EXE, isFile: (file) => present.has(file) };
}

describe("managerCommand on win32", () => {
  test.each(["npm", "npx", "yarn", "pnpm", "bun"])("a %s .cmd shim is launched by its quoted full path, through a shell", (name) => {
    const file = `C:\\Users\\A B\\AppData\\npm\\${name}.cmd`;
    expect(managerCommand(name, "win32", lookup([file], "C:\\Users\\A B\\AppData\\npm"))).toEqual({ command: `"${file}"`, shell: true });
  });

  test("an .exe install (standalone pnpm, bun) is launched without a shell", () => {
    const found = lookup(["C:\\pnpm\\pnpm.exe"], '"C:\\pnpm"', "PATH");
    expect(managerCommand("pnpm", "win32", found)).toEqual({ command: "C:\\pnpm\\pnpm.exe", shell: false });
  });

  test("the first PATH folder that has a launcher wins", () => {
    const found = lookup(["C:\\a\\npm.cmd", "C:\\b\\npm.exe"], "C:\\a;C:\\b");
    expect(managerCommand("npm", "win32", found).command).toBe('"C:\\a\\npm.cmd"');
  });

  test("a relative PATH entry is ignored: it would point into the audited project", () => {
    const found = lookup(["npm.cmd", "tools\\npm.cmd", "C:\\ok\\npm.cmd"], ".;tools;;C:\\ok");
    expect(managerCommand("npm", "win32", found).command).toBe('"C:\\ok\\npm.cmd"');
  });

  test("npm next to the Node binary is found even when PATH lacks it", () => {
    const file = path.win32.join(path.win32.dirname(NODE_EXE), "npm.cmd");
    expect(managerCommand("npm", "win32", lookup([file], "")).command).toBe(`"${file}"`);
  });

  test("with no launcher anywhere the path is absolute, so a file in the current folder never runs", () => {
    const result = managerCommand("yarn", "win32", { env: {}, execPath: NODE_EXE, isFile: () => false });
    expect(result).toEqual({ command: "C:\\Program Files\\nodejs\\yarn.exe", shell: false });
  });

  test("other commands are left alone", () => {
    expect(managerCommand("git", "win32")).toEqual({ command: "git", shell: false });
  });
});

describe("programPath", () => {
  test.each(["git", "docker", "trivy"])("%s is launched by its full path on win32", (name) => {
    const file = `C:\\tools\\${name}.exe`;
    expect(programPath(name, "win32", lookup([file], ".;C:\\tools"))).toBe(file);
  });

  test("a .cmd shim is not used: it would need a shell, and arguments hold file names", () => {
    expect(programPath("git", "win32", lookup(["C:\\a\\git.cmd", "C:\\b\\git.exe"], "C:\\a;C:\\b"))).toBe("C:\\b\\git.exe");
  });

  test("when it is nowhere the path is absolute, so a file in the current folder never runs", () => {
    expect(programPath("git", "win32", { env: {}, execPath: NODE_EXE, isFile: () => false })).toBe("C:\\Program Files\\nodejs\\git.exe");
  });

  test.each(["linux", "darwin"] as const)("nothing changes on %s", (platform) => {
    expect(programPath("git", platform)).toBe("git");
  });
});

describe("managerCommand elsewhere", () => {
  test.each(["linux", "darwin"] as const)("nothing changes on %s", (platform) => {
    expect(managerCommand("npm", platform)).toEqual({ command: "npm", shell: false });
  });

  test("defaults to the current platform and finds the real npm", () => {
    expect(managerCommand("npm").command).toMatch(process.platform === "win32" ? /npm\.cmd"$/i : /^npm$/);
  });
});

describe("commandLine", () => {
  test("keeps the argument list without a shell and joins it with one", () => {
    expect(commandLine({ command: "npm", shell: false }, ["run", "test"])).toEqual({ command: "npm", args: ["run", "test"] });
    expect(commandLine({ command: '"C:\\x y\\npm.cmd"', shell: true }, ["run", "test"])).toEqual({ command: '"C:\\x y\\npm.cmd" run test', args: [] });
  });
});
