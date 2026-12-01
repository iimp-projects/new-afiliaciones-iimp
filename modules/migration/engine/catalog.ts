/**
 * Resolución de catálogos: geografía (dos pasos: código legacy → nombre legacy
 * → catálogo nuevo) y catálogos por nombre (universidad, especialidad, empresa).
 *
 * Determinista: todos los mapas se construyen una sola vez al inicio de la
 * corrida y las claves se normalizan (sin tildes, mayúsculas).
 */

import { PrismaClient } from "@prisma/client";
import type { CatalogResolver } from "../legacy/transform";
import { normalizeStr } from "../legacy/transformations";

export interface LegacyGeography {
  countries: Array<{ idpais: string; pais: string }>;
  departments: Array<{ idpais: string; dptocod: string; dpto: string }>;
  provinces: Array<{ idpais: string; dptocod: string; prvcod: string; prv: string }>;
  districts: Array<{ idpais: string; dptocod: string; prvcod: string; discod: string; dis: string }>;
}

export class PrismaCatalogResolver implements CatalogResolver {
  // código legacy → nombre legacy
  private readonly legacyCountry = new Map<string, string>();
  private readonly legacyDepartment = new Map<string, string>();
  private readonly legacyProvince = new Map<string, string>();
  private readonly legacyDistrict = new Map<string, string>();

  // catálogo nuevo: clave normalizada → id
  private readonly countryByKey = new Map<string, number>();
  private readonly departmentByKey = new Map<string, number>();
  private readonly provinceByKey = new Map<string, number>();
  private readonly districtByKey = new Map<string, number>();
  private readonly universityByKey = new Map<string, number>();
  private readonly specialtyByKey = new Map<string, number>();
  private readonly companyByKey = new Map<string, number>();
  private readonly positionByKey = new Map<string, number>();

  constructor(legacy: LegacyGeography, target: {
    countries: Array<{ id: number; isoCode: string; name: string }>;
    departments: Array<{ id: number; countryId: number; name: string }>;
    provinces: Array<{ id: number; departmentId: number; name: string }>;
    districts: Array<{ id: number; provinceId: number; name: string }>;
    universities: Array<{ id: number; name: string }>;
    specialties: Array<{ id: number; name: string }>;
    companies: Array<{ id: number; name: string }>;
    positions: Array<{ id: number; name: string }>;
  }) {
    for (const c of legacy.countries) this.legacyCountry.set(String(c.idpais), c.pais);
    for (const d of legacy.departments) this.legacyDepartment.set(`${d.idpais}:${d.dptocod}`, d.dpto);
    for (const p of legacy.provinces) this.legacyProvince.set(`${p.idpais}:${p.dptocod}:${p.prvcod}`, p.prv);
    for (const d of legacy.districts) this.legacyDistrict.set(`${d.idpais}:${d.dptocod}:${d.prvcod}:${d.discod}`, d.dis);

    for (const c of target.countries) {
      this.countryByKey.set(c.isoCode.toUpperCase(), c.id);
      this.countryByKey.set(normalizeStr(c.name), c.id);
    }
    for (const d of target.departments) this.departmentByKey.set(`${d.countryId}:${normalizeStr(d.name)}`, d.id);
    for (const p of target.provinces) this.provinceByKey.set(`${p.departmentId}:${normalizeStr(p.name)}`, p.id);
    for (const d of target.districts) this.districtByKey.set(`${d.provinceId}:${normalizeStr(d.name)}`, d.id);
    for (const u of target.universities) this.universityByKey.set(normalizeStr(u.name), u.id);
    for (const s of target.specialties) this.specialtyByKey.set(normalizeStr(s.name), s.id);
    for (const c of target.companies) this.companyByKey.set(normalizeStr(c.name), c.id);
    for (const p of target.positions) this.positionByKey.set(normalizeStr(p.name), p.id);
  }

  static async build(prisma: PrismaClient, legacy: LegacyGeography): Promise<PrismaCatalogResolver> {
    const [countries, departments, provinces, districts, universities, specialties, companies, positions] = await Promise.all([
      prisma.country.findMany({ select: { id: true, isoCode: true, name: true } }),
      prisma.department.findMany({ select: { id: true, countryId: true, name: true } }),
      prisma.province.findMany({ select: { id: true, departmentId: true, name: true } }),
      prisma.district.findMany({ select: { id: true, provinceId: true, name: true } }),
      prisma.university.findMany({ select: { id: true, name: true } }),
      prisma.specialty.findMany({ select: { id: true, name: true } }),
      prisma.company.findMany({ select: { id: true, name: true } }),
      prisma.jobPosition.findMany({ select: { id: true, name: true } }),
    ]);
    return new PrismaCatalogResolver(legacy, { countries, departments, provinces, districts, universities, specialties, companies, positions });
  }

  resolveCountry(countryId: string | null): number | null {
    if (!countryId) return null;
    const name = this.legacyCountry.get(countryId);
    if (name) return this.countryByKey.get(normalizeStr(name)) ?? null;
    return this.countryByKey.get(countryId) ?? null;
  }

  resolveDepartment(countryId: string | null, departmentId: string | null): number | null {
    if (!countryId || !departmentId) return null;
    const name = this.legacyDepartment.get(`${countryId}:${departmentId}`);
    if (!name) return null;
    const countryNewId = this.resolveCountry(countryId);
    return countryNewId ? this.departmentByKey.get(`${countryNewId}:${normalizeStr(name)}`) ?? null : null;
  }

  resolveProvince(countryId: string | null, departmentId: string | null, provinceId: string | null): number | null {
    if (!countryId || !departmentId || !provinceId) return null;
    const name = this.legacyProvince.get(`${countryId}:${departmentId}:${provinceId}`);
    if (!name) return null;
    const departmentNewId = this.resolveDepartment(countryId, departmentId);
    return departmentNewId ? this.provinceByKey.get(`${departmentNewId}:${normalizeStr(name)}`) ?? null : null;
  }

  resolveDistrict(countryId: string | null, departmentId: string | null, provinceId: string | null, districtId: string | null): number | null {
    if (!countryId || !departmentId || !provinceId || !districtId) return null;
    const name = this.legacyDistrict.get(`${countryId}:${departmentId}:${provinceId}:${districtId}`);
    if (!name) return null;
    const provinceNewId = this.resolveProvince(countryId, departmentId, provinceId);
    return provinceNewId ? this.districtByKey.get(`${provinceNewId}:${normalizeStr(name)}`) ?? null : null;
  }

  resolveUniversity(name: string | null): number | null {
    return name ? this.universityByKey.get(normalizeStr(name)) ?? null : null;
  }

  resolveSpecialty(name: string | null): number | null {
    return name ? this.specialtyByKey.get(normalizeStr(name)) ?? null : null;
  }

  resolveCompany(name: string | null): number | null {
    return name ? this.companyByKey.get(normalizeStr(name)) ?? null : null;
  }

  resolvePosition(name: string | null): number | null {
    return name ? this.positionByKey.get(normalizeStr(name)) ?? null : null;
  }
}
