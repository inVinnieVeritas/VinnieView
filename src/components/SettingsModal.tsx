import React, { useEffect, useRef, useState } from 'react';
import { Cloud, Download, LogOut, Merge, Upload, X } from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  CandleStyleType,
  ChartDisplaySettings,
  PortfolioHolding,
  WorkspaceState,
} from '../types/trading';
import { buildWorkspaceBackup, validateWorkspaceBackup } from '../utils/storage';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsModalProps {
  isOpen: boolean;
  user: User | null;
  authError: string | null;
  workspace: WorkspaceState;
  portfolio: PortfolioHolding[];
  hasLocalMergePending: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onMergeLocalToCloud: () => void;
  onDismissLocalMerge: () => void;
  onImportWorkspace: (imported: WorkspaceState, importedPortfolio?: PortfolioHolding[]) => void;
  onUpdateDisplay: (next: ChartDisplaySettings) => void;
  onClose: () => void;
}

export function SettingsModal({
  isOpen,
  user,
  authError,
  workspace,
  portfolio,
  hasLocalMergePending,
  onSignIn,
  onSignOut,
  onMergeLocalToCloud,
  onDismissLocalMerge,
  onImportWorkspace,
  onUpdateDisplay,
  onClose,
}: SettingsModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [backupMessage, setBackupMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setBackupMessage(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const totalDrawings = Object.values(workspace.drawingsBySymbol).reduce(
    (sum, list) => sum + list.length,
    0
  );

  const handleExport = () => {
    const payload = buildWorkspaceBackup(workspace, portfolio);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    anchor.href = url;
    anchor.download = `vinnieview-backup-${dateStamp}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
    setBackupMessage({
      type: 'success',
      text: `Exported ${workspace.watchlist.length} watchlist symbols, ${totalDrawings} drawings, and ${portfolio.length} portfolio holdings.`,
    });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const result = validateWorkspaceBackup(text);
      if (!result.ok) {
        setBackupMessage({ type: 'error', text: result.error });
        return;
      }
      onImportWorkspace(result.workspace, result.portfolio);
      const importedDrawings = Object.values(result.workspace.drawingsBySymbol).reduce(
        (sum, list) => sum + list.length,
        0
      );
      const holdingsNote =
        result.portfolio !== undefined ? `, and ${result.portfolio.length} portfolio holdings` : '';
      setBackupMessage({
        type: 'success',
        text: `Imported ${result.workspace.watchlist.length} watchlist symbols, ${importedDrawings} drawings${holdingsNote}.`,
      });
    } catch {
      setBackupMessage({ type: 'error', text: 'Failed to read the selected file.' });
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Workspace Settings"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 pt-14 px-3 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded border border-[#2a2e39] bg-[#131722] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#2a2e39] px-4 py-3">
          <h2 className="text-sm font-semibold text-white">Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Settings"
            className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="divide-y divide-[#1e222d] px-4 py-2">
          {/* Cloud Sync Section */}
          <section className="py-3">
            <h3 className="text-xs font-semibold text-white">Cloud Sync (Firebase)</h3>
            {!user ? (
              <div className="mt-2">
                <p className="text-xs text-[#868993]">
                  Your watchlist, indicators, and per-symbol drawings are saved locally in this
                  browser. Sign in with Google to sync across desktop and mobile devices.
                </p>
                <button
                  type="button"
                  onClick={onSignIn}
                  className="mt-3 flex w-full items-center justify-center gap-2 rounded bg-[#2962ff] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1e53e5] transition-colors"
                >
                  <Cloud className="h-3.5 w-3.5" />
                  <span>Sign in with Google</span>
                </button>
              </div>
            ) : (
              <div className="mt-2 space-y-2.5">
                <div className="flex items-center justify-between rounded border border-[#2a2e39] bg-[#0b0e11] px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-white">
                      {user.displayName || 'Google Account'}
                    </div>
                    <div className="truncate text-[11px] text-[#868993]">{user.email}</div>
                  </div>
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="ml-3 flex items-center gap-1 rounded border border-[#2a2e39] px-2.5 py-1 text-xs text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white shrink-0"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Sign out</span>
                  </button>
                </div>

                {hasLocalMergePending && (
                  <div className="rounded border border-[#f59e0b]/40 bg-[#f59e0b]/10 p-2.5">
                    <p className="text-xs text-[#f5d08a]">
                      Local watchlist changes or drawings were found from before sign-in. Merge them
                      into your cloud workspace?
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={onMergeLocalToCloud}
                        className="flex items-center gap-1.5 rounded bg-[#2962ff] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#1e53e5]"
                      >
                        <Merge className="h-3.5 w-3.5" />
                        <span>Merge Local Data</span>
                      </button>
                      <button
                        type="button"
                        onClick={onDismissLocalMerge}
                        className="rounded border border-[#2a2e39] px-2.5 py-1 text-xs text-[#868993] hover:text-white"
                      >
                        Keep Cloud Only
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
            {authError && (
              <p role="alert" className="mt-2 text-xs text-[#f23645]">
                {authError}
              </p>
            )}
          </section>

          {/* Chart Appearance */}
          <section className="py-3">
            <h3 className="text-xs font-semibold text-white">Chart Display</h3>
            <div className="mt-2.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[#868993]">Candle Style</span>
                <div className="flex items-center gap-1 rounded border border-[#2a2e39] bg-[#0b0e11] p-0.5">
                  {(
                    [
                      { id: 'candle_solid', label: 'Solid' },
                      { id: 'candle_stroke', label: 'Hollow' },
                      { id: 'area', label: 'Area' },
                    ] as Array<{ id: CandleStyleType; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        onUpdateDisplay({ ...workspace.display, candleType: opt.id })
                      }
                      className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                        workspace.display.candleType === opt.id
                          ? 'bg-[#2962ff]/25 text-[#5b8cff]'
                          : 'text-[#868993] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs text-[#868993]">Price Scale</span>
                <div className="flex items-center gap-1 rounded border border-[#2a2e39] bg-[#0b0e11] p-0.5">
                  {(
                    [
                      { id: 'normal', label: 'Normal' },
                      { id: 'logarithm', label: 'Log' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        onUpdateDisplay({ ...workspace.display, priceScale: opt.id })
                      }
                      className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                        workspace.display.priceScale === opt.id
                          ? 'bg-[#2962ff]/25 text-[#5b8cff]'
                          : 'text-[#868993] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs text-[#868993]">Background Grid</span>
                <button
                  type="button"
                  role="switch"
                  aria-label="Toggle Background Grid"
                  aria-checked={workspace.display.showGrid}
                  onClick={() =>
                    onUpdateDisplay({
                      ...workspace.display,
                      showGrid: !workspace.display.showGrid,
                    })
                  }
                  className={`h-5 w-9 rounded-full transition-colors ${
                    workspace.display.showGrid ? 'bg-[#2962ff]' : 'bg-[#2a2e39]'
                  }`}
                >
                  <span
                    className={`block h-4 w-4 rounded-full bg-white transition-transform ${
                      workspace.display.showGrid ? 'translate-x-4' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs text-[#868993]">Chart Watermark</span>
                <button
                  type="button"
                  role="switch"
                  data-testid="toggle-watermark"
                  aria-label="Toggle Chart Watermark"
                  aria-checked={workspace.display.showWatermark}
                  onClick={() =>
                    onUpdateDisplay({
                      ...workspace.display,
                      showWatermark: !workspace.display.showWatermark,
                    })
                  }
                  className={`h-5 w-9 rounded-full transition-colors ${
                    workspace.display.showWatermark ? 'bg-[#2962ff]' : 'bg-[#2a2e39]'
                  }`}
                >
                  <span
                    className={`block h-4 w-4 rounded-full bg-white transition-transform ${
                      workspace.display.showWatermark ? 'translate-x-4' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
            </div>
          </section>

          {/* Local Backup & Restore */}
          <section className="py-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-white">Local Backup (JSON)</h3>
              <span className="font-mono text-[11px] text-[#787b86] tabular-nums">
                {workspace.watchlist.length} symbols · {totalDrawings} drawings · {portfolio.length}{' '}
                holdings
              </span>
            </div>
            <p className="mt-1 text-xs text-[#868993]">
              Export or restore all watchlists, indicators, price-level drawings, and portfolio
              holdings.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleExport}
                className="flex items-center justify-center gap-1.5 rounded border border-[#2a2e39] bg-[#1e222d] px-3 py-2 text-xs font-medium text-[#d1d4dc] hover:border-[#3b4150] hover:text-white transition-colors"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export All Data (JSON)</span>
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center justify-center gap-1.5 rounded border border-[#2a2e39] bg-[#1e222d] px-3 py-2 text-xs font-medium text-[#d1d4dc] hover:border-[#3b4150] hover:text-white transition-colors"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Import Data (JSON)</span>
              </button>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              aria-label="Import workspace JSON file"
              onChange={handleFileChange}
              className="hidden"
            />

            {backupMessage && (
              <p
                role="status"
                className={`mt-2 text-xs ${
                  backupMessage.type === 'error' ? 'text-[#f23645]' : 'text-[#089981]'
                }`}
              >
                {backupMessage.text}
              </p>
            )}
          </section>

          {/* App Installation (PWA) */}
          <section className="py-3">
            <PWAInstallButton variant="settings" />
          </section>
        </div>

        <div className="flex items-center justify-between border-t border-[#2a2e39] px-4 py-2 text-[11px] text-[#787b86]">
          <span>VinnieView Terminal</span>
          <a
            href="https://elbstream.com/logos"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#868993] transition-colors hover:text-[#d1d4dc] hover:underline"
          >
            Logos by Elbstream
          </a>
        </div>
      </div>
    </div>
  );
}
