import { describe, expect, test } from "vitest";
import { managerCommand, programPath } from "../../../src/utils/package-manager-command.js";

const planted = "/work/project/node_modules/.bin";
const onDisk = (...files: string[]) => (file: string): boolean => files.includes(file);

describe("programs planted in the audited project", () => {
  test.each([planted, `${planted}/`, ".", "", "bin", "node_modules/.bin"])("PATH entry %j is skipped on Linux and macOS", (entry) => {
    const lookup = { env: { PATH: `${entry}:/usr/bin` }, isFile: onDisk(`${planted}/git`, `${planted}/npm`, "/usr/bin/git", "/usr/bin/npm") };
    expect(programPath("git", "linux", lookup)).toBe("/usr/bin/git");
    expect(managerCommand("npm", "darwin", lookup)).toEqual({ command: "/usr/bin/npm", shell: false });
  });

  test("when only the planted one exists, a path that is not in the project is returned", () => {
    const lookup = { env: { PATH: planted }, isFile: onDisk(`${planted}/docker`), execPath: "/opt/node/bin/node" };
    expect(programPath("docker", "linux", lookup)).toBe("/opt/node/bin/docker");
  });

  test("an ordinary PATH keeps the bare name", () => {
    const lookup = { env: { PATH: "/usr/local/bin:/usr/bin" } };
    expect(programPath("git", "linux", lookup)).toBe("git");
    expect(managerCommand("npm", "linux", lookup).command).toBe("npm");
  });

  test("Windows skips node_modules\\.bin too", () => {
    const bin = "C:\\work\\project\\node_modules\\.bin";
    const lookup = { env: { Path: `${bin};C:\\Git\\cmd` }, isFile: onDisk(`${bin}\\git.exe`, "C:\\Git\\cmd\\git.exe") };
    expect(programPath("git", "win32", lookup)).toBe("C:\\Git\\cmd\\git.exe");
  });
});
