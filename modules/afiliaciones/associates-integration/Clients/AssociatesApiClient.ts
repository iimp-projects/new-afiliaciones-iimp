import { getAssociatesApiConfig, type AssociatesApiConfig } from "../Config/AssociatesApiConfig";
import { parseAssociateListPage, parseAssociateListPageWithClave } from "../Mappers/SieAssociateListMapper";
import type { AssociateRequestPayloadSnapshot, SieAssociateCuotaResult, SieAssociateReceipt, SieAssociateState, SieAssociateStateQuota, SieAssociateStateRequest, SieFinancialQuota, SieFinancialQuotaState, SieFinancialServiceReference } from "../Models/AssociateIntegration";
import type { SieAssociateListPage, SieAssociateListPageWithClave, SieAssociateListRequest } from "../Models/SieAssociateList";
import type { SieQuotaPreview } from "@/modules/afiliaciones/quotas/Models/QuotaCreation";
import { AssociatesApiError } from "./AssociatesApiError";

type FetchLike = typeof fetch;
type Operation = "LOGIN" | "CREATE_ASSOCIATE" | "GET_ASSOCIATE_STATE" | "LIST_ASSOCIATES" | "PREVIEW_NEW_QUOTA" | "CREATE_NEW_QUOTA" | "GET_QUOTA_STATE" | "GET_FINANCIAL_QUOTA_STATE";
type TokenCache = { token: string; expiresAt: number };
export type AssociatesCreateResult = { externalAssociateCode: number; externalMessage: string; httpStatus: number; ingreso?: string; codigoAnterior?: number | null; voucher?: number | null; receipt?: SieAssociateReceipt; cuotas?: SieAssociateCuotaResult[] };
type ErrorBody = { codigo?: string; mensaje?: string; identificador?: string; detalles?: string[] };
type AssociateStateParseOptions = { allowEmptyInvoicedPaidDate?: boolean };

export class AssociatesApiClient {
  private tokenCache: TokenCache | null = null;
  constructor(private readonly config: AssociatesApiConfig = getAssociatesApiConfig(), private readonly fetcher: FetchLike = fetch, private readonly now: () => number = Date.now) {}

  async createAssociate(payload: AssociateRequestPayloadSnapshot): Promise<AssociatesCreateResult> {
    try { return await this.postAssociate(payload); }
    catch (error) {
      if (!(error instanceof AssociatesApiError) || error.httpStatus !== 401) throw error;
      this.tokenCache = null;
      try { return await this.postAssociate(payload); }
      catch (retryError) {
        if (retryError instanceof AssociatesApiError && retryError.httpStatus === 401) throw new AssociatesApiError(retryError.message, { ...retryError.options, retryable: false });
        throw retryError;
      }
    }
  }

  /**
   * Read-only SIE query. P0-A intentionally does not connect this operation to
   * outbox processing, payments, application statuses, or timeline data.
   */
  async getAssociateState(input: SieAssociateStateRequest): Promise<SieAssociateState> {
    return this.getStateWithRetry(input);
  }

  /**
   * Variante exclusiva del dominio Cuotas. Permite fechaPago vacía en cuotas
   * Facturado (Facturado no implica pagado), sin relajar el parser compartido
   * que usan afiliaciones y pagos.
   */
  async getAssociateStateForQuotas(input: SieAssociateStateRequest): Promise<SieAssociateState> {
    return this.getStateWithRetry(input, { allowEmptyInvoicedPaidDate: true });
  }

  private async getStateWithRetry(input: SieAssociateStateRequest, options?: AssociateStateParseOptions): Promise<SieAssociateState> {
    assertStateRequest(input);
    try { return await this.getAssociateStateOnce(input, options); }
    catch (error) {
      if (!(error instanceof AssociatesApiError) || error.httpStatus !== 401) throw error;
      this.tokenCache = null;
      try { return await this.getAssociateStateOnce(input, options); }
      catch (retryError) {
        if (retryError instanceof AssociatesApiError && retryError.httpStatus === 401) throw new AssociatesApiError(retryError.message, { ...retryError.options, retryable: false });
        throw retryError;
      }
    }
  }

  async listAssociates(input: SieAssociateListRequest = {}): Promise<SieAssociateListPage> {
    const body: Record<string, unknown> = { Pagina: input.pagina ?? 1, TamanioPagina: input.tamanioPagina ?? 500 };
    if (input.tipo) body.Tipo = input.tipo;
    try { return await this.listAssociatesOnce(body); }
    catch (error) {
      if (!(error instanceof AssociatesApiError) || error.httpStatus !== 401) throw error;
      this.tokenCache = null;
      try { return await this.listAssociatesOnce(body); }
      catch (retryError) {
        if (retryError instanceof AssociatesApiError && retryError.httpStatus === 401) throw new AssociatesApiError(retryError.message, { ...retryError.options, retryable: false });
        throw retryError;
      }
    }
  }

  private async listAssociatesOnce(body: Record<string, unknown>): Promise<SieAssociateListPage> {
    const token = await this.token();
    const response = await this.request("/ventas/asociados/lista", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) }, "LIST_ASSOCIATES");
    if (!response.ok) throw await this.toError(response, "LIST_ASSOCIATES");
    return parseAssociateListPage(await this.json(response, "LIST_ASSOCIATES"));
  }

  async listAssociatesWithClave(input: SieAssociateListRequest = {}): Promise<SieAssociateListPageWithClave> {
    const body: Record<string, unknown> = { Pagina: input.pagina ?? 1, TamanioPagina: input.tamanioPagina ?? 500 };
    if (input.tipo) body.Tipo = input.tipo;
    try { return await this.listAssociatesWithClaveOnce(body); }
    catch (error) {
      if (!(error instanceof AssociatesApiError) || error.httpStatus !== 401) throw error;
      this.tokenCache = null;
      try { return await this.listAssociatesWithClaveOnce(body); }
      catch (retryError) {
        if (retryError instanceof AssociatesApiError && retryError.httpStatus === 401) throw new AssociatesApiError(retryError.message, { ...retryError.options, retryable: false });
        throw retryError;
      }
    }
  }

  private async listAssociatesWithClaveOnce(body: Record<string, unknown>): Promise<SieAssociateListPageWithClave> {
    const token = await this.token();
    const response = await this.request("/ventas/asociados/lista", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) }, "LIST_ASSOCIATES");
    if (!response.ok) throw await this.toError(response, "LIST_ASSOCIATES");
    return parseAssociateListPageWithClave(await this.json(response, "LIST_ASSOCIATES"));
  }

  async getQuotaStateBySocCod(socCod: string): Promise<SieAssociateState> {
    const path = `/integraciones/afi/cuotas-socios/asociados/${encodeURIComponent(socCod)}/estado`;
    const response = await this.request(path, { method: "GET", headers: { authorization: `Bearer ${await this.token()}` } }, "GET_QUOTA_STATE");
    if (!response.ok) throw await this.toError(response, "GET_QUOTA_STATE");
    return parseAssociateState(await this.json(response, "GET_QUOTA_STATE"), { allowEmptyInvoicedPaidDate: true });
  }

  async getFinancialQuotaStateBySocCod(socCod: string): Promise<SieFinancialQuotaState> {
    const path = `/integraciones/afi/v2/cuotas-socios/asociados/${encodeURIComponent(socCod)}/estado`;
    const response = await this.request(path, { method: "GET", headers: { authorization: `Bearer ${await this.token()}` } }, "GET_FINANCIAL_QUOTA_STATE");
    if (!response.ok) throw await this.toError(response, "GET_FINANCIAL_QUOTA_STATE");
    return parseFinancialQuotaState(await this.json(response, "GET_FINANCIAL_QUOTA_STATE"));
  }

  async previewNewQuota(socCod: string): Promise<SieQuotaPreview> {
    const path = `/integraciones/afi/cuotas-socios/asociados/${encodeURIComponent(socCod)}/preview`;
    const response = await this.request(path, { method: "GET", headers: { authorization: `Bearer ${await this.token()}` } }, "PREVIEW_NEW_QUOTA");
    if (!response.ok) throw await this.toError(response, "PREVIEW_NEW_QUOTA");
    return parseNewQuota(await this.json(response, "PREVIEW_NEW_QUOTA"));
  }

  async createNewQuota(socCod: string, input: { idempotencyKey: string; esperadoInicio?: string; esperadoFin?: string; esperadoAnio?: number; esperadoImporte?: string; esperadaMoneda?: string; esperadoTipo?: string }): Promise<SieQuotaPreview> {
    const path = `/integraciones/afi/cuotas-socios/asociados/${encodeURIComponent(socCod)}/nueva-cuota`;
    const response = await this.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${await this.token()}` },
      body: JSON.stringify(input),
    }, "CREATE_NEW_QUOTA");
    if (!response.ok) throw await this.toError(response, "CREATE_NEW_QUOTA");
    return parseNewQuota(await this.json(response, "CREATE_NEW_QUOTA"));
  }

  private async postAssociate(payload: AssociateRequestPayloadSnapshot): Promise<AssociatesCreateResult> {
    const token = await this.token();
    const response = await this.request("/asociados", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(payload) }, "CREATE_ASSOCIATE");
    if (!response.ok) throw await this.toError(response, "CREATE_ASSOCIATE");
    const body = await this.json(response, "CREATE_ASSOCIATE");
    if (body?.estado !== true || !Number.isInteger(body.codigo)) throw new AssociatesApiError("La API de asociados devolvió una respuesta de éxito inválida.", { retryable: false, operation: "CREATE_ASSOCIATE", kind: "INVALID_RESPONSE" });
    const contable = isRecord(body.contable) ? body.contable : undefined;
    return {
      externalAssociateCode: body.codigo,
      externalMessage: typeof body.msg === "string" ? body.msg : "Success",
      httpStatus: response.status,
      ...(typeof body.ingreso === "string" && body.ingreso.trim() ? { ingreso: body.ingreso.trim() } : {}),
      codigoAnterior: Number.isInteger(body.codigoAnterior) ? body.codigoAnterior : null,
      voucher: Number.isInteger(body.voucher) ? body.voucher : null,
      receipt: contable ? { type: stringOrUndefined(contable.tipoDocumento), serie: stringOrUndefined(contable.serie), number: stringOrUndefined(contable.numero), pdfReference: stringOrUndefined(contable.pdfUrl) } : undefined,
      cuotas: Array.isArray(body.cuotas) ? (body.cuotas.map(parseAssociateCuotaResult) as Array<SieAssociateCuotaResult | null>).filter((item): item is SieAssociateCuotaResult => item !== null) : undefined,
    };
  }

  private async getAssociateStateOnce(input: SieAssociateStateRequest, options?: AssociateStateParseOptions): Promise<SieAssociateState> {
    const token = await this.token();
    const query = new URLSearchParams({ tipo_documento: input.tipoDocumento, num_documento: input.numDocumento });
    const response = await this.request(`/asociados/estado?${query.toString()}`, { method: "GET", headers: { authorization: `Bearer ${token}` } }, "GET_ASSOCIATE_STATE");
    if (!response.ok) throw await this.toError(response, "GET_ASSOCIATE_STATE");
    return parseAssociateState(await this.json(response, "GET_ASSOCIATE_STATE"), options);
  }

  private async token(): Promise<string> {
    const safetyWindowMs = 30_000;
    if (this.tokenCache && this.tokenCache.expiresAt - safetyWindowMs > this.now()) return this.tokenCache.token;
    const response = await this.request("/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ usuario: this.config.user, clave: this.config.password }) }, "LOGIN");
    if (!response.ok) throw await this.toError(response, "LOGIN");
    const body = await this.json(response, "LOGIN");
    if (typeof body?.token !== "string" || !body.token || !Number.isInteger(body.expiraEnSegundos) || body.expiraEnSegundos <= 30) throw new AssociatesApiError("La API de asociados devolvió un token inválido.", { retryable: false, operation: "LOGIN" });
    this.tokenCache = { token: body.token, expiresAt: this.now() + body.expiraEnSegundos * 1000 };
    return body.token;
  }

  private async request(path: string, init: RequestInit, operation: Operation): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.config.timeoutMs);
    try { return await this.fetcher(`${this.config.baseUrl}${path}`, { ...init, signal: controller.signal }); }
    catch (cause) { const timeout = cause instanceof Error && cause.name === "AbortError"; throw new AssociatesApiError(timeout ? "Tiempo de espera agotado al comunicarse con la API de asociados." : "No se pudo comunicar con la API de asociados.", { retryable: true, operation, kind: timeout ? "TIMEOUT" : "TRANSPORT_ERROR", cause }); }
    finally { clearTimeout(timeout); }
  }

  private async toError(response: Response, operation: Operation): Promise<AssociatesApiError> {
    const body = await this.json(response, operation, true) as ErrorBody | null;
    const retryable = operation === "LOGIN" ? response.status === 429 : response.status >= 500;
    return new AssociatesApiError(body?.mensaje || `La API de asociados respondió HTTP ${response.status}.`, { httpStatus: response.status, code: body?.codigo, identifier: body?.identificador, details: Array.isArray(body?.detalles) ? body.detalles.filter((item): item is string => typeof item === "string") : undefined, retryable, operation, kind: httpErrorKind(response.status), retryAfterMs: parseRetryAfterMs(response.headers.get("retry-after")) });
  }

  private async json(response: Response, operation: Operation, allowEmpty = false): Promise<any> {
    try { return await response.json(); }
    catch { if (allowEmpty) return null; throw new AssociatesApiError("La API de asociados devolvió JSON inválido.", { retryable: false, operation }); }
  }
}

function stringOrUndefined(value: unknown) { return typeof value === "string" && value.trim() ? value : undefined; }

function parseAssociateCuotaResult(value: unknown): SieAssociateCuotaResult | null {
  if (!isRecord(value)) return null;
  if (value.concepto !== "INSCRIPCION" && value.concepto !== "CUOTA") return null;
  if (typeof value.anno !== "number" || !Number.isSafeInteger(value.anno)) return null;
  if (typeof value.monto !== "number" || !Number.isFinite(value.monto)) return null;
  if (typeof value.moneda !== "string") return null;
  return {
    concepto: value.concepto,
    anno: value.anno,
    monto: value.monto,
    moneda: value.moneda,
    ...(typeof value.fechaInicio === "string" && value.fechaInicio ? { fechaInicio: value.fechaInicio } : {}),
    ...(typeof value.fechaFin === "string" && value.fechaFin ? { fechaFin: value.fechaFin } : {}),
  };
}

function parseRetryAfterMs(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(Math.round(seconds * 1000), 60_000);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.min(Math.max(0, date - Date.now()), 60_000);
}

function assertStateRequest(input: SieAssociateStateRequest): void {
  if (!input || !(input.tipoDocumento === "1" || input.tipoDocumento === "4" || input.tipoDocumento === "7") || typeof input.numDocumento !== "string" || !input.numDocumento.trim()) {
    throw new AssociatesApiError("La consulta de estado requiere un tipo y número de documento válidos.", { retryable: false, operation: "GET_ASSOCIATE_STATE" });
  }
}

function parseNewQuota(value: unknown): SieQuotaPreview {
  if (!isRecord(value) || typeof value.puede !== "boolean") throw invalidQuotaResponse("La integración devolvió una vista previa inválida.");
  return {
    inicio: optionalDate(value.inicio),
    fin: optionalDate(value.fin),
    anio: typeof value.anio === "number" && Number.isSafeInteger(value.anio) ? value.anio : null,
    importe: value.importe == null ? null : String(value.importe),
    moneda: value.moneda == null ? null : String(value.moneda),
    tipo: value.tipo == null ? null : String(value.tipo),
    puede: value.puede,
    motivo: typeof value.motivo === "string" ? value.motivo : null,
    ultimaFin: optionalDate(value.ultimaFin),
    anticipada: value.anticipada === true,
    lineas: typeof value.lineas === "number" && Number.isSafeInteger(value.lineas) ? value.lineas : null,
    socioCodigo: typeof value.socioCodigo === "string" ? value.socioCodigo : null,
    idempotencyKey: typeof value.idempotencyKey === "string" ? value.idempotencyKey : null,
    idempotente: value.idempotente === true,
  };
}

function optionalDate(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalidQuotaResponse("La integración devolvió una fecha inválida.");
  return value;
}

function invalidQuotaResponse(message: string): AssociatesApiError {
  return new AssociatesApiError(message, { retryable: false, operation: "PREVIEW_NEW_QUOTA", kind: "INVALID_RESPONSE" });
}

function parseAssociateState(value: unknown, options?: AssociateStateParseOptions): SieAssociateState {
  if (!isRecord(value) || typeof value.status !== "boolean") throw invalidStateResponse("La API de asociados devolvió un estado inválido.");
  if (value.status === false) {
    if (typeof value.message !== "string") throw invalidStateResponse("La API de asociados devolvió un mensaje de estado inválido.");
    return { status: false, message: value.message };
  }
  if (!Array.isArray(value.cuotas)) throw invalidStateResponse("La API de asociados devolvió cuotas inválidas.");
  return { status: true, cuotas: value.cuotas.map((quota) => parseStateQuota(quota, options)), ...(Number.isInteger(value.codigo) ? { codigo: value.codigo as number } : {}) };
}

function parseStateQuota(value: unknown, options?: AssociateStateParseOptions): SieAssociateStateQuota {
  if (!isRecord(value)) throw invalidStateResponse("La API de asociados devolvió una cuota inválida.");
  const concepto = oneOf(value.concepto, ["INSCRIPCION", "CUOTA"] as const);
  const numero = concepto === "INSCRIPCION"
    ? parseInscriptionNumber(value.numero)
    : finiteInteger(value.numero);
  const monto = finiteNumber(value.monto);
  if (monto < 0) throw invalidStateResponse("La API de asociados devolvió un monto inválido.");
  const anno = finiteInteger(value.anno);
  const estadoContable = oneOf(value.estadoContable, ["Facturado", "Pendiente", "EnVoucher"] as const);
  const fechaPago = dateField(value.fechaPago, estadoContable, options?.allowEmptyInvoicedPaidDate ?? false);
  const fechaInicio = dateField(value.fechaInicio, estadoContable, concepto === "INSCRIPCION");
  const fechaFin = dateField(value.fechaFin, estadoContable, concepto === "INSCRIPCION");
  return {
    concepto,
    numero,
    monto,
    moneda: oneOf(value.moneda, ["S/", "US$"] as const),
    anno,
    tipo: oneOf(value.tipo, ["Activo", "Estudiante", "Adherente", "Vitalicio", "Honorario", "Fallecido", "Renunciante", "Separado", "Anulado"] as const),
    estadoContable,
    fechaPago,
    fechaInicio,
    fechaFin,
    docGSer: stringField(value.docGSer),
    docGNro: stringField(value.docGNro),
    ...(Number.isInteger(value.voucher) ? { voucher: value.voucher as number } : {}),
  };
}

function parseInscriptionNumber(value: unknown): null {
  if (value === undefined || value === null) return null;
  throw invalidStateResponse("La API de asociados devolvió un número de cuota inválido.");
}

function dateField(value: unknown, estadoContable: "Facturado" | "Pendiente" | "EnVoucher", allowEmptyInvoiced = false): string {
  if (typeof value !== "string") throw invalidStateResponse("La API de asociados devolvió una fecha inválida.");
  if (!value) {
    if (estadoContable !== "Facturado" || allowEmptyInvoiced) return value;
    throw invalidStateResponse("La API de asociados devolvió una fecha facturada vacía.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalidStateResponse("La API de asociados devolvió una fecha inválida.");
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw invalidStateResponse("La API de asociados devolvió una fecha inválida.");
  return value;
}

function stringField(value: unknown): string { if (typeof value !== "string") throw invalidStateResponse("La API de asociados devolvió un texto inválido."); return value; }
function finiteNumber(value: unknown): number { if (typeof value !== "number" || !Number.isFinite(value)) throw invalidStateResponse("La API de asociados devolvió un número inválido."); return value; }
function finiteInteger(value: unknown): number { if (typeof value !== "number" || !Number.isSafeInteger(value)) throw invalidStateResponse("La API de asociados devolvió un entero inválido."); return value; }
function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T { if (typeof value !== "string" || !allowed.includes(value as T)) throw invalidStateResponse("La API de asociados devolvió un valor no soportado."); return value as T; }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function invalidStateResponse(message: string): AssociatesApiError { return new AssociatesApiError(message, { retryable: false, operation: "GET_ASSOCIATE_STATE", kind: "INVALID_RESPONSE" }); }
function httpErrorKind(status: number): import("./AssociatesApiError").AssociatesApiErrorKind { if (status === 400) return "HTTP_400"; if (status === 401) return "HTTP_401"; if (status === 403) return "HTTP_403"; if (status === 409) return "HTTP_409"; return "HTTP_5XX"; }

function parseFinancialQuotaState(value: unknown): SieFinancialQuotaState {
  if (!isRecord(value) || typeof value.status !== "boolean") throw invalidFinancialResponse("La API financiera devolvio un estado invalido.");
  if (value.status === false) {
    if (typeof value.message !== "string") throw invalidFinancialResponse("La API financiera devolvio un mensaje invalido.");
    return { status: false, message: value.message };
  }
  if (!Array.isArray(value.cuotas)) throw invalidFinancialResponse("La API financiera devolvio cuotas invalidas.");
  return {
    status: true,
    orgCod: requiredString(value.orgCod, "orgCod"),
    socCod: requiredString(value.socCod, "socCod"),
    estadoAsociado: optionalString(value.estadoAsociado),
    codigoPersona: optionalString(value.codigoPersona),
    sistemaOrigen: optionalString(value.sistemaOrigen) ?? "SIE",
    versionContrato: optionalString(value.versionContrato) ?? "v2",
    fechaConsulta: optionalString(value.fechaConsulta) ?? "",
    cuotas: value.cuotas.map(parseFinancialQuota),
  };
}

function parseFinancialQuota(value: unknown): SieFinancialQuota {
  if (!isRecord(value)) throw invalidFinancialResponse("La API financiera devolvio una cuota invalida.");
  const socPagIte = integerValue(value.socPagIte, "socPagIte");
  const anio = integerValue(value.anio, "anio");
  return {
    orgCod: requiredString(value.orgCod, "orgCod"),
    socCod: requiredString(value.socCod, "socCod"),
    socPagIte,
    tipoLineaOriginal: requiredString(value.tipoLineaOriginal, "tipoLineaOriginal"),
    numeroCuotaFuncional: optionalInteger(value.numeroCuotaFuncional),
    estadoAsociado: optionalString(value.estadoAsociado),
    codigoPersona: optionalString(value.codigoPersona),
    importeOriginal: decimalString(value.importeOriginal),
    importeAbonado: decimalString(value.importeAbonado),
    saldoPendiente: decimalString(value.saldoPendiente),
    monedaOriginal: optionalString(value.monedaOriginal),
    monedaNormalizada: optionalString(value.monedaNormalizada),
    estadoFinanciero: optionalString(value.estadoFinanciero) ?? "DESCONOCIDA",
    anio,
    periodoInicio: optionalDateString(value.periodoInicio),
    periodoFin: optionalDateString(value.periodoFin),
    periodoInicioOriginal: optionalDateString(value.periodoInicioOriginal),
    periodoFinOriginal: optionalDateString(value.periodoFinOriginal),
    fechaEmision: optionalDateString(value.fechaEmision),
    fechaEmisionOriginal: optionalDateString(value.fechaEmisionOriginal),
    estadoContable: optionalString(value.estadoContable) ?? "PENDIENTE",
    documentoTipo: optionalString(value.documentoTipo),
    documentoSerie: optionalString(value.documentoSerie),
    documentoNumero: optionalString(value.documentoNumero),
    documentoFecha: optionalDateString(value.documentoFecha),
    documentoFechaOriginal: optionalDateString(value.documentoFechaOriginal),
    fechaPago: optionalDateString(value.fechaPago),
    fechaPagoOriginal: optionalDateString(value.fechaPagoOriginal),
    referenciasServiciosContables: Array.isArray(value.referenciasServiciosContables)
      ? value.referenciasServiciosContables.map(parseFinancialServiceReference)
      : [],
    estadoLegacy: optionalString(value.estadoLegacy),
    saldoConsistente: optionalBoolean(value.saldoConsistente),
    periodoValido: optionalBoolean(value.periodoValido),
    importesConocidos: optionalBoolean(value.importesConocidos),
    indicadoresCalidadFinanciera: Array.isArray(value.indicadoresCalidadFinanciera)
      ? value.indicadoresCalidadFinanciera.filter((item): item is string => typeof item === "string")
      : [],
    clasificacionDatosDesconocidos: optionalString(value.clasificacionDatosDesconocidos),
  };
}

function parseFinancialServiceReference(value: unknown): SieFinancialServiceReference {
  if (!isRecord(value)) throw invalidFinancialResponse("La API financiera devolvio una referencia de servicio invalida.");
  return {
    item: integerValue(value.item, "item"),
    tipoServicio: optionalInteger(value.tipoServicio),
    servicioCodigo: optionalInteger(value.servicioCodigo),
    estadoFacturacion: optionalString(value.estadoFacturacion),
    cortesia: optionalBoolean(value.cortesia),
    encontrado: value.encontrado === true,
  };
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw invalidFinancialResponse(`La API financiera no devolvio ${field}.`);
  return value.trim();
}

function optionalString(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== "string") throw invalidFinancialResponse("La API financiera devolvio un texto invalido.");
  const normalized = value.trim();
  return normalized ? normalized : null;
}

function optionalBoolean(value: unknown): boolean | null {
  if (value == null) return null;
  if (typeof value !== "boolean") throw invalidFinancialResponse("La API financiera devolvio un booleano invalido.");
  return value;
}

function optionalInteger(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw invalidFinancialResponse("La API financiera devolvio un entero invalido.");
  return value;
}

function integerValue(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw invalidFinancialResponse(`La API financiera no devolvio ${field}.`);
  return value;
}

function decimalString(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw invalidFinancialResponse("La API financiera devolvio un importe invalido.");
    return String(value);
  }
  if (typeof value !== "string" || !/^-?\d+(\.\d+)?$/.test(value.trim())) throw invalidFinancialResponse("La API financiera devolvio un importe invalido.");
  return value.trim();
}

function optionalDateString(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== "string") throw invalidFinancialResponse("La API financiera devolvio una fecha invalida.");
  const normalized = value.trim();
  if (!normalized) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) throw invalidFinancialResponse("La API financiera devolvio una fecha invalida.");
  return normalized;
}

function invalidFinancialResponse(message: string): AssociatesApiError {
  return new AssociatesApiError(message, { retryable: false, operation: "GET_FINANCIAL_QUOTA_STATE", kind: "INVALID_RESPONSE" });
}
