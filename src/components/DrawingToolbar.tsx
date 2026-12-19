import React, { Suspense, useEffect, useRef, useState } from 'react';
import {
  ArrowUpDown,
  ArrowUpRight,
  Brush,
  Columns2,
  Columns3,
  Crosshair,
  Eye,
  EyeOff,
  GitBranch,
  Info,
  Lock,
  Magnet,
  Minus,
  MoveRight,
  Pencil,
  Plus,
  Ruler,
  Slash,
  Smile,
  Square,
  Trash2,
  TrendingUp,
  Type,
  Unlock,
} from 'lucide-react';
import type { DrawingToolId, GiphySearchItem, MagnetMode } from '../types/trading';
import { loadRecentEmojis, saveRecentEmoji } from '../utils/customOverlays';
import { isDemoMode } from '../utils/demoMode';
import { formatSymbolDisplay } from '../utils/market';

const EmojiPickerPopover = React.lazy(() =>
  import('./EmojiPickerPopover').then((m) => ({ default: m.EmojiPickerPopover }))
);

interface DrawingToolbarProps {
  activeTool: DrawingToolId;
  magnetMode: MagnetMode;
  stayInDrawingMode: boolean;
  allDrawingsLocked: boolean;
  drawingsHidden: boolean;
  hasSelectedDrawing: boolean;
  selectedEmoji: string;
  selectedGif: GiphySearchItem | null;
  drawingCount: number;
  activeIndicatorCount: number;
  activeSymbol: string;
  onSelectTool: (tool: DrawingToolId) => void;
  onSelectEmoji: (emoji: string) => void;
  onSelectGif: (gif: GiphySearchItem) => void;
  onToggleMagnet: () => void;
  onToggleStayInDrawingMode: () => void;
  onToggleLockAllDrawings: () => void;
  onToggleHideAllDrawings: () => void;
  onDeleteSelected: () => void;
  onClearAll: () => void;
  onClearAllIndicators: () => void;
  onClearDrawingsAndIndicators: () => void;
}

type GroupId = 'lines' | 'fib' | 'shapes';

interface ToolOption {
  id: DrawingToolId;
  label: string;
  shortcut?: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface ToolGroup {
  id: GroupId;
  label: string;
  defaultTool: DrawingToolId;
  items: ToolOption[];
}

function VerticalLineIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      className={className}
      aria-hidden="true"
    >
      <line x1="8" y1="2" x2="8" y2="14" />
      <circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none" />
    </svg>
  );
}

function CornerChevron() {
  return (
    <svg
      viewBox="0 0 6 6"
      fill="currentColor"
      className="h-1.5 w-1.5"
      aria-hidden="true"
    >
      <polygon points="6,1 6,6 1,6" />
    </svg>
  );
}

const TOOL_GROUPS: ToolGroup[] = [
  {
    id: 'lines',
    label: 'Lines & Channels',
    defaultTool: 'segment',
    items: [
      { id: 'segment', label: 'Trendline', icon: TrendingUp },
      { id: 'rayLine', label: 'Ray', icon: ArrowUpRight },
      { id: 'infoLine', label: 'Info Line', icon: Info },
      { id: 'horizontalStraightLine', label: 'Horizontal Line', icon: Minus },
      { id: 'horizontalRayLine', label: 'Horizontal Ray', icon: MoveRight },
      { id: 'verticalStraightLine', label: 'Vertical Line', icon: VerticalLineIcon },
      { id: 'crossline', label: 'Crossline', icon: Plus },
      { id: 'straightLine', label: 'Extended Line', icon: Slash },
      { id: 'parallelStraightLine', label: 'Parallel Channel', icon: Columns2 },
      { id: 'priceChannelLine', label: 'Price Channel', icon: Columns3 },
    ],
  },
  {
    id: 'fib',
    label: 'Fibonacci',
    defaultTool: 'fibonacciLine',
    items: [{ id: 'fibonacciLine', label: 'Fibonacci Retracement', icon: GitBranch }],
  },
  {
    id: 'shapes',
    label: 'Shapes',
    defaultTool: 'rectBox',
    items: [
      { id: 'rectBox', label: 'Rectangle / Box', icon: Square },
      { id: 'priceRange', label: 'Price Range', icon: ArrowUpDown },
      { id: 'brush', label: 'Brush', icon: Brush },
    ],
  },
];

const TOOLBAR_GROUPS_STORAGE_KEY = 'vinnieview_toolbar_groups_v1';

function loadRememberedGroupTools(): Record<GroupId, DrawingToolId> {
  const defaults: Record<GroupId, DrawingToolId> = {
    lines: 'segment',
    fib: 'fibonacciLine',
    shapes: 'rectBox',
  };
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(TOOLBAR_GROUPS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    for (const group of TOOL_GROUPS) {
      const candidate = parsed[group.id];
      if (
        typeof candidate === 'string' &&
        group.items.some((item) => item.id === candidate)
      ) {
        defaults[group.id] = candidate as DrawingToolId;
      }
    }
    return defaults;
  } catch {
    return defaults;
  }
}

function saveRememberedGroupTools(map: Record<GroupId, DrawingToolId>): void {
  if (typeof window === 'undefined' || isDemoMode()) return;
  try {
    window.localStorage.setItem(TOOLBAR_GROUPS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function DrawingToolbar({
  activeTool,
  magnetMode,
  stayInDrawingMode,
  allDrawingsLocked,
  drawingsHidden,
  hasSelectedDrawing,
  selectedEmoji,
  selectedGif,
  drawingCount,
  activeIndicatorCount,
  activeSymbol,
  onSelectTool,
  onSelectEmoji,
  onSelectGif,
  onToggleMagnet,
  onToggleStayInDrawingMode,
  onToggleLockAllDrawings,
  onToggleHideAllDrawings,
  onDeleteSelected,
  onClearAll,
  onClearAllIndicators,
  onClearDrawingsAndIndicators,
}: DrawingToolbarProps) {
  const [groupTools, setGroupTools] = useState<Record<GroupId, DrawingToolId>>(() =>
    loadRememberedGroupTools()
  );
  const [openFlyout, setOpenFlyout] = useState<GroupId | null>(null);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [recentEmojis, setRecentEmojis] = useState<string[]>(() => loadRecentEmojis());

  const railRef = useRef<HTMLElement>(null);
  const closeTimerRef = useRef<number | null>(null);

  const clearHoverCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleHoverClose = () => {
    clearHoverCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setOpenFlyout(null);
    }, 150);
  };

  useEffect(() => {
    return () => clearHoverCloseTimer();
  }, []);

  // Close flyout or confirmation on outside pointerdown or Escape
  useEffect(() => {
    if (!openFlyout && !confirmClear) return;
    const onPointerDown = (e: PointerEvent) => {
      if (railRef.current && !railRef.current.contains(e.target as Node)) {
        setOpenFlyout(null);
        setConfirmClear(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenFlyout(null);
        setConfirmClear(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openFlyout, confirmClear]);

  // Close Remove-all menu automatically if a drawing becomes selected
  useEffect(() => {
    if (hasSelectedDrawing && confirmClear) {
      setConfirmClear(false);
    }
  }, [hasSelectedDrawing, confirmClear]);

  // Keep remembered group icon synced if activeTool is set externally
  useEffect(() => {
    for (const group of TOOL_GROUPS) {
      if (group.items.some((item) => item.id === activeTool)) {
        setGroupTools((prev) => {
          if (prev[group.id] === activeTool) return prev;
          const next = { ...prev, [group.id]: activeTool };
          saveRememberedGroupTools(next);
          return next;
        });
        break;
      }
    }
  }, [activeTool]);

  const selectGroupTool = (groupId: GroupId, toolId: DrawingToolId) => {
    setGroupTools((prev) => {
      const next = { ...prev, [groupId]: toolId };
      saveRememberedGroupTools(next);
      return next;
    });
    setOpenFlyout(null);
    setConfirmClear(false);
    setEmojiPickerOpen(false);
    onSelectTool(toolId);
  };

  const handlePickEmoji = (emoji: string) => {
    const updated = saveRecentEmoji(emoji);
    setRecentEmojis(updated);
    setEmojiPickerOpen(false);
    setConfirmClear(false);
    onSelectEmoji(emoji);
  };

  const handlePickGif = (gif: GiphySearchItem) => {
    setEmojiPickerOpen(false);
    setConfirmClear(false);
    onSelectGif(gif);
  };

  return (
    <aside
      ref={railRef}
      aria-label="Drawing tools"
      data-testid="drawing-toolbar"
      className="relative z-20 hidden w-[42px] shrink-0 flex-col items-center border-r border-[#2a2e39] bg-[#131722] py-1.5 select-none md:flex"
    >
      {/* Top Primary Drawing Groups */}
      <div className="flex flex-col items-center gap-1">
        {/* Cursor / Crosshair */}
        <button
          type="button"
          data-testid="tool-cursor"
          title="Cursor / Crosshair (Esc)"
          aria-label="Cursor / Crosshair"
          aria-pressed={activeTool === 'cursor'}
          onClick={() => {
            setOpenFlyout(null);
            setEmojiPickerOpen(false);
            setConfirmClear(false);
            onSelectTool('cursor');
          }}
          className={`flex h-8 w-8 items-center justify-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
            activeTool === 'cursor'
              ? 'bg-[#2962ff]/20 text-[#5b8cff]'
              : 'text-[#868993] hover:bg-[#1e222d] hover:text-[#d1d4dc]'
          }`}
        >
          <Crosshair className="h-4 w-4" />
        </button>

        {/* Grouped Tool Slots with Hover / Chevron Flyouts */}
        {TOOL_GROUPS.map((group) => {
          const rememberedId = groupTools[group.id] ?? group.defaultTool;
          const activeOption =
            group.items.find((item) => item.id === rememberedId) ?? group.items[0];
          const ActiveIcon = activeOption.icon;
          const groupIsActive = group.items.some((item) => item.id === activeTool);
          const isFlyoutOpen = openFlyout === group.id;

          return (
            <div
              key={group.id}
              className="relative"
              onMouseEnter={() => {
                clearHoverCloseTimer();
                if (!emojiPickerOpen && !confirmClear) {
                  setOpenFlyout(group.id);
                }
              }}
              onMouseLeave={scheduleHoverClose}
            >
              <button
                type="button"
                data-testid={`tool-group-${group.id}`}
                title={`${activeOption.label} (${group.label})`}
                aria-label={`${activeOption.label} — ${group.label}`}
                aria-pressed={groupIsActive}
                onClick={() => selectGroupTool(group.id, activeOption.id)}
                className={`flex h-8 w-8 items-center justify-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
                  groupIsActive
                    ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                    : 'text-[#868993] hover:bg-[#1e222d] hover:text-[#d1d4dc]'
                }`}
              >
                <ActiveIcon className="h-4 w-4" />
              </button>

              {/* Tiny Bottom-Right Flyout Chevron Trigger */}
              <button
                type="button"
                data-testid={`tool-group-chevron-${group.id}`}
                aria-label={`Open ${group.label} menu`}
                aria-expanded={isFlyoutOpen}
                onClick={(e) => {
                  e.stopPropagation();
                  setEmojiPickerOpen(false);
                  setConfirmClear(false);
                  setOpenFlyout((prev) => (prev === group.id ? null : group.id));
                }}
                className={`absolute right-0 bottom-0 flex h-3 w-3 items-end justify-end p-0.5 transition-colors ${
                  groupIsActive || isFlyoutOpen
                    ? 'text-[#5b8cff]'
                    : 'text-[#5d606b] hover:text-[#d1d4dc]'
                }`}
              >
                <CornerChevron />
              </button>

              {/* Flyout Submenu */}
              {isFlyoutOpen && (
                <div
                  role="menu"
                  aria-label={group.label}
                  data-testid={`tool-flyout-${group.id}`}
                  onMouseEnter={clearHoverCloseTimer}
                  onMouseLeave={scheduleHoverClose}
                  className="absolute top-0 left-[44px] z-40 min-w-[184px] rounded border border-[#2a2e39] bg-[#131722] py-1 shadow-2xl"
                >
                  <div className="px-2.5 py-1 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
                    {group.label}
                  </div>
                  {group.items.map((opt) => {
                    const OptIcon = opt.icon;
                    const isSelected = activeTool === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="menuitem"
                        data-testid={`tool-option-${opt.id}`}
                        onClick={() => selectGroupTool(group.id, opt.id)}
                        className={`flex w-full items-center gap-2.5 px-2.5 py-1.5 text-left text-xs transition-colors ${
                          isSelected
                            ? 'bg-[#2962ff]/20 font-medium text-[#5b8cff]'
                            : 'text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white'
                        }`}
                      >
                        <OptIcon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {/* Measure / Ruler */}
        <button
          type="button"
          data-testid="measure-tool-btn"
          title="Measure (Ruler)"
          aria-label="Measure (Ruler)"
          aria-pressed={activeTool === 'measureTool'}
          onClick={() => {
            setOpenFlyout(null);
            setEmojiPickerOpen(false);
            setConfirmClear(false);
            onSelectTool(activeTool === 'measureTool' ? 'cursor' : 'measureTool');
          }}
          className={`flex h-8 w-8 items-center justify-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
            activeTool === 'measureTool'
              ? 'bg-[#2962ff]/20 text-[#5b8cff]'
              : 'text-[#868993] hover:bg-[#1e222d] hover:text-[#d1d4dc]'
          }`}
        >
          <Ruler className="h-4 w-4" />
        </button>

        {/* Divider: Drawing Tools → Annotations (Text & Icons / GIFs) */}
        <div className="my-1.5 h-px w-6 bg-[#2a2e39]" role="separator" />

        {/* Dedicated Standalone Text Note Button */}
        <button
          type="button"
          data-testid="tool-text-note"
          title="Text Note (Esc to cancel)"
          aria-label="Text Note"
          aria-pressed={activeTool === 'simpleAnnotation'}
          onClick={() => {
            setOpenFlyout(null);
            setEmojiPickerOpen(false);
            setConfirmClear(false);
            onSelectTool(activeTool === 'simpleAnnotation' ? 'cursor' : 'simpleAnnotation');
          }}
          className={`flex h-8 w-8 items-center justify-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
            activeTool === 'simpleAnnotation'
              ? 'bg-[#2962ff]/20 text-[#5b8cff]'
              : 'text-[#868993] hover:bg-[#1e222d] hover:text-[#d1d4dc]'
          }`}
        >
          <Type className="h-4 w-4" />
        </button>

        {/* Dedicated Standalone Icons & GIFs Picker Button + Popover */}
        <div className="relative">
          <button
            type="button"
            data-testid="tool-icons-gifs"
            data-emoji-trigger="true"
            title="Icons & GIFs"
            aria-label="Icons & GIFs Picker"
            aria-haspopup="dialog"
            aria-expanded={emojiPickerOpen}
            aria-pressed={
              emojiPickerOpen || activeTool === 'emojiMarker' || activeTool === 'gifMarker'
            }
            onClick={() => {
              setOpenFlyout(null);
              setConfirmClear(false);
              setEmojiPickerOpen((prev) => !prev);
            }}
            className={`flex h-8 w-8 items-center justify-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
              emojiPickerOpen || activeTool === 'emojiMarker' || activeTool === 'gifMarker'
                ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                : 'text-[#868993] hover:bg-[#1e222d] hover:text-[#d1d4dc]'
            }`}
          >
            <Smile className="h-4 w-4" />
          </button>

          {emojiPickerOpen && (
            <Suspense fallback={null}>
              <EmojiPickerPopover
                isOpen={emojiPickerOpen}
                recentEmojis={recentEmojis}
                selectedEmoji={selectedEmoji}
                selectedGif={selectedGif}
                onSelectEmoji={handlePickEmoji}
                onSelectGif={handlePickGif}
                onClose={() => setEmojiPickerOpen(false)}
              />
            </Suspense>
          )}
        </div>

        {/* Divider: Annotations → Action & Cleanup Controls */}
        <div className="my-1.5 h-px w-6 bg-[#2a2e39]" role="separator" />

        {/* Utility 1: Magnet Mode */}
        <button
          type="button"
          data-testid="magnet-mode-btn"
          title={
            magnetMode === 'weak_magnet'
              ? 'Magnet Mode: On (Click to disable)'
              : 'Magnet Mode: Off (Click to enable OHLC snapping)'
          }
          aria-label="Toggle Magnet Mode"
          aria-pressed={magnetMode === 'weak_magnet'}
          onClick={onToggleMagnet}
          className={`flex h-8 w-8 items-center justify-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
            magnetMode === 'weak_magnet'
              ? 'bg-[#2962ff]/25 text-[#5b8cff]'
              : 'text-[#868993] hover:bg-[#1e222d] hover:text-[#d1d4dc]'
          }`}
        >
          <Magnet className="h-4 w-4" />
        </button>

        {/* Utility 2: Stay in Drawing Mode */}
        <button
          type="button"
          data-testid="stay-drawing-mode-btn"
          title={
            stayInDrawingMode
              ? 'Stay in Drawing Mode: On (Click to return to cursor after each drawing)'
              : 'Stay in Drawing Mode: Off (Keep active tool armed after drawing)'
          }
          aria-label="Toggle Stay in Drawing Mode"
          aria-pressed={stayInDrawingMode}
          onClick={onToggleStayInDrawingMode}
          className={`flex h-8 w-8 items-center justify-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
            stayInDrawingMode
              ? 'bg-[#2962ff]/25 text-[#5b8cff]'
              : 'text-[#868993] hover:bg-[#1e222d] hover:text-[#d1d4dc]'
          }`}
        >
          <Pencil className="h-4 w-4" />
        </button>

        {/* Utility 3: Lock All Drawings */}
        <button
          type="button"
          data-testid="lock-all-drawings-btn"
          disabled={drawingCount === 0}
          title={
            allDrawingsLocked
              ? 'Unlock All Drawings on this symbol'
              : 'Lock All Drawings on this symbol'
          }
          aria-label={allDrawingsLocked ? 'Unlock All Drawings' : 'Lock All Drawings'}
          aria-pressed={allDrawingsLocked}
          onClick={onToggleLockAllDrawings}
          className={`flex h-8 w-8 items-center justify-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
            drawingCount === 0
              ? 'cursor-not-allowed text-[#434651]'
              : allDrawingsLocked
                ? 'bg-[#2962ff]/25 text-[#5b8cff]'
                : 'text-[#868993] hover:bg-[#1e222d] hover:text-[#d1d4dc]'
          }`}
        >
          {allDrawingsLocked ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />}
        </button>

        {/* Utility 4: Hide / Show All Drawings */}
        <button
          type="button"
          data-testid="hide-all-drawings-btn"
          disabled={drawingCount === 0}
          title={
            drawingsHidden
              ? 'Show All Drawings (currently hidden)'
              : 'Hide All Drawings without deleting'
          }
          aria-label={drawingsHidden ? 'Show All Drawings' : 'Hide All Drawings'}
          aria-pressed={drawingsHidden}
          onClick={onToggleHideAllDrawings}
          className={`flex h-8 w-8 items-center justify-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
            drawingCount === 0
              ? 'cursor-not-allowed text-[#434651]'
              : drawingsHidden
                ? 'bg-[#2962ff]/25 text-[#5b8cff]'
                : 'text-[#868993] hover:bg-[#1e222d] hover:text-[#d1d4dc]'
          }`}
        >
          {drawingsHidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
        {/* Utility 5: Context-Aware Trash (deletes selected drawing first, else opens remove menu) */}
        <div className="relative flex flex-col items-center">
          {(() => {
            const canRemoveAnything =
              hasSelectedDrawing || drawingCount > 0 || activeIndicatorCount > 0;
            const trashLabel = hasSelectedDrawing
              ? 'Delete selected drawing'
              : `Remove drawings or indicators on ${formatSymbolDisplay(activeSymbol)}`;

            return (
              <>
                <button
                  type="button"
                  data-testid="clear-all-drawings-btn"
                  title={trashLabel}
                  aria-label={trashLabel}
                  disabled={!canRemoveAnything}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setOpenFlyout(null);
                    setEmojiPickerOpen(false);
                    if (hasSelectedDrawing) {
                      setConfirmClear(false);
                      onDeleteSelected();
                      return;
                    }
                    setConfirmClear((prev) => !prev);
                  }}
                  className={`flex h-8 w-8 items-center justify-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
                    hasSelectedDrawing
                      ? 'bg-[#f23645]/15 text-[#f23645] hover:bg-[#f23645]/25'
                      : canRemoveAnything
                        ? confirmClear
                          ? 'bg-[#f23645]/20 text-[#f23645]'
                          : 'text-[#868993] hover:bg-[#f23645]/15 hover:text-[#f23645]'
                        : 'cursor-not-allowed text-[#434651]'
                  }`}
                >
                  <Trash2 className="h-4 w-4" />
                </button>

                {confirmClear && !hasSelectedDrawing && canRemoveAnything && (
                  <div
                    role="menu"
                    aria-label="Remove drawings or indicators"
                    data-testid="remove-all-menu"
                    className="absolute top-0 left-[44px] z-40 w-56 rounded border border-[#2a2e39] bg-[#131722] py-1 shadow-2xl"
                  >
                    <div className="px-2.5 py-1 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
                      Remove · {formatSymbolDisplay(activeSymbol)}
                    </div>

                    <button
                      type="button"
                      role="menuitem"
                      data-testid="remove-all-drawings-option"
                      disabled={drawingCount === 0}
                      onClick={() => {
                        onClearAll();
                        setConfirmClear(false);
                      }}
                      className={`flex w-full items-center justify-between px-2.5 py-1.5 text-left text-xs transition-colors ${
                        drawingCount > 0
                          ? 'text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white'
                          : 'cursor-not-allowed text-[#434651]'
                      }`}
                    >
                      <span>Remove all drawings</span>
                      <span className="font-mono text-[10px] text-[#787b86]">{drawingCount}</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      data-testid="remove-all-indicators-option"
                      disabled={activeIndicatorCount === 0}
                      onClick={() => {
                        onClearAllIndicators();
                        setConfirmClear(false);
                      }}
                      className={`flex w-full items-center justify-between px-2.5 py-1.5 text-left text-xs transition-colors ${
                        activeIndicatorCount > 0
                          ? 'text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white'
                          : 'cursor-not-allowed text-[#434651]'
                      }`}
                    >
                      <span>Remove all indicators</span>
                      <span className="font-mono text-[10px] text-[#787b86]">
                        {activeIndicatorCount}
                      </span>
                    </button>

                    <div className="my-1 h-px bg-[#2a2e39]" role="separator" />

                    <button
                      type="button"
                      role="menuitem"
                      data-testid="remove-drawings-and-indicators-option"
                      disabled={drawingCount === 0 && activeIndicatorCount === 0}
                      onClick={() => {
                        onClearDrawingsAndIndicators();
                        setConfirmClear(false);
                      }}
                      className={`flex w-full items-center justify-between px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                        drawingCount > 0 || activeIndicatorCount > 0
                          ? 'text-[#f23645] hover:bg-[#f23645]/15'
                          : 'cursor-not-allowed text-[#434651]'
                      }`}
                    >
                      <span>Remove drawings &amp; indicators</span>
                    </button>
                  </div>
                )}
              </>
            );
          })()}
        </div>
      </div>
    </aside>
  );
}
