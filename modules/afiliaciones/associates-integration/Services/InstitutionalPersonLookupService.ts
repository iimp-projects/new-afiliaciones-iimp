import { SiePersonClient } from "../Clients/SiePersonClient";
import {
  getSiePersonLookupConfig,
  type SiePersonLookupConfig,
} from "../Config/SiePersonLookupConfig";
import {
  SiePersonLookupError,
  type InstitutionalPersonLookupRequest,
  type InstitutionalPersonLookupResult,
  type SiePersonClassification,
  type SiePersonLookupRequest,
  type SiePersonLookupResponse,
} from "../Models/SiePersonLookup";
import { institutionalPersonLookupRequestSchema } from "../Schemas/SiePersonLookupSchemas";

export type SiePersonClientLike = {
  lookup(input: SiePersonLookupRequest, options?: { correlationId?: string }): Promise<SiePersonLookupResponse>;
};

export type InstitutionalPersonLookupContext = { correlationId: string };

type Dependencies = {
  client?: SiePersonClientLike;
  config?: SiePersonLookupConfig;
};

/**
 * Servicio de dominio de solo lectura. Abstrae el cliente HTTP y traduce el
 * contrato SIE a un resultado de negocio seguro. No persiste nada: no crea ni
 * actualiza Person, SieAssociateRecord, AssociateIntegration ni códigos.
 */
export class InstitutionalPersonLookupService {
  public constructor(private readonly dependencies: Dependencies = {}) {}

  public async lookup(
    input: InstitutionalPersonLookupRequest,
    context: InstitutionalPersonLookupContext,
  ): Promise<InstitutionalPersonLookupResult> {
    const parsed = institutionalPersonLookupRequestSchema.safeParse(input);
    if (!parsed.success) {
      throw new SiePersonLookupError("La identidad documental no es válida.", {
        code: "INVALID_REQUEST",
        retryable: false,
        correlationId: context.correlationId,
      });
    }

    const request: SiePersonLookupRequest = {
      tipoDocumento: toSieDocumentType(parsed.data.tipoDocumento),
      numeroDocumento: parsed.data.numeroDocumento,
    };

    const client = this.dependencies.client
      ?? new SiePersonClient(this.dependencies.config ?? getSiePersonLookupConfig());
    const response = await client.lookup(request, { correlationId: context.correlationId });

    if (response.resultado === "FOUND") {
      if (!response.persona || !response.situacionInstitucional) {
        throw new SiePersonLookupError("SIE devolvió una respuesta institucional incompleta.", {
          code: "SIE_INVALID_RESPONSE",
          retryable: false,
          correlationId: context.correlationId,
        });
      }
      return {
        outcome: "FOUND",
        correlationId: context.correlationId,
        person: response.persona,
        situation: response.situacionInstitucional,
        message: messageForClassification(response.situacionInstitucional.clasificacionIngreso),
        reason: response.situacionInstitucional.motivo,
      };
    }

    if (response.resultado === "NOT_FOUND") {
      return {
        outcome: "NOT_FOUND",
        correlationId: context.correlationId,
        message: "No se encontró una persona con ese documento en SIE.",
      };
    }

    return {
      outcome: "AMBIGUOUS",
      correlationId: context.correlationId,
      coincidencias: response.coincidencias ?? 0,
      message: "SIE reportó múltiples coincidencias para ese documento; se requiere revisión manual.",
    };
  }
}

export function toSieDocumentType(value: InstitutionalPersonLookupRequest["tipoDocumento"]): SiePersonLookupRequest["tipoDocumento"] {
  return value === "PASSPORT" || value === "PASAPORTE" ? "PASAPORTE" : value;
}

export function messageForClassification(classification: SiePersonClassification): string {
  switch (classification) {
    case "NUEVO":
      return "SIE no registra un código institucional previo para esta persona.";
    case "REINGRESO":
      return "SIE registra un código anterior no vigente; corresponde evaluar una reincorporación.";
    case "ASOCIADO_EXISTENTE":
      return "SIE registra a la persona como asociada vigente.";
    case "BLOQUEADO":
      return "SIE registra una condición que bloquea una nueva incorporación.";
    case "REVISION_MANUAL":
      return "La situación institucional requiere revisión manual antes de continuar.";
    default:
      return "La situación institucional requiere revisión manual antes de continuar.";
  }
}

export const institutionalPersonLookupService = new InstitutionalPersonLookupService();
