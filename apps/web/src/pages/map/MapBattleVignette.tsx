import { memo, type CSSProperties } from "react";
import { SoldierFigure } from "./MapUnitLayers";
import {
  battleTimeline,
  fightPose,
  layoutFormation,
  screenSpaceScale,
  walkPhase,
  walkPose,
} from "./unitArt";

/**
 * Phase 28 — short, event-driven combat vignette.
 *
 * Combat resolves instantly on the server (`MARCHING -> RESOLVING -> RESOLVED`
 * in one transaction). This layer does NOT invent a persistent battle phase and
 * never changes an outcome: it is a ~2.6s presentation played only when a real
 * `battle:resolved` event arrives, using the authoritative pre-battle counts and
 * survivors carried by that event. The page removes it on a hard timer and
 * deduplicates by attack id.
 *
 * Coordinates are screen pixels and the outer group is scaled by `unitsPerPx`,
 * so the clash remains readable at every zoom. The motion overlay paints its
 * opaque fog after this layer, so a battle on hidden land can never be seen.
 */

export type BattleFx = {
  attackId: string;
  x: number;
  y: number;
  /** Client receive time of the authoritative event (animation beat only). */
  startedAt: number;
  attackerWins: boolean;
  conquered: boolean;
  attackerTroops: number;
  defenderTroops: number;
  attackerPlayerId: string | null;
  defenderPlayerId: string | null;
  fromRegion: string | null;
  toRegion: string;
};

function facingStyle(facing: number): CSSProperties {
  return {
    transformBox: "fill-box",
    transformOrigin: "center",
    transform: `scaleX(${facing < 0 ? -1 : 1})`,
  };
}

function rowOffsets(): { x: number; y: number }[] {
  return [
    { x: -8, y: 0 },
    { x: 8, y: 0 },
    { x: 0, y: -7 },
  ];
}

const COMBAT_TIER = layoutFormation(750, 0).tier;

function CombatSide({
  side,
  color,
  px,
  now,
  reducedMotion,
  phase,
  approach,
  clash,
  aftermath,
  attackerWins,
}: {
  side: "attacker" | "defender";
  color: string;
  px: number;
  now: number;
  reducedMotion: boolean;
  phase: ReturnType<typeof battleTimeline>["phase"];
  approach: number;
  clash: number;
  aftermath: number;
  attackerWins: boolean;
}) {
  const attacker = side === "attacker";
  const lost = attacker !== attackerWins;
  // Approach from the wings, meet near the centre, then a restrained recoil.
  const eased = reducedMotion ? 1 : approach;
  const baseX = attacker ? -62 + 36 * eased : 62 - 36 * eased;
  const lunge = !reducedMotion && phase === "clash" ? Math.sin(clash * Math.PI * 4) * 2.5 : 0;
  const recoil = !reducedMotion && phase === "aftermath" ? (lost ? 8 : 2) * aftermath : 0;
  const sideX = baseX + (attacker ? -lunge - recoil : lunge + recoil);
  const opacity = phase === "aftermath" && lost ? 0.72 : 1;
  const poseIntensity = reducedMotion ? 0.7 : phase === "clash" ? 1 : phase === "aftermath" ? 0.35 : 0.75;
  const offsets = rowOffsets();

  return (
    <g
      data-side={side}
      data-lost={lost ? "1" : "0"}
      opacity={opacity}
      transform={`translate(${sideX} ${recoil * 0.4})`}
    >
      {offsets.map((o, i) => {
        const pose =
          reducedMotion || phase === "clash" || phase === "aftermath"
            ? fightPose(phase === "clash" ? now : 0, i * 0.21, poseIntensity)
            : walkPose(walkPhase(now, i * 0.17), true);
        return (
          <g
            key={`${side}-soldier-${i}`}
            data-testid="battle-soldier"
            data-side={side}
            data-soldier-index={i}
            transform={`translate(${o.x} ${o.y}) scale(${px * 0.78})`}
          >
            <g style={facingStyle(attacker ? 1 : -1)}>
              <SoldierFigure
                pose={pose}
                color={color}
                variant={i % 3}
                standard={i === 0}
                tier={COMBAT_TIER}
                walking={!reducedMotion && phase === "approach"}
              />
            </g>
          </g>
        );
      })}
    </g>
  );
}

export const BattleVignetteLayer = memo(function BattleVignetteLayer({
  battles,
  colors,
  unitsPerPx,
  now,
  reducedMotion,
}: {
  battles: BattleFx[];
  colors: ReadonlyMap<string, string>;
  unitsPerPx: number;
  now: number;
  reducedMotion: boolean;
}) {
  const px = screenSpaceScale(unitsPerPx, 1);
  return (
    <g data-testid="battle-vignette-layer" pointerEvents="none">
      {battles.map((b) => {
        const tl = battleTimeline(b.startedAt, now);
        const showOutcome = reducedMotion || tl.phase === "clash" || tl.phase === "aftermath";
        const attackerColor = (b.attackerPlayerId && colors.get(b.attackerPlayerId)) || "#ffd166";
        const defenderColor = (b.defenderPlayerId && colors.get(b.defenderPlayerId)) || "#a44a4a";
        const outcome = b.attackerWins ? "Attackers prevail" : "Attack repelled";
        const territory = b.conquered ? "Region taken" : "Region holds";
        return (
          <g
            key={b.attackId}
            data-testid="battle-vignette"
            data-attack-id={b.attackId}
            data-phase={tl.phase}
            data-reduced-motion={reducedMotion ? "1" : "0"}
            data-attacker-wins={b.attackerWins ? "1" : "0"}
            data-conquered={b.conquered ? "1" : "0"}
            data-attacker-troops={b.attackerTroops}
            data-defender-troops={b.defenderTroops}
            opacity={tl.opacity}
            transform={`translate(${b.x} ${b.y}) scale(${px})`}
          >
            <ellipse cx={0} cy={4} rx={52} ry={9} fill="#211a15" opacity={0.28} />
            {!reducedMotion && tl.phase !== "done" && (
              <g data-testid="battle-dust" opacity={0.3 + 0.25 * Math.abs(Math.sin(tl.t * 12))}>
                <ellipse cx={-18} cy={2} rx={12} ry={3} fill="#b7a486" opacity={0.35} />
                <ellipse cx={18} cy={2} rx={14} ry={3} fill="#b7a486" opacity={0.3} />
              </g>
            )}
            <CombatSide
              side="attacker"
              color={attackerColor}
              px={px}
              now={now}
              reducedMotion={reducedMotion}
              phase={tl.phase}
              approach={tl.approach}
              clash={tl.clash}
              aftermath={tl.aftermath}
              attackerWins={b.attackerWins}
            />
            <CombatSide
              side="defender"
              color={defenderColor}
              px={px}
              now={now}
              reducedMotion={reducedMotion}
              phase={tl.phase}
              approach={tl.approach}
              clash={tl.clash}
              aftermath={tl.aftermath}
              attackerWins={b.attackerWins}
            />
            {/* Restrained sparks, only at the clash peak. */}
            {!reducedMotion && tl.phase === "clash" && (
              <g data-testid="battle-sparks" opacity={0.55 * (1 - Math.abs(0.5 - tl.clash) * 1.4)}>
                <path d="M-4 -20 L-11 -28" stroke="#f7d98a" strokeWidth={1.2} strokeLinecap="round" />
                <path d="M3 -22 L9 -32" stroke="#f7d98a" strokeWidth={1.2} strokeLinecap="round" />
                <path d="M0 -14 L0 -23" stroke="#f3e2b0" strokeWidth={1} strokeLinecap="round" />
                <circle cx={-9} cy={-26} r={1.1} fill="#f7d98a" />
                <circle cx={8} cy={-30} r={0.9} fill="#f3e2b0" />
              </g>
            )}
            <g data-testid="battle-outcome" opacity={showOutcome ? 1 : 0}>
              <text
                x={0}
                y={-48}
                textAnchor="middle"
                fontSize={11}
                fontWeight={700}
                fill="#fbf6e7"
                stroke="#171310"
                strokeWidth={3}
                paintOrder="stroke"
              >
                {outcome}
              </text>
              <text
                x={0}
                y={-37}
                textAnchor="middle"
                fontSize={8.5}
                fill={b.conquered ? "#ffd166" : "#c9c2b4"}
                stroke="#171310"
                strokeWidth={2.5}
                paintOrder="stroke"
              >
                {territory} · {b.attackerTroops} vs {b.defenderTroops}
              </text>
            </g>
          </g>
        );
      })}
    </g>
  );
});
