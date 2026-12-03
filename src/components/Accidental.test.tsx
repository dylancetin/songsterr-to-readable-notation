import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ACCIDENTAL_PATHS, AccidentalIcon, AccidentalPath, accidentalFillRule } from "./Accidental";

/** Signed area of each closed polygon sub-path ("M x y L/H/V … Z"); positive = clockwise on screen (y down). */
function subPathAreas(d: string): number[] {
  return d.split(/(?=M)/).map((part) => {
    const points: [number, number][] = [];
    let x = 0;
    let y = 0;
    for (const [, command, args] of part.matchAll(/([MLHVZ])([^MLHVZ]*)/g)) {
      const numbers = (args ?? "").trim().split(/[\s,]+/).filter(Boolean).map(Number);
      if (command === "M" || command === "L") [x, y] = numbers as [number, number];
      else if (command === "H") x = numbers[0]!;
      else if (command === "V") y = numbers[0]!;
      else continue;
      points.push([x, y]);
    }
    let area = 0;
    points.forEach(([x1, y1], index) => {
      const [x2, y2] = points[(index + 1) % points.length]!;
      area += x1 * y2 - x2 * y1;
    });
    return area / 2;
  });
}

describe("accidental glyphs", () => {
  test("the sharp is solid: nonzero fill and every bar wound the same way", () => {
    expect(accidentalFillRule("sharp")).toBe("nonzero");
    const areas = subPathAreas(ACCIDENTAL_PATHS.sharp);
    expect(areas).toHaveLength(4);
    expect(areas.every((area) => area > 0)).toBe(true);
  });

  test("the flat keeps even-odd so its bowl stays open", () => {
    expect(accidentalFillRule("flat")).toBe("evenodd");
  });

  test("both renderers emit the right fill rule", () => {
    const score = renderToStaticMarkup(<svg><AccidentalPath kind="sharp" x={0} y={0} size={19} /></svg>);
    const icon = renderToStaticMarkup(<AccidentalIcon kind="sharp" />);
    const flat = renderToStaticMarkup(<AccidentalIcon kind="flat" />);
    expect(score).toContain('fill-rule="nonzero"');
    expect(icon).toContain('fill-rule="nonzero"');
    expect(flat).toContain('fill-rule="evenodd"');
    expect(score + icon).not.toContain("evenodd");
  });
});
