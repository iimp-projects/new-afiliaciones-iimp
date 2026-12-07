import { describe, expect, it } from "vitest";
import { QuotaNormalizer } from "../Services/QuotaNormalizer";
import { quotaFixture } from "./quotaFixtures";

const normalizer = new QuotaNormalizer();
const person = { provider: "SIE", documentType: "DNI", documentNumber: "00123456", institutionalCode: "000123" };

describe("QuotaNormalizer — EnVoucher", () => {
  it("mapea el estado contable EnVoucher sin tratarlo como pagado ni pendiente", () => {
    const quota = normalizer.normalize(quotaFixture({ estadoContable: "EnVoucher", fechaPago: "" }), person);
    expect(quota.accountingStatus).toBe("EN_VOUCHER");
    expect(quota.paidAt).toBeNull();
  });
});
