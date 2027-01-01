import { SimRun } from "../api/client";

interface RunHistoryTableProps {
  runs: SimRun[];
  selectedRunId: string | null;
  onSelectRun: (run: SimRun) => void;
  onCloneSeed: (run: SimRun) => void;
}

export function RunHistoryTable({
  runs,
  selectedRunId,
  onSelectRun,
  onCloneSeed,
}: RunHistoryTableProps) {
  return (
    <section className="panel">
      <div className="panel-header">
        <h2>Run History</h2>
      </div>
      {runs.length === 0 ? (
        <div className="state-box">
          <p>No runs recorded yet. Launch a scenario above to create the first run.</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Run ID</th>
                <th>Preset</th>
                <th>Seed</th>
                <th>Status</th>
                <th>Sent</th>
                <th>201</th>
                <th>200</th>
                <th>409</th>
                <th>Started</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.run_id}>
                  <td className="mono">{run.run_id}</td>
                  <td className="mono">{run.preset ?? "custom"}</td>
                  <td className="mono">{run.seed}</td>
                  <td>
                    <span
                      className={`status-tag ${
                        run.status === "COMPLETED"
                          ? "status-pass"
                          : run.status === "RUNNING"
                            ? "status-warn"
                            : "status-fail"
                      }`}
                    >
                      {run.status}
                    </span>
                  </td>
                  <td className="mono">{run.counters.total_sent}</td>
                  <td className="mono">{run.counters.count_201}</td>
                  <td className="mono">{run.counters.count_200}</td>
                  <td className="mono">{run.counters.count_409}</td>
                  <td className="mono">{run.started_at}</td>
                  <td>
                    <div className="action-row">
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-pressed={selectedRunId === run.run_id}
                        onClick={() => onSelectRun(run)}
                      >
                        Inspect
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => onCloneSeed(run)}
                      >
                        Clone Seed
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
