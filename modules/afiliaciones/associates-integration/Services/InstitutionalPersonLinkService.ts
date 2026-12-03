import { namesMatch } from "./SieActiveCodeSyncService";
import { selectCurrentInstitutionalCode } from "@/modules/shared/Utils/institutionalCode";
import {
  institutionalPersonLookupService,
  type InstitutionalPersonLookupService,
} from "./InstitutionalPersonLookupService";
import {
  InstitutionalPersonLinkError,
  type InstitutionalPersonLinkOutcome,
  type InstitutionalPersonLinkRecord,
  type InstitutionalPersonLinkStatusResult,
  type PersonIdentitySnapshot,
} from "../Models/InstitutionalPersonLink";
import type {
  InstitutionalPersonLookupRequest,
  InstitutionalPersonLookupResult,
} from "../Models/SiePersonLookup";
import { SiePersonLookupError } from "../Models/SiePersonLookup";
import { SiePersonLookupConfigurationError } from "../Config/SiePersonLookupConfig";
import { InstitutionalPersonLinkRepository } from "../Repositories/InstitutionalPersonLinkRepository";

type LookupFn = (
  input: InstitutionalPersonLookupRequest,
  context: { correlationId: string },
) => Promise<InstitutionalPersonLookupResult>;

type Dependencies = {
  repository?: InstitutionalPersonLinkRepository;
  lookup?: LookupFn;
};

export type LinkPersonInput = {
  actorUserId: number | null;
  correlationId: string;
  expectedEpeCod?: string;
};

const BLOCKING_FLAGS = new Set(["PERSONA_DADA_DE_BAJA", "PERSONA_FALLECIDA"]);

export class InstitutionalPersonLinkService {
  private readonly repository: InstitutionalPersonLinkRepository;
  private readonly lookup: LookupFn;

  public constructor(dependencies: Dependencies = {}) {
    this.repository = dependencies.repository ?? new InstitutionalPersonLinkRepository();
    this.lookup = dependencies.lookup ?? ((input, context) =>
      (institutionalPersonLookupService as InstitutionalPersonLookupService).lookup(input, context));
  }

  public async getStatus(personId: number): Promise<InstitutionalPersonLinkStatusResult> {
    const person = await this.repository.getPerson(personId);
    if (!person) {
      throw new InstitutionalPersonLinkError("No existe una persona local con ese identificador.", "PERSON_NOT_FOUND");
    }
    const link = await this.repository.getLinkByPerson(personId);
    const linkedRecords = person.sieRecords
      .filter((record) => record.linkStatus === "LINKED")
      .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime());
    const reasons: string[] = [];
    if (linkedRecords.length > 1) reasons.push("MULTIPLE_SIE_RECORDS");
    if (person.sieRecords.some((record) => record.linkStatus === "CONFLICT")) reasons.push("SIE_RECORD_CONFLICT");
    const reviewRequired = reasons.length > 0;
    return {
      status: link ? "LINKED" : reviewRequired ? "REVIEW_REQUIRED" : "PENDING",
      link,
      reviewRequired,
      reasons,
      internalCode: person.associateCode,
      institutionalCode: selectCurrentInstitutionalCode(linkedRecords),
    };
  }

  public async link(personId: number, input: LinkPersonInput): Promise<InstitutionalPersonLinkOutcome> {
    const person = await this.repository.getPerson(personId);
    if (!person) {
      await this.audit("SIE_PERSON_LINK_REJECTED", "PERSON_NOT_FOUND", personId, input);
      throw new InstitutionalPersonLinkError("No existe una persona local con ese identificador.", "PERSON_NOT_FOUND");
    }

    const existing = await this.repository.getLinkByPerson(personId);
    if (existing) {
      if (input.expectedEpeCod && input.expectedEpeCod.trim() !== existing.epeCod) {
        await this.audit("SIE_PERSON_LINK_CONFLICT", "PERSON_ALREADY_LINKED", personId, input, existing.epeCod, existing.id);
        throw new InstitutionalPersonLinkError(
          "La persona local ya está vinculada a otra identidad institucional.",
          "PERSON_ALREADY_LINKED",
        );
      }
      await this.audit("SIE_PERSON_LINK_VERIFIED", "ALREADY_LINKED", personId, input, existing.epeCod, existing.id);
      return { status: "ALREADY_LINKED", link: existing };
    }

    const reviewReasons = localReviewReasons(person);
    if (reviewReasons.length > 0) {
      await this.audit("SIE_PERSON_LINK_REJECTED", "MANUAL_REVIEW_REQUIRED", personId, input);
      throw new InstitutionalPersonLinkError(
        "La persona tiene registros institucionales que requieren revisión manual.",
        "MANUAL_REVIEW_REQUIRED",
      );
    }

    const documentType = mapLookupDocumentType(person.documentType);
    if (!documentType) {
      await this.audit("SIE_PERSON_LINK_REJECTED", "UNSUPPORTED_DOCUMENT", personId, input);
      throw new InstitutionalPersonLinkError(
        "El tipo de documento no está soportado para la consulta institucional.",
        "UNSUPPORTED_DOCUMENT",
      );
    }

    let lookupResult: InstitutionalPersonLookupResult;
    try {
      lookupResult = await this.lookup(
        { tipoDocumento: documentType, numeroDocumento: person.documentNumber },
        { correlationId: input.correlationId },
      );
    } catch (error) {
      const mapped = mapLookupFailure(error);
      await this.audit("SIE_PERSON_LINK_REJECTED", mapped.code, personId, input);
      throw new InstitutionalPersonLinkError(mapped.message, mapped.code);
    }

    if (lookupResult.outcome === "NOT_FOUND") {
      await this.audit("SIE_PERSON_LINK_REJECTED", "SIE_PERSON_NOT_FOUND", personId, input);
      throw new InstitutionalPersonLinkError(
        "No se encontró la persona en el maestro institucional de SIE.",
        "SIE_PERSON_NOT_FOUND",
      );
    }
    if (lookupResult.outcome === "AMBIGUOUS") {
      await this.audit("SIE_PERSON_LINK_REJECTED", "AMBIGUOUS_IDENTITY", personId, input);
      throw new InstitutionalPersonLinkError(
        "La identidad institucional es ambigua; requiere revisión manual.",
        "AMBIGUOUS_IDENTITY",
      );
    }

    const siePerson = lookupResult.person;
    const situation = lookupResult.situation;
    const expectedEpeCod = input.expectedEpeCod?.trim();
    if (expectedEpeCod && expectedEpeCod !== siePerson.codigo) {
      await this.audit("SIE_PERSON_LINK_CONFLICT", "IDENTITY_MISMATCH", personId, input, siePerson.codigo);
      throw new InstitutionalPersonLinkError(
        "La identidad institucional cambió desde la consulta. Vuelve a verificar.",
        "IDENTITY_MISMATCH",
      );
    }

    if (!namesMatch(siePerson, person)) {
      await this.audit("SIE_PERSON_LINK_CONFLICT", "IDENTITY_MISMATCH", personId, input, siePerson.codigo);
      throw new InstitutionalPersonLinkError(
        "Los datos de la persona no coinciden con la identidad institucional.",
        "IDENTITY_MISMATCH",
      );
    }

    if (siePerson.dadoDeBaja || siePerson.fallecido || situation.clasificacionIngreso === "BLOQUEADO"
      || situation.bloqueos.some((code) => BLOCKING_FLAGS.has(code))) {
      await this.audit("SIE_PERSON_LINK_REJECTED", "INSTITUTIONAL_RESTRICTION", personId, input, siePerson.codigo);
      throw new InstitutionalPersonLinkError(
        "La situación institucional no permite una vinculación administrativa.",
        "INSTITUTIONAL_RESTRICTION",
      );
    }
    if (situation.clasificacionIngreso === "REVISION_MANUAL" || situation.bloqueos.length > 0) {
      await this.audit("SIE_PERSON_LINK_REJECTED", "MANUAL_REVIEW_REQUIRED", personId, input, siePerson.codigo);
      throw new InstitutionalPersonLinkError(
        "La situación institucional requiere revisión manual.",
        "MANUAL_REVIEW_REQUIRED",
      );
    }

    const byEpe = await this.repository.getLinkByEpeCod(siePerson.codigo);
    if (byEpe) {
      if (byEpe.personId === personId) {
        await this.audit("SIE_PERSON_LINK_VERIFIED", "ALREADY_LINKED", personId, input, siePerson.codigo, byEpe.id);
        return { status: "ALREADY_LINKED", link: byEpe };
      }
      await this.audit("SIE_PERSON_LINK_CONFLICT", "SIE_IDENTITY_ALREADY_LINKED", personId, input, siePerson.codigo, byEpe.id);
      throw new InstitutionalPersonLinkError(
        "La identidad institucional ya está vinculada a otra persona local.",
        "SIE_IDENTITY_ALREADY_LINKED",
      );
    }

    const outcome = await this.repository.createLinkAndAudit({
      personId,
      epeCod: siePerson.codigo,
      source: "ADMINISTRATIVE_LINK",
      actorUserId: input.actorUserId,
      correlationId: input.correlationId,
      expectedPerson: {
        documentType: person.documentType,
        documentNumber: person.documentNumber,
        firstName: person.firstName,
        paternalLastName: person.paternalLastName,
        maternalLastName: person.maternalLastName,
      },
    });

    switch (outcome.kind) {
      case "CREATED":
        return { status: "LINKED", link: outcome.link };
      case "ALREADY_LINKED":
        await this.audit("SIE_PERSON_LINK_VERIFIED", "ALREADY_LINKED", personId, input, outcome.link.epeCod, outcome.link.id);
        return { status: "ALREADY_LINKED", link: outcome.link };
      case "PERSON_ALREADY_LINKED":
        await this.audit("SIE_PERSON_LINK_CONFLICT", "PERSON_ALREADY_LINKED", personId, input, outcome.link.epeCod, outcome.link.id);
        throw new InstitutionalPersonLinkError(
          "La persona local ya está vinculada a otra identidad institucional.",
          "PERSON_ALREADY_LINKED",
        );
      case "SIE_IDENTITY_ALREADY_LINKED":
        await this.audit("SIE_PERSON_LINK_CONFLICT", "SIE_IDENTITY_ALREADY_LINKED", personId, input, outcome.link.epeCod, outcome.link.id);
        throw new InstitutionalPersonLinkError(
          "La identidad institucional ya está vinculada a otra persona local.",
          "SIE_IDENTITY_ALREADY_LINKED",
        );
      case "REVIEW_REQUIRED":
        await this.audit("SIE_PERSON_LINK_REJECTED", "MANUAL_REVIEW_REQUIRED", personId, input);
        throw new InstitutionalPersonLinkError(
          "La persona tiene registros institucionales que requieren revisión manual.",
          "MANUAL_REVIEW_REQUIRED",
        );
      case "PERSON_CHANGED":
        await this.audit("SIE_PERSON_LINK_REJECTED", "PERSON_CHANGED", personId, input);
        throw new InstitutionalPersonLinkError(
          "Los datos locales de la persona cambiaron durante la vinculación. Vuelve a intentarlo.",
          "IDENTITY_MISMATCH",
        );
      case "PERSON_NOT_FOUND":
      default:
        await this.audit("SIE_PERSON_LINK_REJECTED", "PERSON_NOT_FOUND", personId, input);
        throw new InstitutionalPersonLinkError("No existe una persona local con ese identificador.", "PERSON_NOT_FOUND");
    }
  }

  private async audit(
    action: string,
    code: string,
    personId: number,
    input: LinkPersonInput,
    epeCod?: string,
    linkId?: number,
  ): Promise<void> {
    await this.repository.auditOnly({
      action,
      code,
      personId,
      epeCod: epeCod ?? input.expectedEpeCod ?? null,
      linkId: linkId ?? null,
      actorUserId: input.actorUserId,
      correlationId: input.correlationId,
    });
  }
}

export const institutionalPersonLinkService = new InstitutionalPersonLinkService();

function localReviewReasons(person: PersonIdentitySnapshot): string[] {
  const reasons: string[] = [];
  const linked = person.sieRecords.filter((record) => record.linkStatus === "LINKED");
  if (linked.length > 1) reasons.push("MULTIPLE_SIE_RECORDS");
  if (person.sieRecords.some((record) => record.linkStatus === "CONFLICT")) reasons.push("SIE_RECORD_CONFLICT");
  return reasons;
}

function mapLookupDocumentType(value: string): InstitutionalPersonLookupRequest["tipoDocumento"] | null {
  if (value === "DNI") return "DNI";
  if (value === "CE") return "CE";
  if (value === "PASSPORT") return "PASSPORT";
  return null;
}

function mapLookupFailure(error: unknown): { code: "SIE_UNAVAILABLE" | "INVALID_RESPONSE" | "INVALID_REQUEST" | "CONFIGURATION_ERROR"; message: string } {
  if (error instanceof SiePersonLookupConfigurationError) {
    return {
      code: "CONFIGURATION_ERROR",
      message: "La vinculación institucional no está configurada correctamente.",
    };
  }
  if (error instanceof SiePersonLookupError) {
    if (error.code === "INVALID_REQUEST" || error.code === "SIE_BAD_REQUEST") {
      return { code: "INVALID_REQUEST", message: "La solicitud de vinculación no es válida." };
    }
    if (error.code === "SIE_INVALID_RESPONSE") {
      return { code: "INVALID_RESPONSE", message: "SIE devolvió una respuesta no válida." };
    }
  }
  return { code: "SIE_UNAVAILABLE", message: "No fue posible verificar la identidad en SIE." };
}
