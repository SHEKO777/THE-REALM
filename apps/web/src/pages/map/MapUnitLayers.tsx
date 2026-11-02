import { memo, type CSSProperties } from "react";
import {
  FOG_FILL,
  FOG_STROKE,
  MY_CROWN_COLOR,
  type MovingMarchMarker,
  type ScoutMapMarker,
  type StationaryArmyMarker,
} from "./regionWorld";
import {
  ARMY_FIGURE_PX,
  ARMY_TIERS,
  SCOUT_FIGURE_PX,
  layoutFormation,
  screenSpaceScale,
  walkPhase,
  walkPose,
  type ArmyTier,
  type WalkPose,
} from "./unitArt";

/**
 * Phase 27 — fog plus genuinely articulated scout/army figures.
 *
 * Every world position still comes from the pure server-timestamp helpers in
 * regionWorld.ts. This file owns only presentation: tiered formation layout,
 * limb angles and the SVG art. Fog remains fully opaque and is always painted
 * after every unit layer (including the Phase 27 motion overlay).
 */

/** All currently hidden regions as ONE combined path (cheap, one fill).
 *  Fully opaque: hidden biome colours, tints, crowns, buildings and units
 *  cannot bleed through. */
export const FogLayer = memo(function FogLayer({
  d,
  count,
  testId = "fog-layer",
}: {
  d: string;
  count: number;
  testId?: string;
}) {
  if (!d) return null;
  return (
    <g data-testid={testId} data-fog-count={count} pointerEvents="none">
      <path
        d={d}
        fillRule="evenodd"
        fill={FOG_FILL}
        fillOpacity={1}
        stroke={FOG_STROKE}
        strokeOpacity={0.9}
        strokeWidth={0.8}
        vectorEffect="non-scaling-stroke"
      />
    </g>
  );
});

const OUTLINE = "#171310";

function facingStyle(facing: number, reducedMotion: boolean): CSSProperties {
  return {
    transformBox: "fill-box",
    transformOrigin: "center",
    transform: `scaleX(${facing < 0 ? -1 : 1})`,
    transition: reducedMotion ? undefined : "transform 140ms ease",
  };
}

function Limb({
  x,
  y,
  length,
  angle,
  kind,
  color,
  width = 2.3,
  hand,
  boot,
}: {
  x: number;
  y: number;
  length: number;
  angle: number;
  kind: string;
  color: string;
  width?: number;
  hand?: string;
  boot?: string;
}) {
  return (
    <g data-limb={kind} data-angle={angle.toFixed(1)} transform={`translate(${x} ${y}) rotate(${angle})`}>
      <path
        d={`M0 0 L0 ${length}`}
        fill="none"
        stroke={color}
        strokeWidth={width}
        strokeLinecap="round"

      />
      {hand && <circle cx={0} cy={length} r={1.25} fill={hand} stroke={OUTLINE} strokeWidth={0.45} />}
      {boot && (
        <path
          d={`M-1.7 ${length - 0.2} L2.1 ${length - 0.2} L2.5 ${length + 1.3} L-2 ${length + 1.3} Z`}
          fill={boot}
          stroke={OUTLINE}
          strokeWidth={0.55}

        />
      )}
    </g>
  );
}

/**
 * Foot scout: hood, travelling cloak, backpack/bedroll, short bow and a brass
 * spyglass. Local origin is at the feet. Legs and arms are separate groups so
 * the walk cycle genuinely articulates them instead of moving one rigid image.
 */
export function ScoutFigure({
  pose,
  color,
  walking,
}: {
  pose: WalkPose;
  color: string;
  walking: boolean;
}) {
  const bob = pose.bodyBob;
  return (
    <g data-testid="scout-figure" data-walking={walking ? "1" : "0"}>
      <ellipse cx={0} cy={0.8} rx={9.4} ry={2.1} fill="#000000" opacity={0.38} />

      {/* Cloak and slung bow, behind the body. */}
      <g transform={`rotate(${pose.cloakSway} -2 -17)`}>
        <path
          d="M-4 -18 C-11 -14 -13 -5 -10 3 L-5 2 C-6 -5 -4 -11 0 -14 Z"
          fill={color}
          stroke={OUTLINE}
          strokeWidth={0.9}

        />
        <path d="M-10 2 L-7 1" fill="none" stroke="#2a2118" strokeWidth={1.1} />
        <path
          d="M-8 -20 Q-15 -10 -8 1"
          fill="none"
          stroke="#6e4c2b"
          strokeWidth={1.2}
          strokeLinecap="round"

        />
        <path d="M-8 -20 Q-11 -10 -8 1" fill="none" stroke="#d8c9a5" strokeWidth={0.5} />
      </g>

      <Limb x={-2} y={-8} length={8} angle={pose.legBack} kind="scout-leg-back" color="#2c333d" width={2.6} boot="#1a1e24" />

      {/* Backpack, bedroll and the rear arm sit behind the torso. */}
      <g transform={`translate(0 ${bob})`}>
        <g transform={`translate(-2 -15.5) rotate(${pose.armBack})`} data-limb="scout-arm-back" data-angle={pose.armBack.toFixed(1)}>
          <path d="M0 0 L0 6.3" fill="none" stroke="#5a4935" strokeWidth={2.1} strokeLinecap="round" />
          <circle cx={0} cy={6.3} r={1.15} fill="#d8b98e" stroke={OUTLINE} strokeWidth={0.45} />
        </g>
        <path d="M-8 -18 L-3 -18 L-2 -8 L-7 -7 Z" fill="#3c3427" stroke={OUTLINE} strokeWidth={0.8} />
        <path d="M-8.5 -18.5 L-3 -18.5 L-2.6 -15.8 L-8 -15.8 Z" fill="#7d6845" stroke={OUTLINE} strokeWidth={0.6} />
        <path d="M-8 -13.5 L-3 -13.2" fill="none" stroke="#a68d60" strokeWidth={0.8} />
        <path d="M-7 -10.5 L-4 -10.5" fill="none" stroke="#a68d60" strokeWidth={0.6} />

        {/* Torso, leather straps and belt. */}
        <path d="M-4 -8 L4 -8 L5 -16 L-5 -17 Z" fill="#4c4133" stroke={OUTLINE} strokeWidth={0.9} />
        <path d="M-4.5 -15.5 L4.5 -14.8 L4 -12.5 L-4.3 -13.2 Z" fill={color} fillOpacity={0.85} stroke={OUTLINE} strokeWidth={0.55} />
        <path d="M-3 -8 L3 -8 L3.4 -7 L-3.4 -7 Z" fill="#2b2118" stroke={OUTLINE} strokeWidth={0.5} />
        <path d="M-3.5 -7.2 L-3.8 -4.6 L-1.2 -4.6 L-1 -7.2 Z" fill="#6a563a" stroke={OUTLINE} strokeWidth={0.5} />
        <path d="M-2 -7.5 L2 -16" fill="none" stroke="#9b8158" strokeWidth={0.8} />

        {/* Head, hood and scarf. */}
        <g transform={`rotate(${pose.headTilt} 0 -19)`}>
          <path d="M-4.4 -19.7 C-4.5 -24.4 -1.4 -26 1.3 -25.4 C4.2 -24.7 5.3 -22 4.3 -19.2 L3.8 -16.6 L-4.2 -16.9 Z" fill={color} stroke={OUTLINE} strokeWidth={0.85} />
          <path d="M-3.7 -20.3 C-3.5 -23.4 -1.2 -24.3 1.2 -23.8 C3.1 -23.4 3.8 -21.6 3.2 -19.8 L1.9 -18.5 L-2.5 -18.8 Z" fill="#d8b98e" stroke={OUTLINE} strokeWidth={0.55} />
          <circle cx={2.2} cy={-20.9} r={0.45} fill="#241d17" />
          <path d="M-3.9 -18.4 L1 -18.1 L0.6 -16.3 L-3.3 -16.5 Z" fill="#7a2f2f" stroke={OUTLINE} strokeWidth={0.45} />
          <path d="M-4.1 -18.4 L-6.2 -14.8 L-4.5 -14.2 L-2.8 -17.7 Z" fill="#7a2f2f" stroke={OUTLINE} strokeWidth={0.45} />
          <path d="M-3.2 -23.7 C-1.9 -25 0.6 -25 1.8 -23.9" fill="none" stroke="#c9b98f" strokeWidth={0.55} />
        </g>
      </g>

      <Limb x={1.5} y={-8} length={8} angle={pose.legFront} kind="scout-leg-front" color="#39414c" width={2.8} boot="#22262d" />

      {/* Front arm with the spyglass: the spyglass turns with the arm. */}
      <g transform={`translate(2 -15.5) rotate(${pose.armFront})`} data-limb="scout-arm-front" data-angle={pose.armFront.toFixed(1)}>
        <path d="M0 0 L0 7" fill="none" stroke="#5a4935" strokeWidth={2.2} strokeLinecap="round" />
        <circle cx={0} cy={7} r={1.25} fill="#d8b98e" stroke={OUTLINE} strokeWidth={0.45} />
        <path d="M0 7 L4.8 9" fill="none" stroke="#b08d57" strokeWidth={1.7} strokeLinecap="round" />
        <path d="M4.4 8.8 L7.2 10.1" fill="none" stroke="#8fb9c2" strokeWidth={1.5} strokeLinecap="round" />
        <circle cx={7.4} cy={10.2} r={0.8} fill="#c7e5ea" stroke={OUTLINE} strokeWidth={0.35} />
      </g>

      {/* Belt knife. */}
      <path d="M-4.2 -6.6 L-5.8 -2.8 L-5 -2.5 L-3.5 -6.3 Z" fill="#cfd8dc" stroke={OUTLINE} strokeWidth={0.45} />
    </g>
  );
}

/** Army colours vary by slot but always stay in the owner's palette. */
function soldierPalette(color: string, variant: number): { tabard: string; trim: string; steel: string } {
  const trims = ["#c9b98f", "#aeb8c2", "#d2a15b"];
  const steels = ["#8c969f", "#78848e", "#9aa3aa"];
  return { tabard: color, trim: trims[variant % trims.length]!, steel: steels[variant % steels.length]! };
}

function SoldierShield({ variant, color }: { variant: number; color: string }) {
  if (variant === 1) {
    return (
      <g data-shield="kite">
        <path
          d="M-4.6 -2.8 L0.4 -3.5 L4.5 -2.6 L4.2 2.7 L0.1 6.8 L-4.3 2.8 Z"
          fill={color}
          stroke={OUTLINE}
          strokeWidth={0.75}

        />
        <path d="M0.1 -2.9 L0.1 5.9 M-4.1 0.1 L4.2 0.1" fill="none" stroke="#e8e0cf" strokeWidth={0.65} strokeOpacity={0.8} />
        <circle cx={0.1} cy={0.7} r={1.15} fill="#c9b98f" stroke={OUTLINE} strokeWidth={0.4} />
      </g>
    );
  }
  return (
    <g data-shield="round">
      <circle cx={0} cy={1.2} r={4.3} fill={color} stroke={OUTLINE} strokeWidth={0.8} />
      <circle cx={0} cy={1.2} r={3.2} fill="none" stroke="#e8e0cf" strokeWidth={0.5} strokeOpacity={0.8} />
      <circle cx={0} cy={1.2} r={1.2} fill="#b8c2c9" stroke={OUTLINE} strokeWidth={0.4} />
      <path d="M-4 1.2 L4 1.2" stroke="#55402a" strokeWidth={0.55} />
    </g>
  );
}

/**
 * One marching soldier. Legs alternate with a real stride; the sword arm
 * swings opposite the leading leg, the shield arm counter-swings a little and
 * the torso/head/equipment bob with the step. The local origin is at the feet.
 */
export function SoldierFigure({
  pose,
  color,
  variant,
  standard,
  tier,
  walking,
}: {
  pose: WalkPose;
  color: string;
  variant: number;
  standard: boolean;
  tier: ArmyTier;
  walking: boolean;
}) {
  const palette = soldierPalette(color, variant);
  const bob = pose.bodyBob;
  const shieldAngle = pose.armBack * 0.42;
  return (
    <g data-testid="soldier-figure" data-walking={walking ? "1" : "0"} data-variant={variant} data-standard={standard ? "1" : "0"}>
      <ellipse cx={0} cy={0.7} rx={7.2} ry={1.8} fill="#000000" opacity={0.36} />

      <Limb x={-1.5} y={-6.5} length={6.5} angle={pose.legBack} kind="army-leg-back" color="#343a42" width={2.35} boot="#20242a" />

      <g transform={`translate(0 ${bob})`}>
        {/* Shield arm behind the torso. */}
        <g transform={`translate(-2 -12.4) rotate(${shieldAngle})`} data-limb="army-arm-shield" data-angle={shieldAngle.toFixed(1)}>
          <path d="M0 0 L0 5" fill="none" stroke={palette.steel} strokeWidth={2.1} strokeLinecap="round" />
          <g transform="translate(0 5.3)">
            <SoldierShield variant={variant} color={color} />
          </g>
        </g>

        {variant === 1 && (
          <g transform={`rotate(${pose.cloakSway * 0.35} 4 -10)`}>
            <path d="M5 -24 L5 2" fill="none" stroke="#6e4c2b" strokeWidth={1.15} strokeLinecap="round" />
            <path d="M5 -24 L3.9 -19.8 L6.1 -19.8 Z" fill="#d8e6ea" stroke={OUTLINE} strokeWidth={0.4} />
          </g>
        )}

        {/* Torso: chain, tabard, belt, pauldrons. */}
        <path d="M-3.8 -6.5 L3.8 -6.5 L4.8 -12.8 L-4.7 -13.1 Z" fill="#58616a" stroke={OUTLINE} strokeWidth={0.8} />
        <path d="M-3.2 -6.6 L3.2 -6.6 L3.8 -13.5 L-3.6 -13.8 Z" fill={palette.tabard} stroke={OUTLINE} strokeWidth={0.55} />
        <path d={`M-3.4 -11.8 L3.5 -11.6 L3.4 -10.4 L-3.4 -10.6 Z`} fill={palette.trim} fillOpacity={0.55} stroke={OUTLINE} strokeWidth={0.35} />
        <path d="M-3.4 -6.8 L3.4 -6.8 L3.5 -5.8 L-3.5 -5.8 Z" fill="#2c2117" stroke={OUTLINE} strokeWidth={0.45} />
        <path d="M-4.6 -13 L-2.1 -13.6 L-1.5 -11.9 L-4.4 -11.4 Z" fill={palette.steel} stroke={OUTLINE} strokeWidth={0.5} />
        <path d="M4.7 -12.9 L2.2 -13.5 L1.6 -11.8 L4.5 -11.3 Z" fill={palette.steel} stroke={OUTLINE} strokeWidth={0.5} />

        {/* Head and helmet. */}
        <g transform={`rotate(${pose.headTilt} 0 -15.5)`}>
          <circle cx={0.2} cy={-15.6} r={2.65} fill="#d8b98e" stroke={OUTLINE} strokeWidth={0.55} />
          <path d="M-2.7 -16.4 C-2.4 -19.4 2.8 -19.6 3.1 -16.4 L2.5 -14.7 L-2.3 -14.7 Z" fill={palette.steel} stroke={OUTLINE} strokeWidth={0.6} />
          <path d="M-2.4 -16.5 L2.8 -16.5" fill="none" stroke="#4b555e" strokeWidth={0.55} />
          <path d="M0.1 -17.2 L0.1 -14.9" fill="none" stroke="#4b555e" strokeWidth={0.6} />
          {(variant === 2 || standard) && (
            <path d="M-1.2 -18.9 C0.2 -20.5 1.2 -19.5 1.6 -18.6 L0.4 -18.1 Z" fill="#a83232" stroke={OUTLINE} strokeWidth={0.35} />
          )}
        </g>

        {/* Sword/axe arm: genuinely swings opposite the leading leg. */}
        <g transform={`translate(2 -12.2) rotate(${pose.armFront})`} data-limb="army-arm-weapon" data-angle={pose.armFront.toFixed(1)}>
          <path d="M0 0 L0 5.8" fill="none" stroke={palette.steel} strokeWidth={2.1} strokeLinecap="round" />
          <circle cx={0} cy={5.8} r={1.05} fill="#d8b98e" stroke={OUTLINE} strokeWidth={0.35} />
          {variant === 0 && (
            <g>
              <path d="M0 5.2 L4.5 0.4" fill="none" stroke="#d6dde1" strokeWidth={1.35} strokeLinecap="round" />
              <path d="M-1.1 5.6 L1.1 4.3" fill="none" stroke="#8a6d1c" strokeWidth={1.1} strokeLinecap="round" />
            </g>
          )}
          {variant === 2 && (
            <g>
              <path d="M0 5.4 L4.2 8.1" fill="none" stroke="#6e4c2b" strokeWidth={1.2} strokeLinecap="round" />
              <path d="M3.4 7.5 L6.1 9.2 L5.1 10.6 L2.6 8.6 Z" fill="#c1cbd1" stroke={OUTLINE} strokeWidth={0.4} />
            </g>
          )}
        </g>

        {/* Standard bearer: tall pole and owner-coloured banner. */}
        {standard && (
          <g transform={`rotate(${pose.cloakSway * 0.5} 4 -9)`} data-standard-banner="1">
            <path d="M4.4 -34 L4.4 3" fill="none" stroke="#6e4c2b" strokeWidth={1.2} strokeLinecap="round" />
            <path d="M4.4 -34 L5 -37.2 L3.9 -35.8 Z" fill="#d6dde1" stroke={OUTLINE} strokeWidth={0.35} />
            <path
              d={tier.banner === "large" ? "M4.6 -33.4 L17 -31.5 L14.2 -27.6 L17 -23.7 L4.6 -22.4 Z" : "M4.6 -33.2 L13.4 -31.8 L11.2 -29.2 L13.3 -26.9 L4.6 -25.8 Z"}
              fill={color}
              stroke={OUTLINE}
              strokeWidth={0.75}

            />
            <path
              d={tier.banner === "large" ? "M8.4 -30.8 L10.4 -28.1 L13.1 -30.9" : "M7.4 -30.8 L8.8 -28.7 L11 -31"}
              fill="none"
              stroke="#e8e0cf"
              strokeWidth={0.9}
              strokeLinecap="round"

            />
          </g>
        )}
      </g>

      <Limb x={1.3} y={-6.5} length={6.5} angle={pose.legFront} kind="army-leg-front" color="#424850" width={2.55} boot="#282d33" />
    </g>
  );
}

/**
 * The ruler's own frontier scout. Fixed screen size (world units are derived
 * from the live view scale) so it stays recognizable at every zoom, while its
 * position is pure map space and therefore pans/zooms with Version B.
 */
export function ScoutLayer({
  marker,
  routeRuns,
  unitsPerPx,
  markerScale = 1,
  color = MY_CROWN_COLOR,
  now = 0,
  reducedMotion = false,
  selected = false,
}: {
  marker: ScoutMapMarker | null;
  routeRuns: number[][];
  unitsPerPx: number;
  /** Shared map-relative factor: 1 at max zoom, MARKER_FIT_SCREEN_FACTOR at
   *  fit, so zooming out can only ever shrink the figure. */
  markerScale?: number;
  color?: string;
  now?: number;
  reducedMotion?: boolean;
  selected?: boolean;
}) {
  const markScale = Number.isFinite(markerScale) && markerScale > 0 ? markerScale : 1;
  const s = screenSpaceScale(unitsPerPx, SCOUT_FIGURE_PX * markScale);
  const walking = !!marker?.walking && !reducedMotion;
  const pose = walkPose(walkPhase(now, 0), walking);
  const heading = marker && Number.isFinite(marker.heading) ? marker.heading : 0;
  const facing = Math.cos(heading) < 0 ? -1 : 1;
  return (
    <g data-testid="scout-layer" pointerEvents="none">
      {routeRuns.map((run, i) => (
        <polyline
          key={`scout-route-${i}`}
          data-testid="scout-route"
          points={run.map((v, j) => (j % 2 === 0 ? `${v},${run[j + 1]}` : "")).filter(Boolean).join(" ")}
          fill="none"
          stroke="#a9dce8"
          strokeOpacity={0.85}
          strokeWidth={2}
          strokeDasharray="3 5"

        />
      ))}
      {marker && marker.visible && (
        <g
          data-testid="scout-marker"
          data-region-key={marker.regionKey}
          data-status={marker.status}
          data-moving={marker.moving ? "1" : "0"}
          data-walking={walking ? "1" : "0"}
          data-heading={heading.toFixed(3)}
          data-selected={selected ? "1" : "0"}
          data-hit-radius-px="24"
          transform={`translate(${marker.x} ${marker.y}) scale(${s})`}
        >
          <title>{`Frontier scout — ${marker.status.toLowerCase()}${marker.walking ? ", on the march" : ", at rest"}`}</title>
          {selected && (
            <circle
              r={12}
              fill="none"
              stroke="#fbf6e7"
              strokeWidth={1.05}
              strokeDasharray="2.2 1.5"

              data-testid="unit-selection-ring"
            />
          )}
          <g style={facingStyle(facing, reducedMotion)}>
            <ScoutFigure pose={pose} color={color} walking={walking} />
          </g>
        </g>
      )}
    </g>
  );
}

/**
 * Moving armies: a tiered, capped formation of individually articulated
 * soldiers. The footprint rotates with the smoothed route heading; each
 * soldier keeps an upright silhouette and a slightly different phase so the
 * formation reads as a coordinated march rather than one sliding image.
 */
export function MovingArmyLayer({
  markers,
  colors,
  unitsPerPx,
  markerScale = 1,
  now = 0,
  reducedMotion = false,
  selectedId = null,
}: {
  markers: MovingMarchMarker[];
  colors: ReadonlyMap<string, string>;
  unitsPerPx: number;
  markerScale?: number;
  now?: number;
  reducedMotion?: boolean;
  selectedId?: string | null;
}) {
  const markScale = Number.isFinite(markerScale) && markerScale > 0 ? markerScale : 1;
  const px = screenSpaceScale(unitsPerPx, markScale);
  const baseScale = screenSpaceScale(unitsPerPx, ARMY_FIGURE_PX * markScale);
  return (
    <g data-testid="moving-army-layer" pointerEvents="none">
      {markers.map((m) => {
        const color = m.outgoing ? MY_CROWN_COLOR : (colors.get(m.ownerPlayerId ?? "") ?? "#a44a4a");
        const heading = Number.isFinite(m.heading) ? m.heading : 0;
        const formation = layoutFormation(m.strength, heading);
        const marching = !!m.marching && !reducedMotion;
        const facing = Math.cos(heading) < 0 ? -1 : 1;
        const tier = formation.tier;
        const soldierScale = baseScale * tier.soldierScale;
        return (
          <g
            key={`march-unit-${m.id}`}
            data-testid="moving-army"
            data-march-id={m.id}
            data-outgoing={m.outgoing ? "1" : "0"}
            data-kind={m.kind}
            data-region-key={m.toRegion}
            data-tier={tier.id}
            data-tier-label={tier.label}
            data-soldiers={formation.soldierCount}
            data-marching={marching ? "1" : "0"}
            data-heading={heading.toFixed(3)}
            data-formation-width={formation.widthPx.toFixed(1)}
            data-formation-height={formation.heightPx.toFixed(1)}
            data-selected={selectedId === m.id ? "1" : "0"}
            data-hit-radius-px="26"
            transform={`translate(${m.x} ${m.y})`}
          >
            {selectedId === m.id && (
              <ellipse
                cx={0}
                cy={-px * 12}
                rx={px * (formation.widthPx / 2 + 7)}
                ry={px * (formation.heightPx / 2 + 4)}
                fill="none"
                stroke="#fbf6e7"
                strokeWidth={px * 1.5}
                strokeDasharray={`${px * 4} ${px * 3}`}

                data-testid="unit-selection-ring"
              />
            )}
            <title>{
              `${m.outgoing ? "Your" : "Rival"} ${m.kind === "MOVE" ? "host" : "army"}${m.strength > 0 ? ` — ${m.strength} troops` : ""}`
            }</title>
            {formation.slots.map((slot) => {
              const pose = walkPose(walkPhase(now, slot.phaseOffset), marching);
              return (
                <g
                  key={`soldier-${m.id}-${slot.index}`}
                  data-testid="army-soldier"
                  data-soldier-index={slot.index}
                  data-phase={slot.phaseOffset.toFixed(3)}
                  data-variant={slot.variant}
                  data-standard={slot.standard ? "1" : "0"}
                  transform={`translate(${slot.xPx * px} ${slot.yPx * px}) scale(${soldierScale})`}
                >
                  <g style={facingStyle(facing, reducedMotion)}>
                    <SoldierFigure
                      pose={pose}
                      color={color}
                      variant={slot.variant}
                      standard={slot.standard}
                      tier={tier}
                      walking={marching}
                    />
                  </g>
                </g>
              );
            })}
          </g>
        );
      })}
    </g>
  );
}

/**
 * Phase 28 — stationary armies in the same RAF overlay as moving units.
 *
 * These replace the old world-scaled standing-army circle (the green dot above
 * a crown). The whole formation is laid out in screen pixels and converted to
 * world units through `unitsPerPx`, so it stays the same recognizable size at
 * every zoom. The region anchor is offset a constant number of CSS pixels so
 * the crown underneath remains visible; the offset is supplied pre-computed by
 * `stationaryArmyMarkers` so click hit-testing uses the exact same position.
 */
export function StationaryArmyLayer({
  markers,
  colors,
  unitsPerPx,
  markerScale = 1,
  selectedId = null,
}: {
  markers: StationaryArmyMarker[];
  colors: ReadonlyMap<string, string>;
  unitsPerPx: number;
  markerScale?: number;
  selectedId?: string | null;
}) {
  const markScale = Number.isFinite(markerScale) && markerScale > 0 ? markerScale : 1;
  const px = screenSpaceScale(unitsPerPx, markScale);
  const figureScale = screenSpaceScale(unitsPerPx, ARMY_FIGURE_PX * markScale);
  return (
    <g data-testid="stationary-army-layer" pointerEvents="none">
      {markers.map((m) => {
        const color = m.mine ? MY_CROWN_COLOR : (colors.get(m.playerId) ?? "#a44a4a");
        const formation = layoutFormation(m.strength, 0);
        const tier = formation.tier;
        const soldierScale = figureScale * tier.soldierScale;
        return (
          <g
            key={`stationary-army-${m.id}`}
            data-testid="stationary-army"
            data-army-id={m.id}
            data-owner-id={m.playerId}
            data-region-key={m.regionKey}
            data-mine={m.mine ? "1" : "0"}
            data-strength={m.strength}
            data-tier={tier.id}
            data-tier-label={tier.label}
            data-soldiers={formation.soldierCount}
            data-selected={selectedId === m.id ? "1" : "0"}
            data-hit-radius-px="24"
            transform={`translate(${m.x} ${m.y})`}
          >
            <title>{`${m.mine ? "Your" : "Rival"} ${tier.label.toLowerCase()}${m.strength > 0 ? ` — ${m.strength} troops` : ""}`}</title>
            {selectedId === m.id && (
              <ellipse
                cx={0}
                cy={-px * 12}
                rx={px * (formation.widthPx / 2 + 7)}
                ry={px * (formation.heightPx / 2 + 4)}
                fill="none"
                stroke="#fbf6e7"
                strokeWidth={px * 1.5}
                strokeDasharray={`${px * 4} ${px * 3}`}

                data-testid="unit-selection-ring"
              />
            )}
            {formation.slots.map((slot) => (
              <g
                key={`stationary-soldier-${m.id}-${slot.index}`}
                data-testid="army-soldier"
                data-soldier-index={slot.index}
                data-phase={slot.phaseOffset.toFixed(3)}
                data-variant={slot.variant}
                data-standard={slot.standard ? "1" : "0"}
                transform={`translate(${slot.xPx * px} ${slot.yPx * px}) scale(${soldierScale})`}
              >
                <SoldierFigure
                  pose={walkPose(0, false)}
                  color={color}
                  variant={slot.variant}
                  standard={slot.standard}
                  tier={tier}
                  walking={false}
                />
              </g>
            ))}
          </g>
        );
      })}
    </g>
  );
}

/** QA-only helper: the fixed tier table, in render order. */
export const ARMY_VISUAL_TIERS = ARMY_TIERS;
