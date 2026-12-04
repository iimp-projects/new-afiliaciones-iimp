import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { InstitutionalPersonLinkView } from "../Services/institutionalPersonLinkApi";
import {
  InstitutionalIdentityCard,
  InstitutionalIdentitySection,
} from "../Components/InstitutionalIdentitySection";

function data(overrides: Partial<InstitutionalPersonLinkView> = {}): InstitutionalPersonLinkView {
  return {
    status: "PENDING",
    link: null,
    reviewRequired: false,
    reasons: [],
    internalCode: "A-00001",
    institutionalCode: "06268",
    ...overrides,
  };
}

const linked = {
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

describe("InstitutionalIdentityCard", () => {
  it("muestra vinculación existente sin acción de escritura", () => {
    const html = renderToStaticMarkup(
      <InstitutionalIdentityCard
        data={data({ status: "LINKED", link: linked })}
        internalCode="A-00001"
        institutionalCode="06268"
        canLink
        onLink={vi.fn()}
      />,
    );

    expect(html).toContain("Vinculado");
    expect(html).toContain("P0000001234");
    expect(html).toContain("06268");
    expect(html).toContain("30/11/2026");
    expect(html).not.toContain("Código interno");
    expect(html).not.toContain("A-00001");
    expect(html).not.toContain("Vincular con SIE");
    expect(html).not.toContain("Crear asociado");
  });

  it("muestra pendiente y la acción solo cuando está permitida", () => {
    const withAction = renderToStaticMarkup(
      <InstitutionalIdentityCard data={data()} internalCode="A-00001" institutionalCode="06268" canLink onLink={vi.fn()} />,
    );
    expect(withAction).toContain("No requerido");
    expect(withAction).not.toContain("Pendiente de vinculación");
    expect(withAction).toContain("Vincular con SIE");

    const withoutAction = renderToStaticMarkup(
      <InstitutionalIdentityCard data={data()} internalCode="A-00001" institutionalCode="06268" canLink={false} onLink={vi.fn()} />,
    );
    expect(withoutAction).not.toContain("Vincular con SIE");
  });

  it("muestra revisión requerida por múltiples registros sin ocultar el dato", () => {
    const html = renderToStaticMarkup(
      <InstitutionalIdentityCard
        data={data({ status: "REVIEW_REQUIRED", reviewRequired: true, reasons: ["MULTIPLE_SIE_RECORDS"] })}
        internalCode="A-00001"
        institutionalCode="07819"
        canLink
        onLink={vi.fn()}
      />,
    );

    expect(html).toContain("Requiere revisión");
    expect(html).toContain("múltiples registros históricos SIE");
    expect(html).not.toContain("Vincular con SIE");
  });

  it("puede mostrar un vínculo existente con revisión pendiente", () => {
    const html = renderToStaticMarkup(
      <InstitutionalIdentityCard
        data={data({ status: "LINKED", link: linked, reviewRequired: true, reasons: ["MULTIPLE_SIE_RECORDS"] })}
        internalCode="A-00001"
        institutionalCode="07819"
        canLink={false}
        onLink={vi.fn()}
      />,
    );
    expect(html).toContain("Vinculado");
    expect(html).toContain("Revisión pendiente antes de vincular");
  });

  it("no pinta códigos inventados cuando no existen", () => {
    const html = renderToStaticMarkup(
      <InstitutionalIdentityCard
        data={data({ internalCode: null, institutionalCode: null })}
        internalCode={null}
        institutionalCode={null}
        canLink
        onLink={vi.fn()}
      />,
    );
    expect(html).toContain("Sin código");
    expect(html).toContain("Pendiente de vinculación");
    expect(html).not.toContain("Código interno");
    expect(html).not.toContain("undefined");
  });
});

describe("InstitutionalIdentitySection", () => {
  it("no se renderiza sin permiso o feature flag", () => {
    expect(renderToStaticMarkup(
      <InstitutionalIdentitySection personId={1} internalCode={null} institutionalCode={null} documentType="DNI" documentNumber="41000057" canRead={false} canWrite={false} enabled />,
    )).toBe("");
    expect(renderToStaticMarkup(
      <InstitutionalIdentitySection personId={1} internalCode={null} institutionalCode={null} documentType="DNI" documentNumber="41000057" canRead canWrite={false} enabled={false} />,
    )).toBe("");
  });
});
