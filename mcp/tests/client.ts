import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("../dist/index.js", import.meta.url));

export interface ToolResult {
  isError?: boolean;
  content: Array<{ text: string }>;
}

/** A minimal MCP client over stdio; every stdout line must be a JSON-RPC message. */
export function connect(project: string): {
  request: (method: string, params?: object) => Promise<any>;
  call: (name: string, args?: object) => Promise<ToolResult>;
  close: () => void;
} {
  const child = spawn(process.execPath, [SERVER, "--project", project], { stdio: ["pipe", "pipe", "ignore"] });
  const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  let buffer = "";
  let id = 0;
  child.stdout.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines.filter(Boolean)) {
      let message: { jsonrpc?: string; id?: number; result?: unknown; error?: { message: string } };
      try {
        message = JSON.parse(line);
      } catch {
        for (const w of waiting.values()) w.reject(new Error(`Not JSON-RPC on stdout: ${line}`));
        return;
      }
      const waiter = message.id === undefined ? undefined : waiting.get(message.id);
      if (message.error) waiter?.reject(new Error(message.error.message));
      else waiter?.resolve(message.result);
    }
  });
  const send = (message: object): void => void child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const raw = (method: string, params: object): Promise<any> =>
    new Promise((resolve, reject) => {
      waiting.set(++id, { resolve, reject });
      send({ id, method, params });
    });
  const ready = raw("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1.0.0" } }).then(() =>
    send({ method: "notifications/initialized" })
  );
  const request = async (method: string, params: object = {}): Promise<any> => {
    await ready;
    return raw(method, params);
  };
  return {
    request,
    call: (name, args = {}) => request("tools/call", { name, arguments: args }),
    close: () => void child.kill(),
  };
}
