import * as Tooltip from "@radix-ui/react-tooltip";
import type { ReactNode } from "react";

export function InfoTooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip.Provider delayDuration={200}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            sideOffset={6}
            className="z-50 max-w-60 rounded-md border border-ink-600 bg-ink-900 px-2.5 py-1.5 text-xs text-parchment-100 shadow-md"
          >
            {label}
            <Tooltip.Arrow className="fill-ink-600" />
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
