import { afterEach, describe, expect, test, vi } from "vitest";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { queryOsvBatch } from "../../../src/scan/scanners/dependency/osv-client.js";

describe("queryOsvBatch", () => {
  let server: http.Server | undefined;

  const serve = async (status: number, body: string, route = "/v1/query"): Promise<string[]> => {
    const paths: string[] = [];
    server = http.createServer((req, res) => {
      paths.push(req.url ?? "");
      req.resume().on("end", () => res.writeHead(status).end(body));
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    vi.stubEnv("OSV_API_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}${route}`);
    return paths;
  };

  afterEach(() => {
    vi.unstubAllEnvs();
    server?.close();
    server = undefined;
  });

  const two = [{ name: "a", version: "1.0.0" }, { name: "b", version: "1.0.0" }];

  test("flags the packages that have advisories", async () => {
    const paths = await serve(200, JSON.stringify({ results: [{ vulns: [{ id: "x" }] }, {}] }));
    expect(await queryOsvBatch(two)).toEqual({ status: "success", vulnerable: [true, false] });
    expect(paths).toEqual(["/v1/querybatch"]);
  });

  test.each([
    [404, "", "unsupported"],
    [200, JSON.stringify({ results: [] }), "unsupported"],
    [500, "", "unavailable"],
    [200, "nope", "error"],
  ])("HTTP %i %s gives %s", async (status, body, expected) => {
    await serve(status, body);
    expect((await queryOsvBatch(two)).status).toBe(expected);
  });

  test("a custom endpoint that is not /query has no batch query", async () => {
    await serve(200, "{}", "/mirror");
    expect((await queryOsvBatch(two)).status).toBe("unsupported");
  });
});
