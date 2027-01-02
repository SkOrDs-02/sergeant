// Status: Active. Tests the API client's contribution withdrawal request.
import { expect, it, vi } from "vitest";
import { firstCall } from "../__test-utils/firstCall";
import { createHttpClient } from "../httpClient";
import { createNutritionEndpoints } from "./nutrition";

it("withdraws only the specified contribution and reads the confirmation", async () => {
  const fetchImpl = vi.fn<typeof fetch>(async () =>
    Response.json({ ok: true }),
  );
  const nutrition = createNutritionEndpoints(createHttpClient({ fetchImpl }));

  await expect(
    nutrition.withdrawContribution("4820222760249"),
  ).resolves.toEqual({ ok: true });

  const [url, request] = firstCall(fetchImpl);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(url).toBe("/api/v1/nutrition/contributions/4820222760249");
  expect(request).toMatchObject({ method: "DELETE" });
  expect(request).not.toHaveProperty("body");
});
