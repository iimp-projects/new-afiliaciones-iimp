import type { QuotaAccountingStatus, QuotaConcept, QuotaFinancialState } from "@prisma/client";
import type { SieAssociateStateQuota, SieFinancialQuota, SieFinancialQuotaState } from "@/modules/afiliaciones/associates-integration/Models/AssociateIntegration";
import { QuotaDomainError } from "../Models/QuotaErrors";
import type { NormalizedQuota, QuotaFinancialPayload } from "../Models/QuotaModels";
import { QuotaIdentityResolver, assertUniqueQuotaIdentities, sha256, type QuotaIdentityInput, type QuotaPersonIdentityInput } from "./QuotaIdentityResolver";

const ACCOUNTING_STATUS_BY_VALUE: Readonly<Record<string, QuotaAccountingStatus>> = {
  Facturado: "FACTURADO",
  Pendiente: "PENDIENTE",
  EnVoucher: "EN_VOUCHER",
};

const SUPPORTED_CURRENCIES = new Set(["S/", "US$"]);

export class QuotaNormalizer {
  constructor(private readonly resolver: QuotaIdentityResolver = new QuotaIdentityResolver()) {}

  normalize(quota: SieAssociateStateQuota, person: QuotaPersonIdentityInput & { institutionalCode?: string | null }, inscriptionDiscriminator?: string): NormalizedQuota {
    const concept = this.concept(quota.concepto);
    const identityInput: QuotaIdentityInput = {
      provider: "SIE",
      documentType: person.documentType,
      documentNumber: person.documentNumber,
      concept,
      year: this.year(quota.anno),
      quotaNumber: quota.numero ?? null,
      inscriptionDiscriminator,
    };
    const identity = this.resolver.resolve(identityInput);

    const amount = this.amount(quota.monto);
    const currency = this.currency(quota.moneda);
    const accountingStatus = this.accountingStatus(quota.estadoContable);
    const membershipType = this.membershipType(quota.tipo);
    const paidAt = this.dateOrNull(quota.fechaPago, "fecha de pago");
    const periodStart = this.dateOrNull(quota.fechaInicio, "fecha de inicio");
    const periodEnd = this.dateOrNull(quota.fechaFin, "fecha de fin");
    const receiptSerie = this.emptyToNull(quota.docGSer);
    const receiptNumber = this.emptyToNull(quota.docGNro);

    const sourcePayloadHash = sha256(JSON.stringify({
      provider: identityInput.provider,
      concept,
      quotaNumber: quota.numero ?? null,
      year: identityInput.year,
      currency,
      amount,
      accountingStatus,
      membershipType,
      paidAt,
      periodStart,
      periodEnd,
      receiptSerie,
      receiptNumber,
    }));

    return {
      provider: "SIE",
      personIdentityHash: identity.personIdentityHash,
      documentType: identity.documentType,
      documentNumberHash: identity.documentNumberHash,
      sourceKey: identity.sourceKey,
      sourcePayloadHash,
      institutionalCode: this.emptyToNull(person.institutionalCode),
      concept,
      quotaNumber: quota.numero ?? null,
      year: identityInput.year,
      currency,
      amount,
      accountingStatus,
      membershipType,
      paidAt,
      periodStart,
      periodEnd,
      receiptSerie,
      receiptNumber,
    };
  }

  /**
   * Normaliza el contrato financiero v2. No reemplaza al normalizador v1:
   * agrega identidad legacy y campos financieros, conservando los campos v1
   * para compatibilidad con consumidores existentes.
   */
  normalizeFinancial(
    state: SieFinancialQuotaState,
    person: QuotaPersonIdentityInput & { institutionalCode?: string | null },
    options: { enrichedAt?: Date } = {},
  ): NormalizedQuota[] {
    if (state.status !== true) return [];
    const enrichedAt = (options.enrichedAt ?? new Date()).toISOString();
    const seenLegacyKeys = new Set<string>();
    return state.cuotas.map((quota) => this.normalizeFinancialQuota(quota, state, person, enrichedAt, seenLegacyKeys));
  }

  private normalizeFinancialQuota(
    quota: SieFinancialQuota,
    state: SieFinancialQuotaState & { status: true },
    person: QuotaPersonIdentityInput & { institutionalCode?: string | null },
    enrichedAt: string,
    seenLegacyKeys: Set<string>,
  ): NormalizedQuota {
    const socCod = quota.socCod.trim();
    if (!socCod || socCod !== state.socCod.trim()) {
      throw new QuotaDomainError("INVALID_SOC_COD", "La cuota financiera no corresponde al SocCod consultado.");
    }
    if (!Number.isSafeInteger(quota.socPagIte) || quota.socPagIte < 0) {
      throw new QuotaDomainError("INVALID_QUOTA_ITEM", "El item de cuota no es valido.");
    }
    const year = this.year(quota.anio);
    const tipo = quota.tipoLineaOriginal.trim().toUpperCase();
    if (!tipo) throw new QuotaDomainError("INVALID_QUOTA_TYPE", "El tipo de linea original es obligatorio.");
    const concept: QuotaConcept = tipo === "C" ? "CUOTA" : "INSCRIPCION";
    const quotaNumber = concept === "CUOTA" ? quota.numeroCuotaFuncional : null;
    if (concept === "CUOTA" && (!Number.isSafeInteger(quotaNumber) || (quotaNumber ?? 0) < 1)) {
      throw new QuotaDomainError("AMBIGUOUS_QUOTA_IDENTITY", "La cuota no tiene numero funcional estable.");
    }

    const personInput: QuotaIdentityInput = {
      provider: "SIE",
      documentType: person.documentType,
      documentNumber: person.documentNumber,
      concept,
      year,
      quotaNumber,
    };
    const fallbackSourceKey = this.resolver.resolve(personInput).sourceKey;
    const orgCode = quota.orgCod.trim();
    const legacyKey = this.resolver.resolveLegacyKey({ provider: "SIE", orgCod: orgCode, socCod, socPagIte: quota.socPagIte });
    if (seenLegacyKeys.has(legacyKey)) {
      throw new QuotaDomainError("AMBIGUOUS_QUOTA_IDENTITY", "La respuesta v2 contiene identidades legacy duplicadas.");
    }
    seenLegacyKeys.add(legacyKey);
    const sourceKey = concept === "CUOTA" ? fallbackSourceKey : legacyKey;

    const originalAmount = this.financialMoney(quota.importeOriginal);
    const paidAmount = this.financialMoney(quota.importeAbonado);
    const balanceAmount = this.financialMoney(quota.saldoPendiente);
    const currencyNormalized = this.financialCurrency(quota.monedaNormalizada);
    const currency = this.v1Currency(quota.monedaOriginal, currencyNormalized);
    const amount = originalAmount == null ? "0.00" : this.toTwoDecimals(originalAmount);
    const accountingStatus: QuotaAccountingStatus = quota.estadoContable === "FACTURADO"
      ? "FACTURADO"
      : quota.estadoContable === "EN_VOUCHER" || quota.estadoContable === "EnVoucher"
        ? "EN_VOUCHER"
        : "PENDIENTE";
    const membershipType = this.membershipFromStatus(quota.estadoAsociado);
    const financialStatus = this.financialState(quota.estadoFinanciero);
    const indicators = new Set<string>(quota.indicadoresCalidadFinanciera);
    if (quota.importeOriginal != null && originalAmount == null) indicators.add("INVALID_AMOUNT");
    if (originalAmount == null) indicators.add("AMOUNT_UNKNOWN");
    if (quota.importeAbonado != null && paidAmount == null) indicators.add("INVALID_PAID_AMOUNT");
    if (quota.saldoPendiente != null && balanceAmount == null) indicators.add("INVALID_BALANCE_AMOUNT");
    if (paidAmount == null || balanceAmount == null) indicators.add("PAID_OR_BALANCE_UNKNOWN");
    if (currencyNormalized == null) indicators.add("INVALID_CURRENCY");
    if (quota.saldoConsistente === false) indicators.add("BALANCE_INCONSISTENT");
    if (quota.periodoValido === false) indicators.add("PERIOD_INVALID");

    const financialDataQuality = {
      source: "SIE_V2",
      indicators: [...indicators],
      saldoConsistente: quota.saldoConsistente,
      periodoValido: quota.periodoValido,
      importesConocidos: quota.importesConocidos,
      clasificacionDatosDesconocidos: quota.clasificacionDatosDesconocidos,
    };
    const financial: QuotaFinancialPayload = {
      orgCode,
      socCod,
      socPagIte: quota.socPagIte,
      quotaType: tipo,
      originalAmount,
      originalCurrency: quota.monedaOriginal,
      currencyNormalized,
      paidAmount,
      balanceAmount,
      financialStatus,
      documentTypeCode: this.emptyToNull(quota.documentoTipo),
      documentDate: this.emptyToNull(quota.documentoFecha),
      documentSerie: this.emptyToNull(quota.documentoSerie),
      documentNumber: this.emptyToNull(quota.documentoNumero),
      periodStart: this.emptyToNull(quota.periodoInicio),
      periodEnd: this.emptyToNull(quota.periodoFin),
      paidAt: this.emptyToNull(quota.fechaPago),
      legacyKey,
      fallbackSourceKey,
      contractVersion: "v2",
      serviceReferences: quota.referenciasServiciosContables,
      financialDataQuality,
      financialEnrichedAt: enrichedAt,
      estadoFinancieroOriginal: quota.estadoFinanciero,
      indicadores: [...indicators],
      clasificacionDatosDesconocidos: quota.clasificacionDatosDesconocidos,
      saldoConsistente: quota.saldoConsistente,
      periodoValido: quota.periodoValido,
      importesConocidos: quota.importesConocidos,
    };

    const sourcePayloadHash = sha256(JSON.stringify({
      provider: "SIE",
      concept,
      quotaNumber,
      year,
      currency,
      amount,
      accountingStatus,
      membershipType,
      paidAt: financial.paidAt,
      periodStart: financial.periodStart,
      periodEnd: financial.periodEnd,
      receiptSerie: financial.documentSerie,
      receiptNumber: financial.documentNumber,
      financial: {
        ...financial,
        financialEnrichedAt: undefined,
        financialDataQuality: financialDataQuality,
      },
    }));

    return {
      provider: "SIE",
      personIdentityHash: this.resolver.resolvePerson(personInput).personIdentityHash,
      documentType: this.resolver.resolvePerson(personInput).documentType,
      documentNumberHash: this.resolver.resolvePerson(personInput).documentNumberHash,
      sourceKey,
      sourcePayloadHash,
      institutionalCode: this.emptyToNull(person.institutionalCode) ?? socCod,
      concept,
      quotaNumber,
      year,
      currency,
      amount,
      accountingStatus,
      membershipType,
      paidAt: financial.paidAt,
      periodStart: financial.periodStart,
      periodEnd: financial.periodEnd,
      receiptSerie: financial.documentSerie,
      receiptNumber: financial.documentNumber,
      financial,
    };
  }

  private financialMoney(value: string | null): string | null {
    if (value == null) return null;
    const normalized = value.trim();
    const match = /^(-?)(\d{1,12})(?:\.(\d{1,4}))?$/.exec(normalized);
    if (!match) return null;
    const sign = match[1] === "-" ? "-" : "";
    const integer = match[2].replace(/^0+(?=\d)/, "");
    const fraction = (match[3] ?? "").padEnd(4, "0");
    const result = `${sign}${integer}.${fraction}`;
    return result === "-0.0000" ? "0.0000" : result;
  }

  private toTwoDecimals(value: string): string {
    const number = Number(value);
    return Number.isFinite(number) ? number.toFixed(2) : "0.00";
  }

  private financialCurrency(value: string | null): "PEN" | "USD" | null {
    if (value == null) return null;
    const normalized = value.trim().toUpperCase();
    if (normalized === "PEN" || normalized === "S/." || normalized === "S/") return "PEN";
    if (normalized === "USD" || normalized === "US$") return "USD";
    return null;
  }

  private v1Currency(original: string | null, normalized: "PEN" | "USD" | null): string {
    if (normalized === "USD") return "US$";
    if (normalized === "PEN") return "S/";
    return original != null && original.toUpperCase().includes("US$") ? "US$" : "S/";
  }

  private membershipFromStatus(status: string | null): string {
    switch (status?.trim()) {
      case "A": return "ACTIVE";
      case "E": return "STUDENT";
      case "V": return "Vitalicio";
      case "H": return "Honorario";
      case "F": return "Fallecido";
      case "R": return "Renunciante";
      case "X": return "Separado";
      case "U": return "Anulado";
      case "T": return "Adherente";
      default: return status?.trim() || "UNKNOWN";
    }
  }

  private financialState(value: string): QuotaFinancialState {
    const normalized = value.trim().toUpperCase();
    if (normalized === "PAGADA" || normalized === "PARCIAL" || normalized === "PENDIENTE"
        || normalized === "EXONERADA" || normalized === "ANULADA" || normalized === "DESCONOCIDA") {
      return normalized as QuotaFinancialState;
    }
    return "DESCONOCIDA";
  }

  normalizeAll(
    quotas: readonly SieAssociateStateQuota[],
    person: QuotaPersonIdentityInput & { institutionalCode?: string | null },
    existingLegacyInscriptionYear?: number | null,
  ): NormalizedQuota[] {
    const inscriptions = quotas.filter((quota) => quota.concepto === "INSCRIPCION");
    const inscriptionsByYear = new Map<number, number>();
    for (const inscription of inscriptions) {
      inscriptionsByYear.set(inscription.anno, (inscriptionsByYear.get(inscription.anno) ?? 0) + 1);
    }
    if (inscriptions.length > 1 && [...inscriptionsByYear.values()].some((count) => count > 1)) {
      throw new QuotaDomainError(
        "AMBIGUOUS_QUOTA_IDENTITY",
        "El SIE devuelve múltiples inscripciones para el mismo año; no existe una identidad estable sin definir una regla funcional.",
      );
    }

    const multipleInscriptions = inscriptions.length > 1;
    const knownLegacyPresent = existingLegacyInscriptionYear != null && inscriptionsByYear.has(existingLegacyInscriptionYear);
    let primaryInscriptionYear: number | null = null;
    if (multipleInscriptions) {
      primaryInscriptionYear = knownLegacyPresent
        ? existingLegacyInscriptionYear
        : existingLegacyInscriptionYear == null
          ? Math.min(...inscriptionsByYear.keys())
          : null;
    } else if (inscriptions.length === 1) {
      const onlyYear = inscriptions[0].anno;
      primaryInscriptionYear = existingLegacyInscriptionYear == null || onlyYear === existingLegacyInscriptionYear ? onlyYear : null;
    }

    const normalized = quotas.map((quota) => this.normalize(
      quota,
      person,
      quota.concepto === "INSCRIPCION" && quota.anno !== primaryInscriptionYear ? String(quota.anno) : undefined,
    ));
    assertUniqueQuotaIdentities(normalized);
    return normalized;
  }

  private concept(value: string): QuotaConcept {
    if (value === "INSCRIPCION" || value === "CUOTA") return value;
    throw new QuotaDomainError("INVALID_CONCEPT", "El concepto de la cuota no es compatible con la integración SIE.");
  }

  private year(value: number): number {
    if (!Number.isSafeInteger(value) || value < 1900 || value > 2100) {
      throw new QuotaDomainError("INVALID_YEAR", "El año de la cuota no es válido.");
    }
    return value;
  }

  private amount(value: number): string {
    if (!Number.isFinite(value) || value < 0) {
      throw new QuotaDomainError("INVALID_AMOUNT", "El monto de la cuota no es válido.");
    }
    const minor = Math.round(value * 100);
    if (!Number.isSafeInteger(minor) || Math.abs(value * 100 - minor) > 1e-7) {
      throw new QuotaDomainError("INVALID_AMOUNT", "El monto de la cuota excede la precisión soportada.");
    }
    return (minor / 100).toFixed(2);
  }

  private currency(value: string): string {
    if (!SUPPORTED_CURRENCIES.has(value)) {
      throw new QuotaDomainError("INVALID_CURRENCY", "La moneda de la cuota no es compatible con la integración SIE.");
    }
    return value;
  }

  private accountingStatus(value: string): QuotaAccountingStatus {
    const status = ACCOUNTING_STATUS_BY_VALUE[value];
    if (!status) {
      throw new QuotaDomainError("INVALID_ACCOUNTING_STATUS", "El estado contable de la cuota no es compatible con la integración SIE.");
    }
    return status;
  }

  private membershipType(value: string): string {
    const normalized = value.trim();
    if (!normalized) {
      throw new QuotaDomainError("INVALID_MEMBERSHIP_TYPE", "El tipo de registro de la cuota es obligatorio.");
    }
    return normalized;
  }

  private dateOrNull(value: string, label: string): string | null {
    if (!value) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new QuotaDomainError("INVALID_DATE", `La ${label} de la cuota no es válida.`);
    }
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
      throw new QuotaDomainError("INVALID_DATE", `La ${label} de la cuota no es válida.`);
    }
    return value;
  }

  private emptyToNull(value: string | null | undefined): string | null {
    if (typeof value !== "string") return null;
    const normalized = value.trim();
    return normalized ? normalized : null;
  }
}
