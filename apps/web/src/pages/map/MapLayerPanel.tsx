import { ChevronDown, ChevronRight, Crown, Hammer } from "lucide-react";
import {
  LAYER_META,
  type CrownSwatch,
  type LayerFlags,
  type LayerKey,
  type LayerSwatch,
  type RulerSwatch,
} from "./regionWorld";

/**
 * Map layers — the collapsible legend with INDEPENDENT per-layer toggles.
 * Purely presentational: `flags` decides only which already-computed drawings
 * are rendered. Toggling never touches server data, ownership, spawn
 * reservations or gameplay, and each flag stands alone (see withLayerFlag).
 * Rendered by MapPageB; unit-tested via renderToStaticMarkup.
 */

function Swatch({ swatch }: { swatch: LayerSwatch }) {
  switch (swatch.kind) {
    case "rect":
      return <span className="inline-block h-2 w-4 shrink-0 rounded-[2px]" style={{ background: swatch.color }} />;
    case "dash":
      return (
        <span
          className="inline-block h-0 w-4 shrink-0 border-t-2 border-dashed"
          style={{ borderColor: swatch.color }}
          aria-hidden
        />
      );
    case "dot":
      return <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: swatch.color }} />;
    case "dual-dot":
      return (
        <span className="inline-flex shrink-0 items-center gap-0.5" aria-hidden>
          <span className="inline-block h-2 w-2 rounded-full" style={{ background: swatch.color }} />
          <span className="inline-block h-2 w-2 rounded-full" style={{ background: swatch.alt }} />
        </span>
      );
    case "dual-line":
      return (
        <span className="inline-flex shrink-0 flex-col gap-0.5" aria-hidden>
          <span className="inline-block h-0.5 w-4" style={{ background: swatch.color }} />
          <span className="inline-block h-0.5 w-4" style={{ background: swatch.alt }} />
        </span>
      );
    case "crown":
      return <Crown size={11} className="shrink-0" style={{ color: swatch.color }} fill={swatch.color} aria-hidden />;
    case "icon":
      return (
        <span
          className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border border-parchment-500/60 bg-ink-950"
          aria-hidden
        >
          <Hammer size={9} style={{ color: swatch.color }} />
        </span>
      );
  }
}

export function MapLayerPanel({
  flags,
  onToggle,
  rulers,
  crowns,
  mySpawn,
  open,
  onToggleOpen,
  className = "",
}: {
  flags: LayerFlags;
  onToggle: (key: LayerKey) => void;
  /** Owners present on the server's regionmap, with their render tints. */
  rulers: RulerSwatch[];
  /** Crown colour actually assigned to each active kingdom (stable per id). */
  crowns?: CrownSwatch[];
  /** This ruler's server-assigned spawn (index + castle region id), if any. */
  mySpawn: { index: number; castleRegionKey: string } | null;
  open: boolean;
  onToggleOpen: () => void;
  className?: string;
}) {
  // "Other rulers" shows a REAL rival tint when one exists (server data),
  // falling back to the palette sample only when no rival owns anything yet.
  const othersSample = rulers.find((r) => !r.isMine)?.tint ?? null;

  return (
    <div
      className={`absolute left-4 top-24 z-10 w-56 max-w-[calc(100vw-4rem)] rounded-md border border-ink-700 bg-ink-950/85 text-[11px] text-parchment-400 shadow-lg ${className}`}
      data-testid="map-layers"
    >
      <button
        type="button"
        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left font-display text-[10px] tracking-wider text-gold-300 hover:text-gold-200"
        data-testid="map-layers-toggle"
        aria-expanded={open}
        onClick={onToggleOpen}
      >
        Map layers
        {open ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
      </button>

      {open && (
        <div className="grid gap-1 border-t border-ink-700 px-3 py-2">
          {LAYER_META.map((meta) => (
            <label
              key={meta.key}
              className="flex cursor-pointer items-center gap-2 rounded px-0.5 py-0.5 hover:bg-ink-800/60"
              data-testid={`layer-toggle-${meta.key}`}
              title={meta.hint}
            >
              <input
                type="checkbox"
                className="size-3.5 shrink-0 accent-[var(--color-gold-400)]"
                data-testid={`layer-checkbox-${meta.key}`}
                checked={flags[meta.key]}
                onChange={() => onToggle(meta.key)}
              />
              <Swatch swatch={meta.key === "others" && othersSample ? { kind: "rect", color: othersSample } : meta.swatch} />
              <span className="truncate">{meta.label}</span>
            </label>
          ))}

          {/* Rulers who own regions, with the exact tint their territory uses
              — real server data only, never fabricated colours. */}
          {rulers.length > 0 && (
            <ul className="mt-1 grid gap-0.5 border-t border-ink-700 pt-1" data-testid="layer-rulers">
              {rulers.map((r) => (
                <li key={r.id} className="flex items-center gap-1.5 truncate">
                  <span className="inline-block h-2 w-3 shrink-0 rounded-[2px]" style={{ background: r.tint }} />
                  <span className={r.isMine ? "text-parchment-100" : "text-parchment-400"}>
                    {r.name}
                    {r.isMine ? " (you)" : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {/* Crown colours actually assigned — the SAME deterministic function
              the CrownLayer uses, so the legend can never disagree with the
              map. Mine is called out explicitly. */}
          {crowns && crowns.length > 0 && (
            <ul className="mt-1 grid gap-0.5 border-t border-ink-700 pt-1" data-testid="layer-crowns">
              {crowns.map((c) => (
                <li
                  key={c.id}
                  className="flex items-center gap-1.5 truncate"
                  title={`Crown colour on ${c.name}'s capital`}
                >
                  <Crown size={10} className="shrink-0" style={{ color: c.color }} fill={c.color} aria-hidden />
                  <span className={c.isMine ? "text-parchment-100" : "text-parchment-400"}>
                    {c.name}
                    {c.isMine ? " (you)" : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {mySpawn && (
            <p className="mt-1 border-t border-ink-700 pt-1 text-parchment-500" data-testid="layer-my-spawn">
              Your starting area: spawn {mySpawn.index} — capital{" "}
              <span className="font-mono">{mySpawn.castleRegionKey}</span>
            </p>
          )}

          <p className="mt-1 text-[10px] leading-snug text-parchment-500" data-testid="layer-note">
            Toggles hide drawings only — selection, ownership and gameplay never change.
          </p>
        </div>
      )}
    </div>
  );
}
