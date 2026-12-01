import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { situationFor } from "@/modules/afiliaciones/associates-integration/Tests/siePersonFixtures";
import type { SiePersonClassification, SiePersonSituation } from "@/modules/afiliaciones/associates-integration/Models/SiePersonLookup";
import type { InstitutionalPersonLookupBusinessResult } from "../Services/institutionalPersonLookupApi";

vi.mock("react-dom", async (original) => ({
  ...(await original<typeof import("react-dom")>()),
  createPortal: (children: import("react").ReactNode) => children,
}));
vi.stubGlobal("document", { body: {}, activeElement: null });

import {
  evaluateInstitutionalPersonLink,
  InstitutionalPersonLinkDialog,
} from "../Components/InstitutionalPersonLinkDialog";

function found(
  classification: SiePersonClassification,
  overrides: {
    persona?: { fallecido?: boolean; dadoDeBaja?: boolean };
    situation?: Partial<SiePersonSituation>;
  } = {},
): Extract<InstitutionalPersonLookupBusinessResult, { kind: "FOUND" }> {
  return {
    kind: "FOUND",
    correlationId: "corr-link",
    person: {
      codigo: "P0000001234",
      tipoDocumento: "DNI",
      nombres: "Ana",
      apellidoPaterno: "Perez",
      apellidoMaterno: "Gomez",
      dadoDeBaja: overrides.persona?.dadoDeBaja ?? false,
      fallecido: overrides.persona?.fallecido ?? false,
    },
    situation: situationFor(classification, overrides.situation),
    message: "Mensaje de prueba.",
  };
}

describe("InstitutionalPersonLinkDialog", () => {
  it("abre en estado de verificación sin ejecutar la vinculación por abrirse", () => {
    const html = renderToStaticMarkup(
      <InstitutionalPersonLinkDialog
        open
        onClose={vi.fn()}
        personId={1}
        documentType="DNI"
        documentNumber="41000057"
        onLinked={vi.fn()}
      />,
    );

    expect(html).toContain("Vincular con SIE");
    expect(html).toContain("Verificando la identidad en SIE...");
    expect(html).toContain("Cancelar");
    expect(html).not.toContain("Confirmar vinculación");
    expect(html).not.toContain("Crear asociado");
    expect(html).not.toContain("Reincorporar");
  });

  it("no renderiza nada cuando está cerrado", () => {
    expect(renderToStaticMarkup(
      <InstitutionalPersonLinkDialog open={false} onClose={vi.fn()} personId={1} documentType="DNI" documentNumber="41000057" onLinked={vi.fn()} />,
    )).toBe("");
  });
});

describe("evaluateInstitutionalPersonLink", () => {
  it.each(["NUEVO", "ASOCIADO_EXISTENTE", "REINGRESO"] as const)("permite %s", (classification) => {
    expect(evaluateInstitutionalPersonLink(found(classification)).allowed).toBe(true);
  });

  it.each(["BLOQUEADO", "REVISION_MANUAL"] as const)("bloquea %s", (classification) => {
    expect(evaluateInstitutionalPersonLink(found(classification)).allowed).toBe(false);
  });

  it("bloquea fallecido, dado de baja y condiciones adicionales", () => {
    expect(evaluateInstitutionalPersonLink(found("ASOCIADO_EXISTENTE", { persona: { fallecido: true } })).allowed).toBe(false);
    expect(evaluateInstitutionalPersonLink(found("ASOCIADO_EXISTENTE", { persona: { dadoDeBaja: true } })).allowed).toBe(false);
    expect(evaluateInstitutionalPersonLink(found("ASOCIADO_EXISTENTE", { situation: { bloqueos: ["MULTIPLES_REGISTROS_VIGENTES"] } })).allowed).toBe(false);
  });
});
