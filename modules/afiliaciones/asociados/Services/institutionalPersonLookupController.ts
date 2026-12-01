import { institutionalPersonLookupRequestSchema } from "@/modules/afiliaciones/associates-integration/Schemas/SiePersonLookupSchemas";
import type {
  InstitutionalPersonLookupApiOutcome,
  InstitutionalPersonLookupBusinessResult,
  InstitutionalPersonLookupErrorResult,
  LookupDocumentType,
  LookupInput,
} from "./institutionalPersonLookupApi";

export type LookupStatus = "idle" | "loading" | "result" | "error";

export type InstitutionalPersonLookupState = {
  status: LookupStatus;
  documentType: LookupDocumentType;
  documentNumber: string;
  result: InstitutionalPersonLookupBusinessResult | null;
  error: InstitutionalPersonLookupErrorResult | null;
  fieldError: string | null;
};

export type InstitutionalPersonLookupFn = (
  input: LookupInput,
  options?: { signal?: AbortSignal },
) => Promise<InstitutionalPersonLookupApiOutcome>;

export function createInitialInstitutionalPersonLookupState(): InstitutionalPersonLookupState {
  return {
    status: "idle",
    documentType: "DNI",
    documentNumber: "",
    result: null,
    error: null,
    fieldError: null,
  };
}

export function canSubmitInstitutionalPersonLookup(
  state: InstitutionalPersonLookupState,
  cooldownSeconds: number,
): boolean {
  return state.status !== "loading" && cooldownSeconds <= 0;
}

/**
 * Controlador sin dependencias de React. Gestiona validación, solicitud,
 * abortos, respuestas obsoletas, doble submit y limpieza de datos.
 */
export class InstitutionalPersonLookupController {
  private state = createInitialInstitutionalPersonLookupState();
  private sequence = 0;
  private abort: AbortController | null = null;

  public constructor(
    private readonly lookup: InstitutionalPersonLookupFn,
    private readonly onChange: (state: InstitutionalPersonLookupState) => void,
  ) {}

  public getState(): InstitutionalPersonLookupState {
    return this.state;
  }

  public open(): void {
    this.cancelInFlight();
    this.sequence += 1;
    this.state = createInitialInstitutionalPersonLookupState();
    this.emit();
  }

  public close(): void {
    this.cancelInFlight();
    this.sequence += 1;
    this.state = createInitialInstitutionalPersonLookupState();
    this.emit();
  }

  public reset(): void {
    this.open();
  }

  public setDocumentType(value: string): void {
    if (value !== "DNI" && value !== "CE" && value !== "PASSPORT") return;
    if (value === this.state.documentType) return;
    this.cancelInFlight();
    this.sequence += 1;
    this.state = {
      ...this.state,
      status: "idle",
      documentType: value,
      documentNumber: "",
      result: null,
      error: null,
      fieldError: null,
    };
    this.emit();
  }

  public setDocumentNumber(value: string): void {
    this.cancelInFlight();
    this.sequence += 1;
    this.state = {
      ...this.state,
      status: "idle",
      documentNumber: value,
      result: null,
      error: null,
      fieldError: null,
    };
    this.emit();
  }

  public async submit(): Promise<InstitutionalPersonLookupBusinessResult | null> {
    if (this.state.status === "loading") return null;

    const parsed = institutionalPersonLookupRequestSchema.safeParse({
      tipoDocumento: this.state.documentType,
      numeroDocumento: this.state.documentNumber,
    });
    if (!parsed.success) {
      const issue =
        parsed.error.issues.find((item) => item.path.includes("numeroDocumento"))
        ?? parsed.error.issues[0];
      this.state = {
        ...this.state,
        status: "idle",
        result: null,
        error: null,
        fieldError: issue?.message ?? "Revisa el tipo y número de documento.",
      };
      this.emit();
      return null;
    }

    const request: LookupInput = {
      tipoDocumento: parsed.data.tipoDocumento === "PASAPORTE" ? "PASSPORT" : parsed.data.tipoDocumento,
      numeroDocumento: parsed.data.numeroDocumento,
    };

    this.cancelInFlight();
    const controller = new AbortController();
    this.abort = controller;
    const sequence = ++this.sequence;
    this.state = {
      ...this.state,
      status: "loading",
      documentNumber: request.numeroDocumento,
      result: null,
      error: null,
      fieldError: null,
    };
    this.emit();

    try {
      const outcome = await this.lookup(request, { signal: controller.signal });
      if (sequence !== this.sequence || controller.signal.aborted) return null;

      if (outcome.kind === "ERROR") {
        this.state = { ...this.state, status: "error", result: null, error: outcome };
        this.emit();
        return null;
      }

      this.state = { ...this.state, status: "result", result: outcome, error: null };
      this.emit();
      return outcome;
    } catch {
      if (sequence !== this.sequence || controller.signal.aborted) return null;
      this.state = {
        ...this.state,
        status: "error",
        result: null,
        error: {
          kind: "ERROR",
          code: "NETWORK_ERROR",
          message: "No se pudo conectar con el servicio de consulta.",
        },
      };
      this.emit();
      return null;
    } finally {
      if (this.abort === controller) this.abort = null;
    }
  }

  public dispose(): void {
    this.cancelInFlight();
    this.sequence += 1;
  }

  private cancelInFlight(): void {
    this.abort?.abort();
    this.abort = null;
  }

  private emit(): void {
    this.onChange(this.state);
  }
}
