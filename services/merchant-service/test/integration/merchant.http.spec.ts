import "reflect-metadata";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../../src/app.module";
import { ProblemDetailsExceptionFilter } from "../../src/merchants/infrastructure/http/problem-details.filter";

function expectProblemDetails(res: request.Response, status: number): void {
  expect(res.status).toBe(status);
  expect(String(res.headers["content-type"])).toContain("application/problem+json");
  expect(res.body).toHaveProperty("type");
  expect(res.body).toHaveProperty("title");
  expect(res.body.status).toBe(status);
}

describe("merchant-service HTTP API (integration)", () => {
  let tempDir: string;
  let app: INestApplication;

  beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "pse-merchant-http-"));
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.forRoot({ databasePath: join(tempDir, "merchants.db") })],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ProblemDetailsExceptionFilter());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("serves GET /health with standard HealthResponse payload", async () => {
    const res = await request(app.getHttpServer()).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.service).toBe("merchant-service");
    expect(typeof res.body.timestamp).toBe("string");
  });

  it("handles onboarding, lookup, conflict (409), validation (422), and malformed JSON (400)", async () => {
    const createRes = await request(app.getHttpServer())
      .post("/v1/merchants")
      .send({
        id: "mrc_http_1",
        name: "Acme LatAm",
        settlement_currency: "UYU",
        fee_bps: 250,
        fixed_fee_minor: 500,
        min_payout_minor: 10000,
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.id).toBe("mrc_http_1");
    expect(createRes.body.status).toBe("ACTIVE");

    const getRes = await request(app.getHttpServer()).get("/v1/merchants/mrc_http_1");
    expect(getRes.status).toBe(200);
    expect(getRes.body).toEqual(createRes.body);

    const dupRes = await request(app.getHttpServer())
      .post("/v1/merchants")
      .send({
        id: "mrc_http_1",
        name: "Duplicate",
        settlement_currency: "USD",
        fee_bps: 100,
        fixed_fee_minor: 0,
        min_payout_minor: 0,
      });
    expectProblemDetails(dupRes, 409);

    const invalidRes = await request(app.getHttpServer())
      .post("/v1/merchants")
      .send({
        name: "Bad Currency",
        settlement_currency: "ZZZ",
        fee_bps: 10001,
        fixed_fee_minor: -1,
        min_payout_minor: 0,
      });
    expectProblemDetails(invalidRes, 422);
    expect(Array.isArray(invalidRes.body.errors)).toBe(true);
    expect(invalidRes.body.errors.length).toBe(3);

    const badJsonRes = await request(app.getHttpServer())
      .post("/v1/merchants")
      .set("Content-Type", "application/json")
      .send("{ invalid json");
    expectProblemDetails(badJsonRes, 400);

    const missingRes = await request(app.getHttpServer()).get("/v1/merchants/mrc_missing");
    expectProblemDetails(missingRes, 404);
  });

  it("handles atomic bulk seeding and cursor-paginated listing", async () => {
    const emptyRes = await request(app.getHttpServer())
      .post("/v1/merchants/bulk")
      .send({ merchants: [] });
    expectProblemDetails(emptyRes, 422);

    const seedRes = await request(app.getHttpServer())
      .post("/v1/merchants/bulk")
      .send({
        merchants: [
          {
            id: "mrc_01",
            name: "One",
            settlement_currency: "USD",
            fee_bps: 100,
            fixed_fee_minor: 10,
            min_payout_minor: 1000,
          },
          {
            id: "mrc_02",
            name: "Two",
            settlement_currency: "BRL",
            fee_bps: 200,
            fixed_fee_minor: 20,
            min_payout_minor: 2000,
            status: "PAYOUT_HOLD",
          },
          {
            id: "mrc_03",
            name: "Three",
            settlement_currency: "EUR",
            fee_bps: 300,
            fixed_fee_minor: 30,
            min_payout_minor: 3000,
          },
        ],
      });
    expect(seedRes.status).toBe(201);
    expect(seedRes.body.created_count).toBe(3);

    // Atomic conflict rolls back the whole batch.
    const conflictRes = await request(app.getHttpServer())
      .post("/v1/merchants/bulk")
      .send({
        merchants: [
          {
            id: "mrc_04",
            name: "Four",
            settlement_currency: "USD",
            fee_bps: 100,
            fixed_fee_minor: 0,
            min_payout_minor: 0,
          },
          {
            id: "mrc_01",
            name: "Duplicate",
            settlement_currency: "USD",
            fee_bps: 100,
            fixed_fee_minor: 0,
            min_payout_minor: 0,
          },
        ],
      });
    expectProblemDetails(conflictRes, 409);

    const notCreated = await request(app.getHttpServer()).get("/v1/merchants/mrc_04");
    expectProblemDetails(notCreated, 404);

    const page1 = await request(app.getHttpServer()).get("/v1/merchants?limit=2");
    expect(page1.status).toBe(200);
    expect(page1.body.items.map((m: { id: string }) => m.id)).toEqual([
      "mrc_01",
      "mrc_02",
    ]);
    expect(page1.body.next_cursor).toBeTruthy();

    const page2 = await request(app.getHttpServer()).get(
      `/v1/merchants?limit=2&cursor=${encodeURIComponent(page1.body.next_cursor)}`,
    );
    expect(page2.status).toBe(200);
    expect(page2.body.items.map((m: { id: string }) => m.id)).toEqual(["mrc_03"]);
    expect(page2.body.next_cursor).toBeNull();

    const held = await request(app.getHttpServer()).get(
      "/v1/merchants?status=PAYOUT_HOLD",
    );
    expect(held.status).toBe(200);
    expect(held.body.items.map((m: { id: string }) => m.id)).toEqual(["mrc_02"]);

    const badStatus = await request(app.getHttpServer()).get(
      "/v1/merchants?status=INVALID",
    );
    expectProblemDetails(badStatus, 400);
  });

  it("updates rules and transitions status across ACTIVE, PAYOUT_HOLD, and SUSPENDED", async () => {
    await request(app.getHttpServer())
      .post("/v1/merchants")
      .send({
        id: "mrc_lifecycle",
        name: "Lifecycle Co",
        settlement_currency: "USD",
        fee_bps: 250,
        fixed_fee_minor: 30,
        min_payout_minor: 5000,
      });

    const rulesRes = await request(app.getHttpServer())
      .patch("/v1/merchants/mrc_lifecycle/rules")
      .send({
        fee_bps: 175,
        fixed_fee_minor: 20,
        min_payout_minor: 2500,
      });
    expect(rulesRes.status).toBe(200);
    expect(rulesRes.body.fee_bps).toBe(175);
    expect(rulesRes.body.fixed_fee_minor).toBe(20);
    expect(rulesRes.body.min_payout_minor).toBe(2500);

    const invalidRules = await request(app.getHttpServer())
      .patch("/v1/merchants/mrc_lifecycle/rules")
      .send({
        fee_bps: -1,
        fixed_fee_minor: 0,
        min_payout_minor: 0,
      });
    expectProblemDetails(invalidRules, 422);

    for (const status of ["PAYOUT_HOLD", "SUSPENDED", "ACTIVE"]) {
      const statusRes = await request(app.getHttpServer())
        .patch("/v1/merchants/mrc_lifecycle/status")
        .send({ status, reason: `Transition to ${status}` });
      expect(statusRes.status).toBe(200);
      expect(statusRes.body.status).toBe(status);
    }

    const invalidStatus = await request(app.getHttpServer())
      .patch("/v1/merchants/mrc_lifecycle/status")
      .send({ status: "TERMINATED" });
    expectProblemDetails(invalidStatus, 422);

    const missingRules = await request(app.getHttpServer())
      .patch("/v1/merchants/mrc_nope/rules")
      .send({ fee_bps: 100, fixed_fee_minor: 0, min_payout_minor: 0 });
    expectProblemDetails(missingRules, 404);
  });
});
