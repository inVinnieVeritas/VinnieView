import React, { useEffect, useState } from 'react';
import { Plus, RotateCcw, Settings2, Trash2, X } from 'lucide-react';
import type {
  IndicatorFontFamily,
  IndicatorFontWeight,
  IndicatorLegendTypography,
  IndicatorSettings,
  LineStyleType,
  MovingAverageIndicatorConfig,
} from '../types/trading';
import {
  DEFAULT_EMA_COLORS,
  DEFAULT_INDICATOR_LEGEND_TYPOGRAPHY,
  DEFAULT_MA_LINE_STYLE,
  DEFAULT_MA_LINE_WIDTH,
  DEFAULT_SMA_COLORS,
  getIndicatorFontFamilyCss,
  INDICATOR_FONT_SIZES,
  resolveIndicatorLegendTypography,
  resolveMovingAverageLines,
  TRADINGVIEW_MA_SWATCHES,
} from '../utils/storage';

interface IndicatorSettingsModalProps {
  target: 'ema' | 'sma' | null;
  indicators: IndicatorSettings;
  onChange: (next: IndicatorSettings) => void;
  onClose: () => void;
}

type SettingsTab = 'inputs' | 'style';

const LINE_WIDTH_OPTIONS = [1, 2, 3, 4] as const;

const LINE_STYLE_OPTIONS: Array<{ id: LineStyleType; label: string; dash?: string }> = [
  { id: 'solid', label: 'Solid' },
  { id: 'dashed', label: 'Dashed', dash: '5 3' },
  { id: 'dotted', label: 'Dotted', dash: '1.5 2.5' },
];

const FONT_FAMILY_OPTIONS: Array<{ id: IndicatorFontFamily; label: string }> = [
  { id: 'sans', label: 'Default Sans' },
  { id: 'mono', label: 'JetBrains Mono' },
  { id: 'inter', label: 'Inter' },
];

const FONT_WEIGHT_OPTIONS: Array<{ id: IndicatorFontWeight; label: string }> = [
  { id: 'normal', label: 'Normal' },
  { id: 'bold', label: 'Bold' },
];

const SUGGESTED_PERIODS = [7, 9, 12, 20, 21, 25, 50, 99, 100, 200];

const PERIOD_PRESETS: Array<{ label: string; periods: number[] }> = [
  { label: '7, 25, 99', periods: [7, 25, 99] },
  { label: '20, 50, 200', periods: [20, 50, 200] },
  { label: '9, 21, 55', periods: [9, 21, 55] },
  { label: '20, 50', periods: [20, 50] },
];

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

function buildUpdatedMaConfig(
  prev: MovingAverageIndicatorConfig,
  nextLines: Array<{
    period: number;
    color: string;
    lineWidth: number;
    lineStyle: LineStyleType;
    enabled: boolean;
  }>,
  defaultColors: readonly string[]
): MovingAverageIndicatorConfig {
  const periods = nextLines.map((l) => l.period);
  const colors = nextLines.map((l) => l.color.toLowerCase());
  const lineWidths = nextLines.map((l) => l.lineWidth);
  const lineStyles = nextLines.map((l) => l.lineStyle);
  const enabledLines = nextLines.map((l) => l.enabled);

  const hasCustomColors = colors.some(
    (c, idx) => c !== defaultColors[idx % defaultColors.length]
  );
  const hasCustomWidths = lineWidths.some((w) => w !== DEFAULT_MA_LINE_WIDTH);
  const hasCustomStyles = lineStyles.some((s) => s !== DEFAULT_MA_LINE_STYLE);
  const hasCustomEnabled = enabledLines.some((e) => !e);

  return {
    enabled: prev.enabled,
    periods,
    ...(hasCustomColors ? { colors } : {}),
    ...(hasCustomWidths ? { lineWidths } : {}),
    ...(hasCustomStyles ? { lineStyles } : {}),
    ...(hasCustomEnabled ? { enabledLines } : {}),
  };
}

export function IndicatorSettingsModal({
  target,
  indicators,
  onChange,
  onClose,
}: IndicatorSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>('style');
  const [openColorIdx, setOpenColorIdx] = useState<number | null>(null);
  const [hexDrafts, setHexDrafts] = useState<Record<number, string>>({});
  const [periodDrafts, setPeriodDrafts] = useState<string[]>([]);

  const isEma = target === 'ema';
  const config = target ? indicators[target] : null;
  const defaultColors = isEma ? DEFAULT_EMA_COLORS : DEFAULT_SMA_COLORS;
  const defaultPeriods = isEma ? [20, 50, 200] : [20, 50];
  const shortLabel = isEma ? 'EMA' : 'MA';

  useEffect(() => {
    if (!target || !config) return;
    setPeriodDrafts(config.periods.map(String));
  }, [target, config?.periods]);

  useEffect(() => {
    setOpenColorIdx(null);
    setHexDrafts({});
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, onClose]);

  if (!target || !config) return null;

  const lines = resolveMovingAverageLines(config, defaultColors);
  const typography = resolveIndicatorLegendTypography(indicators.legendTypography);

  const commitLines = (
    nextLines: Array<{
      period: number;
      color: string;
      lineWidth: number;
      lineStyle: LineStyleType;
      enabled: boolean;
    }>
  ) => {
    const nextConfig = buildUpdatedMaConfig(config, nextLines, defaultColors);
    onChange({
      ...indicators,
      [target]: nextConfig,
    });
  };

  const updateLine = (
    idx: number,
    patch: Partial<{
      period: number;
      color: string;
      lineWidth: number;
      lineStyle: LineStyleType;
      enabled: boolean;
    }>
  ) => {
    const nextLines = lines.map((line, i) => (i === idx ? { ...line, ...patch } : line));
    commitLines(nextLines);
  };

  const handlePeriodInputChange = (idx: number, raw: string) => {
    const nextDrafts = [...periodDrafts];
    nextDrafts[idx] = raw;
    setPeriodDrafts(nextDrafts);

    const parsed = Math.trunc(Number(raw));
    if (
      raw.trim() !== '' &&
      Number.isFinite(parsed) &&
      parsed >= 2 &&
      parsed <= 500 &&
      !lines.some((l, i) => i !== idx && l.period === parsed)
    ) {
      updateLine(idx, { period: parsed });
    }
  };

  const handlePeriodBlur = (idx: number) => {
    const raw = periodDrafts[idx] ?? '';
    const parsed = Math.trunc(Number(raw));
    if (
      Number.isFinite(parsed) &&
      parsed >= 2 &&
      parsed <= 500 &&
      !lines.some((l, i) => i !== idx && l.period === parsed)
    ) {
      updateLine(idx, { period: parsed });
      return;
    }
    // Revert invalid or duplicate draft to last valid period
    setPeriodDrafts(lines.map((l) => String(l.period)));
  };

  const handleAddPeriod = () => {
    if (lines.length >= 6) return;
    const used = new Set(lines.map((l) => l.period));
    const nextPeriod =
      SUGGESTED_PERIODS.find((p) => !used.has(p)) ??
      Math.min(500, Math.max(2, (lines[lines.length - 1]?.period ?? 20) + 10));
    if (used.has(nextPeriod)) return;
    const nextIdx = lines.length;
    commitLines([
      ...lines,
      {
        period: nextPeriod,
        color: defaultColors[nextIdx % defaultColors.length],
        lineWidth: DEFAULT_MA_LINE_WIDTH,
        lineStyle: DEFAULT_MA_LINE_STYLE,
        enabled: true,
      },
    ]);
  };

  const handleRemovePeriod = (idx: number) => {
    if (lines.length <= 1) return;
    if (openColorIdx === idx) setOpenColorIdx(null);
    commitLines(lines.filter((_, i) => i !== idx));
  };

  const handleApplyPreset = (presetPeriods: number[]) => {
    const prevByPeriod = new Map(lines.map((l) => [l.period, l]));
    const nextLines = presetPeriods.map((period, idx) => {
      const existing = prevByPeriod.get(period);
      return (
        existing ?? {
          period,
          color: defaultColors[idx % defaultColors.length],
          lineWidth: DEFAULT_MA_LINE_WIDTH,
          lineStyle: DEFAULT_MA_LINE_STYLE,
          enabled: true,
        }
      );
    });
    commitLines(nextLines);
  };

  const handleHexInputChange = (idx: number, raw: string) => {
    const normalized = raw.startsWith('#') ? raw : `#${raw}`;
    setHexDrafts((prev) => ({ ...prev, [idx]: normalized }));
    if (HEX_COLOR_REGEX.test(normalized)) {
      updateLine(idx, { color: normalized.toLowerCase() });
    }
  };

  const updateTypography = (patch: Partial<IndicatorLegendTypography>) => {
    const nextTypo: IndicatorLegendTypography = {
      ...typography,
      ...patch,
    };
    const isDefault =
      nextTypo.fontSize === DEFAULT_INDICATOR_LEGEND_TYPOGRAPHY.fontSize &&
      nextTypo.fontWeight === DEFAULT_INDICATOR_LEGEND_TYPOGRAPHY.fontWeight &&
      nextTypo.fontFamily === DEFAULT_INDICATOR_LEGEND_TYPOGRAPHY.fontFamily;

    const nextIndicators: IndicatorSettings = { ...indicators };
    if (isDefault) {
      delete nextIndicators.legendTypography;
    } else {
      nextIndicators.legendTypography = nextTypo;
    }
    onChange(nextIndicators);
  };

  const handleResetToDefault = () => {
    const nextIndicators: IndicatorSettings = {
      ...indicators,
      [target]: {
        enabled: config.enabled,
        periods: [...defaultPeriods],
      },
    };
    delete nextIndicators.legendTypography;
    setOpenColorIdx(null);
    setHexDrafts({});
    onChange(nextIndicators);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${isEma ? 'EMA' : 'MA (SMA)'} Settings`}
      data-testid="indicator-settings-modal"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-3 pt-14 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[82vh] w-full max-w-[460px] flex-col overflow-hidden rounded-md border border-[#2a2e39] bg-[#131722] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#2a2e39] px-4 py-3">
          <div className="flex items-center gap-2">
            <Settings2 className="h-4 w-4 text-[#2962ff]" />
            <h2 className="text-sm font-semibold text-white">
              {isEma ? 'EMA Settings' : 'MA (SMA) Settings'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Indicator Settings"
            data-testid="close-indicator-settings"
            className="rounded p-1 text-[#868993] hover:bg-[#1e222d] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs: Inputs | Style */}
        <div className="flex border-b border-[#2a2e39] bg-[#131722] px-4" role="tablist">
          <button
            type="button"
            role="tab"
            data-testid="indicator-tab-inputs"
            aria-selected={activeTab === 'inputs'}
            onClick={() => setActiveTab('inputs')}
            className={`relative mr-5 py-2.5 text-xs font-semibold transition-colors ${
              activeTab === 'inputs' ? 'text-white' : 'text-[#868993] hover:text-[#d1d4dc]'
            }`}
          >
            Inputs
            {activeTab === 'inputs' && (
              <span className="absolute right-0 bottom-0 left-0 h-[2px] bg-[#2962ff]" />
            )}
          </button>
          <button
            type="button"
            role="tab"
            data-testid="indicator-tab-style"
            aria-selected={activeTab === 'style'}
            onClick={() => setActiveTab('style')}
            className={`relative py-2.5 text-xs font-semibold transition-colors ${
              activeTab === 'style' ? 'text-white' : 'text-[#868993] hover:text-[#d1d4dc]'
            }`}
          >
            Style
            {activeTab === 'style' && (
              <span className="absolute right-0 bottom-0 left-0 h-[2px] bg-[#2962ff]" />
            )}
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5">
          {activeTab === 'inputs' ? (
            <div className="space-y-4">
              {/* Period Rows */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
                    Periods &amp; Visibility
                  </span>
                  <button
                    type="button"
                    data-testid="add-ma-period-btn"
                    disabled={lines.length >= 6}
                    onClick={handleAddPeriod}
                    className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      lines.length < 6
                        ? 'border-[#2a2e39] bg-[#1e222d] text-[#d1d4dc] hover:border-[#2962ff] hover:text-white'
                        : 'cursor-not-allowed border-[#1e222d] text-[#434651]'
                    }`}
                  >
                    <Plus className="h-3 w-3" />
                    Add Line
                  </button>
                </div>

                <div className="space-y-2">
                  {lines.map((line, idx) => (
                    <div
                      key={`${idx}-${line.period}`}
                      data-testid={`ma-input-row-${idx}`}
                      className="flex items-center justify-between gap-3 rounded border border-[#2a2e39] bg-[#181c27] px-3 py-2"
                    >
                      <label className="flex cursor-pointer items-center gap-2.5">
                        <input
                          type="checkbox"
                          data-testid={`ma-enable-checkbox-${idx}`}
                          aria-label={`Enable ${shortLabel} ${line.period}`}
                          checked={line.enabled}
                          onChange={(e) => updateLine(idx, { enabled: e.target.checked })}
                          className="h-3.5 w-3.5 cursor-pointer rounded border-[#3b4150] bg-[#0b0e11] accent-[#2962ff]"
                        />
                        <span
                          aria-hidden="true"
                          style={{ backgroundColor: line.enabled ? line.color : '#5d606b' }}
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                        />
                        <span
                          className={`text-xs font-medium ${
                            line.enabled ? 'text-[#d1d4dc]' : 'text-[#5d606b] line-through'
                          }`}
                        >
                          {shortLabel} Length {idx + 1}
                        </span>
                      </label>

                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          data-testid={`ma-period-input-${idx}`}
                          aria-label={`${shortLabel} period ${idx + 1}`}
                          min={2}
                          max={500}
                          value={periodDrafts[idx] ?? String(line.period)}
                          onChange={(e) => handlePeriodInputChange(idx, e.target.value)}
                          onBlur={() => handlePeriodBlur(idx)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handlePeriodBlur(idx);
                          }}
                          className="h-7 w-20 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs text-white tabular-nums focus:border-[#2962ff] focus:outline-none"
                        />
                        <button
                          type="button"
                          data-testid={`ma-remove-period-${idx}`}
                          disabled={lines.length <= 1}
                          onClick={() => handleRemovePeriod(idx)}
                          title="Remove period line"
                          aria-label={`Remove ${shortLabel} ${line.period}`}
                          className={`rounded p-1 transition-colors ${
                            lines.length > 1
                              ? 'text-[#787b86] hover:bg-[#f23645]/15 hover:text-[#f23645]'
                              : 'cursor-not-allowed text-[#363a45]'
                          }`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Quick Period Presets */}
              <div>
                <div className="mb-1.5 text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
                  Quick Presets
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {PERIOD_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => handleApplyPreset(preset.periods)}
                      className="rounded border border-[#2a2e39] bg-[#181c27] px-2.5 py-1 font-mono text-[11px] text-[#d1d4dc] transition-colors hover:border-[#2962ff] hover:text-white"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Per-Line Style Controls */}
              <div>
                <div className="mb-2 text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
                  Line Appearance
                </div>
                <div className="space-y-2.5">
                  {lines.map((line, idx) => {
                    const isColorOpen = openColorIdx === idx;
                    const hexValue = hexDrafts[idx] ?? line.color;

                    return (
                      <div
                        key={`${idx}-${line.period}`}
                        data-testid={`ma-style-row-${idx}`}
                        className="rounded border border-[#2a2e39] bg-[#181c27] p-2.5"
                      >
                        {/* Top row: Checkbox + Label + Color Swatch Trigger */}
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex cursor-pointer items-center gap-2">
                            <input
                              type="checkbox"
                              aria-label={`Show ${shortLabel} ${line.period}`}
                              checked={line.enabled}
                              onChange={(e) => updateLine(idx, { enabled: e.target.checked })}
                              className="h-3.5 w-3.5 cursor-pointer rounded border-[#3b4150] bg-[#0b0e11] accent-[#2962ff]"
                            />
                            <span
                              className={`font-mono text-xs font-semibold tabular-nums ${
                                line.enabled ? 'text-white' : 'text-[#5d606b] line-through'
                              }`}
                            >
                              {shortLabel} {line.period}
                            </span>
                          </label>

                          <button
                            type="button"
                            data-testid={`ma-color-trigger-${idx}`}
                            onClick={() => setOpenColorIdx(isColorOpen ? null : idx)}
                            className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-[11px] font-mono transition-colors ${
                              isColorOpen
                                ? 'border-[#2962ff] bg-[#1e222d] text-white'
                                : 'border-[#2a2e39] bg-[#0b0e11] text-[#d1d4dc] hover:border-[#3b4150]'
                            }`}
                          >
                            <span
                              className="h-3.5 w-3.5 rounded-[3px] border border-white/25"
                              style={{ backgroundColor: line.color }}
                            />
                            <span className="uppercase">{line.color}</span>
                          </button>
                        </div>

                        {/* Expandable Swatch Palette + Custom Hex + Native Picker */}
                        {isColorOpen && (
                          <div
                            data-testid={`ma-color-popover-${idx}`}
                            className="mt-2.5 rounded border border-[#2a2e39] bg-[#131722] p-2.5"
                          >
                            <div className="mb-2 flex flex-wrap gap-1.5">
                              {TRADINGVIEW_MA_SWATCHES.map((swatch) => {
                                const selected = line.color.toLowerCase() === swatch.toLowerCase();
                                return (
                                  <button
                                    key={swatch}
                                    type="button"
                                    title={swatch}
                                    aria-label={`Set ${shortLabel} ${line.period} color to ${swatch}`}
                                    onClick={() => {
                                      setHexDrafts((prev) => ({ ...prev, [idx]: swatch }));
                                      updateLine(idx, { color: swatch });
                                    }}
                                    style={{ backgroundColor: swatch }}
                                    className={`h-5 w-5 rounded-[4px] border transition-transform hover:scale-110 ${
                                      selected
                                        ? 'border-white ring-2 ring-[#2962ff]'
                                        : 'border-white/20'
                                    }`}
                                  />
                                );
                              })}
                            </div>
                            <div className="flex items-center gap-2">
                              <label
                                title="Open system color picker"
                                className="relative h-7 w-8 shrink-0 cursor-pointer overflow-hidden rounded border border-[#3b4150]"
                                style={{ backgroundColor: line.color }}
                              >
                                <input
                                  type="color"
                                  aria-label={`Custom color picker for ${shortLabel} ${line.period}`}
                                  value={line.color}
                                  onChange={(e) => {
                                    const val = e.target.value.toLowerCase();
                                    setHexDrafts((prev) => ({ ...prev, [idx]: val }));
                                    updateLine(idx, { color: val });
                                  }}
                                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                                />
                              </label>
                              <input
                                type="text"
                                data-testid={`ma-hex-input-${idx}`}
                                aria-label={`Hex color for ${shortLabel} ${line.period}`}
                                value={hexValue}
                                maxLength={7}
                                placeholder="#2962ff"
                                onChange={(e) => handleHexInputChange(idx, e.target.value)}
                                onBlur={() => {
                                  if (!HEX_COLOR_REGEX.test(hexValue)) {
                                    setHexDrafts((prev) => ({ ...prev, [idx]: line.color }));
                                  }
                                }}
                                className="h-7 flex-1 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs text-white uppercase focus:border-[#2962ff] focus:outline-none"
                              />
                            </div>
                          </div>
                        )}

                        {/* Bottom row: Thickness (1-4px) + Line Style (Solid/Dashed/Dotted) */}
                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                          {/* Thickness */}
                          <div
                            className="flex items-center gap-0.5 rounded border border-[#2a2e39] bg-[#0b0e11] p-0.5"
                            role="group"
                            aria-label={`${shortLabel} ${line.period} thickness`}
                          >
                            {LINE_WIDTH_OPTIONS.map((w) => {
                              const active = line.lineWidth === w;
                              return (
                                <button
                                  key={w}
                                  type="button"
                                  data-testid={`ma-width-${idx}-${w}`}
                                  aria-pressed={active}
                                  onClick={() => updateLine(idx, { lineWidth: w })}
                                  className={`rounded px-2 py-0.5 font-mono text-[11px] transition-colors ${
                                    active
                                      ? 'bg-[#2962ff] font-semibold text-white'
                                      : 'text-[#868993] hover:text-white'
                                  }`}
                                >
                                  {w}px
                                </button>
                              );
                            })}
                          </div>

                          {/* Line Style */}
                          <div
                            className="flex items-center gap-0.5 rounded border border-[#2a2e39] bg-[#0b0e11] p-0.5"
                            role="group"
                            aria-label={`${shortLabel} ${line.period} line style`}
                          >
                            {LINE_STYLE_OPTIONS.map((opt) => {
                              const active = line.lineStyle === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  data-testid={`ma-linestyle-${idx}-${opt.id}`}
                                  aria-pressed={active}
                                  title={opt.label}
                                  onClick={() => updateLine(idx, { lineStyle: opt.id })}
                                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] transition-colors ${
                                    active
                                      ? 'bg-[#2962ff] font-medium text-white'
                                      : 'text-[#868993] hover:text-white'
                                  }`}
                                >
                                  <svg
                                    width="14"
                                    height="8"
                                    viewBox="0 0 14 8"
                                    aria-hidden="true"
                                    className="shrink-0"
                                  >
                                    <line
                                      x1="0"
                                      y1="4"
                                      x2="14"
                                      y2="4"
                                      stroke="currentColor"
                                      strokeWidth={Math.min(2.5, Math.max(1.5, line.lineWidth * 0.75))}
                                      strokeDasharray={opt.dash}
                                    />
                                  </svg>
                                  <span className="hidden sm:inline">{opt.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Legend & Label Typography */}
              <div className="border-t border-[#2a2e39] pt-3.5">
                <div className="mb-2.5 text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
                  Legend &amp; Label Typography
                </div>

                <div className="space-y-3 rounded border border-[#2a2e39] bg-[#181c27] p-3">
                  {/* Font Size */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-[#9598a1]">Font Size</span>
                    <div
                      className="flex items-center gap-0.5 rounded border border-[#2a2e39] bg-[#0b0e11] p-0.5"
                      role="group"
                      aria-label="Legend font size"
                    >
                      {INDICATOR_FONT_SIZES.map((sz) => {
                        const active = typography.fontSize === sz;
                        return (
                          <button
                            key={sz}
                            type="button"
                            data-testid={`legend-fontsize-${sz}`}
                            aria-pressed={active}
                            onClick={() => updateTypography({ fontSize: sz })}
                            className={`rounded px-2 py-0.5 font-mono text-[11px] transition-colors ${
                              active
                                ? 'bg-[#2962ff] font-semibold text-white'
                                : 'text-[#868993] hover:text-white'
                            }`}
                          >
                            {sz}px
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Font Weight */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-[#9598a1]">Font Weight</span>
                    <div
                      className="flex items-center gap-0.5 rounded border border-[#2a2e39] bg-[#0b0e11] p-0.5"
                      role="group"
                      aria-label="Legend font weight"
                    >
                      {FONT_WEIGHT_OPTIONS.map((opt) => {
                        const active = typography.fontWeight === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            data-testid={`legend-fontweight-${opt.id}`}
                            aria-pressed={active}
                            onClick={() => updateTypography({ fontWeight: opt.id })}
                            className={`rounded px-2.5 py-0.5 text-[11px] transition-colors ${
                              active
                                ? 'bg-[#2962ff] font-semibold text-white'
                                : 'text-[#868993] hover:text-white'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Font Family */}
                  <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
                    <span className="text-xs text-[#9598a1]">Font Family</span>
                    <div
                      className="flex items-center gap-0.5 rounded border border-[#2a2e39] bg-[#0b0e11] p-0.5"
                      role="group"
                      aria-label="Legend font family"
                    >
                      {FONT_FAMILY_OPTIONS.map((opt) => {
                        const active = typography.fontFamily === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            data-testid={`legend-fontfamily-${opt.id}`}
                            aria-pressed={active}
                            onClick={() => updateTypography({ fontFamily: opt.id })}
                            className={`rounded px-2 py-0.5 text-[11px] transition-colors ${
                              active
                                ? 'bg-[#2962ff] font-semibold text-white'
                                : 'text-[#868993] hover:text-white'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Live Typography Preview */}
                  <div className="flex items-center gap-2 rounded border border-[#2a2e39]/80 bg-[#0b0e11] px-2.5 py-1.5">
                    <span className="text-[10px] tracking-wider text-[#5d606b] uppercase">
                      Preview
                    </span>
                    <span
                      style={{
                        fontSize: `${typography.fontSize}px`,
                        fontWeight: typography.fontWeight === 'bold' ? 700 : 400,
                        fontFamily: getIndicatorFontFamilyCss(typography.fontFamily),
                      }}
                      className="flex items-center gap-2 text-[#d1d4dc] tabular-nums"
                    >
                      <span>{shortLabel}</span>
                      {lines.slice(0, 3).map((l) => (
                        <span key={l.period} className="inline-flex items-center gap-1">
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: l.enabled ? l.color : '#5d606b' }}
                          />
                          <span className={l.enabled ? 'text-[#9598a1]' : 'text-[#5d606b] line-through'}>
                            {l.period}
                          </span>
                        </span>
                      ))}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[#2a2e39] bg-[#131722] px-4 py-2.5">
          <button
            type="button"
            data-testid="indicator-settings-reset"
            onClick={handleResetToDefault}
            className="inline-flex items-center gap-1.5 rounded border border-[#2a2e39] bg-[#1e222d] px-3 py-1.5 text-xs font-medium text-[#d1d4dc] transition-colors hover:border-[#3b4150] hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset to Default
          </button>
          <button
            type="button"
            data-testid="indicator-settings-done"
            onClick={onClose}
            className="rounded bg-[#2962ff] px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1e53e5]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
