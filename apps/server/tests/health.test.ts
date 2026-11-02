import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";

describe("GET /api/health (Phase 0)", () => {
  it("returns success envelope with status ok", async () => {
    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      success: boolean;
      data: { status: string; db: string; time: string };
    };
    expect(body.success).toBe(true);
    expect(body.data.status).toBe("ok");
    expect(["up", "down"]).toContain(body.data.db);
    await app.close();
  });
});
