import { assertQuotaTariffsEnabled } from "../Config/QuotaTariffsConfig";
import type { TariffReconciliationReport } from "../Models/QuotaTariff";
import type { IQuotaTariffRepository } from "../Repositories/Interfaces/IQuotaTariffRepository";
import type { QuotaTariffSource } from "./SieSqlServerTariffSource";
import { normalizeLegacyTariffs } from "./quotaTariffNormalizer";
import { buildReconciliationReport } from "./quotaTariffReconciliationPlanner";

type Dependencies = {
  assertEnabled?: () => void;
  now?: () => Date;
};

export class QuotaTariffReconciliationService {
  private readonly assertEnabled: () => void;
  private readonly now: () => Date;

  public constructor(
    private readonly repository: IQuotaTariffRepository,
    private readonly source: QuotaTariffSource,
    dependencies: Dependencies = {},
  ) {
    this.assertEnabled = dependencies.assertEnabled ?? assertQuotaTariffsEnabled;
    this.now = dependencies.now ?? (() => new Date());
  }

  public async report(): Promise<TariffReconciliationReport> {
    this.assertEnabled();
    const sourceRows = await this.source.fetchLegacyTariffs();
    const normalized = normalizeLegacyTariffs(sourceRows);
    const existing = await this.repository.listAll();
    return buildReconciliationReport({
      normalized: normalized.tariffs,
      existing,
      issues: normalized.issues,
      annualConfigurations: normalized.annualConfigurations,
      variantsPresent: normalized.variantsPresent,
      generatedAt: this.now(),
    });
  }
}
