import React, { useEffect, useMemo, useState } from 'react';
import { compileBugMd, type CaptureBundle } from '@reprotape/core';

interface BugMdInspectorProps {
  bundle: CaptureBundle;
  canSaveToCli: boolean;
  onSave(markdown: string): Promise<void>;
}

export const BugMdInspector: React.FC<BugMdInspectorProps> = ({ bundle, canSaveToCli, onSave }) => {
  const [includeDom, setIncludeDom] = useState(true);
  const [includeSteps, setIncludeSteps] = useState(true);
  const [excludedConsole, setExcludedConsole] = useState<number[]>([]);
  const [excludedNetwork, setExcludedNetwork] = useState<number[]>([]);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);

  // Reset filter checkboxes whenever user switches to another capture or loads a new ZIP
  useEffect(() => {
    setIncludeDom(true);
    setIncludeSteps(true);
    setExcludedConsole([]);
    setExcludedNetwork([]);
  }, [bundle.metadata.id, bundle.metadata.capturedAt]);

  const compiled = useMemo(
    () =>
      compileBugMd(bundle.metadata, bundle.telemetry, {
        priorRedactedCount: bundle.redactedSecrets,
        includeDom,
        includeSteps,
        excludedConsoleIndices: excludedConsole,
        excludedNetworkIndices: excludedNetwork
      }),
    [bundle, includeDom, includeSteps, excludedConsole, excludedNetwork]
  );

  function toggleIndex(list: number[], setList: (v: number[]) => void, idx: number) {
    setList(list.includes(idx) ? list.filter((x) => x !== idx) : [...list, idx]);
  }

  async function handleCopy() {
    await navigator.clipboard.writeText(compiled.markdown);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  async function handleSaveOrDownload() {
    if (canSaveToCli) {
      setSaving(true);
      try {
        await onSave(compiled.markdown);
      } finally {
        setSaving(false);
      }
    } else {
      const blob = new Blob([compiled.markdown], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${bundle.metadata.id}-BUG.md`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
  }

  const budgetPct = Math.min(100, Math.round((compiled.charCount / 4000) * 100));

  return (
    <aside className="inspector-panel">
      <div className="inspector-top">
        <div>
          <h2>BUG.md Inspector</h2>
          <p className="muted small">
            ~{compiled.estimatedTokens} tokens · {compiled.charCount}/4000 chars · {bundle.redactedSecrets} secret(s) scrubbed
          </p>
        </div>
        <div className="btn-row">
          <button className="btn btn-primary btn-sm" onClick={() => void handleCopy()}>
            {copied ? '✓ Copied!' : 'Copy for AI'}
          </button>
          <button className="btn btn-sm" disabled={saving} onClick={() => void handleSaveOrDownload()}>
            {canSaveToCli ? (saving ? 'Saving...' : 'Save') : 'Download .md'}
          </button>
        </div>
      </div>

      <div className="budget-bar" title="AI Context Budget (default 4,000 chars)">
        <div className="budget-fill" style={{ width: `${budgetPct}%` }} />
      </div>

      {/* Filter Toggles */}
      <div className="filter-section">
        <div className="filter-row">
          <label>
            <input type="checkbox" checked={includeDom} onChange={(e) => setIncludeDom(e.target.checked)} />
            Target DOM &amp; Styles
          </label>
          <label>
            <input type="checkbox" checked={includeSteps} onChange={(e) => setIncludeSteps(e.target.checked)} />
            Repro Steps ({bundle.telemetry.actions.length})
          </label>
        </div>

        {bundle.telemetry.consoleErrors.length > 0 && (
          <div className="filter-list">
            <div className="filter-title">Console Errors</div>
            {bundle.telemetry.consoleErrors.slice(0, 8).map((err, i) => (
              <label key={i} className="filter-item">
                <input
                  type="checkbox"
                  checked={!excludedConsole.includes(i)}
                  onChange={() => toggleIndex(excludedConsole, setExcludedConsole, i)}
                />
                <span className="truncate">{err.message}</span>
              </label>
            ))}
          </div>
        )}

        {bundle.telemetry.networkErrors.length > 0 && (
          <div className="filter-list">
            <div className="filter-title">Failed Network Requests</div>
            {bundle.telemetry.networkErrors.slice(0, 8).map((net, i) => (
              <label key={i} className="filter-item">
                <input
                  type="checkbox"
                  checked={!excludedNetwork.includes(i)}
                  onChange={() => toggleIndex(excludedNetwork, setExcludedNetwork, i)}
                />
                <span className="truncate">
                  {net.method} {net.status} {net.url}
                </span>
              </label>
            ))}
          </div>
        )}
      </div>

      <pre className="markdown-preview">{compiled.markdown}</pre>
    </aside>
  );
};
