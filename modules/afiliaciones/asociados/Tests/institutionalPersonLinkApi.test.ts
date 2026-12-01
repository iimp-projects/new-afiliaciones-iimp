import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createInstitutionalPersonLink,
  getInstitutionalPersonLink,
} from "../Services/institutionalPersonLinkApi";

const link = {
  id: 10,
  personId: 1,
  epeCod: "P0000001234",
  linkedAt: "2026-11-30T12:00:00.000Z",
  lastVerifiedAt: "2026-11-30T12:00:00.000Z",
  source: "ADMINISTRATIVE_LINK",
  linkedByUserId: 7,
  createdAt: "2026-11-30T12:00:00.000Z",
  updatedAt: "2026-11-30T12:00:00.000Z",
};

const statusBody = {
  success: true,
  data: {
    status: "LINKED",
    link,
    reviewRequired: false,
    reasons: [],
    internalCode: "A-00001",
    institutionalCode: "06268",
  },
};

const writeBody = { success: true, data: { status: "LINKED", link } };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("institutionalPersonLinkApi", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("consulta el vínculo con GET y no-cache", async () => {
    fetchMock.mockResolvedValue(json(statusBody));

    const result = await getInstitutionalPersonLink(1);

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/afiliaciones/asociados/person/1/vinculacion-sie",
      expect.objectContaining({ method: "GET", cache: "no-store", credentials: "same-origin" }),
    );
    expect(result).toMatchObject({ kind: "OK", data: { status: "LINKED", link: { epeCod: "P0000001234" } } });
  });

  it("solicita la vinculación con POST y expectedEpeCod", async () => {
    fetchMock.mockResolvedValue(json(writeBody));

    const result = await createInstitutionalPersonLink(1, "P0000001234");

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ expectedEpeCod: "P0000001234" });
    expect(result).toMatchObject({ kind: "OK", status: "LINKED" });
  });

  it("distingue error funcional de la API", async () => {
    fetchMock.mockResolvedValue(json({
      success: false,
      outcome: "ERROR",
      code: "PERSON_ALREADY_LINKED",
      message: "Ya vinculada.",
      correlationId: "corr-1",
    }, 409));

    const result = await getInstitutionalPersonLink(1);

    expect(result).toMatchObject({
      kind: "ERROR",
      code: "PERSON_ALREADY_LINKED",
      message: "Ya vinculada.",
      status: 409,
    });
  });

  it("rechaza una respuesta inválida sin inventar vínculo", async () => {
    fetchMock.mockResolvedValue(json({ success: true, data: { status: "LINKED" } }));

    const result = await getInstitutionalPersonLink(1);

    expect(result).toMatchObject({ kind: "ERROR", code: "INVALID_RESPONSE" });
  });

  it("distingue error de conexión y propaga abort", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    await expect(getInstitutionalPersonLink(1)).resolves.toMatchObject({ kind: "ERROR", code: "NETWORK_ERROR" });

    fetchMock.mockRejectedValue(Object.assign(new Error("aborted"), { name: "AbortError" }));
    await expect(getInstitutionalPersonLink(1)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("no escribe logs ni almacena resultados", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fetchMock.mockResolvedValue(json(statusBody));

    await getInstitutionalPersonLink(1);

    expect(info).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });
});
