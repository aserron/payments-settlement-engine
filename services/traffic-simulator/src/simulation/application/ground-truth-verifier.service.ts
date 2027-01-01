import { DomainError } from "../domain/domain-errors";
import {
  CurrencyActualTotal,
  GroundTruthReport,
  computeGroundTruthReport,
} from "../domain/ground-truth";
import {
  AuditApiPort,
  SettlementApiPort,
  SimRepositoryPort,
} from "../domain/ports";

export class GroundTruthVerifierService {
  constructor(
    private readonly repository: SimRepositoryPort,
    private readonly auditApi: AuditApiPort,
    private readonly settlementApi: SettlementApiPort,
  ) {}

  async verifyRun(runId: string): Promise<GroundTruthReport> {
    const run = this.repository.getRun(runId);
    if (!run) {
      throw DomainError.notFound(
        "RUN_NOT_FOUND",
        `Simulation run '${runId}' was not found.`,
      );
    }
    if (run.status === "RUNNING") {
      throw DomainError.conflict(
        "RUN_STILL_RUNNING",
        `Simulation run '${runId}' is still RUNNING. Wait for completion or stop it first.`,
      );
    }

    const expected = this.repository.getCurrencyTotalsForRun(runId);
    const reconciliation = await this.auditApi.runReconciliation();
    const summary = await this.auditApi.getMetricsSummary();

    const actual: CurrencyActualTotal[] = [];
    if (summary.volumes_by_currency.length <= 1) {
      for (const vol of summary.volumes_by_currency) {
        actual.push({
          currency: vol.currency,
          count: BigInt(summary.total_sales),
          gross_minor: BigInt(vol.gross_minor),
        });
      }
    } else {
      for (const vol of summary.volumes_by_currency) {
        const count = await this.settlementApi.countSalesByCurrency(vol.currency);
        actual.push({
          currency: vol.currency,
          count,
          gross_minor: BigInt(vol.gross_minor),
        });
      }
    }

    return computeGroundTruthReport(runId, expected, actual, reconciliation.passed);
  }
}
