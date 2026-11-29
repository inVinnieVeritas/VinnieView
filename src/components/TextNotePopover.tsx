import React, { useEffect, useRef, useState } from 'react';
import { MAX_NOTE_LENGTH } from '../utils/storage';

interface TextNotePopoverProps {
  initialText: string;
  isNew: boolean;
  title?: string;
  placeholder?: string;
  allowEmpty?: boolean;
  x: number;
  y: number;
  containerWidth: number;
  containerHeight: number;
  onSave: (text: string) => void;
  onCancel: () => void;
}

const POPOVER_WIDTH = 272;
const POPOVER_HEIGHT = 86;

export function TextNotePopover({
  initialText,
  isNew,
  title,
  placeholder = 'Type chart note...',
  allowEmpty = false,
  x,
  y,
  containerWidth,
  containerHeight,
  onSave,
  onCancel,
}: TextNotePopoverProps) {
  const [value, setValue] = useState(initialText);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setValue(initialText);
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [initialText]);

  // Close/cancel on outside pointerdown (use bubble phase after a tick so the placing click doesn't dismiss it)
  useEffect(() => {
    let armed = false;
    const timer = window.setTimeout(() => {
      armed = true;
    }, 60);

    const handlePointerDown = (e: PointerEvent) => {
      if (!armed) return;
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onCancel();
      }
    };

    window.addEventListener('pointerdown', handlePointerDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [onCancel]);

  const clampedLeft = Math.max(
    10,
    Math.min(Math.max(10, containerWidth - POPOVER_WIDTH - 10), Math.round(x - POPOVER_WIDTH / 2))
  );
  const preferAbove = y - POPOVER_HEIGHT - 14 >= 12;
  const rawTop = preferAbove ? y - POPOVER_HEIGHT - 14 : y + 14;
  const clampedTop = Math.max(
    10,
    Math.min(Math.max(10, containerHeight - POPOVER_HEIGHT - 10), Math.round(rawTop))
  );

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) {
      if (allowEmpty) {
        onSave('');
        return;
      }
      onCancel();
      return;
    }
    onSave(trimmed.slice(0, MAX_NOTE_LENGTH));
  };

  const labelTitle = title ?? (isNew ? 'Text Note' : 'Edit Text Note');

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label={labelTitle}
      data-testid="text-note-popover"
      style={{ left: `${clampedLeft}px`, top: `${clampedTop}px`, width: `${POPOVER_WIDTH}px` }}
      className="absolute z-40 rounded border border-[#2a2e39] bg-[#0b0e11] p-2.5 shadow-2xl"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <label
            htmlFor="inline-text-note-input"
            className="text-[11px] font-medium tracking-wide text-[#868993]"
          >
            {labelTitle}
          </label>
          <span className="font-mono text-[10px] text-[#5d606b]">
            {value.length}/{MAX_NOTE_LENGTH}
          </span>
        </div>

        <input
          ref={inputRef}
          id="inline-text-note-input"
          data-testid="text-note-input"
          type="text"
          maxLength={MAX_NOTE_LENGTH}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              onCancel();
            }
          }}
          placeholder={placeholder}
          className="h-7 w-full rounded border border-[#2a2e39] bg-[#131722] px-2 text-xs text-white placeholder-[#5d606b] focus:border-[#2962ff] focus:outline-none"
        />

        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            data-testid="text-note-cancel"
            onClick={onCancel}
            className="rounded border border-[#2a2e39] px-2 py-1 text-[11px] text-[#868993] transition-colors hover:bg-[#1e222d] hover:text-white"
          >
            Cancel
          </button>
          <button
            type="submit"
            data-testid="text-note-save"
            className="rounded bg-[#2962ff] px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-[#1e53e5]"
          >
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
