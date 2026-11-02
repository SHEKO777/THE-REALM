import { memo } from "react";
import { screenSpaceScale } from "./unitArt";

/**
 * March routes plus their server-owned endpoint markers.
 *
 * Phase 28.1: endpoint radii are real CSS-pixel sizes. The old world-unit
 * radii (5 / 7) looked fine at fit but became 140px+ circles at maximum zoom.
 * `unitsPerPx` converts the intended screen sizes into the current world scale,
 * while route geometry/coordinates stay untouched. Strokes are non-scaling so
 * their weight does not change with zoom either.
 */
export type MarchOverlay = {
  id: string;
  outgoing: boolean;
  routes: number[][];
  from: { x: number; y: number } | null;
  to: { x: number; y: number } | null;
};

export const MARCH_ENDPOINT_PX = {
  startRadius: 5,
  endRadius: 7,
  startStroke: 1,
  endStroke: 2.5,
} as const;

export const MapMarchLayer = memo(function MapMarchLayer({
  marches,
  unitsPerPx,
}: {
  marches: MarchOverlay[];
  unitsPerPx: number;
}) {
  return (
    <g pointerEvents="none" data-testid="march-layer">
      {marches.map((m) => {
        const color = m.outgoing ? "var(--color-gold-400)" : "var(--color-blood-400)";
        return (
          <g key={`march-${m.id}`}>
            {m.routes.map((pts, i) => (
              <polyline
                key={`march-route-${m.id}-${i}`}
                points={pts.map((v, j) => (j % 2 === 0 ? `${v},${pts[j + 1]}` : "")).filter(Boolean).join(" ")}
                fill="none"
                stroke={color}
                strokeOpacity={0.85}
                strokeWidth={2}
                strokeDasharray="8 6"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {m.from && (
              <circle
                data-testid="march-endpoint-start"
                cx={m.from.x}
                cy={m.from.y}
                r={screenSpaceScale(unitsPerPx, MARCH_ENDPOINT_PX.startRadius)}
                fill={color}
                stroke="#171717"
                strokeWidth={MARCH_ENDPOINT_PX.startStroke}
                vectorEffect="non-scaling-stroke"
              />
            )}
            {m.to && (
              <circle
                data-testid="march-endpoint-end"
                cx={m.to.x}
                cy={m.to.y}
                r={screenSpaceScale(unitsPerPx, MARCH_ENDPOINT_PX.endRadius)}
                fill="none"
                stroke={color}
                strokeWidth={MARCH_ENDPOINT_PX.endStroke}
                vectorEffect="non-scaling-stroke"
              />
            )}
          </g>
        );
      })}
    </g>
  );
});
