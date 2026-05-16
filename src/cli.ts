import { mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { parseArgs } from "node:util";

import { FACEBOOK_AD_LIBRARY_COUNTRIES } from "./facebook/countries.js";
import { FacebookAdsLibraryScraper } from "./facebook/library.js";
import { loadKeywords } from "./parsers/ad.js";
import { writeCsv } from "./output/csv.js";
import type { AdRecord, CliOptions, EuReachBreakdownRecord, TargetingInfoRecord } from "./types.js";

const DEFAULT_CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";

function usage(): string {
  return [
    "Usage:",
    "  npm run scrape -- --keywords ./keywords.txt --out ./output [--max-ads 100] [--profile-dir ./.chrome-profile]",
    "",
    "Options:",
    "  --keywords      Path to keywords.txt or keywords.csv",
    "  --out           Output directory root",
    "  --max-ads       Optional max ads per keyword",
    "  --profile-dir   Chrome persistent profile directory",
    "  --chrome        Chrome executable path",
    "  --headless      true|false, defaults to false",
    "  --country       Comma-separated country codes (e.g. US,GB)",
  ].join("\n");
}

function getBooleanFlag(value: string | boolean | undefined, fallback: boolean): boolean {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    return !["false", "0", "no"].includes(value.toLowerCase());
  }
  return fallback;
}

function buildTimestampFolderName(date: Date): string {
  return date.toISOString().replace(/[:]/g, "-").replace(/\.\d{3}Z$/, "Z");
}

function assertRequired(value: string | undefined, name: string): string {
  if (!value) {
    throw new Error(`Missing required argument: ${name}`);
  }
  return value;
}

function headersOfAds(): Array<keyof AdRecord> {
  return [
    "keyword",
    "search_country_code",
    "search_country_name",
    "position",
    "ad_archive_id",
    "advertiser_name",
    "advertiser_profile_url",
    "copy_text",
    "cta_label",
    "creative_type",
    "start_date",
    "delivery_scope",
    "delivery_countries_raw",
    "detail_url",
    "scraped_at",
  ];
}

function headersOfEu(): Array<keyof EuReachBreakdownRecord> {
  return [
    "keyword",
    "search_country_code",
    "search_country_name",
    "ad_archive_id",
    "position",
    "country_or_region",
    "audience_value_raw",
    "audience_percent",
    "source_text",
    "scraped_at",
  ];
}

function headersOfTargeting(): Array<keyof TargetingInfoRecord> {
  return [
    "keyword",
    "search_country_code",
    "search_country_name",
    "ad_archive_id",
    "position",
    "location_group",
    "location",
    "location_type",
    "action",
    "scraped_at",
  ];
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      keywords: { type: "string" },
      out: { type: "string" },
      "max-ads": { type: "string" },
      "profile-dir": { type: "string" },
      chrome: { type: "string" },
      headless: { type: "string" },
      country: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: false,
  });

  if (values.help) {
    console.log(usage());
    return;
  }

  const keywordsPath = resolve(assertRequired(values.keywords, "--keywords"));
  const outputRoot = resolve(assertRequired(values.out, "--out"));
  const profileDir = resolve(values["profile-dir"] ?? ".chrome-profile");
  const chromeExecutablePath = resolve(values.chrome ?? DEFAULT_CHROME_PATH);
  const headless = getBooleanFlag(values.headless, false);
  const maxAds = values["max-ads"] ? Number(values["max-ads"]) : undefined;

  if (maxAds !== undefined && (!Number.isFinite(maxAds) || maxAds <= 0)) {
    throw new Error("--max-ads must be a positive number.");
  }

  const options: CliOptions = {
    keywordsPath,
    outputRoot,
    maxAds,
    profileDir,
    chromeExecutablePath,
    headless,
  };

  const keywords = await loadKeywords(options.keywordsPath);
  if (keywords.length === 0) {
    throw new Error("No keywords found in the provided file.");
  }

  const runDir = join(options.outputRoot, buildTimestampFolderName(new Date()));
  await mkdir(runDir, { recursive: true });

  const scraper = new FacebookAdsLibraryScraper(options);
  const allAds: AdRecord[] = [];
  const allEu: EuReachBreakdownRecord[] = [];
  const allTargeting: TargetingInfoRecord[] = [];
  const keywordSummaries: Array<Record<string, unknown>> = [];

  const targetCountriesRaw = values.country ? values.country.split(",").map((c) => c.trim().toUpperCase()).filter(Boolean) : [];
  let targetCountries = FACEBOOK_AD_LIBRARY_COUNTRIES;
  if (targetCountriesRaw.length > 0) {
    targetCountries = FACEBOOK_AD_LIBRARY_COUNTRIES.filter((c) => targetCountriesRaw.includes(c.code));
    if (targetCountries.length === 0) {
      throw new Error(`None of the provided countries (${values.country}) are supported.`);
    }
  }

  await scraper.open();
  try {
    for (const keyword of keywords) {
      for (const country of targetCountries) {
        console.log(`[facebook] scraping keyword="${keyword}" country=${country.code} (${country.name})`);
        const result = await scraper.scrapeKeyword(keyword, country);
        allAds.push(...result.ads);
        allEu.push(...result.euBreakdowns);
        allTargeting.push(...result.targetingInfoList);
        keywordSummaries.push({
          keyword,
          searchCountryCode: result.searchCountryCode,
          searchCountryName: result.searchCountryName,
          seenCards: result.summary.seenCards,
          writtenAds: result.summary.writtenAds,
          challengeDetected: result.summary.challengeDetected,
        });
        console.log(
          `[facebook] finished keyword="${keyword}" country=${country.code} ads=${result.ads.length} eu_breakdowns=${result.euBreakdowns.length}`,
        );
      }
    }
  } finally {
    await scraper.close();
  }

  await writeCsv(join(runDir, "ads.csv"), allAds, headersOfAds());
  await writeCsv(join(runDir, "eu_reach_breakdown.csv"), allEu, headersOfEu());
  await writeCsv(join(runDir, "targeting_info.csv"), allTargeting, headersOfTargeting());
  await writeFile(
    join(runDir, "run_summary.json"),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        options,
        keywords,
        totals: {
          ads: allAds.length,
          euBreakdowns: allEu.length,
        },
        byKeyword: keywordSummaries,
      },
      null,
      2,
    ),
    "utf8",
  );

  console.log(`[facebook] output written to ${runDir}`);
}

main().catch((error) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(message);
  process.exitCode = 1;
});
