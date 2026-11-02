import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ResourceChip } from "./ResourceChip";

/**
 * Development-only presentation: infinity replaces the number so a fake
 * balance is never shown, while the persisted value is only described as
 * preserved in the tooltip. Normal chips are unchanged.
 */
describe("ResourceChip development presentation", () => {
  it("shows infinity without a misleading balance or cap when the server reports dev mode", () => {
    const html = renderToStaticMarkup(
      <ResourceChip resource="gold" amount={1234} cap={5000} infinite />,
    );
    expect(html).toContain("∞");
    expect(html).toContain("development mode");
    expect(html).toContain("persisted balance preserved");
    expect(html).not.toContain("1234");
    expect(html).not.toContain("/ 5000");
  });

  it("keeps the real balance and cap when the server does not enable dev mode", () => {
    const html = renderToStaticMarkup(<ResourceChip resource="gold" amount={1234} cap={5000} />);
    expect(html).toContain("1234");
    expect(html).toContain("/ 5000");
    expect(html).not.toContain("∞");
    expect(html).not.toContain("development mode");
  });
});
