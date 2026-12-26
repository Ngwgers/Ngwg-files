import { describe, expect, test } from "bun:test";
import { splitHtmlSegments } from "./index.ts";

describe("HTML segmentation", () => {
  test("does not write trailing article whitespace as a fragment", () => {
    const html = "<p>First block.</p><p>Second block.</p>\n\n";
    expect(splitHtmlSegments(html, 10, 5)).toEqual([
      "<p>First block.</p>",
      "<p>Second block.</p>",
    ]);
  });

  test("trailing whitespace does not make a short article eligible", () => {
    expect(splitHtmlSegments("<p>Short.</p>" + " ".repeat(100), 20, 5)).toBeNull();
  });
});
