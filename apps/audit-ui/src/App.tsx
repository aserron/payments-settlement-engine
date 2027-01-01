import { useEffect, useState } from "react";
import { AlertsQueue } from "./components/AlertsQueue";
import { BatchesAndBalances } from "./components/BatchesAndBalances";
import { FxServicePanel } from "./components/FxServicePanel";
import { HealthDashboard } from "./components/HealthDashboard";
import { ReconciliationConsole } from "./components/ReconciliationConsole";
import { SalesExplorer } from "./components/SalesExplorer";

type ViewId = "health" | "fx" | "reconciliation" | "sales" | "batches" | "alerts";

const TABS: ReadonlyArray<{ id: ViewId; label: string }> = [
  { id: "health", label: "Orchestration & Health" },
  { id: "fx", label: "FX Service" },
  { id: "reconciliation", label: "Reconciliation" },
  { id: "sales", label: "Sales & Ledger" },
  { id: "batches", label: "Batches & Balances" },
  { id: "alerts", label: "Alerts" },
];

export function App() {
  const [view, setView] = useState<ViewId>("health");
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <h1>Settlement Audit Console</h1>
          <p>Microservices orchestration telemetry, FX rate monitoring, and financial invariant audit.</p>
        </div>
        <div className="topbar-actions">
          <a className="btn btn-sm" href="http://localhost:5050" target="_blank" rel="noreferrer">
            PostgreSQL Browser
          </a>
          <a className="btn btn-sm" href="/sim/">
            Open Simulator UI
          </a>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setTheme((prev) => (prev === "light" ? "dark" : "light"))}
          >
            {theme === "light" ? "Dark Mode" : "Light Mode"}
          </button>
        </div>
      </header>

      <nav className="nav-tabs" aria-label="Audit views">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className="nav-tab"
            aria-current={view === tab.id ? "page" : undefined}
            onClick={() => setView(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      <main>
        {view === "health" && <HealthDashboard onOpenFxPanel={() => setView("fx")} />}
        {view === "fx" && <FxServicePanel />}
        {view === "reconciliation" && <ReconciliationConsole />}
        {view === "sales" && <SalesExplorer />}
        {view === "batches" && <BatchesAndBalances />}
        {view === "alerts" && <AlertsQueue />}
      </main>
    </div>
  );
}
