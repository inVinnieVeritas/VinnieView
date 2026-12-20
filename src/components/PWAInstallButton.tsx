import React, { useState } from 'react';
import { Check, Download, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../utils/pwa';

interface PWAInstallButtonProps {
  variant?: 'topbar' | 'settings';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'topbar' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (variant === 'topbar') {
    if (isInstalled || (!isInstallable && !isIOS)) return null;

    return (
      <>
        <button
          type="button"
          onClick={() => {
            if (isInstallable) {
              void install();
            } else if (isIOS) {
              setShowIOSGuide(true);
            }
          }}
          title="Install VinnieView App"
          className="inline-flex h-8 items-center gap-1.5 rounded border border-[#2962ff]/50 bg-[#2962ff]/12 px-2.5 text-xs font-medium text-[#7aa7ff] transition-colors hover:bg-[#2962ff]/22 hover:text-white"
        >
          <Download className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden lg:inline">Install App</span>
        </button>

        {showIOSGuide && (
          <IOSInstallGuideModal onClose={() => setShowIOSGuide(false)} />
        )}
      </>
    );
  }

  // Settings modal variant
  return (
    <div className="rounded border border-[#2a2e39] bg-[#181c27] p-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#e2e8f0]">
            <Smartphone className="h-3.5 w-3.5 text-[#2962ff]" />
            <span>Install VinnieView App</span>
          </div>
          <p className="mt-0.5 text-[11px] text-[#787b86]">
            {isInstalled
              ? 'Running in standalone app mode.'
              : isInstallable
                ? 'Install VinnieView on your device for full-screen standalone access.'
                : isIOS
                  ? 'Add to your iPhone or iPad Home Screen via Safari Share menu.'
                  : 'Open in Chrome, Edge, or Safari to install as a standalone app.'}
          </p>
        </div>

        {isInstalled ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded border border-[#26a69a]/40 bg-[#26a69a]/15 px-2.5 py-1 text-[11px] font-medium text-[#26a69a]">
            <Check className="h-3 w-3" />
            Installed
          </span>
        ) : isInstallable ? (
          <button
            type="button"
            onClick={() => void install()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded bg-[#2962ff] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#1e53e5]"
          >
            <Download className="h-3.5 w-3.5" />
            Install
          </button>
        ) : isIOS ? (
          <button
            type="button"
            onClick={() => setShowIOSGuide(true)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded border border-[#2962ff]/50 bg-[#2962ff]/15 px-3 py-1.5 text-xs font-medium text-[#7aa7ff] transition-colors hover:bg-[#2962ff]/25 hover:text-white"
          >
            <Share className="h-3.5 w-3.5" />
            How to Install
          </button>
        ) : null}
      </div>

      {showIOSGuide && (
        <IOSInstallGuideModal onClose={() => setShowIOSGuide(false)} />
      )}
    </div>
  );
};

const IOSInstallGuideModal: React.FC<{ onClose: () => void }> = ({ onClose }) => (
  <div
    className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4"
    onClick={onClose}
  >
    <div
      className="w-full max-w-sm rounded-lg border border-[#2a2e39] bg-[#1e222d] p-4 shadow-2xl"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between border-b border-[#2a2e39] pb-2.5">
        <div className="flex items-center gap-2">
          <img
            src={`${import.meta.env.BASE_URL}vinnieview-icon.png`}
            alt="VinnieView"
            className="h-6 w-6 rounded-[6px] object-cover"
          />
          <h3 className="text-sm font-semibold text-[#f8fafc]">Install on iOS / iPadOS</h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-[#787b86] hover:bg-[#2a2e39] hover:text-white"
          aria-label="Close install instructions"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <ol className="mt-3 space-y-2.5 text-xs text-[#d1d4dc]">
        <li className="flex items-start gap-2">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#2962ff]/20 text-[11px] font-semibold text-[#7aa7ff]">
            1
          </span>
          <span>
            Tap the <strong className="text-white">Share</strong> button in Safari&apos;s toolbar.
          </span>
        </li>
        <li className="flex items-start gap-2">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#2962ff]/20 text-[11px] font-semibold text-[#7aa7ff]">
            2
          </span>
          <span>
            Scroll down and tap <strong className="text-white">Add to Home Screen</strong>.
          </span>
        </li>
        <li className="flex items-start gap-2">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#2962ff]/20 text-[11px] font-semibold text-[#7aa7ff]">
            3
          </span>
          <span>
            Tap <strong className="text-white">Add</strong> to launch VinnieView full-screen with
            Push Alerts support.
          </span>
        </li>
      </ol>
      <button
        type="button"
        onClick={onClose}
        className="mt-4 w-full rounded bg-[#2962ff] py-2 text-xs font-medium text-white transition-colors hover:bg-[#1e53e5]"
      >
        Got it
      </button>
    </div>
  </div>
);

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="flex items-center justify-center gap-2 border-b border-amber-500/30 bg-amber-500/12 px-3 py-1 text-[11px] font-medium text-amber-200">
      <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-400" />
      <span>Offline mode — live market feeds paused; saved workspace &amp; alerts remain accessible.</span>
    </div>
  );
};
