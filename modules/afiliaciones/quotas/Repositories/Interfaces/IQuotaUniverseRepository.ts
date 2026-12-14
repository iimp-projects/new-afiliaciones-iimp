import type { DocumentType } from "@prisma/client";

export type UniverseSieRecord = {
  personId: number | null;
  externalCode: string;
  sourceDocumentType: string | null;
  documentNumber: string | null;
  sourceType: string;
  /** SieLinkStatus serializado (LINKED/UNLINKED/CONFLICT/...). */
  linkStatus?: string;
};

export type UniversePerson = {
  personId: number;
  documentType: DocumentType;
  documentNumber: string;
  associateCode?: string | null;
};

export interface IQuotaUniverseRepository {
  listSieRecords(): Promise<UniverseSieRecord[]>;
  listCompletedApplicationPersons(): Promise<UniversePerson[]>;
  findPersonsByIds(personIds: readonly number[]): Promise<UniversePerson[]>;
}
