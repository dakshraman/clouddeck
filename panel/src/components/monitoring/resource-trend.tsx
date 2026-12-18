import { useId } from "react";
import type { LucideIcon } from "lucide-react";

interface TrendProps {
  label: string;
  detail: string;
  icon: LucideIcon;
  color: string;
  samples: { time: number; value: number }[];
}

export function ResourceTrend({ label, detail, icon: Icon, color, samples }: TrendProps) {
  const id = useId();
  const last = samples[samples.length - 1];
  const start = samples[0].time;
  const span = last.time - start;
  const peak = Math.max(...samples.map((s) => s.value));
  // Keep the vertical scale fixed and leave gaps across missed polls.
  const points = samples.map(({ time, value }) => ({
    x: span ? ((time - start) / span) * 300 : 300,
    y: 64 - Math.min(100, Math.max(0, value)) * 0.6,
    time,
  }));
  const segments: (typeof points)[] = [];
  points.forEach((point, i) => {
    if (!i || point.time - points[i - 1].time > 9000) segments.push([]);
    segments[segments.length - 1].push(point);
  });

  return (
    <section className="min-w-0 p-5 tabular-nums">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-medium">
          <Icon size={16} className={color} aria-hidden />
          {label}
        </h2>
        <span className="text-xs text-muted-foreground">Peak {peak.toFixed(1)}%</span>
      </div>
      <p className={`mt-3 text-3xl font-medium tracking-tight ${last.value >= 90 ? "text-destructive" : ""}`}>
        {last.value.toFixed(1)}
        <span className="ml-0.5 text-lg">%</span>
      </p>
      <p className="mt-1 truncate text-xs text-muted-foreground" title={detail}>
        {detail}
      </p>
      <div className={color}>
        <svg
          viewBox="-4 0 308 68"
          preserveAspectRatio="none"
          className="mt-4 h-16 w-full"
          role="img"
          aria-label={`${label} usage over ${Math.round(span / 1000)} seconds, scale 0 to 100 percent`}
        >
          <defs>
            <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".24" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".02" />
            </linearGradient>
          </defs>
          <path d="M0 4H300 M0 34H300 M0 64H300" strokeDasharray="3 4" className="stroke-border" />
          {segments.map((part) => {
            const end = part[part.length - 1];
            const line = "M" + part.map(({ x, y }) => x + " " + y).join(" L");
            return (
              <g key={part[0].time}>
                <path d={line + " V64 H" + part[0].x + " Z"} fill={`url(#${id})`} />
                <path
                  d={line}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
                <circle cx={end.x} cy={end.y} r="3" fill="currentColor" />
              </g>
            );
          })}
        </svg>
      </div>
      <div className="mt-1 flex justify-between text-xs text-muted-foreground">
        <span>{span ? new Date(start).toLocaleTimeString() : "Collecting samples…"}</span>
        <span>{new Date(last.time).toLocaleTimeString()}</span>
      </div>
    </section>
  );
}
