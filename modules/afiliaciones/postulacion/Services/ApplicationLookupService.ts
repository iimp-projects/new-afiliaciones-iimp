import { z } from "zod";
import { destinationChannels } from "@/modules/shared/Models/Verification";
import { VerificationError } from "@/modules/shared/Models/VerificationError";
import { ApplicationLookupRepository } from "../Repositories/ApplicationLookupRepository";
import { queryAuthorization } from "@/modules/afiliaciones/consulta/Services/QueryAuthorizationService";
import { resolveOtpChannelAvailability } from "./OtpChannelAvailability";
import { isUnstartedDraft } from "../Models/ApplicationAction";

export const applicationIdentitySchema = z.object({ documentType: z.enum(["DNI", "CE", "PASSPORT"]), documentNumber: z.string().trim().min(4).max(20).regex(/^[a-zA-Z0-9]+$/), affiliateType: z.enum(["ACTIVE", "STUDENT"]).optional() }).strict();
export class ApplicationLookupService {
  async lookup(input: unknown) {
    const parsed = applicationIdentitySchema.safeParse(input);
    if (!parsed.success) throw new VerificationError("Revisa el tipo y número de documento.");
    const repository = new ApplicationLookupRepository();
    // Reincorporación: una persona en estado SIE terminal (Separado/Renunciante/
    // Anulado/Fallecido) puede volver a postular aunque tenga solicitud previa.
    // Se trata como postulante nuevo para habilitar el formulario. Un fallo en la
    // consulta de estado no debe romper el lookup: se degrada a comportamiento normal.
    let reincorporable = false;
    try {
      reincorporable = await repository.isReincorporable(parsed.data.documentType, parsed.data.documentNumber);
    } catch (error) {
      console.error("[ApplicationLookup] isReincorporable failed", error instanceof Error ? error.message : String(error));
      reincorporable = false;
    }
    if (reincorporable) {
      return { hasApplication: false, requiresVerification: false, context: undefined, channels: [], options: [] };
    }
    const found = await repository.find(parsed.data.documentType, parsed.data.documentNumber, parsed.data.affiliateType);
    // Un borrador sin datos personales no es recuperable: si se ofrece como
    // postulación existente, el postulante queda atrapado entre la verificación
    // OTP, un formulario bloqueado y un borrador que nunca se puede completar.
    const applications = found.filter(application => !isUnstartedDraft(application.status, application.draftData));
    // Group contact choices, not application states. No personal or historical
    // details leave the server until an actual destination has been verified.
    const contacts = new Map<string, typeof applications[number]>();
    for (const application of applications) {
      const key = JSON.stringify([application.email.trim().toLowerCase(), application.phone.trim()]);
      if (!contacts.has(key)) contacts.set(key, application);
    }
    const options = Array.from(contacts.values()).map(application => ({ context: queryAuthorization.create(application.id, "QUERY_CHALLENGE"), channels: destinationChannels(application.email, application.phone, resolveOtpChannelAvailability()) }));
    return { hasApplication: applications.length > 0, requiresVerification: applications.length > 0, context: options[0]?.context, channels: options[0]?.channels || [], options };
  }
}
