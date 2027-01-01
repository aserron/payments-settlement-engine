import { GroundTruthReport, SimRun } from "../api/client";

interface GroundTruthPanelProps {
  run: SimRun | null;
  report: GroundTruthReport | null;
  verifying: boolean;
  onVerify: () => void;
}

export function GroundTruthPanel({
  run,
  report,
  verifying,
  onVerify,
}: GroundTruthPanelProps) {
  const canVerify = Boolean(run && run.status !== "RUNNING" && !verifying);

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>Ground-Truth Verification</h2>
        <button type="button" className="btn btn-primary" disabled={!canVerify} onClick={onVerify}>
          {verifying ? "Verifying..." : "Verify Ground Truth"}
        </button>
      </div>

      {!report ? (
        <div className="state-box">
          <p>
            Select a completed run and click Verify Ground Truth to compare local SQLite 201 Created totals against audit-monitor-service.
          </p>
        </div>
      ) : (
        <>
          <div className={`banner ${report.matched ? "banner-pass" : "banner-fail"}`} role="status">
            <strong>{report.matched ? "EXACT PARITY" : "PARITY MISMATCH"}</strong> for run{" "}
            <span className="mono">{report.run_id}</span>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Currency</th>
                  <th>Expected Count</th>
                  <th>Actual Count</th>
                  <th>Expected Gross Minor</th>
                  <th>Actual Gross Minor</th>
                  <th>Matched</th>
                </tr>
              </thead>
              <tbody>
                {report.diffs.map((diff) => (
                  <tr key={diff.currency}>
                    <td className="mono">{diff.currency}</td>
                    <td className="mono">{diff.expected_count}</td>
                    <td className="mono">{diff.actual_count}</td>
                    <td className="mono">{diff.expected_gross_minor}</td>
                    <td className="mono">{diff.actual_gross_minor}</td>
                    <td>
                      <span className={`status-tag ${diff.matched ? "status-pass" : "status-fail"}`}>
                        {diff.matched ? "MATCH" : "DIFF"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
