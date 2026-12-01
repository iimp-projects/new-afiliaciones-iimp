import { describe, expect, it } from "vitest";

import { categorizeDocuments } from "./documents";
import { unaccountedDocuments } from "./reconciliation";

describe("categorizeDocuments", () => {
  const s3 = new Set(["abc.jpg", "def.pdf", "ghi.png", "jkl.jpg", "mno.pdf"]);

  it("clasifica y cuadra a cero", () => {
    const result = categorizeDocuments({
      references: ["abc.jpg", "def.pdf", "ghi.png", "jkl.jpg", "mno.pdf", "01", "03"],
      s3Keys: s3,
    });
    expect(result).toEqual({
      references: 7,
      attachable: 5,
      missing: 0,
      invalid: 2,
      manualReview: 0,
      validSkipped: 0,
    });
    expect(unaccountedDocuments(result)).toBe(0);
  });

  it("marca como missing las referencias válidas ausentes en S3", () => {
    const result = categorizeDocuments({
      references: ["abc.jpg", "notfound.pdf"],
      s3Keys: new Set(["abc.jpg"]),
    });
    expect(result.missing).toBe(1);
    expect(unaccountedDocuments(result)).toBe(0);
  });

  it("rechaza genéricos (index.php/sinfoto.jpg) como inválidos", () => {
    const result = categorizeDocuments({
      references: ["index.php", "sinfoto.jpg", "01", "03", "abc.jpg"],
      s3Keys: new Set(["abc.jpg"]),
    });
    expect(result.invalid).toBe(4);
    expect(result.attachable).toBe(1);
    expect(unaccountedDocuments(result)).toBe(0);
  });

  it("normaliza mayúsculas al comparar con S3", () => {
    const result = categorizeDocuments({
      references: ["ABC.JPG"],
      s3Keys: new Set(["abc.jpg"]),
    });
    expect(result.attachable).toBe(1);
    expect(result.invalid).toBe(0);
  });
});
