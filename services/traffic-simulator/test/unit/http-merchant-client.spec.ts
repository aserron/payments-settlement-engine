import { afterEach, describe, expect, it, vi } from "vitest";
import { SeededMerchantSpec } from "../../src/simulation/domain/entities";
import { HttpMerchantApiClient } from "../../src/simulation/infrastructure/clients/http-downstream.clients";

describe("HttpMerchantApiClient", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("handles 409 on bulk seed idempotently by creating only missing merchants", async () => {
    const merchants: SeededMerchantSpec[] = [
      {
        id: "mrc_sim_1001_0001",
        name: "M1",
        settlement_currency: "USD",
        fee_bps: 100,
        fixed_fee_minor: 0,
        min_payout_minor: 0,
        status: "ACTIVE",
      },
      {
        id: "mrc_sim_1001_0002",
        name: "M2",
        settlement_currency: "EUR",
        fee_bps: 100,
        fixed_fee_minor: 0,
        min_payout_minor: 0,
        status: "ACTIVE",
      },
    ];

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/v1/merchants/bulk")) {
        return new Response(JSON.stringify({ detail: "already exists" }), { status: 409 });
      }
      const body = JSON.parse(String(init?.body)) as { id: string };
      if (body.id === "mrc_sim_1001_0001") {
        return new Response(JSON.stringify({ detail: "already exists" }), { status: 409 });
      }
      return new Response(JSON.stringify({ id: body.id }), { status: 201 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new HttpMerchantApiClient("http://merchant-service:8081");
    const created = await client.bulkCreate(merchants);

    expect(created).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
