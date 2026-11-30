import React, { useEffect, useState } from 'react';
import { Plus, RotateCcw, Settings2, Trash2, X } from 'lucide-react';
import type {
  BollIndicatorConfig,
  IndicatorFontFamily,
  IndicatorFontWeight,
  IndicatorKey,
  IndicatorLegendTypography,
  IndicatorLineStyle,
  IndicatorSettings,
  LineStyleType,
  MacdIndicatorConfig,
  MovingAverageIndicatorConfig,
  RsiIndicatorConfig,
  VolIndicatorConfig,
  VwapIndicatorConfig,
} from '../types/trading';
import {
  DEFAULT_BOLL_STYLE,
  DEFAULT_EMA_COLORS,
  DEFAULT_INDICATOR_LEGEND_TYPOGRAPHY,
  DEFAULT_MACD_STYLE,
  DEFAULT_MA_LINE_STYLE,
  DEFAULT_MA_LINE_WIDTH,
  DEFAULT_RSI_STYLE,
  DEFAULT_SMA_COLORS,
  DEFAULT_VOL_STYLE,
  DEFAULT_VWAP_STYLE,
  getIndicatorFontFamilyCss,
  hexToRgba,
  INDICATOR_FONT_SIZES,
  resolveBollStyle,
  resolveIndicatorLegendTypography,
  resolveMacdStyle,
  resolveMovingAverageLines,
  resolveRsiStyle,
  resolveVolStyle,
  resolveVwapStyle,
  TRADINGVIEW_MA_SWATCHES,
} from '../utils/storage';

interface IndicatorSettingsModalProps {
  target: IndicatorKey | null;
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

const MA_PERIOD_PRESETS: Array<{ label: string; periods: number[] }> = [
  { label: '7, 25, 99', periods: [7, 25, 99] },
  { label: '20, 50, 200', periods: [20, 50, 200] },
  { label: '9, 21, 55', periods: [9, 21, 55] },
  { label: '20, 50', periods: [20, 50] },
];

const BOLL_PRESETS: Array<{ label: string; period: number; stdDev: number }> = [
  { label: '20, 2', period: 20, stdDev: 2 },
  { label: '20, 2.5', period: 20, stdDev: 2.5 },
  { label: '14, 2', period: 14, stdDev: 2 },
  { label: '50, 2', period: 50, stdDev: 2 },
];

const RSI_PRESETS = [7, 14, 21] as const;

const MACD_PRESETS: Array<{ label: string; fast: number; slow: number; signal: number }> = [
  { label: '12, 26, 9', fast: 12, slow: 26, signal: 9 },
  { label: '8, 17, 9', fast: 8, slow: 17, signal: 9 },
  { label: '5, 35, 5', fast: 5, slow: 35, signal: 5 },
];

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

const INDICATOR_META: Record<IndicatorKey, { title: string; shortLabel: string }> = {
  ema: { title: 'EMA Settings', shortLabel: 'EMA' },
  sma: { title: 'MA (SMA) Settings', shortLabel: 'MA' },
  boll: { title: 'Bollinger Bands Settings', shortLabel: 'BOLL' },
  vwap: { title: 'VWAP Settings', shortLabel: 'VWAP' },
  vol: { title: 'Volume Settings', shortLabel: 'Vol' },
  rsi: { title: 'RSI Settings', shortLabel: 'RSI' },
  macd: { title: 'MACD Settings', shortLabel: 'MACD' },
};

function isSameLineStyle(a: IndicatorLineStyle, b: IndicatorLineStyle): boolean {
  return (
    a.color.toLowerCase() === b.color.toLowerCase() &&
    a.lineWidth === b.lineWidth &&
    a.lineStyle === b.lineStyle
  );
}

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

interface ColorPopoverProps {
  colorKey: string;
  label: string;
  color: string;
  isOpen: boolean;
  hexDraft: string | undefined;
  testIdPrefix: string;
  onToggleOpen: () => void;
  onDraftChange: (val: string) => void;
  onColorChange: (hex: string) => void;
}

function ColorPickerTriggerAndPopover({
  label,
  color,
  isOpen,
  hexDraft,
  testIdPrefix,
  onToggleOpen,
  onDraftChange,
  onColorChange,
}: ColorPopoverProps) {
  const hexValue = hexDraft ?? color;

  const handleHexChange = (raw: string) => {
    const normalized = raw.startsWith('#') ? raw : `#${raw}`;
    onDraftChange(normalized);
    if (HEX_COLOR_REGEX.test(normalized)) {
      onColorChange(normalized.toLowerCase());
    }
  };

  return (
    <>
      <button
        type="button"
        data-testid={`${testIdPrefix}-color-trigger`}
        onClick={onToggleOpen}
        aria-label={`Change color for ${label}`}
        className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[11px] transition-colors ${
          isOpen
            ? 'border-[#2962ff] bg-[#1e222d] text-white'
            : 'border-[#2a2e39] bg-[#0b0e11] text-[#d1d4dc] hover:border-[#3b4150]'
        }`}
      >
        <span
          className="h-3.5 w-3.5 rounded-[3px] border border-white/25"
          style={{ backgroundColor: color }}
        />
        <span className="uppercase">{color}</span>
      </button>

      {isOpen && (
        <div
          data-testid={`${testIdPrefix}-color-popover`}
          className="mt-2.5 basis-full rounded border border-[#2a2e39] bg-[#131722] p-2.5"
        >
          <div className="mb-2 flex flex-wrap gap-1.5">
            {TRADINGVIEW_MA_SWATCHES.map((swatch) => {
              const selected = color.toLowerCase() === swatch.toLowerCase();
              return (
                <button
                  key={swatch}
                  type="button"
                  title={swatch}
                  aria-label={`Set ${label} color to ${swatch}`}
                  onClick={() => {
                    onDraftChange(swatch);
                    onColorChange(swatch);
                  }}
                  style={{ backgroundColor: swatch }}
                  className={`h-5 w-5 rounded-[4px] border transition-transform hover:scale-110 ${
                    selected ? 'border-white ring-2 ring-[#2962ff]' : 'border-white/20'
                  }`}
                />
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            <label
              title="Open system color picker"
              className="relative h-7 w-8 shrink-0 cursor-pointer overflow-hidden rounded border border-[#3b4150]"
              style={{ backgroundColor: color }}
            >
              <input
                type="color"
                aria-label={`Custom color picker for ${label}`}
                value={color}
                onChange={(e) => {
                  const val = e.target.value.toLowerCase();
                  onDraftChange(val);
                  onColorChange(val);
                }}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </label>
            <input
              type="text"
              data-testid={`${testIdPrefix}-hex-input`}
              aria-label={`Hex color for ${label}`}
              value={hexValue}
              maxLength={7}
              placeholder="#2962ff"
              onChange={(e) => handleHexChange(e.target.value)}
              onBlur={() => {
                if (!HEX_COLOR_REGEX.test(hexValue)) {
                  onDraftChange(color);
                }
              }}
              className="h-7 flex-1 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs text-white uppercase focus:border-[#2962ff] focus:outline-none"
            />
          </div>
        </div>
      )}
    </>
  );
}

interface LineStyleCardProps {
  label: string;
  colorKey: string;
  line: IndicatorLineStyle;
  enabled?: boolean;
  onToggleEnabled?: (checked: boolean) => void;
  openColorKey: string | null;
  hexDrafts: Record<string, string>;
  testIdPrefix: string;
  onToggleColorOpen: (key: string) => void;
  onDraftChange: (key: string, val: string) => void;
  onChange: (patch: Partial<IndicatorLineStyle>) => void;
}

function LineStyleCard({
  label,
  colorKey,
  line,
  enabled = true,
  onToggleEnabled,
  openColorKey,
  hexDrafts,
  testIdPrefix,
  onToggleColorOpen,
  onDraftChange,
  onChange,
}: LineStyleCardProps) {
  const isColorOpen = openColorKey === colorKey;

  return (
    <div
      data-testid={`${testIdPrefix}-style-row`}
      className="rounded border border-[#2a2e39] bg-[#181c27] p-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        {onToggleEnabled ? (
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              aria-label={`Show ${label}`}
              checked={enabled}
              onChange={(e) => onToggleEnabled(e.target.checked)}
              className="h-3.5 w-3.5 cursor-pointer rounded border-[#3b4150] bg-[#0b0e11] accent-[#2962ff]"
            />
            <span
              className={`font-mono text-xs font-semibold tabular-nums ${
                enabled ? 'text-white' : 'text-[#5d606b] line-through'
              }`}
            >
              {label}
            </span>
          </label>
        ) : (
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: line.color }}
            />
            <span className="text-xs font-semibold text-white">{label}</span>
          </div>
        )}

        <ColorPickerTriggerAndPopover
          colorKey={colorKey}
          label={label}
          color={line.color}
          isOpen={isColorOpen}
          hexDraft={hexDrafts[colorKey]}
          testIdPrefix={testIdPrefix}
          onToggleOpen={() => onToggleColorOpen(colorKey)}
          onDraftChange={(val) => onDraftChange(colorKey, val)}
          onColorChange={(hex) => onChange({ color: hex })}
        />
      </div>

      {/* Thickness (1-4px) + Line Style (Solid/Dashed/Dotted) */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <div
          className="flex items-center gap-0.5 rounded border border-[#2a2e39] bg-[#0b0e11] p-0.5"
          role="group"
          aria-label={`${label} thickness`}
        >
          {LINE_WIDTH_OPTIONS.map((w) => {
            const active = line.lineWidth === w;
            return (
              <button
                key={w}
                type="button"
                data-testid={`${testIdPrefix}-width-${w}`}
                aria-pressed={active}
                onClick={() => onChange({ lineWidth: w })}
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

        <div
          className="flex items-center gap-0.5 rounded border border-[#2a2e39] bg-[#0b0e11] p-0.5"
          role="group"
          aria-label={`${label} line style`}
        >
          {LINE_STYLE_OPTIONS.map((opt) => {
            const active = line.lineStyle === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`${testIdPrefix}-linestyle-${opt.id}`}
                aria-pressed={active}
                title={opt.label}
                onClick={() => onChange({ lineStyle: opt.id })}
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
}

interface BarColorCardProps {
  label: string;
  colorKey: string;
  color: string;
  openColorKey: string | null;
  hexDrafts: Record<string, string>;
  testIdPrefix: string;
  onToggleColorOpen: (key: string) => void;
  onDraftChange: (key: string, val: string) => void;
  onChange: (hex: string) => void;
}

function BarColorCard({
  label,
  colorKey,
  color,
  openColorKey,
  hexDrafts,
  testIdPrefix,
  onToggleColorOpen,
  onDraftChange,
  onChange,
}: BarColorCardProps) {
  return (
    <div
      data-testid={`${testIdPrefix}-style-row`}
      className="rounded border border-[#2a2e39] bg-[#181c27] p-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="h-3 w-2 shrink-0 rounded-[2px]"
            style={{ backgroundColor: color }}
          />
          <span className="text-xs font-semibold text-white">{label}</span>
        </div>

        <ColorPickerTriggerAndPopover
          colorKey={colorKey}
          label={label}
          color={color}
          isOpen={openColorKey === colorKey}
          hexDraft={hexDrafts[colorKey]}
          testIdPrefix={testIdPrefix}
          onToggleOpen={() => onToggleColorOpen(colorKey)}
          onDraftChange={(val) => onDraftChange(colorKey, val)}
          onColorChange={onChange}
        />
      </div>
    </div>
  );
}

interface ShadingControlCardProps {
  title: string;
  subtitle: string;
  colorKey: string;
  enabled: boolean;
  color: string;
  opacity: number;
  openColorKey: string | null;
  hexDrafts: Record<string, string>;
  testIdPrefix: string;
  onToggleEnabled: (checked: boolean) => void;
  onToggleColorOpen: (key: string) => void;
  onDraftChange: (key: string, val: string) => void;
  onColorChange: (hex: string) => void;
  onOpacityChange: (pct: number) => void;
}

function ShadingControlCard({
  title,
  subtitle,
  colorKey,
  enabled,
  color,
  opacity,
  openColorKey,
  hexDrafts,
  testIdPrefix,
  onToggleEnabled,
  onToggleColorOpen,
  onDraftChange,
  onColorChange,
  onOpacityChange,
}: ShadingControlCardProps) {
  return (
    <div
      data-testid={`${testIdPrefix}-shading-card`}
      className="rounded border border-[#2a2e39] bg-[#181c27] p-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            data-testid={`${testIdPrefix}-fill-toggle`}
            aria-label={title}
            checked={enabled}
            onChange={(e) => onToggleEnabled(e.target.checked)}
            className="h-3.5 w-3.5 cursor-pointer rounded border-[#3b4150] bg-[#0b0e11] accent-[#2962ff]"
          />
          <div>
            <div className={`text-xs font-semibold ${enabled ? 'text-white' : 'text-[#787b86]'}`}>
              {title}
            </div>
            <div className="text-[10px] text-[#787b86]">{subtitle}</div>
          </div>
        </label>

        <ColorPickerTriggerAndPopover
          colorKey={colorKey}
          label={title}
          color={color}
          isOpen={openColorKey === colorKey}
          hexDraft={hexDrafts[colorKey]}
          testIdPrefix={`${testIdPrefix}-fill`}
          onToggleOpen={() => onToggleColorOpen(colorKey)}
          onDraftChange={(val) => onDraftChange(colorKey, val)}
          onColorChange={onColorChange}
        />
      </div>

      {/* Opacity Slider (0% - 50%) */}
      <div className="mt-2.5 flex items-center gap-3">
        <span className="text-[11px] text-[#868993]">Opacity</span>
        <input
          type="range"
          data-testid={`${testIdPrefix}-opacity-slider`}
          aria-label={`${title} opacity`}
          min={0}
          max={50}
          step={1}
          disabled={!enabled}
          value={opacity}
          onChange={(e) => onOpacityChange(Math.max(0, Math.min(50, Math.round(Number(e.target.value)))))}
          className="h-1.5 flex-1 cursor-pointer accent-[#2962ff] disabled:cursor-not-allowed disabled:opacity-40"
        />
        <div className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="h-4 w-6 rounded border border-[#2a2e39]"
            style={{
              backgroundColor: enabled ? hexToRgba(color, opacity / 100) : 'transparent',
            }}
          />
          <span
            data-testid={`${testIdPrefix}-opacity-value`}
            className="w-8 text-right font-mono text-[11px] text-[#d1d4dc] tabular-nums"
          >
            {opacity}%
          </span>
        </div>
      </div>
    </div>
  );
}

export function IndicatorSettingsModal({
  target,
  indicators,
  onChange,
  onClose,
}: IndicatorSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>('style');
  const [openColorKey, setOpenColorKey] = useState<string | null>(null);
  const [hexDrafts, setHexDrafts] = useState<Record<string, string>>({});

  // Draft input states for live numeric editing without cursor jump
  const [periodDrafts, setPeriodDrafts] = useState<string[]>([]);
  const [bollPeriodDraft, setBollPeriodDraft] = useState(String(indicators.boll.period));
  const [bollStdDraft, setBollStdDraft] = useState(String(indicators.boll.stdDev));
  const [rsiPeriodDraft, setRsiPeriodDraft] = useState(String(indicators.rsi.period));
  const [macdFastDraft, setMacdFastDraft] = useState(String(indicators.macd.fast));
  const [macdSlowDraft, setMacdSlowDraft] = useState(String(indicators.macd.slow));
  const [macdSignalDraft, setMacdSignalDraft] = useState(String(indicators.macd.signal));
  const [volMaPeriodDraft, setVolMaPeriodDraft] = useState(
    String(resolveVolStyle(indicators.vol).maPeriod)
  );

  const isMaTarget = target === 'ema' || target === 'sma';
  const maConfig = isMaTarget ? indicators[target] : null;
  const maDefaultColors = target === 'ema' ? DEFAULT_EMA_COLORS : DEFAULT_SMA_COLORS;
  const maDefaultPeriods = target === 'ema' ? [20, 50, 200] : [20, 50];

  useEffect(() => {
    if (!target) return;
    if (isMaTarget && maConfig) {
      setPeriodDrafts(maConfig.periods.map(String));
    }
    setBollPeriodDraft(String(indicators.boll.period));
    setBollStdDraft(String(indicators.boll.stdDev));
    setRsiPeriodDraft(String(indicators.rsi.period));
    setMacdFastDraft(String(indicators.macd.fast));
    setMacdSlowDraft(String(indicators.macd.slow));
    setMacdSignalDraft(String(indicators.macd.signal));
    setVolMaPeriodDraft(String(resolveVolStyle(indicators.vol).maPeriod));
  }, [
    target,
    isMaTarget,
    maConfig?.periods,
    indicators.boll.period,
    indicators.boll.stdDev,
    indicators.rsi.period,
    indicators.macd.fast,
    indicators.macd.slow,
    indicators.macd.signal,
    indicators.vol.maPeriod,
  ]);

  useEffect(() => {
    setOpenColorKey(null);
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

  if (!target) return null;

  const meta = INDICATOR_META[target];
  const typography = resolveIndicatorLegendTypography(indicators.legendTypography);

  const toggleColorKey = (key: string) => {
    setOpenColorKey((prev) => (prev === key ? null : key));
  };
  const setDraft = (key: string, val: string) => {
    setHexDrafts((prev) => ({ ...prev, [key]: val }));
  };

  // --- EMA / SMA helpers ---
  const maLines =
    isMaTarget && maConfig ? resolveMovingAverageLines(maConfig, maDefaultColors) : [];

  const commitMaLines = (
    nextLines: Array<{
      period: number;
      color: string;
      lineWidth: number;
      lineStyle: LineStyleType;
      enabled: boolean;
    }>
  ) => {
    if (!isMaTarget || !maConfig) return;
    const nextConfig = buildUpdatedMaConfig(maConfig, nextLines, maDefaultColors);
    onChange({
      ...indicators,
      [target]: nextConfig,
    });
  };

  const updateMaLine = (
    idx: number,
    patch: Partial<{
      period: number;
      color: string;
      lineWidth: number;
      lineStyle: LineStyleType;
      enabled: boolean;
    }>
  ) => {
    commitMaLines(maLines.map((line, i) => (i === idx ? { ...line, ...patch } : line)));
  };

  const handleMaPeriodChange = (idx: number, raw: string) => {
    const nextDrafts = [...periodDrafts];
    nextDrafts[idx] = raw;
    setPeriodDrafts(nextDrafts);
    const parsed = Math.trunc(Number(raw));
    if (
      raw.trim() !== '' &&
      Number.isFinite(parsed) &&
      parsed >= 2 &&
      parsed <= 500 &&
      !maLines.some((l, i) => i !== idx && l.period === parsed)
    ) {
      updateMaLine(idx, { period: parsed });
    }
  };

  const handleMaPeriodBlur = (idx: number) => {
    const raw = periodDrafts[idx] ?? '';
    const parsed = Math.trunc(Number(raw));
    if (
      Number.isFinite(parsed) &&
      parsed >= 2 &&
      parsed <= 500 &&
      !maLines.some((l, i) => i !== idx && l.period === parsed)
    ) {
      updateMaLine(idx, { period: parsed });
      return;
    }
    setPeriodDrafts(maLines.map((l) => String(l.period)));
  };

  const handleAddMaPeriod = () => {
    if (maLines.length >= 6) return;
    const used = new Set(maLines.map((l) => l.period));
    const nextPeriod =
      SUGGESTED_PERIODS.find((p) => !used.has(p)) ??
      Math.min(500, Math.max(2, (maLines[maLines.length - 1]?.period ?? 20) + 10));
    if (used.has(nextPeriod)) return;
    const nextIdx = maLines.length;
    commitMaLines([
      ...maLines,
      {
        period: nextPeriod,
        color: maDefaultColors[nextIdx % maDefaultColors.length],
        lineWidth: DEFAULT_MA_LINE_WIDTH,
        lineStyle: DEFAULT_MA_LINE_STYLE,
        enabled: true,
      },
    ]);
  };

  const handleRemoveMaPeriod = (idx: number) => {
    if (maLines.length <= 1) return;
    if (openColorKey === `ma-${idx}`) setOpenColorKey(null);
    commitMaLines(maLines.filter((_, i) => i !== idx));
  };

  const handleApplyMaPreset = (presetPeriods: number[]) => {
    const prevByPeriod = new Map(maLines.map((l) => [l.period, l]));
    commitMaLines(
      presetPeriods.map((period, idx) => {
        const existing = prevByPeriod.get(period);
        return (
          existing ?? {
            period,
            color: maDefaultColors[idx % maDefaultColors.length],
            lineWidth: DEFAULT_MA_LINE_WIDTH,
            lineStyle: DEFAULT_MA_LINE_STYLE,
            enabled: true,
          }
        );
      })
    );
  };

  // --- BOLL helpers ---
  const bollStyle = resolveBollStyle(indicators.boll);
  const commitBollConfig = (patch: Partial<BollIndicatorConfig>) => {
    const merged = { ...indicators.boll, ...patch };
    const nextUpper = merged.upper ? merged.upper : bollStyle.upper;
    const nextBasis = merged.basis ? merged.basis : bollStyle.basis;
    const nextLower = merged.lower ? merged.lower : bollStyle.lower;
    const nextShowFill = merged.showFill !== undefined ? merged.showFill : bollStyle.showFill;
    const nextFillColor = merged.fillColor ?? bollStyle.fillColor;
    const nextFillOpacity =
      merged.fillOpacity !== undefined ? merged.fillOpacity : bollStyle.fillOpacity;

    const clean: BollIndicatorConfig = {
      enabled: merged.enabled,
      period: merged.period,
      stdDev: merged.stdDev,
      ...(!isSameLineStyle(nextUpper, DEFAULT_BOLL_STYLE.upper) ? { upper: nextUpper } : {}),
      ...(!isSameLineStyle(nextBasis, DEFAULT_BOLL_STYLE.basis) ? { basis: nextBasis } : {}),
      ...(!isSameLineStyle(nextLower, DEFAULT_BOLL_STYLE.lower) ? { lower: nextLower } : {}),
      ...(nextShowFill !== DEFAULT_BOLL_STYLE.showFill ? { showFill: nextShowFill } : {}),
      ...(nextFillColor.toLowerCase() !== DEFAULT_BOLL_STYLE.fillColor
        ? { fillColor: nextFillColor.toLowerCase() }
        : {}),
      ...(nextFillOpacity !== DEFAULT_BOLL_STYLE.fillOpacity
        ? { fillOpacity: nextFillOpacity }
        : {}),
    };
    onChange({ ...indicators, boll: clean });
  };

  // --- VWAP helpers ---
  const vwapStyle = resolveVwapStyle(indicators.vwap);
  const commitVwapLine = (patch: Partial<IndicatorLineStyle>) => {
    const nextLine: IndicatorLineStyle = { ...vwapStyle.line, ...patch };
    const clean: VwapIndicatorConfig = {
      enabled: indicators.vwap.enabled,
      ...(!isSameLineStyle(nextLine, DEFAULT_VWAP_STYLE.line) ? { line: nextLine } : {}),
    };
    onChange({ ...indicators, vwap: clean });
  };

  // --- VOL helpers ---
  const volStyle = resolveVolStyle(indicators.vol);
  const commitVolConfig = (patch: Partial<VolIndicatorConfig>) => {
    const merged = { ...indicators.vol, ...patch };
    const nextUp = (merged.upColor ?? volStyle.upColor).toLowerCase();
    const nextDown = (merged.downColor ?? volStyle.downColor).toLowerCase();
    const nextShowMa = merged.showMa !== undefined ? merged.showMa : volStyle.showMa;
    const nextMaPeriod = merged.maPeriod !== undefined ? merged.maPeriod : volStyle.maPeriod;
    const nextMaLine = merged.maLine ?? volStyle.maLine;

    const clean: VolIndicatorConfig = {
      enabled: merged.enabled,
      ...(nextUp !== DEFAULT_VOL_STYLE.upColor ? { upColor: nextUp } : {}),
      ...(nextDown !== DEFAULT_VOL_STYLE.downColor ? { downColor: nextDown } : {}),
      ...(nextShowMa !== DEFAULT_VOL_STYLE.showMa ? { showMa: nextShowMa } : {}),
      ...(nextMaPeriod !== DEFAULT_VOL_STYLE.maPeriod ? { maPeriod: nextMaPeriod } : {}),
      ...(!isSameLineStyle(nextMaLine, DEFAULT_VOL_STYLE.maLine) ? { maLine: nextMaLine } : {}),
    };
    onChange({ ...indicators, vol: clean });
  };

  // --- RSI helpers ---
  const rsiStyle = resolveRsiStyle(indicators.rsi);
  const commitRsiConfig = (patch: Partial<RsiIndicatorConfig>) => {
    const merged = { ...indicators.rsi, ...patch };
    const nextLine = merged.line ?? rsiStyle.line;
    const nextShowBands = merged.showBands !== undefined ? merged.showBands : rsiStyle.showBands;
    const nextBandColor = (merged.bandColor ?? rsiStyle.bandColor).toLowerCase();
    const nextBandOpacity =
      merged.bandOpacity !== undefined ? merged.bandOpacity : rsiStyle.bandOpacity;

    const clean: RsiIndicatorConfig = {
      enabled: merged.enabled,
      period: merged.period,
      ...(!isSameLineStyle(nextLine, DEFAULT_RSI_STYLE.line) ? { line: nextLine } : {}),
      ...(nextShowBands !== DEFAULT_RSI_STYLE.showBands ? { showBands: nextShowBands } : {}),
      ...(nextBandColor !== DEFAULT_RSI_STYLE.bandColor ? { bandColor: nextBandColor } : {}),
      ...(nextBandOpacity !== DEFAULT_RSI_STYLE.bandOpacity
        ? { bandOpacity: nextBandOpacity }
        : {}),
    };
    onChange({ ...indicators, rsi: clean });
  };

  // --- MACD helpers ---
  const macdStyle = resolveMacdStyle(indicators.macd);
  const commitMacdConfig = (patch: Partial<MacdIndicatorConfig>) => {
    const merged = { ...indicators.macd, ...patch };
    const nextMacdLine = merged.macdLine ?? macdStyle.macdLine;
    const nextSignalLine = merged.signalLine ?? macdStyle.signalLine;
    const nextHistUp = (merged.histUpColor ?? macdStyle.histUpColor).toLowerCase();
    const nextHistDown = (merged.histDownColor ?? macdStyle.histDownColor).toLowerCase();

    const clean: MacdIndicatorConfig = {
      enabled: merged.enabled,
      fast: merged.fast,
      slow: merged.slow,
      signal: merged.signal,
      ...(!isSameLineStyle(nextMacdLine, DEFAULT_MACD_STYLE.macdLine)
        ? { macdLine: nextMacdLine }
        : {}),
      ...(!isSameLineStyle(nextSignalLine, DEFAULT_MACD_STYLE.signalLine)
        ? { signalLine: nextSignalLine }
        : {}),
      ...(nextHistUp !== DEFAULT_MACD_STYLE.histUpColor ? { histUpColor: nextHistUp } : {}),
      ...(nextHistDown !== DEFAULT_MACD_STYLE.histDownColor ? { histDownColor: nextHistDown } : {}),
    };
    onChange({ ...indicators, macd: clean });
  };

  // --- Typography ---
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

  // --- Reset to Default for Active Indicator ---
  const handleResetToDefault = () => {
    const nextIndicators: IndicatorSettings = { ...indicators };
    switch (target) {
      case 'ema':
      case 'sma':
        nextIndicators[target] = {
          enabled: indicators[target].enabled,
          periods: [...maDefaultPeriods],
        };
        break;
      case 'boll':
        nextIndicators.boll = {
          enabled: indicators.boll.enabled,
          period: 20,
          stdDev: 2,
        };
        break;
      case 'vwap':
        nextIndicators.vwap = {
          enabled: indicators.vwap.enabled,
        };
        break;
      case 'vol':
        nextIndicators.vol = {
          enabled: indicators.vol.enabled,
        };
        break;
      case 'rsi':
        nextIndicators.rsi = {
          enabled: indicators.rsi.enabled,
          period: 14,
        };
        break;
      case 'macd':
        nextIndicators.macd = {
          enabled: indicators.macd.enabled,
          fast: 12,
          slow: 26,
          signal: 9,
        };
        break;
    }
    delete nextIndicators.legendTypography;
    setOpenColorKey(null);
    setHexDrafts({});
    onChange(nextIndicators);
  };

  // --- Render Inputs Tab Content ---
  const renderInputsTab = () => {
    if (isMaTarget) {
      return (
        <div className="space-y-4">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
                Periods &amp; Visibility
              </span>
              <button
                type="button"
                data-testid="add-ma-period-btn"
                disabled={maLines.length >= 6}
                onClick={handleAddMaPeriod}
                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  maLines.length < 6
                    ? 'border-[#2a2e39] bg-[#1e222d] text-[#d1d4dc] hover:border-[#2962ff] hover:text-white'
                    : 'cursor-not-allowed border-[#1e222d] text-[#434651]'
                }`}
              >
                <Plus className="h-3 w-3" />
                Add Line
              </button>
            </div>

            <div className="space-y-2">
              {maLines.map((line, idx) => (
                <div
                  key={`${idx}-${line.period}`}
                  data-testid={`ma-input-row-${idx}`}
                  className="flex items-center justify-between gap-3 rounded border border-[#2a2e39] bg-[#181c27] px-3 py-2"
                >
                  <label className="flex cursor-pointer items-center gap-2.5">
                    <input
                      type="checkbox"
                      data-testid={`ma-enable-checkbox-${idx}`}
                      aria-label={`Enable ${meta.shortLabel} ${line.period}`}
                      checked={line.enabled}
                      onChange={(e) => updateMaLine(idx, { enabled: e.target.checked })}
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
                      {meta.shortLabel} Length {idx + 1}
                    </span>
                  </label>

                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      data-testid={`ma-period-input-${idx}`}
                      aria-label={`${meta.shortLabel} period ${idx + 1}`}
                      min={2}
                      max={500}
                      value={periodDrafts[idx] ?? String(line.period)}
                      onChange={(e) => handleMaPeriodChange(idx, e.target.value)}
                      onBlur={() => handleMaPeriodBlur(idx)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleMaPeriodBlur(idx);
                      }}
                      className="h-7 w-20 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs text-white tabular-nums focus:border-[#2962ff] focus:outline-none"
                    />
                    <button
                      type="button"
                      data-testid={`ma-remove-period-${idx}`}
                      disabled={maLines.length <= 1}
                      onClick={() => handleRemoveMaPeriod(idx)}
                      title="Remove period line"
                      aria-label={`Remove ${meta.shortLabel} ${line.period}`}
                      className={`rounded p-1 transition-colors ${
                        maLines.length > 1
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

          <div>
            <div className="mb-1.5 text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
              Quick Presets
            </div>
            <div className="flex flex-wrap gap-1.5">
              {MA_PERIOD_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => handleApplyMaPreset(preset.periods)}
                  className="rounded border border-[#2a2e39] bg-[#181c27] px-2.5 py-1 font-mono text-[11px] text-[#d1d4dc] transition-colors hover:border-[#2962ff] hover:text-white"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      );
    }

    if (target === 'boll') {
      return (
        <div className="space-y-4">
          <div className="space-y-2.5">
            <div className="text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
              Parameters
            </div>
            <div className="flex items-center justify-between gap-3 rounded border border-[#2a2e39] bg-[#181c27] px-3 py-2.5">
              <div>
                <div className="text-xs font-medium text-[#d1d4dc]">Length (Basis Period)</div>
                <div className="text-[10px] text-[#787b86]">Simple Moving Average window (2–200)</div>
              </div>
              <input
                type="number"
                data-testid="boll-period-input"
                aria-label="Bollinger Bands length"
                min={2}
                max={200}
                value={bollPeriodDraft}
                onChange={(e) => {
                  setBollPeriodDraft(e.target.value);
                  const n = Math.trunc(Number(e.target.value));
                  if (e.target.value.trim() !== '' && Number.isFinite(n) && n >= 2 && n <= 200) {
                    commitBollConfig({ period: n });
                  }
                }}
                onBlur={() => {
                  const n = Math.trunc(Number(bollPeriodDraft));
                  if (Number.isFinite(n) && n >= 2 && n <= 200) {
                    commitBollConfig({ period: n });
                  } else {
                    setBollPeriodDraft(String(indicators.boll.period));
                  }
                }}
                className="h-7 w-20 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs text-white tabular-nums focus:border-[#2962ff] focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded border border-[#2a2e39] bg-[#181c27] px-3 py-2.5">
              <div>
                <div className="text-xs font-medium text-[#d1d4dc]">StdDev Multiplier</div>
                <div className="text-[10px] text-[#787b86]">Band deviation width (0.5–5.0)</div>
              </div>
              <input
                type="number"
                data-testid="boll-stddev-input"
                aria-label="Bollinger Bands standard deviation"
                min={0.5}
                max={5}
                step={0.1}
                value={bollStdDraft}
                onChange={(e) => {
                  setBollStdDraft(e.target.value);
                  const n = Number(e.target.value);
                  if (e.target.value.trim() !== '' && Number.isFinite(n) && n >= 0.5 && n <= 5) {
                    commitBollConfig({ stdDev: Math.round(n * 10) / 10 });
                  }
                }}
                onBlur={() => {
                  const n = Number(bollStdDraft);
                  if (Number.isFinite(n) && n >= 0.5 && n <= 5) {
                    const rounded = Math.round(n * 10) / 10;
                    setBollStdDraft(String(rounded));
                    commitBollConfig({ stdDev: rounded });
                  } else {
                    setBollStdDraft(String(indicators.boll.stdDev));
                  }
                }}
                className="h-7 w-20 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs text-white tabular-nums focus:border-[#2962ff] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
              Quick Presets
            </div>
            <div className="flex flex-wrap gap-1.5">
              {BOLL_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setBollPeriodDraft(String(preset.period));
                    setBollStdDraft(String(preset.stdDev));
                    commitBollConfig({ period: preset.period, stdDev: preset.stdDev });
                  }}
                  className="rounded border border-[#2a2e39] bg-[#181c27] px-2.5 py-1 font-mono text-[11px] text-[#d1d4dc] transition-colors hover:border-[#2962ff] hover:text-white"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      );
    }

    if (target === 'rsi') {
      return (
        <div className="space-y-4">
          <div className="space-y-2.5">
            <div className="text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
              Parameters
            </div>
            <div className="flex items-center justify-between gap-3 rounded border border-[#2a2e39] bg-[#181c27] px-3 py-2.5">
              <div>
                <div className="text-xs font-medium text-[#d1d4dc]">RSI Length</div>
                <div className="text-[10px] text-[#787b86]">Wilder&apos;s RMA period (2–100)</div>
              </div>
              <input
                type="number"
                data-testid="rsi-modal-period-input"
                aria-label="RSI length"
                min={2}
                max={100}
                value={rsiPeriodDraft}
                onChange={(e) => {
                  setRsiPeriodDraft(e.target.value);
                  const n = Math.trunc(Number(e.target.value));
                  if (e.target.value.trim() !== '' && Number.isFinite(n) && n >= 2 && n <= 100) {
                    commitRsiConfig({ period: n });
                  }
                }}
                onBlur={() => {
                  const n = Math.trunc(Number(rsiPeriodDraft));
                  if (Number.isFinite(n) && n >= 2 && n <= 100) {
                    commitRsiConfig({ period: n });
                  } else {
                    setRsiPeriodDraft(String(indicators.rsi.period));
                  }
                }}
                className="h-7 w-20 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs text-white tabular-nums focus:border-[#2962ff] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
              Quick Presets
            </div>
            <div className="flex flex-wrap gap-1.5">
              {RSI_PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    setRsiPeriodDraft(String(p));
                    commitRsiConfig({ period: p });
                  }}
                  className="rounded border border-[#2a2e39] bg-[#181c27] px-2.5 py-1 font-mono text-[11px] text-[#d1d4dc] transition-colors hover:border-[#2962ff] hover:text-white"
                >
                  RSI {p}
                </button>
              ))}
            </div>
          </div>
        </div>
      );
    }

    if (target === 'macd') {
      return (
        <div className="space-y-4">
          <div className="space-y-2.5">
            <div className="text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
              Parameters
            </div>
            <div className="flex items-center justify-between gap-3 rounded border border-[#2a2e39] bg-[#181c27] px-3 py-2.5">
              <div>
                <div className="text-xs font-medium text-[#d1d4dc]">Fast Length</div>
                <div className="text-[10px] text-[#787b86]">Fast EMA period (2–100)</div>
              </div>
              <input
                type="number"
                data-testid="macd-fast-input"
                aria-label="MACD fast length"
                min={2}
                max={100}
                value={macdFastDraft}
                onChange={(e) => {
                  setMacdFastDraft(e.target.value);
                  const n = Math.trunc(Number(e.target.value));
                  if (e.target.value.trim() !== '' && Number.isFinite(n) && n >= 2 && n <= 100) {
                    commitMacdConfig({ fast: n });
                  }
                }}
                onBlur={() => {
                  const n = Math.trunc(Number(macdFastDraft));
                  if (Number.isFinite(n) && n >= 2 && n <= 100) {
                    commitMacdConfig({ fast: n });
                  } else {
                    setMacdFastDraft(String(indicators.macd.fast));
                  }
                }}
                className="h-7 w-20 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs text-white tabular-nums focus:border-[#2962ff] focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded border border-[#2a2e39] bg-[#181c27] px-3 py-2.5">
              <div>
                <div className="text-xs font-medium text-[#d1d4dc]">Slow Length</div>
                <div className="text-[10px] text-[#787b86]">Slow EMA period (3–200)</div>
              </div>
              <input
                type="number"
                data-testid="macd-slow-input"
                aria-label="MACD slow length"
                min={3}
                max={200}
                value={macdSlowDraft}
                onChange={(e) => {
                  setMacdSlowDraft(e.target.value);
                  const n = Math.trunc(Number(e.target.value));
                  if (e.target.value.trim() !== '' && Number.isFinite(n) && n >= 3 && n <= 200) {
                    commitMacdConfig({ slow: n });
                  }
                }}
                onBlur={() => {
                  const n = Math.trunc(Number(macdSlowDraft));
                  if (Number.isFinite(n) && n >= 3 && n <= 200) {
                    commitMacdConfig({ slow: n });
                  } else {
                    setMacdSlowDraft(String(indicators.macd.slow));
                  }
                }}
                className="h-7 w-20 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs text-white tabular-nums focus:border-[#2962ff] focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded border border-[#2a2e39] bg-[#181c27] px-3 py-2.5">
              <div>
                <div className="text-xs font-medium text-[#d1d4dc]">Signal Smoothing</div>
                <div className="text-[10px] text-[#787b86]">Signal line EMA period (2–100)</div>
              </div>
              <input
                type="number"
                data-testid="macd-signal-input"
                aria-label="MACD signal length"
                min={2}
                max={100}
                value={macdSignalDraft}
                onChange={(e) => {
                  setMacdSignalDraft(e.target.value);
                  const n = Math.trunc(Number(e.target.value));
                  if (e.target.value.trim() !== '' && Number.isFinite(n) && n >= 2 && n <= 100) {
                    commitMacdConfig({ signal: n });
                  }
                }}
                onBlur={() => {
                  const n = Math.trunc(Number(macdSignalDraft));
                  if (Number.isFinite(n) && n >= 2 && n <= 100) {
                    commitMacdConfig({ signal: n });
                  } else {
                    setMacdSignalDraft(String(indicators.macd.signal));
                  }
                }}
                className="h-7 w-20 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs text-white tabular-nums focus:border-[#2962ff] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
              Quick Presets
            </div>
            <div className="flex flex-wrap gap-1.5">
              {MACD_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setMacdFastDraft(String(preset.fast));
                    setMacdSlowDraft(String(preset.slow));
                    setMacdSignalDraft(String(preset.signal));
                    commitMacdConfig({
                      fast: preset.fast,
                      slow: preset.slow,
                      signal: preset.signal,
                    });
                  }}
                  className="rounded border border-[#2a2e39] bg-[#181c27] px-2.5 py-1 font-mono text-[11px] text-[#d1d4dc] transition-colors hover:border-[#2962ff] hover:text-white"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      );
    }

    if (target === 'vol') {
      return (
        <div className="space-y-3">
          <div className="text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
            Volume Moving Average
          </div>
          <div className="rounded border border-[#2a2e39] bg-[#181c27] px-3 py-2.5">
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-[#d1d4dc]">Show Volume MA Line</div>
                <div className="text-[10px] text-[#787b86]">
                  Overlay a moving average line across volume bars
                </div>
              </div>
              <input
                type="checkbox"
                data-testid="vol-show-ma-checkbox"
                aria-label="Show Volume MA line"
                checked={volStyle.showMa}
                onChange={(e) => commitVolConfig({ showMa: e.target.checked })}
                className="h-3.5 w-3.5 cursor-pointer rounded border-[#3b4150] bg-[#0b0e11] accent-[#2962ff]"
              />
            </label>
          </div>

          <div className="flex items-center justify-between gap-3 rounded border border-[#2a2e39] bg-[#181c27] px-3 py-2.5">
            <div>
              <div
                className={`text-xs font-medium ${volStyle.showMa ? 'text-[#d1d4dc]' : 'text-[#5d606b]'}`}
              >
                MA Length
              </div>
              <div className="text-[10px] text-[#787b86]">Volume SMA window (2–200)</div>
            </div>
            <input
              type="number"
              data-testid="vol-ma-period-input"
              aria-label="Volume MA length"
              disabled={!volStyle.showMa}
              min={2}
              max={200}
              value={volMaPeriodDraft}
              onChange={(e) => {
                setVolMaPeriodDraft(e.target.value);
                const n = Math.trunc(Number(e.target.value));
                if (e.target.value.trim() !== '' && Number.isFinite(n) && n >= 2 && n <= 200) {
                  commitVolConfig({ maPeriod: n });
                }
              }}
              onBlur={() => {
                const n = Math.trunc(Number(volMaPeriodDraft));
                if (Number.isFinite(n) && n >= 2 && n <= 200) {
                  commitVolConfig({ maPeriod: n });
                } else {
                  setVolMaPeriodDraft(String(volStyle.maPeriod));
                }
              }}
              className="h-7 w-20 rounded border border-[#2a2e39] bg-[#0b0e11] px-2 font-mono text-xs text-white tabular-nums focus:border-[#2962ff] focus:outline-none disabled:cursor-not-allowed disabled:opacity-45"
            />
          </div>
        </div>
      );
    }

    // VWAP
    return (
      <div className="space-y-3">
        <div className="text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
          Session Anchor
        </div>
        <div className="rounded border border-[#2a2e39] bg-[#181c27] p-3 text-xs leading-relaxed text-[#9598a1]">
          <div className="mb-1 font-semibold text-white">Automatic Session Reset</div>
          VWAP computes cumulative typical price weighted by bar volume. On intraday timeframes
          (<span className="font-mono text-[#d1d4dc]">1m – 4h</span>), it automatically resets at
          each UTC daily boundary. On higher timeframes (
          <span className="font-mono text-[#d1d4dc]">1D / 1W / 1M</span>), it anchors cumulatively
          from the loaded chart range.
        </div>
      </div>
    );
  };

  // --- Render Style Tab Content ---
  const renderStyleControls = () => {
    if (isMaTarget) {
      return (
        <div>
          <div className="mb-2 text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
            Line Appearance
          </div>
          <div className="space-y-2.5">
            {maLines.map((line, idx) => (
              <LineStyleCard
                key={`${idx}-${line.period}`}
                label={`${meta.shortLabel} ${line.period}`}
                colorKey={`ma-${idx}`}
                line={{
                  color: line.color,
                  lineWidth: line.lineWidth,
                  lineStyle: line.lineStyle,
                }}
                enabled={line.enabled}
                onToggleEnabled={(checked) => updateMaLine(idx, { enabled: checked })}
                openColorKey={openColorKey}
                hexDrafts={hexDrafts}
                testIdPrefix={`ma-${idx}`}
                onToggleColorOpen={toggleColorKey}
                onDraftChange={setDraft}
                onChange={(patch) => updateMaLine(idx, patch)}
              />
            ))}
          </div>
        </div>
      );
    }

    if (target === 'boll') {
      return (
        <div className="space-y-3">
          <div>
            <div className="mb-2 text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
              Band Lines
            </div>
            <div className="space-y-2.5">
              <LineStyleCard
                label="Upper Band"
                colorKey="boll-upper"
                line={bollStyle.upper}
                openColorKey={openColorKey}
                hexDrafts={hexDrafts}
                testIdPrefix="boll-upper"
                onToggleColorOpen={toggleColorKey}
                onDraftChange={setDraft}
                onChange={(patch) =>
                  commitBollConfig({ upper: { ...bollStyle.upper, ...patch } })
                }
              />
              <LineStyleCard
                label="Middle / Basis Line"
                colorKey="boll-basis"
                line={bollStyle.basis}
                openColorKey={openColorKey}
                hexDrafts={hexDrafts}
                testIdPrefix="boll-basis"
                onToggleColorOpen={toggleColorKey}
                onDraftChange={setDraft}
                onChange={(patch) =>
                  commitBollConfig({ basis: { ...bollStyle.basis, ...patch } })
                }
              />
              <LineStyleCard
                label="Lower Band"
                colorKey="boll-lower"
                line={bollStyle.lower}
                openColorKey={openColorKey}
                hexDrafts={hexDrafts}
                testIdPrefix="boll-lower"
                onToggleColorOpen={toggleColorKey}
                onDraftChange={setDraft}
                onChange={(patch) =>
                  commitBollConfig({ lower: { ...bollStyle.lower, ...patch } })
                }
              />
            </div>
          </div>

          <div>
            <div className="mb-2 text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
              Band Shading
            </div>
            <ShadingControlCard
              title="Background Fill"
              subtitle="Translucent cloud between Upper & Lower bands"
              colorKey="boll-fill"
              enabled={bollStyle.showFill}
              color={bollStyle.fillColor}
              opacity={bollStyle.fillOpacity}
              openColorKey={openColorKey}
              hexDrafts={hexDrafts}
              testIdPrefix="boll"
              onToggleEnabled={(checked) => commitBollConfig({ showFill: checked })}
              onToggleColorOpen={toggleColorKey}
              onDraftChange={setDraft}
              onColorChange={(hex) => commitBollConfig({ fillColor: hex })}
              onOpacityChange={(pct) => commitBollConfig({ fillOpacity: pct })}
            />
          </div>
        </div>
      );
    }

    if (target === 'vwap') {
      return (
        <div>
          <div className="mb-2 text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
            Line Appearance
          </div>
          <LineStyleCard
            label="VWAP Line"
            colorKey="vwap-line"
            line={vwapStyle.line}
            openColorKey={openColorKey}
            hexDrafts={hexDrafts}
            testIdPrefix="vwap-line"
            onToggleColorOpen={toggleColorKey}
            onDraftChange={setDraft}
            onChange={commitVwapLine}
          />
        </div>
      );
    }

    if (target === 'vol') {
      return (
        <div className="space-y-3">
          <div>
            <div className="mb-2 text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
              Histogram Bars
            </div>
            <div className="space-y-2.5">
              <BarColorCard
                label="Up Volume Bars"
                colorKey="vol-up"
                color={volStyle.upColor}
                openColorKey={openColorKey}
                hexDrafts={hexDrafts}
                testIdPrefix="vol-up"
                onToggleColorOpen={toggleColorKey}
                onDraftChange={setDraft}
                onChange={(hex) => commitVolConfig({ upColor: hex })}
              />
              <BarColorCard
                label="Down Volume Bars"
                colorKey="vol-down"
                color={volStyle.downColor}
                openColorKey={openColorKey}
                hexDrafts={hexDrafts}
                testIdPrefix="vol-down"
                onToggleColorOpen={toggleColorKey}
                onDraftChange={setDraft}
                onChange={(hex) => commitVolConfig({ downColor: hex })}
              />
            </div>
          </div>

          <div>
            <div className="mb-2 text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
              Volume MA Line
            </div>
            <LineStyleCard
              label={`Volume MA (${volStyle.maPeriod})`}
              colorKey="vol-ma"
              line={volStyle.maLine}
              enabled={volStyle.showMa}
              onToggleEnabled={(checked) => commitVolConfig({ showMa: checked })}
              openColorKey={openColorKey}
              hexDrafts={hexDrafts}
              testIdPrefix="vol-ma"
              onToggleColorOpen={toggleColorKey}
              onDraftChange={setDraft}
              onChange={(patch) => commitVolConfig({ maLine: { ...volStyle.maLine, ...patch } })}
            />
          </div>
        </div>
      );
    }

    if (target === 'rsi') {
      return (
        <div className="space-y-3">
          <div>
            <div className="mb-2 text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
              Line Appearance
            </div>
            <LineStyleCard
              label={`RSI (${indicators.rsi.period})`}
              colorKey="rsi-line"
              line={rsiStyle.line}
              openColorKey={openColorKey}
              hexDrafts={hexDrafts}
              testIdPrefix="rsi-line"
              onToggleColorOpen={toggleColorKey}
              onDraftChange={setDraft}
              onChange={(patch) => commitRsiConfig({ line: { ...rsiStyle.line, ...patch } })}
            />
          </div>

          <div>
            <div className="mb-2 text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
              Overbought / Oversold Channel
            </div>
            <ShadingControlCard
              title="70 / 30 Reference Bands"
              subtitle="Dashed 70/30 thresholds & translucent channel"
              colorKey="rsi-band"
              enabled={rsiStyle.showBands}
              color={rsiStyle.bandColor}
              opacity={rsiStyle.bandOpacity}
              openColorKey={openColorKey}
              hexDrafts={hexDrafts}
              testIdPrefix="rsi"
              onToggleEnabled={(checked) => commitRsiConfig({ showBands: checked })}
              onToggleColorOpen={toggleColorKey}
              onDraftChange={setDraft}
              onColorChange={(hex) => commitRsiConfig({ bandColor: hex })}
              onOpacityChange={(pct) => commitRsiConfig({ bandOpacity: pct })}
            />
          </div>
        </div>
      );
    }

    // MACD
    return (
      <div className="space-y-3">
        <div>
          <div className="mb-2 text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
            Signal &amp; MACD Lines
          </div>
          <div className="space-y-2.5">
            <LineStyleCard
              label="MACD Line (DIF)"
              colorKey="macd-line"
              line={macdStyle.macdLine}
              openColorKey={openColorKey}
              hexDrafts={hexDrafts}
              testIdPrefix="macd-line"
              onToggleColorOpen={toggleColorKey}
              onDraftChange={setDraft}
              onChange={(patch) =>
                commitMacdConfig({ macdLine: { ...macdStyle.macdLine, ...patch } })
              }
            />
            <LineStyleCard
              label="Signal Line (DEA)"
              colorKey="macd-signal"
              line={macdStyle.signalLine}
              openColorKey={openColorKey}
              hexDrafts={hexDrafts}
              testIdPrefix="macd-signal"
              onToggleColorOpen={toggleColorKey}
              onDraftChange={setDraft}
              onChange={(patch) =>
                commitMacdConfig({ signalLine: { ...macdStyle.signalLine, ...patch } })
              }
            />
          </div>
        </div>

        <div>
          <div className="mb-2 text-[11px] font-semibold tracking-wider text-[#787b86] uppercase">
            Histogram Bars
          </div>
          <div className="space-y-2.5">
            <BarColorCard
              label="Histogram Up Bars"
              colorKey="macd-hist-up"
              color={macdStyle.histUpColor}
              openColorKey={openColorKey}
              hexDrafts={hexDrafts}
              testIdPrefix="macd-hist-up"
              onToggleColorOpen={toggleColorKey}
              onDraftChange={setDraft}
              onChange={(hex) => commitMacdConfig({ histUpColor: hex })}
            />
            <BarColorCard
              label="Histogram Down Bars"
              colorKey="macd-hist-down"
              color={macdStyle.histDownColor}
              openColorKey={openColorKey}
              hexDrafts={hexDrafts}
              testIdPrefix="macd-hist-down"
              onToggleColorOpen={toggleColorKey}
              onDraftChange={setDraft}
              onChange={(hex) => commitMacdConfig({ histDownColor: hex })}
            />
          </div>
        </div>
      </div>
    );
  };

  // --- Indicator-Specific Live Typography Preview ---
  const renderLegendPreview = () => {
    if (isMaTarget) {
      return (
        <>
          <span>{meta.shortLabel}</span>
          {maLines.slice(0, 3).map((l) => (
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
        </>
      );
    }
    if (target === 'boll') {
      return (
        <>
          <span
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: bollStyle.upper.color }}
          />
          <span>BOLL</span>
          <span className="text-[#787b86]">
            ({indicators.boll.period}, {indicators.boll.stdDev})
          </span>
        </>
      );
    }
    if (target === 'vwap') {
      return (
        <>
          <span
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: vwapStyle.line.color }}
          />
          <span>VWAP</span>
        </>
      );
    }
    if (target === 'vol') {
      return (
        <>
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: volStyle.upColor }} />
          <span>Vol</span>
          {volStyle.showMa && <span className="text-[#787b86]">(MA {volStyle.maPeriod})</span>}
        </>
      );
    }
    if (target === 'rsi') {
      return (
        <>
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: rsiStyle.line.color }} />
          <span>RSI</span>
          <span className="text-[#787b86]">({indicators.rsi.period})</span>
        </>
      );
    }
    return (
      <>
        <span
          className="h-2 w-2 rounded-full"
          style={{ backgroundColor: macdStyle.macdLine.color }}
        />
        <span>MACD</span>
        <span className="text-[#787b86]">
          ({indicators.macd.fast}, {indicators.macd.slow}, {indicators.macd.signal})
        </span>
      </>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={meta.title}
      data-testid="indicator-settings-modal"
      data-indicator-target={target}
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
            <h2 className="text-sm font-semibold text-white">{meta.title}</h2>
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
            renderInputsTab()
          ) : (
            <div className="space-y-4">
              {renderStyleControls()}

              {/* Shared Legend & Label Typography */}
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
                      {renderLegendPreview()}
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
