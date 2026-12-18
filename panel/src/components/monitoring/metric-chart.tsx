"use client";

import { useId, useMemo, useRef, useState } from "react";

export interface MetricChartPoint {
  timestamp: string | number;
  value: number;
}

export interface MetricChartSeries {
  id?: string;
  label: string;
  color: string;
  data: MetricChartPoint[];
  fillOpacity?: number;
}

export interface MetricChartProps {
  title?: string;
  subtitle?: string;
  series: MetricChartSeries[];
  height?: number;
  unit?: string;
  min?: number;
  max?: number;
  formatValue?: (value: number) => string;
  formatTimestamp?: (ts: string | number) => string;
  emptyMessage?: string;
  className?: string;
}

const SVG_WIDTH = 600;
const SVG_HEIGHT = 180;

function defaultFormatValue(value: number, unit?: string): string {
  if (!Number.isFinite(value)) return "—";
  const rounded = Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(1);
  return unit ? `${rounded}${unit}` : rounded;
}

function defaultFormatTimestamp(ts: string | number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function formatAxisTimestamp(ts: string | number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/**
 * Builds a smooth cubic-bezier SVG path through points while clamping
 * control-point Y values inside [0, SVG_HEIGHT] to avoid overshoot artifacts.
 */
function buildSmoothPath(pts: { x: number; y: number }[]): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  if (pts.length === 2) {
    return `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)} L ${pts[1].x.toFixed(2)} ${pts[1].y.toFixed(2)}`;
  }

  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  const tension = 0.2;

  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) * tension;
    const rawCp1y = p1.y + (p2.y - p0.y) * tension;
    const cp2x = p2.x - (p3.x - p1.x) * tension;
    const rawCp2y = p2.y - (p3.y - p1.y) * tension;

    const minSegY = Math.min(p1.y, p2.y);
    const maxSegY = Math.max(p1.y, p2.y);
    const cp1y = Math.max(0, Math.min(SVG_HEIGHT, Math.max(minSegY, Math.min(maxSegY, rawCp1y))));
    const cp2y = Math.max(0, Math.min(SVG_HEIGHT, Math.max(minSegY, Math.min(maxSegY, rawCp2y))));

    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }

  return d;
}

export function MetricChart({
  title,
  subtitle,
  series,
  height = 176,
  unit,
  min: fixedMin,
  max: fixedMax,
  formatValue,
  formatTimestamp = defaultFormatTimestamp,
  emptyMessage = "No samples collected yet.",
  className,
}: MetricChartProps) {
  const uid = useId().replace(/:/g, "");
  const plotRef = useRef<HTMLDivElement>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const fmt = useMemo(
    () => formatValue ?? ((v: number) => defaultFormatValue(v, unit)),
    [formatValue, unit],
  );

  const maxLen = useMemo(
    () => series.reduce((acc, s) => Math.max(acc, s.data.length), 0),
    [series],
  );

  const { yMin, yMax, ticks } = useMemo(() => {
    let dataMin = Infinity;
    let dataMax = -Infinity;

    for (const s of series) {
      for (const pt of s.data) {
        if (Number.isFinite(pt.value)) {
          if (pt.value < dataMin) dataMin = pt.value;
          if (pt.value > dataMax) dataMax = pt.value;
        }
      }
    }

    if (!Number.isFinite(dataMin) || !Number.isFinite(dataMax)) {
      dataMin = 0;
      dataMax = 100;
    }

    const low = fixedMin !== undefined ? fixedMin : Math.min(0, dataMin);
    let high = fixedMax !== undefined ? fixedMax : dataMax;
    if (high <= low) {
      high = low + (low === 0 ? 10 : Math.abs(low) * 0.2);
    } else if (fixedMax === undefined) {
      // Add 10% headroom above peak so the top line doesn't hug the border.
      high = low + (high - low) * 1.1;
    }

    const tickValues = [high, low + (high - low) * (2 / 3), low + (high - low) * (1 / 3), low];
    return { yMin: low, yMax: high, ticks: tickValues };
  }, [series, fixedMin, fixedMax]);

  const computedSeries = useMemo(() => {
    const range = yMax - yMin || 1;
    return series.map((s, idx) => {
      const len = s.data.length;
      const pts = s.data.map((pt, i) => {
        const x = len <= 1 ? SVG_WIDTH : (i / (len - 1)) * SVG_WIDTH;
        const clamped = Math.max(yMin, Math.min(yMax, Number.isFinite(pt.value) ? pt.value : yMin));
        const y = SVG_HEIGHT - ((clamped - yMin) / range) * SVG_HEIGHT;
        return { x, y, value: pt.value, timestamp: pt.timestamp };
      });

      const linePath = buildSmoothPath(pts);
      const areaPath =
        pts.length > 1
          ? `${linePath} L ${pts[pts.length - 1].x.toFixed(2)} ${SVG_HEIGHT} L ${pts[0].x.toFixed(2)} ${SVG_HEIGHT} Z`
          : "";

      let minVal = Infinity;
      let maxVal = -Infinity;
      let sum = 0;
      let count = 0;
      for (const pt of s.data) {
        if (Number.isFinite(pt.value)) {
          if (pt.value < minVal) minVal = pt.value;
          if (pt.value > maxVal) maxVal = pt.value;
          sum += pt.value;
          count += 1;
        }
      }
      const curVal = count > 0 ? s.data[s.data.length - 1].value : NaN;
      const avgVal = count > 0 ? sum / count : NaN;

      return {
        key: s.id ?? `${s.label}-${idx}`,
        gradId: `mc-${uid}-${idx}`,
        label: s.label,
        color: s.color,
        fillOpacity: s.fillOpacity ?? 0.22,
        pts,
        linePath,
        areaPath,
        stats: {
          min: count > 0 ? minVal : NaN,
          avg: avgVal,
          max: count > 0 ? maxVal : NaN,
          cur: curVal,
        },
      };
    });
  }, [series, yMin, yMax, uid]);

  const primarySeries = computedSeries.find((s) => s.pts.length > 0);
  const startTs = primarySeries?.pts[0]?.timestamp;
  const midTs =
    primarySeries && primarySeries.pts.length > 2
      ? primarySeries.pts[Math.floor(primarySeries.pts.length / 2)].timestamp
      : undefined;
  const endTs =
    primarySeries && primarySeries.pts.length > 1
      ? primarySeries.pts[primarySeries.pts.length - 1].timestamp
      : undefined;

  const updateHoverFromClientX = (clientX: number) => {
    const el = plotRef.current;
    if (!el || maxLen <= 0) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const idx = maxLen === 1 ? 0 : Math.round(ratio * (maxLen - 1));
    setHoverIndex(idx);
  };

  const activeIndex = hoverIndex !== null && hoverIndex < maxLen ? hoverIndex : null;
  const hoverRatio = activeIndex !== null && maxLen > 1 ? activeIndex / (maxLen - 1) : 1;
  const hoveredTimestamp =
    activeIndex !== null
      ? computedSeries.find((s) => s.pts[activeIndex])?.pts[activeIndex]?.timestamp
      : undefined;

  return (
    <section
      className={[
        "flex flex-col rounded-lg border border-border bg-card p-4 text-card-foreground",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {(title || subtitle) && (
        <div className="mb-3 flex items-baseline justify-between gap-2">
          {title && <h3 className="text-sm font-medium tracking-tight text-foreground">{title}</h3>}
          {subtitle && (
            <span className="truncate text-xs text-muted-foreground tabular-nums">{subtitle}</span>
          )}
        </div>
      )}

      {maxLen === 0 ? (
        <div
          style={{ height }}
          className="flex items-center justify-center rounded border border-dashed border-border text-xs text-muted-foreground"
        >
          {emptyMessage}
        </div>
      ) : (
        <div className="flex gap-2">
          {/* Y-axis labels */}
          <div
            style={{ height }}
            className="flex shrink-0 flex-col justify-between py-0.5 text-right text-[10px] leading-none text-muted-foreground tabular-nums select-none"
          >
            {ticks.map((tick, idx) => (
              <span key={idx}>{fmt(tick)}</span>
            ))}
          </div>

          {/* Plot + X-axis */}
          <div className="min-w-0 flex-1">
            <div
              ref={plotRef}
              style={{ height }}
              className="relative w-full cursor-crosshair select-none touch-none"
              onMouseMove={(e) => updateHoverFromClientX(e.clientX)}
              onMouseLeave={() => setHoverIndex(null)}
              onTouchMove={(e) => {
                if (e.touches[0]) updateHoverFromClientX(e.touches[0].clientX);
              }}
              onTouchEnd={() => setHoverIndex(null)}
            >
              <svg
                viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
                preserveAspectRatio="none"
                className="h-full w-full overflow-visible"
                role="img"
                aria-label={title ? `${title} metric chart` : "Metric chart"}
              >
                <defs>
                  {computedSeries.map((s) => (
                    <linearGradient key={s.gradId} id={s.gradId} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={s.color} stopOpacity={s.fillOpacity} />
                      <stop offset="100%" stopColor={s.color} stopOpacity={0.01} />
                    </linearGradient>
                  ))}
                </defs>

                {/* Horizontal gridlines */}
                {[0, 1 / 3, 2 / 3, 1].map((frac, idx) => {
                  const y = (frac * SVG_HEIGHT).toFixed(2);
                  return (
                    <line
                      key={idx}
                      x1={0}
                      y1={y}
                      x2={SVG_WIDTH}
                      y2={y}
                      stroke="currentColor"
                      strokeOpacity={0.14}
                      strokeDasharray="3 4"
                      vectorEffect="non-scaling-stroke"
                      className="text-muted-foreground"
                    />
                  );
                })}

                {/* Area fills */}
                {computedSeries.map(
                  (s) =>
                    s.areaPath && (
                      <path key={`${s.key}-area`} d={s.areaPath} fill={`url(#${s.gradId})`} />
                    ),
                )}

                {/* Stroke lines */}
                {computedSeries.map(
                  (s) =>
                    s.linePath && (
                      <path
                        key={`${s.key}-line`}
                        d={s.linePath}
                        fill="none"
                        stroke={s.color}
                        strokeWidth={1.75}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                        vectorEffect="non-scaling-stroke"
                      />
                    ),
                )}
              </svg>

              {/* Interactive crosshair, dots & tooltip */}
              {activeIndex !== null && (
                <>
                  <div
                    className="pointer-events-none absolute inset-y-0 w-px bg-foreground/30"
                    style={{ left: `${hoverRatio * 100}%` }}
                  />
                  {computedSeries.map((s) => {
                    const pt = s.pts[activeIndex];
                    if (!pt) return null;
                    const topPct = (pt.y / SVG_HEIGHT) * 100;
                    return (
                      <span
                        key={`${s.key}-dot`}
                        className="pointer-events-none absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-card"
                        style={{
                          left: `${hoverRatio * 100}%`,
                          top: `${topPct}%`,
                          backgroundColor: s.color,
                        }}
                      />
                    );
                  })}

                  <div
                    className={[
                      "pointer-events-none absolute top-2 z-20 min-w-[148px] rounded-md border border-border bg-popover/95 px-2.5 py-2 text-xs text-popover-foreground shadow-md backdrop-blur-sm tabular-nums",
                      hoverRatio > 0.55 ? "-translate-x-[calc(100%+10px)]" : "translate-x-2.5",
                    ].join(" ")}
                    style={{ left: `${hoverRatio * 100}%` }}
                  >
                    {hoveredTimestamp !== undefined && (
                      <div className="mb-1.5 border-b border-border pb-1 text-[11px] font-medium text-muted-foreground">
                        {formatTimestamp(hoveredTimestamp)}
                      </div>
                    )}
                    <div className="space-y-1">
                      {computedSeries.map((s) => {
                        const pt = s.pts[activeIndex];
                        return (
                          <div key={s.key} className="flex items-center justify-between gap-3">
                            <span className="flex items-center gap-1.5 text-muted-foreground">
                              <span
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{ backgroundColor: s.color }}
                              />
                              <span className="truncate">{s.label}</span>
                            </span>
                            <span className="font-medium text-foreground">
                              {pt ? fmt(pt.value) : "—"}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* X-axis timestamps */}
            <div className="mt-1.5 flex items-center justify-between text-[10px] text-muted-foreground tabular-nums select-none">
              <span>{startTs !== undefined ? formatAxisTimestamp(startTs) : ""}</span>
              {midTs !== undefined && <span>{formatAxisTimestamp(midTs)}</span>}
              <span>{endTs !== undefined ? formatAxisTimestamp(endTs) : ""}</span>
            </div>
          </div>
        </div>
      )}

      {/* Compact min / avg / max / current footer legend */}
      {computedSeries.length > 0 && (
        <div className="mt-3 border-t border-border pt-2.5 text-[11px] tabular-nums">
          <div className="space-y-1">
            {computedSeries.map((s) => (
              <div
                key={`${s.key}-legend`}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1"
              >
                <span className="flex items-center gap-1.5 font-medium text-foreground">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: s.color }}
                  />
                  {s.label}
                </span>
                <div className="flex items-center gap-3 text-muted-foreground">
                  <span>
                    Min <span className="text-foreground">{fmt(s.stats.min)}</span>
                  </span>
                  <span>
                    Avg <span className="text-foreground">{fmt(s.stats.avg)}</span>
                  </span>
                  <span>
                    Max <span className="text-foreground">{fmt(s.stats.max)}</span>
                  </span>
                  <span>
                    Cur <span className="font-medium text-foreground">{fmt(s.stats.cur)}</span>
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
