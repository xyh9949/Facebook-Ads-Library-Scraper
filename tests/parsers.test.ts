import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  loadKeywords,
  normalizeCreativeType,
  normalizeDate,
  parseAdSnapshot,
  parseEuReachBreakdown,
} from "../src/parsers/ad.js";
import type { CardSnapshot } from "../src/types.js";

describe("loadKeywords", () => {
  it("loads txt keywords and dedupes blanks", async () => {
    const file = resolve("tests", "fixtures", "keywords.txt");
    const keywords = await loadKeywords(file);
    expect(keywords).toEqual(["alpha", "beta"]);
  });
});

describe("normalizeDate", () => {
  it("normalizes English month format", () => {
    expect(normalizeDate("January 12, 2025")).toBe("2025-01-12");
  });

  it("normalizes Chinese format", () => {
    expect(normalizeDate("2025年1月9日")).toBe("2025-01-09");
  });
});

describe("normalizeCreativeType", () => {
  it("prefers video when a video node exists", () => {
    expect(
      normalizeCreativeType({
        text: "",
        html: "",
        imageCount: 1,
        videoCount: 1,
      }),
    ).toBe("video");
  });

  it("detects carousel from multiple images", () => {
    expect(
      normalizeCreativeType({
        text: "",
        html: "",
        imageCount: 2,
        videoCount: 0,
      }),
    ).toBe("carousel");
  });
});

describe("parseAdSnapshot", () => {
  it("parses a card snapshot with English fields", async () => {
    const html = await readFile(resolve("tests", "fixtures", "card-en.html"), "utf8");
    const snapshot: CardSnapshot = {
      domId: "card-1",
      text: "Competitor Brand Grow faster with our AI ad workflow. Learn More Started running on January 12, 2025 Countries/regions: United States, Canada See ad details",
      html,
      anchorTexts: ["Competitor Brand", "See ad details"],
      anchorHrefs: [
        "https://www.facebook.com/competitor-brand",
        "https://www.facebook.com/ads/library/?id=123456789012345",
      ],
      buttonTexts: ["Learn More"],
      imageCount: 1,
      videoCount: 0,
    };

    const parsed = parseAdSnapshot(snapshot);
    expect(parsed.adArchiveId).toBe("123456789012345");
    expect(parsed.advertiserName).toBe("Competitor Brand");
    expect(parsed.ctaLabel).toBe("Learn More");
    expect(parsed.creativeType).toBe("image");
    expect(parsed.startDate).toBe("2025-01-12");
    expect(parsed.deliveryCountriesRaw).toContain("United States");
  });
});

describe("parseEuReachBreakdown", () => {
  it("parses EU country rows", async () => {
    const detail = await readFile(resolve("tests", "fixtures", "detail-eu-en.html"), "utf8");
    const breakdown = parseEuReachBreakdown(detail);

    expect(breakdown).toHaveLength(3);
    expect(breakdown[0]).toMatchObject({
      countryOrRegion: "Germany",
      audiencePercent: "45",
    });
  });
});
