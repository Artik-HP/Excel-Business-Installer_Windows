// Собственные SVG-диаграммы без внешних библиотек: линия, столбцы, кольцо, Парето и тепловая карта.
// Цвета берутся из CSS-переменных темы, подписи доступны через <title> и aria-label.
import { axisPad, niceScale, topWithOther, type Point } from "./chartmath";

export type { Point } from "./chartmath";

const PALETTE = [
  "var(--accent)",
  "#c58b2a",
  "#5a74c9",
  "#b45a9c",
  "#3a9d8f",
  "#c25454",
  "#7a8b3a",
  "#8a6fb0",
];
export const colorAt = (i: number) => PALETTE[i % PALETTE.length];

type Format = (v: number) => string;
const W = 700;
const H = 240;
const PAD_R = 34;
const PAD_T = 16;
const PAD_B = 34;
const TICK = 11;
const lang = () => document.documentElement.lang || undefined;
/** Доля в процентах по правилам языка интерфейса (запятая или точка). */
const pct = (v: number) =>
  `${v.toLocaleString(lang(), { maximumFractionDigits: 1 })}%`;

/** Линейный график с областью под линией. */
export function LineChart({
  points,
  format,
  label,
}: {
  points: Point[];
  format: Format;
  label: string;
}) {
  if (!points.length) return null;
  const values = points.map((p) => p.value);
  const scale = niceScale(Math.min(...values), Math.max(...values));
  const padL = axisPad(scale.ticks.map(format));
  const plotW = W - padL - PAD_R;
  const span = scale.max - scale.min;
  const x = (i: number) =>
    padL +
    (points.length === 1 ? plotW / 2 : (i * plotW) / (points.length - 1));
  const y = (v: number) =>
    PAD_T + ((scale.max - v) / span) * (H - PAD_T - PAD_B);
  const path = points
    .map((p, i) => `${i ? "L" : "M"} ${x(i)} ${y(p.value)}`)
    .join(" ");
  const base = y(0);
  const every = Math.max(1, Math.ceil(points.length / 8));
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={label}
      className="chart"
    >
      {scale.ticks.map((v) => (
        <g key={v}>
          <line
            x1={padL}
            x2={W - PAD_R}
            y1={y(v)}
            y2={y(v)}
            stroke="currentColor"
            opacity={v === 0 ? 0.25 : 0.08}
          />
          <text
            x={padL - 6}
            y={y(v) + 4}
            textAnchor="end"
            fontSize={TICK}
            fill="currentColor"
            opacity=".65"
          >
            {format(v)}
          </text>
        </g>
      ))}
      <path
        d={`${path} L ${x(points.length - 1)} ${base} L ${x(0)} ${base} Z`}
        fill="var(--accent)"
        opacity=".12"
      />
      <path d={path} fill="none" stroke="var(--accent)" strokeWidth="2.5" />
      {points.map((p, i) => (
        <g key={p.label + i}>
          <circle cx={x(i)} cy={y(p.value)} r="3.5" fill="var(--accent)">
            <title>
              {p.label}: {format(p.value)}
            </title>
          </circle>
          {i % every === 0 && (
            <text
              x={x(i)}
              y={H - 12}
              textAnchor="middle"
              fontSize={TICK}
              fill="currentColor"
              opacity=".65"
            >
              {p.label}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}

/** Столбчатая диаграмма (вертикальная или горизонтальная). */
export function BarChart({
  items,
  format,
  label,
  horizontal = false,
}: {
  items: Point[];
  format: Format;
  label: string;
  horizontal?: boolean;
}) {
  if (!items.length) return null;
  const values = items.map((p) => p.value);
  const scale = niceScale(Math.min(...values), Math.max(...values));
  if (horizontal) {
    const row = 28;
    const height = items.length * row + 12;
    const labelW = 170;
    const valueW = 110;
    const k = (W - labelW - valueW) / Math.max(scale.max, 1);
    return (
      <svg
        viewBox={`0 0 ${W} ${height}`}
        role="img"
        aria-label={label}
        className="chart"
      >
        {items.map((p, i) => (
          <g key={p.label + i} transform={`translate(0 ${6 + i * row})`}>
            <text
              x={labelW - 8}
              y={16}
              textAnchor="end"
              fontSize={12}
              fill="currentColor"
            >
              {p.label.length > 26 ? p.label.slice(0, 25) + "…" : p.label}
            </text>
            <rect
              x={labelW}
              y={3}
              width={Math.max(p.value, 0) * k}
              height={18}
              rx={3}
              fill={colorAt(i)}
            >
              <title>
                {p.label}: {format(p.value)}
              </title>
            </rect>
            <text
              x={labelW + Math.max(p.value, 0) * k + 6}
              y={16}
              fontSize={TICK}
              fill="currentColor"
              opacity=".75"
            >
              {format(p.value)}
            </text>
          </g>
        ))}
      </svg>
    );
  }
  const padL = axisPad(scale.ticks.map(format));
  const plotW = W - padL - PAD_R;
  const bw = plotW / items.length;
  const span = scale.max - scale.min;
  const y = (v: number) =>
    PAD_T + ((scale.max - v) / span) * (H - PAD_T - PAD_B);
  const zero = y(0);
  const every = Math.max(1, Math.ceil(items.length / 10));
  const chars = Math.max(6, Math.floor((bw * every) / 6.4));
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={label}
      className="chart"
    >
      {scale.ticks.map((v) => (
        <g key={v}>
          <line
            x1={padL}
            x2={W - PAD_R}
            y1={y(v)}
            y2={y(v)}
            stroke="currentColor"
            opacity={v === 0 ? 0.25 : 0.08}
          />
          <text
            x={padL - 6}
            y={y(v) + 4}
            textAnchor="end"
            fontSize={TICK}
            fill="currentColor"
            opacity=".65"
          >
            {format(v)}
          </text>
        </g>
      ))}
      {items.map((p, i) => (
        <g key={p.label + i}>
          <rect
            x={padL + i * bw + bw * 0.15}
            y={Math.min(y(p.value), zero)}
            width={bw * 0.7}
            height={Math.abs(y(p.value) - zero)}
            rx={2}
            fill={colorAt(0)}
          >
            <title>
              {p.label}: {format(p.value)}
            </title>
          </rect>
          {i % every === 0 && (
            <text
              x={padL + i * bw + bw / 2}
              y={H - 12}
              textAnchor="middle"
              fontSize={TICK}
              fill="currentColor"
              opacity=".65"
            >
              {p.label.length > chars
                ? p.label.slice(0, chars - 1) + "…"
                : p.label}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}

/**
 * Кольцевая диаграмма с легендой. Доли считаются от суммы всех положительных значений;
 * мелкие значения сворачиваются в строку `other`.
 */
export function PieChart({
  items,
  format,
  label,
  other,
  max = 8,
}: {
  items: Point[];
  format: Format;
  label: string;
  other: string;
  max?: number;
}) {
  const data = topWithOther(items, max, other);
  const total = data.reduce((s, i) => s + i.value, 0);
  if (!total) return null;
  const R = 70;
  const r = 42;
  let angle = -Math.PI / 2;
  return (
    <div className="pie">
      <svg
        viewBox="-80 -80 160 160"
        role="img"
        aria-label={label}
        className="chart pie-svg"
      >
        {data.map((d, i) => {
          const sweep = (d.value / total) * Math.PI * 2;
          const a0 = angle;
          const a1 = angle + sweep;
          angle = a1;
          const large = sweep > Math.PI ? 1 : 0;
          const p = (a: number, rad: number) =>
            `${Math.cos(a) * rad} ${Math.sin(a) * rad}`;
          // Единственный сектор на весь круг рисуем двумя дугами, иначе путь вырождается.
          const full = data.length === 1;
          const dPath = full
            ? `M ${R} 0 A ${R} ${R} 0 1 1 ${-R} 0 A ${R} ${R} 0 1 1 ${R} 0 M ${r} 0 A ${r} ${r} 0 1 0 ${-r} 0 A ${r} ${r} 0 1 0 ${r} 0 Z`
            : `M ${p(a0, R)} A ${R} ${R} 0 ${large} 1 ${p(a1, R)} L ${p(a1, r)} A ${r} ${r} 0 ${large} 0 ${p(a0, r)} Z`;
          return (
            <path
              key={d.label + i}
              d={dPath}
              fill={colorAt(i)}
              fillRule="evenodd"
            >
              <title>
                {d.label}: {format(d.value)} ({pct((d.value / total) * 100)})
              </title>
            </path>
          );
        })}
      </svg>
      <ul className="legend">
        {data.map((d, i) => (
          <li key={d.label + i}>
            <i style={{ background: colorAt(i) }} />
            <span title={d.label}>{d.label}</span>
            <b>{pct((d.value / total) * 100)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Диаграмма Парето: столбцы вкладов и линия накопленной доли с порогами групп A и B. */
export function ParetoChart({
  items,
  aShare,
  bShare,
  label,
}: {
  items: { label: string; value: number; cumulativeBp: number }[];
  aShare: number;
  bShare: number;
  label: string;
}) {
  const shown = items.slice(0, 40);
  if (!shown.length) return null;
  const top = niceScale(0, Math.max(...shown.map((p) => p.value), 0)).max;
  const padL = 14;
  const padR = 44;
  const bw = (W - padL - padR) / shown.length;
  const yBar = (v: number) =>
    PAD_T + ((top - Math.max(v, 0)) / top) * (H - PAD_T - PAD_B);
  const yPct = (p: number) => PAD_T + ((100 - p) / 100) * (H - PAD_T - PAD_B);
  const line = shown
    .map(
      (p, i) =>
        `${i ? "L" : "M"} ${padL + i * bw + bw / 2} ${yPct(p.cumulativeBp / 100)}`,
    )
    .join(" ");
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={label}
      className="chart"
    >
      {[0, 100].map((p) => (
        <g key={p}>
          <line
            x1={padL}
            x2={W - padR}
            y1={yPct(p)}
            y2={yPct(p)}
            stroke="currentColor"
            opacity={p === 0 ? 0.25 : 0.08}
          />
          <text
            x={W - padR + 4}
            y={yPct(p) + 4}
            fontSize={TICK}
            fill="currentColor"
            opacity=".65"
          >
            {p}%
          </text>
        </g>
      ))}
      {[aShare, bShare].map((p) => (
        <g key={p}>
          <line
            x1={padL}
            x2={W - padR}
            y1={yPct(p)}
            y2={yPct(p)}
            stroke="#c58b2a"
            strokeDasharray="4 4"
            opacity=".8"
          />
          <text x={W - padR + 4} y={yPct(p) + 4} fontSize={TICK} fill="#c58b2a">
            {p}%
          </text>
        </g>
      ))}
      {shown.map((p, i) => (
        <rect
          key={p.label + i}
          x={padL + i * bw + bw * 0.12}
          y={yBar(p.value)}
          width={bw * 0.76}
          height={H - PAD_B - yBar(p.value)}
          fill={colorAt(0)}
          opacity=".85"
        >
          <title>
            {p.label}: {p.value}
          </title>
        </rect>
      ))}
      <path d={line} fill="none" stroke="#5a74c9" strokeWidth="2" />
    </svg>
  );
}

/** Тепловая карта 7 × 24 (дни недели × часы). */
export function Heatmap({
  matrix,
  max,
  rows,
  label,
  format,
}: {
  matrix: number[][];
  max: number;
  rows: string[];
  label: string;
  format: Format;
}) {
  const cw = 26;
  const ch = 22;
  const left = 34;
  return (
    <svg
      viewBox={`0 0 ${left + 24 * cw} ${20 + 7 * ch}`}
      role="img"
      aria-label={label}
      className="chart"
    >
      {Array.from({ length: 24 }, (_, h) => (
        <text
          key={h}
          x={left + h * cw + cw / 2}
          y={13}
          textAnchor="middle"
          fontSize={10}
          fill="currentColor"
          opacity=".65"
        >
          {h}
        </text>
      ))}
      {matrix.map((row, d) => (
        <g key={d} transform={`translate(0 ${20 + d * ch})`}>
          <text
            x={left - 6}
            y={ch / 2 + 4}
            textAnchor="end"
            fontSize={11}
            fill="currentColor"
          >
            {rows[d]}
          </text>
          {row.map((v, h) => (
            <rect
              key={h}
              x={left + h * cw + 1}
              y={1}
              width={cw - 2}
              height={ch - 2}
              rx={3}
              fill="var(--accent)"
              opacity={max ? 0.08 + (v / max) * 0.92 : 0.08}
            >
              <title>
                {rows[d]} {h}:00 — {format(v)}
              </title>
            </rect>
          ))}
        </g>
      ))}
    </svg>
  );
}
