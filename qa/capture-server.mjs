// QA-only artifact sink for Phase 28.1 browser evidence.
// Receives PNG bytes from the in-app browser page and writes them to
// qa/evidence-phase281/<name>.png. Never used by the app.
import http from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve("qa/evidence-phase281");
const PORT = Number(process.env.CAPTURE_PORT ?? 5199);

await mkdir(ROOT, { recursive: true });

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") {
    res.writeHead(204).end();
    return;
  }
  const url = new URL(req.url ?? "/", "http://localhost");
  const name = (url.searchParams.get("name") ?? "shot").replace(/[^a-z0-9._-]/gi, "_");
  if (req.method !== "POST") {
    res.writeHead(405).end("POST only");
    return;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  if (!body.length) {
    res.writeHead(400).end("empty body");
    return;
  }
  await writeFile(path.join(ROOT, `${name}.png`), body);
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ ok: true, name, bytes: body.length }));
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`capture sink on http://127.0.0.1:${PORT}/shot?name=...`);
});
