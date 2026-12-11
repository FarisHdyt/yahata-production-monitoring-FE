import { useLayoutEffect, useRef, useState } from "react";
import "./charts.css";

// Grafik batang SVG yang dipakai Dashboard (tren per jam) dan Reports (KPI per mesin).
// - Responsif: lebar mengikuti kartu. Di layar sempit (< 520 px) otomatis jadi batang horizontal,
//   jadi semua label tetap terbaca tanpa geser.
// - Ada sumbu, garis bantu, garis target (opsional), tooltip, dan fokus keyboard.
// - Nilai null = "belum ada data" (bukan nol), digambar sebagai tanda "–".
//
// data: [{ key, label, value (angka | null), tone ("neutral" | "met" | "below"), tooltip: [string] }]

const NARROW_BREAKPOINT = 520;

const compactFormatter = new Intl.NumberFormat("id-ID", {
  notation: "compact",
  maximumFractionDigits: 1,
});

export const formatCompact = (value) =>
  compactFormatter.format(Number(value) || 0).replace(/\s/g, "");

const defaultFormat = (value) => Number(value || 0).toLocaleString("id-ID");

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function useElementSize(ref) {
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;

    const update = () => {
      const rect = el.getBoundingClientRect();
      setSize((prev) =>
        Math.abs(prev.width - rect.width) < 1 && Math.abs(prev.height - rect.height) < 1
          ? prev
          : { width: rect.width, height: rect.height }
      );
    };

    update();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }

    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);

  return size;
}

// Skala sumbu "bulat": 0, 1.000, 2.000, ... bukan 0, 1.234, 2.468.
function niceScale(maxValue, steps = 4) {
  const max = maxValue > 0 ? maxValue : 1;
  const rough = max / steps;
  const power = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / power;
  const multiplier = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  const step = multiplier * power;
  const top = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = 0; v <= top + step / 1000; v += step) ticks.push(Number(v.toFixed(6)));
  return { max: top, ticks };
}

function fixedScale(maxValue, tickStep) {
  const ticks = [];
  for (let v = 0; v <= maxValue + tickStep / 1000; v += tickStep) ticks.push(v);
  return { max: maxValue, ticks };
}

// Batang dengan sudut atas membulat (vertikal) atau sudut kanan membulat (horizontal).
function verticalBarPath(x, yTop, width, yBase) {
  const r = Math.min(5, width / 2, Math.max(0, yBase - yTop));
  return `M${x},${yBase} V${yTop + r} Q${x},${yTop} ${x + r},${yTop} H${x + width - r} Q${x + width},${yTop} ${x + width},${yTop + r} V${yBase} Z`;
}

function horizontalBarPath(xBase, y, length, thickness) {
  const r = Math.min(5, thickness / 2, length);
  return `M${xBase},${y} H${xBase + length - r} Q${xBase + length},${y} ${xBase + length},${y + r} V${y + thickness - r} Q${xBase + length},${y + thickness} ${xBase + length - r},${y + thickness} H${xBase} Z`;
}

export default function BarChart({
  data = [],
  height = 280, // angka (px) atau "fill" = mengisi tinggi kartu
  fixedMax = null,
  tickStep = null,
  target = null,
  targetLabel = null,
  valueFormatter = defaultFormat,
  labelFormatter = null,
  axisFormatter = formatCompact,
  allowSkipLabels = false, // true = label sumbu X boleh dijarangkan (cocok untuk jam); false = pindah ke batang horizontal bila label tidak muat
  unit = "",
  selectedKey = null,
  onSelect = null,
  ariaLabel = "Grafik batang",
  emptyMessage = "Belum ada data untuk ditampilkan.",
}) {
  const wrapRef = useRef(null);
  const { width, height: measuredHeight } = useElementSize(wrapRef);
  const [hoverKey, setHoverKey] = useState(null);

  const count = data.length;
  const hasValues = data.some((d) => d.value !== null && d.value !== undefined);
  const fill = height === "fill";

  if (count === 0 || !hasValues) {
    return (
      <div
        ref={wrapRef}
        className="bc-wrap bc-empty"
        style={fill ? { flex: "1 1 auto", minHeight: 240 } : { minHeight: Math.min(Number(height) || 240, 240) }}
        role="img"
        aria-label={`${ariaLabel}: ${emptyMessage}`}
      >
        <span>{emptyMessage}</span>
      </div>
    );
  }

  const W = Math.round(width);

  const hasTarget = target !== null && target !== undefined && Number.isFinite(Number(target));
  const longestLabelLine = Math.max(
    ...data.map((d) => Math.max(...String(d.label).split(" ").map((p) => p.length))),
    1
  );
  const labelNeed = longestLabelLine * 6.4 + 6;
  // Perkiraan lebar per batang pada tata letak vertikal, untuk memutuskan apakah label sumbu X muat.
  const estimatedSlot = (W - 52 - (hasTarget ? 84 : 14)) / Math.max(1, count);
  const labelsDoNotFit = !allowSkipLabels && W > 0 && estimatedSlot < labelNeed;
  const horizontal = W > 0 && (W < NARROW_BREAKPOINT || labelsDoNotFit);

  const maxDataValue = Math.max(...data.map((d) => Number(d.value) || 0), Number(target) || 0, 0);
  const scale = fixedMax ? fixedScale(fixedMax, tickStep || fixedMax / 5) : niceScale(maxDataValue);
  const labelOf = labelFormatter || valueFormatter;
  const axisTextWidth = Math.max(...scale.ticks.map((t) => String(axisFormatter(t)).length)) * 6.6;
  const targetText = targetLabel || (hasTarget ? `Target ${valueFormatter(target)}` : "");
  const longestFullLabel = Math.max(...data.map((d) => String(d.label).length), 1);
  const hasTwoLineLabels = data.some((d) => String(d.label).includes(" "));

  // ---------- ukuran area ----------
  let H;
  let layout;

  if (horizontal) {
    const rowHeight = 30;
    const labelW = clamp(longestFullLabel * 6.8 + 14, 52, 120);
    layout = {
      top: hasTarget ? 30 : 10,
      bottom: 26,
      left: labelW + 6,
      right: 62,
      rowHeight,
    };
    H = layout.top + layout.bottom + count * rowHeight;
  } else {
    H = fill ? Math.round(measuredHeight) || 300 : Number(height) || 280;
    layout = {
      top: 28,
      bottom: hasTwoLineLabels ? 44 : 30,
      left: Math.max(36, Math.round(axisTextWidth) + 16),
      right: hasTarget ? 84 : 14,
    };
  }

  const plotW = Math.max(1, W - layout.left - layout.right);
  const plotH = Math.max(1, H - layout.top - layout.bottom);
  const toX = (v) => layout.left + (clamp(Number(v) || 0, 0, scale.max) / scale.max) * plotW;
  const toY = (v) => layout.top + plotH - (clamp(Number(v) || 0, 0, scale.max) / scale.max) * plotH;

  const slot = horizontal ? layout.rowHeight : plotW / count;
  // Label nilai di atas batang hanya ditampilkan bila muat (tidak saling menimpa); sisanya lewat tooltip.
  const valueLabelWidth =
    Math.max(...data.map((d) => (d.value === null || d.value === undefined ? 0 : String(labelOf(d.value)).length)), 1) * 6.6 + 6;
  const interactive = typeof onSelect === "function";
  // Pada layar sempit, label sumbu horizontal dijarangkan supaya tidak menumpuk ("80%100%").
  const axisTickEvery =
    horizontal && scale.ticks.length > 1 && plotW / (scale.ticks.length - 1) < 54 ? 2 : 1;

  // ---------- tooltip ----------
  const hovered = data.find((d) => d.key === hoverKey) || null;
  let tip = null;
  if (hovered && W > 0) {
    const index = data.indexOf(hovered);
    const hasValue = hovered.value !== null && hovered.value !== undefined;
    let cx;
    let cy;
    if (horizontal) {
      cx = hasValue ? toX(hovered.value) : layout.left + 40;
      cy = layout.top + index * slot + slot / 2;
    } else {
      cx = layout.left + slot * (index + 0.5);
      cy = hasValue ? toY(hovered.value) : layout.top + plotH - 12;
    }
    // Tooltip di atas titik; bila tidak muat (batang tinggi atau banyak baris), taruh di bawahnya.
    const estimatedHeight = 56 + (hovered.tooltip || []).length * 17;
    const below = cy - 10 - estimatedHeight < 0;
    tip = { x: clamp(cx, 110, Math.max(110, W - 110)), y: below ? cy + 10 : cy - 10, below, hasValue };
  }

  const valueText = (d) =>
    d.value === null || d.value === undefined ? "" : `${valueFormatter(d.value)}${unit ? ` ${unit}` : ""}`;

  const ariaSummary = `${ariaLabel}. ${data
    .map((d) => `${d.label}: ${d.value === null || d.value === undefined ? "belum ada data" : valueText(d)}`)
    .join("; ")}`;

  const handlers = (d) => ({
    onMouseEnter: () => setHoverKey(d.key),
    onMouseLeave: () => setHoverKey((prev) => (prev === d.key ? null : prev)),
    onFocus: () => setHoverKey(d.key),
    onBlur: () => setHoverKey((prev) => (prev === d.key ? null : prev)),
    onClick: interactive ? () => onSelect(d.key) : undefined,
    onKeyDown: interactive
      ? (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect(d.key);
          }
        }
      : undefined,
  });

  const columnProps = (d) => ({
    className: `bc-col${hoverKey === d.key ? " is-hover" : ""}${selectedKey === d.key ? " is-selected" : ""}${interactive ? " is-clickable" : ""}`,
    tabIndex: 0,
    role: interactive ? "button" : "img",
    "aria-label": `${d.label}: ${d.value === null || d.value === undefined ? "belum ada data" : valueText(d)}`,
    "aria-pressed": interactive ? selectedKey === d.key : undefined,
    ...handlers(d),
  });

  // ---------- render ----------
  const wrapStyle = horizontal ? { height: H } : fill ? { flex: "1 1 auto", minHeight: 280 } : { height: H };

  return (
    <div ref={wrapRef} className="bc-wrap" style={wrapStyle}>
      {W > 0 && (
        <svg
          className={`bc-svg${fill && !horizontal ? " bc-svg-abs" : ""}${hoverKey ? " has-hover" : ""}`}
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          role="group"
          aria-label={ariaSummary}
        >
          {horizontal ? (
            <>
              {scale.ticks.map((tick, tickIndex) => (
                <g key={tick}>
                  <line className={tick === 0 ? "bc-grid bc-grid-base" : "bc-grid"} x1={toX(tick)} x2={toX(tick)} y1={layout.top} y2={H - layout.bottom} />
                  {tickIndex % axisTickEvery === 0 && (
                    <text className="bc-axis-text" x={toX(tick)} y={H - layout.bottom + 16} textAnchor="middle">
                      {axisFormatter(tick)}
                    </text>
                  )}
                </g>
              ))}

              {data.map((d, index) => {
                const rowTop = layout.top + index * slot;
                const barThickness = 16;
                const barY = rowTop + (slot - barThickness) / 2;
                const hasValue = d.value !== null && d.value !== undefined;
                const length = hasValue ? Math.max(hasValue && Number(d.value) > 0 ? 3 : 2, toX(d.value) - layout.left) : 0;
                return (
                  <g key={d.key} {...columnProps(d)}>
                    <rect className="bc-hit" x={0} y={rowTop} width={W} height={slot} />
                    <text className="bc-label" x={layout.left - 8} y={rowTop + slot / 2 + 4} textAnchor="end">
                      {d.label}
                    </text>
                    {hasValue ? (
                      <>
                        <path className={`bc-bar bc-tone-${d.tone || "neutral"}`} d={horizontalBarPath(layout.left, barY, length, barThickness)} />
                        <text className="bc-value" x={layout.left + length + 6} y={rowTop + slot / 2 + 4}>
                          {labelOf(d.value)}
                        </text>
                      </>
                    ) : (
                      <text className="bc-none" x={layout.left + 6} y={rowTop + slot / 2 + 4}>
                        –
                      </text>
                    )}
                  </g>
                );
              })}

              {hasTarget && (
                <g className="bc-target" pointerEvents="none">
                  <line className="bc-target-line" x1={toX(target)} x2={toX(target)} y1={layout.top - 4} y2={H - layout.bottom} />
                  <rect className="bc-target-pill" x={clamp(toX(target) - 38, 2, W - 78)} y={4} width={76} height={20} rx={10} />
                  <text className="bc-target-text" x={clamp(toX(target), 40, W - 40)} y={18} textAnchor="middle">
                    {targetText}
                  </text>
                </g>
              )}
            </>
          ) : (
            <>
              {scale.ticks.map((tick) => (
                <g key={tick}>
                  <line className={tick === 0 ? "bc-grid bc-grid-base" : "bc-grid"} x1={layout.left} x2={W - layout.right + (hasTarget ? 4 : 0)} y1={toY(tick)} y2={toY(tick)} />
                  <text className="bc-axis-text" x={layout.left - 8} y={toY(tick) + 4} textAnchor="end">
                    {axisFormatter(tick)}
                  </text>
                </g>
              ))}

              {data.map((d, index) => {
                const hasValue = d.value !== null && d.value !== undefined;
                const barWidth = clamp(slot * 0.62, 8, 46);
                const cx = layout.left + slot * (index + 0.5);
                const yBase = layout.top + plotH;
                const yTop = hasValue ? Math.min(toY(d.value), yBase - (Number(d.value) > 0 ? 3 : 2)) : yBase;
                const labelStep = Math.max(1, Math.ceil((longestLabelLine * 6.4 + 6) / slot));
                const showLabel = index % labelStep === 0;
                const lines = String(d.label).split(" ");
                const showValue = hasValue && slot >= valueLabelWidth;
                const selected = selectedKey === d.key;
                return (
                  <g key={d.key} {...columnProps(d)}>
                    <rect className="bc-hit" x={layout.left + slot * index} y={layout.top - 6} width={slot} height={plotH + 6} />
                    {hasValue ? (
                      <path className={`bc-bar bc-tone-${d.tone || "neutral"}`} d={verticalBarPath(cx - barWidth / 2, yTop, barWidth, yBase)} />
                    ) : (
                      <text className="bc-none" x={cx} y={yBase - 6} textAnchor="middle">
                        –
                      </text>
                    )}
                    {(showValue || (hasValue && (selected || hoverKey === d.key))) && (
                      <text className="bc-value" x={cx} y={yTop - 7} textAnchor="middle">
                        {labelOf(d.value)}
                      </text>
                    )}
                    {showLabel && (
                      <text className="bc-label" x={cx} y={yBase + 17} textAnchor="middle">
                        {lines.map((line, i) => (
                          <tspan key={i} x={cx} dy={i === 0 ? 0 : 13}>
                            {line}
                          </tspan>
                        ))}
                      </text>
                    )}
                  </g>
                );
              })}

              {hasTarget && (
                <g className="bc-target" pointerEvents="none">
                  <line className="bc-target-line" x1={layout.left} x2={W - layout.right + 4} y1={toY(target)} y2={toY(target)} />
                  <rect className="bc-target-pill" x={W - layout.right + 10} y={toY(target) - 10} width={layout.right - 12} height={20} rx={10} />
                  <text className="bc-target-text" x={W - layout.right + 10 + (layout.right - 12) / 2} y={toY(target) + 4} textAnchor="middle">
                    {targetText}
                  </text>
                </g>
              )}
            </>
          )}
        </svg>
      )}

      {tip && hovered && (
        <div
          className={`bc-tooltip${tip.below ? " is-below" : ""}`}
          style={{ left: tip.x, top: tip.y }}
          role="tooltip"
        >
          <strong>{hovered.label}</strong>
          {tip.hasValue ? (
            <span className="bc-tip-value">{valueText(hovered)}</span>
          ) : (
            <span className="bc-tip-muted">Belum ada data</span>
          )}
          {(hovered.tooltip || []).map((line, i) => (
            <span className="bc-tip-line" key={i}>
              {line}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}