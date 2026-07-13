/**
 * Windows Cursor Test Panel — Win32 Validation Dashboard
 *
 * Sections:
 *   1. Apply test cursor to OCR_NORMAL (primary arrow)
 *   2. Apply known-good Windows cursor
 *   3. Target specific OCR roles (NORMAL, IBEAM, CROSS, HAND, WAIT)
 *   4. Restore original cursor
 *   5. Side-by-side diagnostic comparison
 */

import { useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { nativeBridge, isElectron, type Win32CursorResult, type Win32CursorDiagnostics, OCR_ROLES, OCR_ROLE_LABELS, type OcrRoleName } from "@/lib/nativeBridge";
import { cn } from "@/lib/utils";

type TestStatus = "idle" | "applying" | "applied" | "restoring" | "error";

const OCR_TEST_ROLES: OcrRoleName[] = ["NORMAL", "IBEAM", "CROSS", "HAND", "WAIT"];

export default function WindowsCursorTestPanel() {
  const [status, setStatus] = useState<TestStatus>("idle");
  const [lastError, setLastError] = useState<string | null>(null);
  const [lastCategory, setLastCategory] = useState<string | null>(null);
  const [activeRole, setActiveRole] = useState<OcrRoleName | null>(null);
  const [genDiagnostics, setGenDiagnostics] = useState<Win32CursorDiagnostics | null>(null);
  const [knownDiagnostics, setKnownDiagnostics] = useState<Win32CursorDiagnostics | null>(null);
  const [log, setLog] = useState<string[]>([]);

  const addLog = useCallback((msg: string) => {
    setLog((prev) => [...prev.slice(-30), `[${new Date().toLocaleTimeString()}] ${msg}`]);
  }, []);

  const handleApplyGenerated = useCallback(async () => {
    setStatus("applying"); setLastError(null); setLastCategory(null);
    setActiveRole("NORMAL"); setGenDiagnostics(null);
    addLog("GENERATED → OCR_NORMAL");
    try {
      const r = await nativeBridge.testApplyCursor();
      if (r.diagnostics && "loadCursorHandle" in r.diagnostics) setGenDiagnostics(r.diagnostics as Win32CursorDiagnostics);
      setStatus(r.ok ? "applied" : "error");
      addLog(r.ok ? "PASS" : `FAIL: ${r.error}`);
      if (!r.ok && r.category) addLog(`  Category: ${r.category}`);
    } catch (e) { setStatus("error"); addLog(`EXCEPTION: ${e instanceof Error ? e.message : String(e)}`); }
  }, [addLog]);

  const handleApplyKnownGood = useCallback(async () => {
    setStatus("applying"); setLastError(null); setLastCategory(null);
    setKnownDiagnostics(null);
    addLog("KNOWN-GOOD → OCR_NORMAL");
    try {
      const r = await nativeBridge.testKnownGoodCursor();
      if (r.diagnostics && "loadCursorHandle" in r.diagnostics) setKnownDiagnostics(r.diagnostics as Win32CursorDiagnostics);
      setStatus(r.ok ? "applied" : "error");
      addLog(r.ok ? "PASS" : `FAIL: ${r.error}`);
    } catch (e) { setStatus("error"); addLog(`EXCEPTION: ${e instanceof Error ? e.message : String(e)}`); }
  }, [addLog]);

  const handleApplyToRole = useCallback(async (roleName: OcrRoleName) => {
    setStatus("applying"); setLastError(null); setLastCategory(null);
    setActiveRole(roleName);
    const ocr = OCR_ROLES[roleName];
    addLog(`Role test → ${OCR_ROLE_LABELS[roleName]} (OCR=${ocr})`);
    try {
      const r = await nativeBridge.testApplyToRole(ocr);
      setStatus(r.ok ? "applied" : "error");
      addLog(r.ok ? "PASS" : `FAIL: ${r.error}`);
      if (r.category) addLog(`  Category: ${r.category}`);
      if (r.diagnostics && "loadCursorHandle" in r.diagnostics) {
        addLog(`  Handle: ${r.diagnostics.loadCursorHandle}  SetSysCur: ${r.diagnostics.setSystemCursorSuccess}`);
      }
    } catch (e) { setStatus("error"); addLog(`EXCEPTION: ${e instanceof Error ? e.message : String(e)}`); }
  }, [addLog]);

  const handleRestore = useCallback(async () => {
    setStatus("restoring"); setLastError(null); setLastCategory(null);
    setActiveRole(null); setGenDiagnostics(null); setKnownDiagnostics(null);
    addLog("RESTORE → OCR_NORMAL (original)");
    try {
      const r = await nativeBridge.testRestoreCursor();
      if (r.ok) { setStatus("idle"); addLog("PASS: Original restored"); }
      else { setStatus("error"); setLastError(r.error ?? null); setLastCategory(r.category ?? null); addLog(`FAIL: ${r.error}`); }
    } catch (e) { setStatus("error"); addLog(`EXCEPTION: ${e instanceof Error ? e.message : String(e)}`); }
  }, [addLog]);

  const statusLabel: Record<TestStatus, string> = {
    idle: "Ready", applying: "Working...", applied: "Applied", restoring: "Restoring...", error: "Error",
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.04] p-4">
        <div className="flex items-center gap-3 mb-3">
          <div className={cn("h-2 w-2 rounded-full",
            status === "applied" ? "bg-emerald-400 animate-pulse" :
            status === "error" ? "bg-red-400" : "bg-amber-400 animate-pulse")} />
          <div className="flex-1">
            <p className="text-[11px] uppercase tracking-[0.22em] text-amber-400/80">
              Win32 Cursor Validation Dashboard
            </p>
            <p className="text-[9px] text-foreground/30">
              {activeRole ? `Target: ${OCR_ROLE_LABELS[activeRole]} (OCR=${OCR_ROLES[activeRole]})` : "No role selected"}
              {" — "}{statusLabel[status]}
            </p>
          </div>
        </div>

        {lastError && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/[0.06] p-2 mb-3">
            <p className="text-[10px] text-red-400 font-bold">{lastCategory ?? "ERROR"}</p>
            <p className="text-[10px] text-red-400/70 font-mono">{lastError}</p>
          </div>
        )}

        {/* Primary test: Arrow cursor */}
        <div className="flex gap-2 mb-2">
          <Button size="sm" className="flex-1 bg-lime-600 hover:bg-lime-500 text-foreground text-xs h-8"
            onClick={handleApplyGenerated} disabled={status === "applying" || status === "restoring"}>
            Apply Generated (Arrow)
          </Button>
          <Button size="sm" className="flex-1 bg-sky-600 hover:bg-sky-500 text-foreground text-xs h-8"
            onClick={handleApplyKnownGood} disabled={status === "applying" || status === "restoring"}>
            Apply Known-Good (Arrow)
          </Button>
          <Button size="sm" variant="outline" className="flex-1 text-xs h-8 border-amber-500/30 text-amber-400 hover:bg-amber-500/10"
            onClick={handleRestore} disabled={status === "applying" || status === "restoring"}>
            Restore
          </Button>
        </div>

        {/* OCR Role test grid */}
        <div className="mb-3">
          <p className="text-[9px] uppercase tracking-[0.15em] text-foreground/25 mb-1.5">Apply Same Cursor to Each OCR Role</p>
          <div className="flex gap-1.5 flex-wrap">
            {OCR_TEST_ROLES.map((roleName) => (
              <button key={roleName}
                onClick={() => handleApplyToRole(roleName)}
                disabled={status === "applying" || status === "restoring"}
                className={cn(
                  "px-2 py-1 rounded-lg text-[9px] font-mono border transition-all",
                  activeRole === roleName
                    ? "border-lime-500/40 bg-lime-500/[0.08] text-lime-300"
                    : "border-border/[0.08] bg-secondary text-foreground/40 hover:border-border/20 hover:text-foreground/60"
                )}
              >
                {OCR_ROLE_LABELS[roleName]}
                <span className="text-foreground/20 ml-1">{OCR_ROLES[roleName]}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Side-by-side diagnostics */}
        {(genDiagnostics || knownDiagnostics) && (
          <div className="grid grid-cols-2 gap-3">
            <MiniCard title="Generated" color="lime" diag={genDiagnostics} />
            <MiniCard title="Known-Good" color="sky" diag={knownDiagnostics} />
          </div>
        )}

        {/* Interpretation */}
        {genDiagnostics && knownDiagnostics && (
          <div className={cn("mt-3 rounded-lg border p-2 text-[10px] font-mono",
            !genDiagnostics.setSystemCursorSuccess && knownDiagnostics.setSystemCursorSuccess
              ? "border-red-500/30 bg-red-500/[0.06] text-red-400"
              : !genDiagnostics.setSystemCursorSuccess && !knownDiagnostics.setSystemCursorSuccess
                ? "border-amber-500/30 bg-amber-500/[0.06] text-amber-400"
                : "border-emerald-500/30 bg-emerald-500/[0.06] text-emerald-400"
          )}>
            {!genDiagnostics.setSystemCursorSuccess && knownDiagnostics.setSystemCursorSuccess
              ? "Generated .cur BROKEN — Known-good works"
              : !genDiagnostics.setSystemCursorSuccess && !knownDiagnostics.setSystemCursorSuccess
                ? "BOTH fail — Win32 binding broken"
                : "Both work — pipeline is functional"}
          </div>
        )}
      </div>

      {log.length > 0 && (
        <div className="rounded-xl border border-border/[0.06] bg-background/20 p-3 max-h-40 overflow-y-auto">
          {log.map((e, i) => (
            <p key={i} className={cn("text-[10px] font-mono leading-relaxed",
              e.includes("PASS") ? "text-emerald-400/70" :
              e.includes("FAIL") || e.includes("EXCEPTION") ? "text-red-400/70" :
              e.includes("→") ? "text-foreground/55" :
              "text-foreground/25"
            )}>{e}</p>
          ))}
        </div>
      )}
    </div>
  );
}

function MiniCard({ title, color, diag }: { title: string; color: "lime" | "sky"; diag: Win32CursorDiagnostics | null }) {
  if (!diag) return <div className={cn("rounded-xl border p-3", color === "lime" ? "border-lime-500/20 bg-lime-500/[0.03]" : "border-sky-500/20 bg-sky-500/[0.03]")}>
    <p className={cn("text-[10px] font-medium mb-2", color === "lime" ? "text-lime-400" : "text-sky-400")}>{title}</p>
    <p className="text-[10px] text-foreground/20">No data</p>
  </div>;

  const ok = diag.loadCursorSuccess && diag.setSystemCursorSuccess;
  return (
    <div className={cn("rounded-xl border p-3", color === "lime" ? "border-lime-500/20 bg-lime-500/[0.03]" : "border-sky-500/20 bg-sky-500/[0.03]")}>
      <div className="flex items-center justify-between mb-2">
        <p className={cn("text-[10px] font-medium", color === "lime" ? "text-lime-400" : "text-sky-400")}>{title}</p>
        <span className={cn("text-[10px] font-bold", ok ? "text-emerald-400" : "text-red-400")}>{ok ? "\u2713" : "\u2717"}</span>
      </div>
      <Row label="File" value={diag.cursorFile.split("\\").pop() ?? ""} />
      <Row label="Size" value={`${diag.fileSize}B`} ok={diag.fileSize > 0} />
      <Row label="LoadHandle" value={diag.loadCursorHandle} ok={diag.loadCursorSuccess} />
      <Row label="LoadLE" value={String(diag.loadLastError)} ok={diag.loadLastError === 0} />
      <Row label="SetSysCur" value={diag.setSystemCursorSuccess ? "TRUE" : "FALSE"} ok={diag.setSystemCursorSuccess} />
      <Row label="SetSysLE" value={String(diag.setSystemCursorLastError)} ok={diag.setSystemCursorLastError === 0} />
      <Row label="Refresh" value={diag.refreshSuccess ? "TRUE" : "FALSE"} ok={diag.refreshSuccess} />
    </div>
  );
}

function Row({ label, value, ok }: { label: string; value: string; ok?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-[9px] text-foreground/25">{label}</span>
      <span className={cn("text-[9px] font-mono",
        ok === undefined ? "text-foreground/55" : ok ? "text-emerald-400/70" : "text-red-400/70"
      )}>{value}</span>
    </div>
  );
}
