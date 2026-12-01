import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-dom", async (original) => ({
  ...(await original<typeof import("react-dom")>()),
  createPortal: (children: import("react").ReactNode) => children,
}));
vi.stubGlobal("document", { body: {}, activeElement: null });

import { InstitutionalPersonLookupDialog } from "../Components/InstitutionalPersonLookupDialog";

describe("InstitutionalPersonLookupDialog", () => {
  it("renderiza el formulario institucional inicial y no ofrece acciones de escritura", () => {
    const html = renderToStaticMarkup(
      <InstitutionalPersonLookupDialog open onClose={vi.fn()} />,
    );

    expect(html).toContain("Consultar persona");
    expect(html).toContain("Maestro institucional de personas del IIMP.");
    expect(html).toContain("Tipo de documento");
    expect(html).toContain("Número de documento");
    expect(html).toContain("8 dígitos.");
    expect(html).toContain("Consultar");
    expect(html).toContain("Consulta de solo lectura.");
    expect(html).toContain("Cerrar");
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).not.toContain("Crear asociado");
    expect(html).not.toContain("Vincular");
    expect(html).not.toContain("Reincorporar");
  });

  it("no renderiza nada cuando está cerrado", () => {
    expect(renderToStaticMarkup(<InstitutionalPersonLookupDialog open={false} onClose={vi.fn()} />)).toBe("");
  });
});
