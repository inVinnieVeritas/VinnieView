import React, { useEffect, useRef } from 'react';
import { EMOJI_CATEGORIES } from '../utils/customOverlays';

interface EmojiPickerPopoverProps {
  isOpen: boolean;
  recentEmojis: string[];
  selectedEmoji: string;
  onSelectEmoji: (emoji: string) => void;
  onClose: () => void;
}

export function EmojiPickerPopover({
  isOpen,
  recentEmojis,
  selectedEmoji,
  onSelectEmoji,
  onClose,
}: EmojiPickerPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (popoverRef.current && target && !popoverRef.current.contains(target)) {
        // Ignore clicks on the toggle button itself (handled by button onClick)
        const el = target instanceof Element ? target.closest('[data-emoji-trigger="true"]') : null;
        if (!el) {
          onClose();
        }
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Emoji and icon picker"
      data-testid="emoji-picker-popover"
      className="absolute top-0 left-11 z-40 w-64 max-h-[75vh] overflow-y-auto rounded border border-[#2a2e39] bg-[#131722] p-2.5 shadow-2xl"
    >
      {recentEmojis.length > 0 && (
        <div className="mb-2.5 border-b border-[#2a2e39] pb-2" data-testid="recent-emojis-section">
          <div className="mb-1.5 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
            Recently Used
          </div>
          <div className="grid grid-cols-8 gap-1">
            {recentEmojis.map((emoji) => (
              <button
                key={`recent-${emoji}`}
                type="button"
                aria-label={`Place ${emoji} marker`}
                onClick={() => onSelectEmoji(emoji)}
                className={`flex h-7 w-7 items-center justify-center rounded text-base transition-colors hover:bg-[#1e222d] ${
                  selectedEmoji === emoji ? 'bg-[#2962ff]/20 ring-1 ring-[#2962ff]/60' : ''
                }`}
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-2.5">
        {EMOJI_CATEGORIES.map((category) => (
          <div key={category.id}>
            <div className="mb-1 text-[10px] font-semibold tracking-wider text-[#787b86] uppercase">
              {category.label}
            </div>
            <div className="grid grid-cols-6 gap-1">
              {category.items.map((emoji) => (
                <button
                  key={`${category.id}-${emoji}`}
                  type="button"
                  aria-label={`Select ${emoji}`}
                  onClick={() => onSelectEmoji(emoji)}
                  className={`flex h-8 w-8 items-center justify-center rounded text-lg transition-colors hover:bg-[#1e222d] ${
                    selectedEmoji === emoji ? 'bg-[#2962ff]/20 ring-1 ring-[#2962ff]/60' : ''
                  }`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
