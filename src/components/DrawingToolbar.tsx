import React, { useState } from 'react';
import {
  ArrowUpRight,
  Columns2,
  Eraser,
  GitBranch,
  Magnet,
  Minus,
  MousePointer2,
  MoveRight,
  Ruler,
  SlidersHorizontal,
  Smile,
  Tag,
  Trash2,
  Type,
} from 'lucide-react';
import type { DrawingToolId, MagnetMode } from '../types/trading';
import { loadRecentEmojis, saveRecentEmoji } from '../utils/customOverlays';
import { formatSymbolDisplay } from '../utils/market';
import { EmojiPickerPopover } from './EmojiPickerPopover';

interface DrawingToolbarProps {
  activeTool: DrawingToolId;
  magnetMode: MagnetMode;
  selectedEmoji: string;
  hasSelectedDrawing: boolean;
  drawingCount: number;
  activeSymbol: string;
  onSelectTool: (tool: DrawingToolId) => void;
  onSelectEmoji: (emoji: string) => void;
  onToggleMagnet: () => void;
  onDeleteSelected: () => void;
  onClearAll: () => void;
}

interface ToolItem {
  id: DrawingToolId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const DRAWING_TOOLS: ToolItem[] = [
  { id: 'cursor', label: 'Cursor / Select (Esc)', icon: MousePointer2 },
  { id: 'horizontalStraightLine', label: 'Horizontal Line', icon: Minus },
  { id: 'horizontalRayLine', label: 'Horizontal Ray', icon: MoveRight },
  { id: 'priceLine', label: 'Price Level', icon: Tag },
  { id: 'segment', label: 'Trendline', icon: SlidersHorizontal },
  { id: 'rayLine', label: 'Ray', icon: ArrowUpRight },
  { id: 'parallelStraightLine', label: 'Parallel Channel', icon: Columns2 },
  { id: 'fibonacciLine', label: 'Fibonacci Retracement', icon: GitBranch },
  { id: 'simpleAnnotation', label: 'Text Note', icon: Type },
];

export function DrawingToolbar({
  activeTool,
  magnetMode,
  selectedEmoji,
  hasSelectedDrawing,
  drawingCount,
  activeSymbol,
  onSelectTool,
  onSelectEmoji,
  onToggleMagnet,
  onDeleteSelected,
  onClearAll,
}: DrawingToolbarProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [recentEmojis, setRecentEmojis] = useState<string[]>(() => loadRecentEmojis());

  const handlePickEmoji = (emoji: string) => {
    const updated = saveRecentEmoji(emoji);
    setRecentEmojis(updated);
    setEmojiPickerOpen(false);
    setConfirmClear(false);
    onSelectEmoji(emoji);
  };

  return (
    <aside
      aria-label="Drawing tools"
      className="relative z-20 flex w-9 shrink-0 flex-col items-center justify-between border-r border-[#2a2e39] bg-[#131722] py-1.5 select-none"
    >
      <div className="flex flex-col items-center gap-0.5">
        {DRAWING_TOOLS.map((tool) => {
          const Icon = tool.icon;
          const isActive = activeTool === tool.id;
          return (
            <button
              key={tool.id}
              type="button"
              title={tool.label}
              aria-label={tool.label}
              aria-pressed={isActive}
              onClick={() => {
                setConfirmClear(false);
                setEmojiPickerOpen(false);
                onSelectTool(tool.id);
              }}
              className={`flex h-8 w-8 items-center justify-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
                isActive
                  ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                  : 'text-[#868993] hover:bg-[#1e222d] hover:text-[#d1d4dc]'
              }`}
            >
              <Icon className="h-4 w-4" />
            </button>
          );
        })}

        {/* Emoji & Icon Picker Trigger */}
        <div className="relative">
          <button
            type="button"
            data-emoji-trigger="true"
            data-testid="emoji-tool-btn"
            title="Emoji & Icon Marker"
            aria-label="Emoji & Icon Marker"
            aria-expanded={emojiPickerOpen}
            aria-pressed={activeTool === 'emojiMarker' || emojiPickerOpen}
            onClick={() => {
              setConfirmClear(false);
              setEmojiPickerOpen((prev) => !prev);
            }}
            className={`flex h-8 w-8 items-center justify-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
              activeTool === 'emojiMarker' || emojiPickerOpen
                ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                : 'text-[#868993] hover:bg-[#1e222d] hover:text-[#d1d4dc]'
            }`}
          >
            <Smile className="h-4 w-4" />
          </button>

          <EmojiPickerPopover
            isOpen={emojiPickerOpen}
            recentEmojis={recentEmojis}
            selectedEmoji={selectedEmoji}
            onSelectEmoji={handlePickEmoji}
            onClose={() => setEmojiPickerOpen(false)}
          />
        </div>

        <div className="my-1.5 h-px w-6 bg-[#2a2e39]" role="separator" />

        {/* Measuring Tape / Ruler Tool */}
        <button
          type="button"
          data-testid="measure-tool-btn"
          title="Measure (Ruler)"
          aria-label="Measure (Ruler)"
          aria-pressed={activeTool === 'measureTool'}
          onClick={() => {
            setConfirmClear(false);
            setEmojiPickerOpen(false);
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

        {/* Magnet Mode */}
        <button
          type="button"
          title={
            magnetMode === 'weak_magnet'
              ? 'Magnet Mode: Weak Magnet (Click to disable)'
              : 'Magnet Mode: Off (Click to enable Weak Magnet)'
          }
          aria-label="Toggle Magnet Mode"
          aria-pressed={magnetMode === 'weak_magnet'}
          onClick={onToggleMagnet}
          className={`flex h-8 w-8 items-center justify-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
            magnetMode === 'weak_magnet'
              ? 'bg-[#2962ff]/20 text-[#5b8cff]'
              : 'text-[#868993] hover:bg-[#1e222d] hover:text-[#d1d4dc]'
          }`}
        >
          <Magnet className="h-4 w-4" />
        </button>
      </div>

      <div className="flex flex-col items-center gap-0.5">
        <button
          type="button"
          title="Delete Selected Drawing (Delete / Backspace)"
          aria-label="Delete Selected Drawing"
          disabled={!hasSelectedDrawing}
          onClick={onDeleteSelected}
          className={`flex h-8 w-8 items-center justify-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
            hasSelectedDrawing
              ? 'text-[#d1d4dc] hover:bg-[#f23645]/15 hover:text-[#f23645]'
              : 'cursor-not-allowed text-[#434651]'
          }`}
        >
          <Trash2 className="h-4 w-4" />
        </button>

        <div className="relative">
          <button
            type="button"
            title={`Clear All Drawings on ${formatSymbolDisplay(activeSymbol)} (${drawingCount})`}
            aria-label={`Clear All Drawings on ${formatSymbolDisplay(activeSymbol)}`}
            disabled={drawingCount === 0}
            onClick={() => {
              setEmojiPickerOpen(false);
              setConfirmClear((prev) => !prev);
            }}
            className={`flex h-8 w-8 items-center justify-center rounded transition-colors focus-visible:outline-2 focus-visible:outline-[#2962ff] ${
              drawingCount > 0
                ? confirmClear
                  ? 'bg-[#f23645]/20 text-[#f23645]'
                  : 'text-[#868993] hover:bg-[#f23645]/15 hover:text-[#f23645]'
                : 'cursor-not-allowed text-[#434651]'
            }`}
          >
            <Eraser className="h-4 w-4" />
          </button>

          {confirmClear && drawingCount > 0 && (
            <div
              role="dialog"
              aria-label="Confirm clear all drawings"
              className="absolute bottom-0 left-11 z-40 w-56 rounded border border-[#2a2e39] bg-[#131722] p-3 shadow-xl"
            >
              <p className="text-xs font-medium text-[#d1d4dc]">
                Clear all {drawingCount} {drawingCount === 1 ? 'drawing' : 'drawings'} on{' '}
                <span className="font-mono text-white">{formatSymbolDisplay(activeSymbol)}</span>?
              </p>
              <div className="mt-2.5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="rounded border border-[#2a2e39] px-2.5 py-1 text-xs text-[#868993] hover:bg-[#1e222d] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClearAll();
                    setConfirmClear(false);
                  }}
                  className="rounded bg-[#f23645] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#d92b3a]"
                >
                  Clear All
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
