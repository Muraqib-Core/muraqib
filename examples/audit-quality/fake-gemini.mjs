// A local stand-in for the Gemini REST API, used only to reproduce model-404 behaviour offline.
// Usage: node fake-gemini.mjs <port> <comma-separated models that answer 200> 
// The real @google/genai SDK is pointed at it with GOOGLE_GEMINI_BASE_URL.
import http from "node:http";
import process from "node:process";

const log = (text) => process.stderr.write(`${text}\n`);

const port = Number(process.argv[2] ?? 8787);
const working = new Set((process.argv[3] ?? "").split(",").filter(Boolean));

http
  .createServer((req, res) => {
    const match = /\/models\/([^:/]+):generateContent/.exec(req.url ?? "");
    const model = match?.[1] ?? "?";
    req.resume();
    req.on("end", () => {
      log(`[fake-gemini] ${model} -> ${working.has(model) ? 200 : 404}`);
      res.setHeader("content-type", "application/json");
      if (!working.has(model)) {
        res.statusCode = 404;
        res.end(JSON.stringify({ error: { code: 404, message: `models/${model} is not found`, status: "NOT_FOUND" } }));
        return;
      }
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: "Security Risk: demo advice from the fake server." }] } }] }));
    });
  })
  .listen(port, "127.0.0.1", () => log(`[fake-gemini] listening on ${port}, working models: ${[...working].join(",") || "none"}`));
