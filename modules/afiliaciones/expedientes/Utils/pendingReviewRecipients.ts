export type PendingReviewArea = "LOGISTICA" | "ASOCIADOS" | "COMITE";

export const PENDING_REVIEW_AREA_LABELS: Readonly<Record<PendingReviewArea, string>> = {
  LOGISTICA: "Logística",
  ASOCIADOS: "Atención al Asociado",
  COMITE: "Comité",
};

export const PENDING_REVIEW_RECIPIENTS: Readonly<Record<PendingReviewArea, readonly string[]>> = {
  LOGISTICA: ["lesly.alvarado@iimp.org.pe", "asistente.sig@iimp.org.pe"],
  ASOCIADOS: ["asociados@iimp.org.pe", "liset.otoya@iimp.org.pe", "helen.loaiza@iimp.org.pe"],
  COMITE: ["rgaray@rgblasting.pe"],
};

export const PENDING_REVIEW_AREAS = Object.keys(PENDING_REVIEW_RECIPIENTS) as PendingReviewArea[];

export function defaultRecipientsForAreas(areas: readonly PendingReviewArea[]): string[] {
  const result: string[] = [];
  for (const area of areas) {
    for (const email of PENDING_REVIEW_RECIPIENTS[area]) {
      if (!result.includes(email)) result.push(email);
    }
  }
  return result;
}
