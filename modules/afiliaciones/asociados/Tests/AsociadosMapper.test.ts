import { describe, expect, it } from "vitest";
import { AsociadosMapper } from "../Mappers/AsociadosMapper";
import { shouldShowEvaluationContext } from "@/modules/shared/Components/SmartCaseCard/types";

describe("AsociadosMapper", () => {
  it("mantiene filas compactas para un asociado activo", () => {
    const card = AsociadosMapper.toCardData({ id: 9, status: "ACTIVE", updatedAt: new Date("2026-09-03T10:00:00.000Z"), role: { slug: "ASOCIADO_ACTIVO" }, person: { firstName: "Andrea", paternalLastName: "Paredes", documentNumber: "41000057", contacts: [{ email: "andrea@example.com", phoneNumber: "999999999", isPrimary: true }], professionalExperiences: [{ company: { name: "Minera IIMP" }, isCurrent: true }], applications: [{ status: "COMPLETED", updatedAt: new Date("2026-08-07T10:00:00.000Z"), history: [{ newStatus: "COMPLETED", createdAt: new Date("2026-08-07T10:00:00.000Z") }], payments: [{ status: "PAID", totalAmount: "300", gateway: "NIUBIZ", paymentChannel: "web" }] }] } });
    expect(card.atomicValidations?.map((item) => item.label)).toEqual(["Código", "Miembro desde", "Inscripción", "Cuotas"]);
    expect(card.identity.email).toBe("andrea@example.com");
    expect(card.identity.phone).toBe("999999999");
    expect(card.hideContactDetails).toBe(true);
    expect(card.atomicValidations?.find((item) => item.label === "Inscripción")?.assignee?.name).toBe("S/ 300.00");
  });

  it("muestra Institución para estudiantes y admite nombres largos", () => {
    const institution = "Universidad Nacional Mayor de San Marcos";
    const card = AsociadosMapper.toCardData({ id: 10, status: "ACTIVE", updatedAt: new Date(), role: { slug: "ASOCIADO_ESTUDIANTE" }, person: { firstName: "Ana", paternalLastName: "Ríos", documentNumber: "70000001", academicInfos: [{ university: { name: institution } }], applications: [{ status: "COMPLETED", history: [], payments: [] }] } });
    expect(card.atomicValidations?.map((item) => item.label)).toEqual(["Código", "Miembro desde", "Institución", "Inscripción", "Cuotas"]);
    expect(card.atomicValidations?.[2].statusLabel).toBe(institution);
    const inscription = card.atomicValidations?.find((item) => item.label === "Inscripción");
    expect(inscription?.statusLabel).toBe("Gratuita");
    expect(inscription?.assignee).toBeUndefined();
    expect(card.hideContactDetails).toBe(true);
  });

  it("asociado activo usa etiqueta dorada sin borde, subtítulo de membresía activa y línea superior dorada", () => {
    const card = AsociadosMapper.toCardData({ id: 9, status: "ACTIVE", updatedAt: new Date(), role: { slug: "ASOCIADO_ACTIVO" }, person: { firstName: "Andrea", paternalLastName: "Paredes", documentNumber: "41000057", contacts: [], professionalExperiences: [], applications: [{ status: "COMPLETED", history: [], payments: [] }] } });
    expect(card.primaryBadge).toMatchObject({ label: "Asociado Activo", icon: "person", colorClass: "bg-[#FFF4DE] text-[#9A6A1F]" });
    expect(card.primaryBadge?.colorClass).not.toContain("border");
    expect(card.subStatus).toBe("Cuenta: activa");
    expect(card.topBorderColorClass).toBe("bg-[#B58B35]");
  });

  it("asociado activo inactivo no muestra el subtítulo 'Membresía activa'", () => {
    const card = AsociadosMapper.toCardData({ id: 11, status: "INACTIVE", updatedAt: new Date(), role: { slug: "ASOCIADO_ACTIVO" }, person: { firstName: "Luis", paternalLastName: "Pérez", documentNumber: "41000058", contacts: [], professionalExperiences: [], applications: [{ status: "COMPLETED", history: [], payments: [] }] } });
    expect(card.subStatus).toBe("Cuenta: inactiva");
  });

  it("asociado estudiante usa etiqueta azul índigo sin borde y línea superior índigo", () => {
    const card = AsociadosMapper.toCardData({ id: 12, status: "ACTIVE", updatedAt: new Date(), role: { slug: "ASOCIADO_ESTUDIANTE" }, person: { firstName: "Ana", paternalLastName: "Ríos", documentNumber: "70000002", contacts: [], academicInfos: [], applications: [{ status: "COMPLETED", history: [], payments: [] }] } });
    expect(card.primaryBadge).toMatchObject({ label: "Asociado Estudiante", icon: "graduation", colorClass: "bg-[#EEF2FF] text-[#4F46B8]" });
    expect(card.primaryBadge?.colorClass).not.toContain("border");
    expect(card.subStatus).toBe("Cuenta: activa");
    expect(card.topBorderColorClass).toBe("bg-[#4F6BD8]");
  });

  it("conserva la etiqueta real de una membresía no activa", () => {
    const card = AsociadosMapper.toCardData({ id: 13, status: "BLOCKED", updatedAt: new Date(), role: { slug: "ASOCIADO_ACTIVO" }, person: { firstName: "María", paternalLastName: "Soto", documentNumber: "41000059", contacts: [], professionalExperiences: [], applications: [{ status: "COMPLETED", history: [], payments: [] }] } });
    expect(card.subStatus).toBe("Cuenta: suspendida");
  });

  it("usa la actualización más reciente entre el asociado y su expediente", () => {
    const card = AsociadosMapper.toCardData({ id: 14, status: "ACTIVE", updatedAt: new Date("2026-10-02T10:00:00.000Z"), role: { slug: "ASOCIADO_ACTIVO" }, person: { firstName: "Lucía", paternalLastName: "Paz", documentNumber: "41000060", contacts: [], professionalExperiences: [], applications: [{ status: "COMPLETED", updatedAt: new Date("2026-10-03T10:00:00.000Z"), history: [], payments: [] }] } });
    expect(card.metadata.lastUpdatedRelative).toContain("03/10/2026");
    expect(card.generalStatus).toBe("COMPLETED");
    expect(card.metadata.showEvaluationContext).toBe(false);
  });

  it("oculta el contexto de evaluación solo cuando el flujo finalizó", () => {
    expect(shouldShowEvaluationContext("COMPLETED")).toBe(false);
    expect(shouldShowEvaluationContext("APPROVED")).toBe(true);
    expect(shouldShowEvaluationContext("UNDER_EVALUACION")).toBe(true);
    expect(shouldShowEvaluationContext("PENDING")).toBe(true);
  });

  it("formatea la actualización en la zona horaria institucional de Lima", () => {
    const card = AsociadosMapper.toCardData({ id: 15, status: "ACTIVE", updatedAt: new Date("2026-10-03T02:00:00.000Z"), role: { slug: "ASOCIADO_ACTIVO" }, person: { firstName: "Elena", paternalLastName: "Gil", documentNumber: "41000061", contacts: [], professionalExperiences: [], applications: [{ status: "COMPLETED", updatedAt: new Date("2026-10-02T20:00:00.000Z"), history: [], payments: [] }] } });
    expect(card.metadata.lastUpdatedRelative).toBe("Actualizado: 02/10/2026");
  });

  const user = (documentType: unknown, documentNumber: string) => ({
    id: 20, status: "ACTIVE", updatedAt: new Date(), role: { slug: "ASOCIADO_ACTIVO" },
    person: { firstName: "Ana", paternalLastName: "Ríos", documentType, documentNumber, contacts: [], professionalExperiences: [], applications: [{ status: "COMPLETED", history: [], payments: [] }] },
  });

  it("construye el subtítulo con el tipo de documento real (DNI)", () => {
    const card = AsociadosMapper.toCardData(user("DNI", "41000057"));
    expect(card.identity.subtitle).toBe("DNI 41000057");
  });

  it("construye el subtítulo con el tipo de documento real (CE)", () => {
    const card = AsociadosMapper.toCardData(user("CE", "001234567"));
    expect(card.identity.subtitle).toBe("CE 001234567");
  });

  it("construye el subtítulo para pasaporte y conserva el número alfanumérico", () => {
    const card = AsociadosMapper.toCardData(user("PASSPORT", "P14138404"));
    expect(card.identity.subtitle).toBe("Pasaporte P14138404");
  });

  it("muestra Documento para tipo OTHER sin alterar el número", () => {
    const card = AsociadosMapper.toCardData(user("OTHER", "G33052626"));
    expect(card.identity.subtitle).toBe("Documento G33052626");
  });

  it("muestra Documento cuando el tipo no está registrado", () => {
    const card = AsociadosMapper.toCardData(user(null, "P11219869"));
    expect(card.identity.subtitle).toBe("Documento P11219869");
  });

  it("muestra el código oficial confirmado y 'Pendiente de asignación' cuando no existe", () => {
    const withoutCode = AsociadosMapper.toCardData(user("DNI", "41000057"));
    expect(withoutCode.atomicValidations?.[0].label).toBe("Código");
    expect(withoutCode.atomicValidations?.[0].statusLabel).toBe("Pendiente de asignación");

    const withCode = AsociadosMapper.toCardData({ ...user("DNI", "41000057"), institutionalCode: "12345" });
    expect(withCode.atomicValidations?.[0].statusLabel).toBe("12345");
    expect(withCode.atomicValidations?.[0].assignee?.name).toBe("IIMP");
  });

  it("no renderiza el código interno A- como segundo código", () => {
    const base = user("DNI", "41000057");
    const card = AsociadosMapper.toCardData({ ...base, person: { ...base.person, id: 41, associateCode: "A-00041" } });

    expect(card.atomicValidations?.some((item) => item.label === "Código interno")).toBe(false);
    expect(JSON.stringify(card.atomicValidations)).not.toContain("A-00041");
  });

  it("reconoce un asociado histórico SIE sin expediente como COMPLETADO con origen y código visible", () => {
    const card = AsociadosMapper.toCardData({ id: 900, source: "SIE_HISTORICAL", status: "COMPLETED", updatedAt: new Date(), role: { slug: "ASOCIADO_ACTIVO" }, institutionalCode: "00212", sieCode: "00212", person: { firstName: "Jose", paternalLastName: "Briceno", documentType: "DNI", documentNumber: "10000022", contacts: [], professionalExperiences: [], applications: [] } });
    expect(card.generalStatus).toBe("COMPLETED");
    expect(card.subStatus).toBe("Membresía histórica SIE");
    expect(card.identity.categoryBadge?.label).toBe("SIE · Histórico");
    expect(card.identity.subtitle).toBe("DNI 10000022");
    expect(card.trackingCode).toBe("00212");
    expect(card.atomicValidations?.[0].statusLabel).toBe("00212");
    expect(card.atomicValidations?.[0].assignee?.name).toBe("SIE");
  });

  it("usa la primera cuota migrada como 'Miembro desde' del asociado histórico", () => {
    const card = AsociadosMapper.toCardData({
      id: 901, source: "SIE_HISTORICAL", status: "COMPLETED", updatedAt: new Date(), role: { slug: "ASOCIADO_ACTIVO" }, institutionalCode: "00213", sieCode: "00213",
      person: {
        firstName: "Jose", paternalLastName: "Briceno", documentType: "DNI", documentNumber: "10000023", contacts: [], professionalExperiences: [], applications: [],
        quotas: [
          { concept: "INSCRIPCION", quotaNumber: null, year: 2014, periodStart: new Date("2014-12-15T00:00:00.000Z"), paidAt: new Date("2014-12-20T00:00:00.000Z") },
          { concept: "CUOTA", quotaNumber: 1, year: 2015, periodStart: new Date("2015-01-01T00:00:00.000Z"), paidAt: new Date("2015-01-05T00:00:00.000Z") },
        ],
      },
    });
    const memberSince = card.atomicValidations?.find((item) => item.label === "Miembro desde");
    expect(memberSince?.statusLabel).toBe("01/01/2015");
    expect(memberSince?.status).toBe("check");
    expect(memberSince?.assignee?.name).toBe("SIE");
    expect(memberSince?.tooltip).toBeUndefined();
  });

  it("usa la primera cuota pagada como fecha referencial cuando no hay inscripción", () => {
    const card = AsociadosMapper.toCardData({
      id: 903, source: "SIE_HISTORICAL", status: "COMPLETED", updatedAt: new Date(), role: { slug: "ASOCIADO_ACTIVO" }, institutionalCode: "00215", sieCode: "00215",
      person: {
        firstName: "Jose", paternalLastName: "Briceno", documentType: "DNI", documentNumber: "10000024", contacts: [], professionalExperiences: [], applications: [],
        quotas: [
          { concept: "CUOTA", quotaNumber: 1, year: 2016, periodStart: null, paidAt: new Date("2016-02-05T00:00:00.000Z") },
          { concept: "CUOTA", quotaNumber: 2, year: 2016, periodStart: null, paidAt: null },
        ],
      },
    });
    const memberSince = card.atomicValidations?.find((item) => item.label === "Miembro desde");
    expect(memberSince?.statusLabel).toBe("05/02/2016");
    expect(memberSince?.tooltip).toContain("primera cuota histórica pagada");
  });

  it("prefiere la primera cuota SIE sobre la fecha del expediente en asociados V2", () => {
    const card = AsociadosMapper.toCardData({
      id: 902, status: "ACTIVE", updatedAt: new Date(), role: { slug: "ASOCIADO_ACTIVO" }, institutionalCode: "00214",
      person: {
        firstName: "Andrea", paternalLastName: "Paredes", documentType: "DNI", documentNumber: "41000057", contacts: [], professionalExperiences: [],
        applications: [{ status: "COMPLETED", updatedAt: new Date("2026-08-07T10:00:00.000Z"), history: [{ newStatus: "COMPLETED", createdAt: new Date("2026-08-07T10:00:00.000Z") }], payments: [] }],
        quotas: [{ concept: "CUOTA", quotaNumber: 1, year: 2018, periodStart: new Date("2018-03-01T00:00:00.000Z"), paidAt: null }],
      },
    });
    const memberSince = card.atomicValidations?.find((item) => item.label === "Miembro desde");
    expect(memberSince?.statusLabel).toBe("01/03/2018");
    expect(memberSince?.assignee?.name).toBe("SIE");
  });

  it("mantiene la fecha del expediente cuando no existen cuotas SIE", () => {
    const card = AsociadosMapper.toCardData({
      id: 903, status: "ACTIVE", updatedAt: new Date(), role: { slug: "ASOCIADO_ACTIVO" }, institutionalCode: "00215",
      person: {
        firstName: "Lucía", paternalLastName: "Paz", documentType: "DNI", documentNumber: "41000060", contacts: [], professionalExperiences: [],
        applications: [{ status: "COMPLETED", updatedAt: new Date("2026-08-07T10:00:00.000Z"), history: [{ newStatus: "COMPLETED", createdAt: new Date("2026-08-07T10:00:00.000Z") }], payments: [] }],
      },
    });
    const memberSince = card.atomicValidations?.find((item) => item.label === "Miembro desde");
    expect(memberSince?.statusLabel).toBe("07/08/2026");
    expect(memberSince?.assignee?.name).toBe("IIMP");
  });

  it("muestra el origen Pasarela en la inscripción", () => {
    const card = AsociadosMapper.toCardData({
      id: 904, status: "ACTIVE", updatedAt: new Date(), role: { slug: "ASOCIADO_ACTIVO" }, institutionalCode: "00216",
      person: {
        firstName: "Ana", paternalLastName: "Ríos", documentType: "DNI", documentNumber: "41000061", contacts: [], professionalExperiences: [],
        applications: [{ status: "COMPLETED", history: [], payments: [{ status: "PAID", totalAmount: "300", gateway: "NIUBIZ", paymentChannel: "web" }] }],
      },
    });
    const inscription = card.atomicValidations?.find((item) => item.label === "Inscripción");
    expect(inscription?.statusLabel).toBe("Pagada · Pasarela");
    expect(inscription?.assignee?.name).toBe("S/ 300.00");
  });

  it("muestra el origen Manual en la inscripción", () => {
    const card = AsociadosMapper.toCardData({
      id: 905, status: "ACTIVE", updatedAt: new Date(), role: { slug: "ASOCIADO_ACTIVO" }, institutionalCode: "00217",
      person: {
        firstName: "Ana", paternalLastName: "Ríos", documentType: "DNI", documentNumber: "41000062", contacts: [], professionalExperiences: [],
        applications: [{ status: "COMPLETED", history: [], payments: [{ status: "PAID", totalAmount: "300", gateway: "BANK_TRANSFER", paymentChannel: "MANUAL" }] }],
      },
    });
    const inscription = card.atomicValidations?.find((item) => item.label === "Inscripción");
    expect(inscription?.statusLabel).toBe("Pagada · Manual");
    expect(inscription?.assignee?.name).toBe("S/ 300.00");
  });

  it("muestra el origen SIE en la inscripción de un asociado histórico", () => {
    const card = AsociadosMapper.toCardData({
      id: 906, source: "SIE_HISTORICAL", status: "COMPLETED", updatedAt: new Date(), role: { slug: "ASOCIADO_ACTIVO" }, institutionalCode: "00218", sieCode: "00218",
      person: {
        firstName: "Jose", paternalLastName: "Briceno", documentType: "DNI", documentNumber: "10000024", contacts: [], professionalExperiences: [], applications: [],
        quotas: [{ concept: "INSCRIPCION", quotaNumber: null, year: 2015, periodStart: new Date("2015-01-01T00:00:00.000Z"), paidAt: new Date("2015-01-05T00:00:00.000Z"), amount: "150.00", currency: "S/", accountingStatus: "FACTURADO" }],
      },
    });
    const inscription = card.atomicValidations?.find((item) => item.label === "Inscripción");
    expect(inscription?.statusLabel).toBe("Pagada · SIE");
    expect(inscription?.assignee?.name).toBe("S/ 150.00");
  });

  it("no declara inscripción pagada cuando la tabla migrada solo tiene cuotas", () => {
    const card = AsociadosMapper.toCardData({
      id: 907, source: "SIE_HISTORICAL", status: "COMPLETED", updatedAt: new Date(), role: { slug: "ASOCIADO_ACTIVO" }, institutionalCode: "00219", sieCode: "00219",
      person: {
        firstName: "Jose", paternalLastName: "Briceno", documentType: "DNI", documentNumber: "10000025", contacts: [], professionalExperiences: [], applications: [],
        quotas: [{ concept: "CUOTA", quotaNumber: 1, year: 2015, periodStart: new Date("2015-01-01T00:00:00.000Z"), paidAt: new Date("2015-01-05T00:00:00.000Z"), amount: "150.00", currency: "S/" }],
      },
    });
    const inscription = card.atomicValidations?.find((item) => item.label === "Inscripción");
    expect(inscription?.statusLabel).toBe("Sin información histórica");
    expect(inscription?.assignee).toBeUndefined();
  });

  it("usa una etiqueta corta de cuotas para no truncar la tarjeta", () => {
    const year = new Date().getUTCFullYear();
    const card = AsociadosMapper.toCardData({
      id: 908, status: "ACTIVE", updatedAt: new Date(), role: { slug: "ASOCIADO_ACTIVO" },
      person: {
        firstName: "Ana", paternalLastName: "Perez", documentType: "DNI", documentNumber: "10000026",
        contacts: [], professionalExperiences: [], applications: [{ status: "COMPLETED", history: [], payments: [] }],
        quotas: [{ concept: "CUOTA", quotaNumber: 1, year, periodStart: new Date(`${year}-01-01T00:00:00.000Z`), periodEnd: new Date(`${year}-12-31T00:00:00.000Z`), paidAt: null, amount: "150.00", currency: "S/", accountingStatus: "PENDIENTE", isPresentInLastSuccessfulSync: true, lastSeenAt: new Date() }],
      },
    });

    const row = card.atomicValidations?.find((item) => item.label === "Cuotas");
    expect(row?.statusLabel).toBe("1 pendiente");
    expect(card.atomicValidations?.some((item) => item.label === "Cuotas pendientes")).toBe(false);
  });

  it("muestra inscripción pendiente y no la declara pagada", () => {
    const card = AsociadosMapper.toCardData({
      id: 909, source: "SIE_HISTORICAL", status: "COMPLETED", updatedAt: new Date(), role: { slug: "ASOCIADO_ACTIVO" }, institutionalCode: "00220", sieCode: "00220",
      person: {
        firstName: "Ana", paternalLastName: "Perez", documentType: "DNI", documentNumber: "10000027", contacts: [], professionalExperiences: [], applications: [],
        quotas: [{ concept: "INSCRIPCION", quotaNumber: null, year: 2019, periodStart: new Date("2019-01-01T00:00:00.000Z"), paidAt: null, amount: "150.00", currency: "S/", accountingStatus: "PENDIENTE" }],
      },
    });
    const inscription = card.atomicValidations?.find((item) => item.label === "Inscripción");
    expect(inscription?.statusLabel).toBe("Pendiente");
    expect(inscription?.status).toBe("pending");
  });

  it("muestra gratuidad cuando la inscripción histórica tiene importe cero", () => {
    const card = AsociadosMapper.toCardData({
      id: 910, source: "SIE_HISTORICAL", status: "COMPLETED", updatedAt: new Date(), role: { slug: "ASOCIADO_ESTUDIANTE" }, membershipCategory: { code: "E", name: "Estudiante" }, institutionalCode: "00221", sieCode: "00221",
      person: {
        firstName: "Ana", paternalLastName: "Perez", documentType: "DNI", documentNumber: "10000028", contacts: [], professionalExperiences: [], applications: [],
        quotas: [{ concept: "INSCRIPCION", quotaNumber: null, year: 2019, periodStart: new Date("2019-01-01T00:00:00.000Z"), paidAt: null, amount: "0.00", currency: "S/", accountingStatus: "PENDIENTE" }],
      },
    });
    const inscription = card.atomicValidations?.find((item) => item.label === "Inscripción");
    expect(inscription?.statusLabel).toBe("Gratuita");
  });

  it("muestra las tres filas históricas sin información cuando no hay datos financieros", () => {
    const card = AsociadosMapper.toCardData({
      id: 911, source: "SIE_HISTORICAL", status: "COMPLETED", updatedAt: new Date(), role: { slug: "ASOCIADO_ACTIVO" }, institutionalCode: "00222", sieCode: "00222",
      person: { firstName: "Ana", paternalLastName: "Perez", documentType: "DNI", documentNumber: "10000029", contacts: [], professionalExperiences: [], applications: [], quotas: [] },
    });
    const byLabel = new Map(card.atomicValidations?.map((item) => [item.label, item]));
    expect(byLabel.get("Miembro desde")?.statusLabel).toBe("Sin fecha histórica");
    expect(byLabel.get("Inscripción")?.statusLabel).toBe("Sin información histórica");
    expect(byLabel.get("Cuotas")?.statusLabel).toBe("Sin información histórica");
  });

  it("resuelve las cuotas por persona aunque el código histórico haya cambiado", () => {
    const card = AsociadosMapper.toCardData({
      id: 912, source: "SIE_HISTORICAL", status: "COMPLETED", updatedAt: new Date(), role: { slug: "ASOCIADO_ACTIVO" }, institutionalCode: "00223", sieCode: "00223",
      person: {
        firstName: "Ana", paternalLastName: "Perez", documentType: "DNI", documentNumber: "10000030", contacts: [], professionalExperiences: [], applications: [],
        quotas: [
          { concept: "CUOTA", institutionalCode: "00999", quotaNumber: 1, year: 2018, periodStart: new Date("2018-01-01T00:00:00.000Z"), paidAt: new Date("2018-01-02T00:00:00.000Z"), amount: "150.00", currency: "S/", accountingStatus: "PENDIENTE" },
          { concept: "CUOTA", institutionalCode: "00223", quotaNumber: 2, year: 2020, periodStart: new Date("2020-01-01T00:00:00.000Z"), paidAt: new Date("2020-01-02T00:00:00.000Z"), amount: "150.00", currency: "S/", accountingStatus: "PENDIENTE" },
        ],
      },
    });
    const memberSince = card.atomicValidations?.find((item) => item.label === "Miembro desde");
    expect(memberSince?.statusLabel).toBe("01/01/2018");
    expect(card.atomicValidations?.find((item) => item.label === "Cuotas")?.statusLabel).toBe("2 pendientes");
  });

  it("muestra Sin pendientes cuando las cuotas pagadas no tienen saldo pendiente", () => {
    const year = new Date().getUTCFullYear();
    const card = AsociadosMapper.toCardData({
      id: 913, source: "SIE_HISTORICAL", status: "COMPLETED", updatedAt: new Date(), role: { slug: "ASOCIADO_ACTIVO" }, institutionalCode: "00224", sieCode: "00224",
      person: {
        firstName: "Ana", paternalLastName: "Perez", documentType: "DNI", documentNumber: "10000031", contacts: [], professionalExperiences: [], applications: [],
        quotas: [{ concept: "CUOTA", institutionalCode: "00224", quotaNumber: 1, year, periodStart: new Date(`${year}-01-01T00:00:00.000Z`), paidAt: new Date(`${year}-01-05T00:00:00.000Z`), amount: "150.00", currency: "S/", accountingStatus: "FACTURADO" }],
      },
    });
    const row = card.atomicValidations?.find((item) => item.label === "Cuotas");
    expect(row?.statusLabel).toBe("Sin pendientes");
    expect(row?.status).toBe("check");
  });

  it("reproduce el caso 12614: cuotas bajo SocCod anterior y código actual", () => {
    const card = AsociadosMapper.toCardData({
      id: 914, source: "SIE_HISTORICAL", status: "COMPLETED", updatedAt: new Date(), role: { slug: "ASOCIADO_ACTIVO" }, institutionalCode: "12614", sieCode: "12614",
      person: {
        firstName: "Caso", paternalLastName: "Catorce", documentType: "DNI", documentNumber: "42229293", contacts: [], professionalExperiences: [], applications: [],
        quotas: [
          { concept: "CUOTA", institutionalCode: "04091", quotaNumber: 1, year: 2026, periodStart: new Date("2026-11-05T00:00:00.000Z"), paidAt: new Date("2026-11-06T00:00:00.000Z"), amount: "150", currency: "S/", accountingStatus: "FACTURADO" },
          { concept: "INSCRIPCION", institutionalCode: "04091", quotaNumber: null, year: 2026, periodStart: null, paidAt: new Date("2026-11-06T00:00:00.000Z"), amount: "150", currency: "S/", accountingStatus: "FACTURADO" },
        ],
      },
    });
    expect(card.atomicValidations?.find((item) => item.label === "Miembro desde")?.statusLabel).toBe("05/11/2026");
    const inscription = card.atomicValidations?.find((item) => item.label === "Inscripción");
    expect(inscription?.statusLabel).toBe("Pagada · SIE");
    expect(inscription?.assignee?.name).toBe("S/ 150.00");
    expect(card.atomicValidations?.find((item) => item.label === "Cuotas")?.statusLabel).toBe("Sin pendientes");
  });
});
