import { describe, expect, it } from "vitest";

import { serializeCsv } from "../src/output/csv.js";

describe("serializeCsv", () => {
  it("quotes commas and newlines", () => {
    const csv = serializeCsv(
      [
        {
          name: "alpha,beta",
          body: "line1\nline2",
        },
      ],
      ["name", "body"],
    );

    expect(csv).toContain('"alpha,beta"');
    expect(csv).toContain('"line1\nline2"');
  });
});
