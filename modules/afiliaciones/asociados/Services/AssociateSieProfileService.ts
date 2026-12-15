import { prisma } from "@/lib/prisma";
import { AssociatesApiClient } from "@/modules/afiliaciones/associates-integration/Clients/AssociatesApiClient";
import { AssociatesPayloadValidationError, toSieDocumentType } from "@/modules/afiliaciones/associates-integration/Mappers/AssociatesPayloadMapper";
import type { SieAssociateState } from "@/modules/afiliaciones/associates-integration/Models/AssociateIntegration";
import { isPostgresQuotaSource } from "@/modules/afiliaciones/quotas/Config/QuotaSourceConfig";
import { QuotaObligationStateService } from "@/modules/afiliaciones/quotas/Services/QuotaObligationStateService";

type AssociateLookup = {
  membershipApplication: {
    findFirst(args: unknown): Promise<{ person: { id?: number; documentType: string; documentNumber: string; deletedAt: Date | null } | null } | null>;
  };
  person: {
    findUnique(args: unknown): Promise<{ id?: number; documentType: string; documentNumber: string; deletedAt: Date | null } | null>;
  };
};

type StateClient = Pick<AssociatesApiClient, "getAssociateState">;

export type AssociateSieProfileResponse =
  | { registered: false; checkedAt: string }
  | {
      registered: true;
      checkedAt: string;
      quotas: Array<{
        concepto: "INSCRIPCION" | "CUOTA";
        numero: number | null;
        monto: number;
        moneda: "S/" | "US$";
        anno: number;
        tipo: string;
        estadoContable: "Facturado" | "Pendiente" | "EnVoucher";
        fechaPago: string;
        fechaInicio: string;
        fechaFin: string;
        docGSer: string;
        docGNro: string;
        provider?: string | null;
      }>;
    };

export class AssociateSieProfileError extends Error {
  constructor(message: string, readonly status: 404 | 422) {
    super(message);
    this.name = "AssociateSieProfileError";
  }
}

/**
 * Read-only bridge from an internal completed application to its SIE state.
 * It deliberately has no outbox, payment, status-transition, or persistence side effects.
 */
export class AssociateSieProfileService {
  constructor(
    private readonly database: AssociateLookup = prisma as unknown as AssociateLookup,
    private readonly client?: StateClient,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async getByApplicationId(applicationId: number): Promise<AssociateSieProfileResponse> {
    if (!Number.isInteger(applicationId) || applicationId < 1) throw new AssociateSieProfileError("Asociado no encontrado.", 404);

    const application = await this.database.membershipApplication.findFirst({
      where: { id: applicationId, status: "COMPLETED", deletedAt: null, person: { is: { deletedAt: null } } },
      select: { person: { select: { id: true, documentType: true, documentNumber: true, deletedAt: true } } },
    });
    if (!application?.person) throw new AssociateSieProfileError("Asociado no encontrado.", 404);
    if (!application.person.documentNumber.trim()) throw new AssociateSieProfileError("El asociado no tiene un documento válido para consultar SIE.", 422);
    if (isPostgresQuotaSource() && application.person.id) {
      const state = await new QuotaObligationStateService().loadFromPostgres({ personId: application.person.id });
      return toAssociateSieProfileResponse(state, this.now().toISOString());
    }

    let tipoDocumento: "1" | "4" | "7";
    try {
      tipoDocumento = toSieDocumentType(application.person.documentType);
    } catch (error) {
      if (error instanceof AssociatesPayloadValidationError) throw new AssociateSieProfileError("El tipo de documento del asociado no es compatible con SIE.", 422);
      throw error;
    }

    return toAssociateSieProfileResponse(
      await this.apiClient().getAssociateState({ tipoDocumento, numDocumento: application.person.documentNumber }),
      this.now().toISOString(),
    );
  }

  private apiClient(): StateClient {
    return this.client ?? new AssociatesApiClient();
  }

  /**
   * Read-only SIE state for a historical associate that has no membership
   * application. Resolves identity from the person's document, mirroring the
   * application-based lookup for the V2 flow.
   */
  async getByPersonId(personId: number): Promise<AssociateSieProfileResponse> {
    if (!Number.isInteger(personId) || personId < 1) throw new AssociateSieProfileError("Asociado no encontrado.", 404);

    const person = await this.database.person.findUnique({
      where: { id: personId, deletedAt: null },
      select: { id: true, documentType: true, documentNumber: true, deletedAt: true },
    });
    if (!person) throw new AssociateSieProfileError("Asociado no encontrado.", 404);
    if (!person.documentNumber.trim()) throw new AssociateSieProfileError("El asociado no tiene un documento válido para consultar SIE.", 422);
    if (isPostgresQuotaSource()) {
      const state = await new QuotaObligationStateService().loadFromPostgres({ personId: person.id ?? personId });
      return toAssociateSieProfileResponse(state, this.now().toISOString());
    }

    let tipoDocumento: "1" | "4" | "7";
    try {
      tipoDocumento = toSieDocumentType(person.documentType);
    } catch (error) {
      if (error instanceof AssociatesPayloadValidationError) throw new AssociateSieProfileError("El tipo de documento del asociado no es compatible con SIE.", 422);
      throw error;
    }

    return toAssociateSieProfileResponse(
      await this.apiClient().getAssociateState({ tipoDocumento, numDocumento: person.documentNumber }),
      this.now().toISOString(),
    );
  }
}

export function toAssociateSieProfileResponse(state: SieAssociateState, checkedAt: string): AssociateSieProfileResponse {
  if (!state.status) return { registered: false, checkedAt };
  return {
    registered: true,
    checkedAt,
    quotas: state.cuotas.map((quota) => ({ ...quota })),
  };
}

export const associateSieProfileService = new AssociateSieProfileService();
