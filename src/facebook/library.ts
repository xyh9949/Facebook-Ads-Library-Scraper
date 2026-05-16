import { chromium, type BrowserContext, type Page } from "playwright";
import { createHash } from "node:crypto";

import type { CountryTarget } from "./countries.js";
import { parseAdSnapshot } from "../parsers/ad.js";
import type {
  AdRecord,
  CardSnapshot,
  CliOptions,
  EuReachBreakdownRecord,
  ScrapeKeywordResult,
  TargetingInfoRecord,
} from "../types.js";

const LIBRARY_URL = "https://www.facebook.com/ads/library/";
const SEARCH_TEXT_ZH = "\u641c\u7d22";
const SECURITY_CHECK_TEXT_ZH = "\u5b89\u5168\u68c0\u67e5";
const VERIFY_TEXT_ZH = "\u9a8c\u8bc1";
const ALLOW_ALL_COOKIES_ZH = "\u5141\u8bb8\u6240\u6709 Cookie";
const ESSENTIAL_COOKIES_ZH = "\u4ec5\u5141\u8bb8\u5fc5\u8981 Cookie";
const ACCEPT_ZH = "\u63a5\u53d7";
const CLOSE_ZH = "\u5173\u95ed";
const SEE_AD_DETAILS_ZH = "\u67e5\u770b\u5e7f\u544a\u8be6\u60c5";
const AD_DETAILS_ZH = "\u5e7f\u544a\u8be6\u60c5";
const MORE_DETAILS_ZH = "\u67e5\u770b\u66f4\u591a\u8be6\u60c5";
const SEE_SUMMARY_ZH = "\u67e5\u770b\u6458\u8981\u8be6\u60c5";
const SUMMARY_DETAILS_ZH = "\u6458\u8981\u8be6\u60c5";

const SEARCH_INPUT_SELECTORS = [
  'input[type="search"]',
  'input[placeholder*="Search"]',
  `input[placeholder*="${SEARCH_TEXT_ZH}"]`,
  'input[aria-label*="Search"]',
  `input[aria-label*="${SEARCH_TEXT_ZH}"]`,
];

const DETAIL_TRIGGER_PATTERN = new RegExp(
  `See ad details|Ad details|${SEE_AD_DETAILS_ZH}|${AD_DETAILS_ZH}|${MORE_DETAILS_ZH}|See summary details|Summary details|${SEE_SUMMARY_ZH}|${SUMMARY_DETAILS_ZH}`,
  "i",
);

const SUMMARY_TRIGGER_PATTERN = new RegExp(
  `See summary details|Summary details|${SEE_SUMMARY_ZH}|${SUMMARY_DETAILS_ZH}`,
  "i",
);

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nowIso(): string {
  return new Date().toISOString();
}

function buildSearchUrl(keyword: string, countryCode: string): string {
  const url = new URL(LIBRARY_URL);
  url.searchParams.set("active_status", "all");
  url.searchParams.set("ad_type", "all");
  url.searchParams.set("country", countryCode);
  url.searchParams.set("is_targeted_country", "false");
  url.searchParams.set("media_type", "all");
  url.searchParams.set("search_type", "keyword_unordered");
  url.searchParams.set("q", keyword);
  return url.toString();
}

function snapshotKey(keyword: string, positionHint: number, snapshot: CardSnapshot, adArchiveId: string): string {
  if (adArchiveId) {
    return `${keyword}:${adArchiveId}`;
  }

  const hash = createHash("sha1")
    .update(`${keyword}:${positionHint}:${snapshot.text}`)
    .digest("hex");
  return `${keyword}:hash:${hash}`;
}

export class FacebookAdsLibraryScraper {
  private context!: BrowserContext;

  private page!: Page;

  private challengeDetected = false;

  constructor(private readonly options: CliOptions) { }

  async open(): Promise<void> {
    this.context = await chromium.launchPersistentContext(this.options.profileDir, {
      executablePath: this.options.chromeExecutablePath,
      headless: this.options.headless,
      viewport: { width: 1440, height: 1200 },
      args: ["--disable-blink-features=AutomationControlled"],
    });

    this.page = this.context.pages()[0] ?? (await this.context.newPage());
    this.page.setDefaultTimeout(20_000);
  }

  async close(): Promise<void> {
    if (this.context) {
      await this.context.close();
    }
  }

  async scrapeKeyword(keyword: string, country: CountryTarget): Promise<ScrapeKeywordResult> {
    await this.gotoLibrary(keyword, country.code);
    await this.waitForSearchReady();
    await this.dismissBlockers();
    await this.searchKeyword(keyword);

    const ads: AdRecord[] = [];
    const euBreakdowns: EuReachBreakdownRecord[] = [];
    const targetingInfoList: TargetingInfoRecord[] = [];
    const seen = new Set<string>();

    let position = 0;
    let stagnantRounds = 0;
    let previousSeenCount = 0;

    while (true) {
      const snapshots = await this.collectVisibleCards();

      for (const snapshot of snapshots) {
        const parsedCard = parseAdSnapshot(snapshot);
        const key = snapshotKey(keyword, position + 1, snapshot, parsedCard.adArchiveId);
        if (seen.has(key)) {
          continue;
        }

        // 检测是否为"查看摘要详情"场景（一个广告主同时投放多条广告）
        const isSummary = SUMMARY_TRIGGER_PATTERN.test(snapshot.text);

        if (isSummary) {
          // 摘要场景：点进去后逐个提取内部的子广告
          console.log(`[facebook] 检测到摘要卡片，进入摘要提取子广告...`);
          const subAds = await this.openSummaryAndExtractAds(snapshot.domId);
          for (const sub of subAds) {
            position += 1;
            const subKey = `${keyword}:${sub.adArchiveId || `sub-${position}`}`;
            if (seen.has(subKey)) continue;
            seen.add(subKey);

            const scrapedAt = nowIso();
            ads.push({
              keyword,
              search_country_code: country.code,
              search_country_name: country.name,
              position,
              ad_archive_id: sub.adArchiveId,
              advertiser_name: sub.advertiserName,
              advertiser_profile_url: sub.advertiserProfileUrl,
              copy_text: sub.copyText,
              cta_label: sub.ctaLabel,
              creative_type: sub.creativeType,
              start_date: sub.startDate,
              delivery_scope: sub.deliveryScope,
              delivery_countries_raw: sub.deliveryCountriesRaw,
              detail_url: sub.detailUrl,
              scraped_at: scrapedAt,
              raw_snapshot_json: "",
            });

            console.log(`[facebook] ━━━ 摘要子广告 #${position} ━━━`);
            console.log(`  ad_archive_id      : ${sub.adArchiveId}`);
            console.log(`  advertiser_name    : ${sub.advertiserName}`);
            console.log(`  cta_label          : ${sub.ctaLabel}`);
            console.log(`  creative_type      : ${sub.creativeType}`);
            console.log(`  start_date         : ${sub.startDate}`);
            console.log(`  delivery_scope     : ${sub.deliveryScope}`);
            console.log(`  delivery_countries : ${sub.deliveryCountriesRaw}`);
            console.log(`  detail_url         : ${sub.detailUrl}`);
            console.log(`  copy_text          : ${(sub.copyText || "").substring(0, 80)}...`);
            console.log(`  targeting_rows     : ${sub.targetingInfo.length}`);
            console.log(`  eu_breakdowns      : ${sub.euReachBreakdown.length}`);

            for (const breakdown of sub.euReachBreakdown) {
              euBreakdowns.push({
                keyword, search_country_code: country.code, search_country_name: country.name,
                ad_archive_id: sub.adArchiveId, position,
                country_or_region: breakdown.countryOrRegion, audience_value_raw: breakdown.audienceValueRaw,
                audience_percent: breakdown.audiencePercent, source_text: breakdown.sourceText,
                scraped_at: scrapedAt,
              });
            }

            for (const info of sub.targetingInfo) {
              targetingInfoList.push({
                keyword, search_country_code: country.code, search_country_name: country.name,
                ad_archive_id: sub.adArchiveId, position,
                location_group: info.group, location: info.location,
                location_type: info.type, action: info.action,
                scraped_at: scrapedAt,
              });
            }
          }
          seen.add(key);
          continue;
        }

        // 常规场景：单条广告的"查看广告详情"
        let detailText = "";
        let detailCopyText = "";
        let detailTargetingInfo: Array<{ group: string; location: string; type: string; action: string }> = [];
        const needsExpansion = this.needsDetailExpansion(parsedCard) || snapshot.text.toLowerCase().includes("see ad details") || snapshot.text.includes("\u67e5\u770b\u5e7f\u544a\u8be6\u60c5");
        if (needsExpansion) {
          const detailRes = await this.openDetailsAndExtractText(snapshot.domId);
          detailText = detailRes.text;
          detailCopyText = detailRes.copyText;
          detailTargetingInfo = detailRes.targetingInfo;
        }

        const parsed = (detailText || detailCopyText || detailTargetingInfo.length > 0)
          ? parseAdSnapshot(snapshot, detailText, detailCopyText, detailTargetingInfo)
          : parsedCard;

        position += 1;
        seen.add(key);

        const scrapedAt = nowIso();
        ads.push({
          keyword,
          search_country_code: country.code,
          search_country_name: country.name,
          position,
          ad_archive_id: parsed.adArchiveId,
          advertiser_name: parsed.advertiserName,
          advertiser_profile_url: parsed.advertiserProfileUrl,
          copy_text: parsed.copyText,
          cta_label: parsed.ctaLabel,
          creative_type: parsed.creativeType,
          start_date: parsed.startDate,
          delivery_scope: parsed.deliveryScope,
          delivery_countries_raw: parsed.deliveryCountriesRaw,
          detail_url: parsed.detailUrl,
          scraped_at: scrapedAt,
          raw_snapshot_json: JSON.stringify({ snapshot, detailText }),
        });

        console.log(`[facebook] ━━━ 广告 #${position} ━━━`);
        console.log(`  ad_archive_id      : ${parsed.adArchiveId}`);
        console.log(`  advertiser_name    : ${parsed.advertiserName}`);
        console.log(`  cta_label          : ${parsed.ctaLabel}`);
        console.log(`  creative_type      : ${parsed.creativeType}`);
        console.log(`  start_date         : ${parsed.startDate}`);
        console.log(`  delivery_scope     : ${parsed.deliveryScope}`);
        console.log(`  delivery_countries : ${parsed.deliveryCountriesRaw}`);
        console.log(`  detail_url         : ${parsed.detailUrl}`);
        console.log(`  copy_text          : ${(parsed.copyText || "").substring(0, 80)}...`);
        console.log(`  targeting_rows     : ${parsed.targetingInfo.length}`);
        console.log(`  eu_breakdowns      : ${parsed.euReachBreakdown.length}`);

        for (const breakdown of parsed.euReachBreakdown) {
          euBreakdowns.push({
            keyword,
            search_country_code: country.code,
            search_country_name: country.name,
            ad_archive_id: parsed.adArchiveId,
            position,
            country_or_region: breakdown.countryOrRegion,
            audience_value_raw: breakdown.audienceValueRaw,
            audience_percent: breakdown.audiencePercent,
            source_text: breakdown.sourceText,
            scraped_at: scrapedAt,
          });
        }

        for (const info of parsed.targetingInfo) {
          targetingInfoList.push({
            keyword,
            search_country_code: country.code,
            search_country_name: country.name,
            ad_archive_id: parsed.adArchiveId,
            position,
            location_group: info.group,
            location: info.location,
            location_type: info.type,
            action: info.action,
            scraped_at: scrapedAt,
          });
        }

        if (this.options.maxAds && ads.length >= this.options.maxAds) {
          return {
            keyword,
            searchCountryCode: country.code,
            searchCountryName: country.name,
            ads,
            euBreakdowns,
            targetingInfoList,
            summary: {
              seenCards: seen.size,
              writtenAds: ads.length,
              challengeDetected: this.challengeDetected,
            },
          };
        }
      }

      if (seen.size === previousSeenCount) {
        stagnantRounds += 1;
      } else {
        stagnantRounds = 0;
        previousSeenCount = seen.size;
      }

      if (stagnantRounds >= 4) {
        break;
      }

      await this.page.mouse.wheel(0, 3000);
      await wait(1_250);
      await this.dismissBlockers();
    }

    return {
      keyword,
      searchCountryCode: country.code,
      searchCountryName: country.name,
      ads,
      euBreakdowns,
      targetingInfoList,
      summary: {
        seenCards: seen.size,
        writtenAds: ads.length,
        challengeDetected: this.challengeDetected,
      },
    };
  }

  private async gotoLibrary(keyword: string, countryCode: string): Promise<void> {
    await this.page.goto(buildSearchUrl(keyword, countryCode), { waitUntil: "domcontentloaded" });
  }

  private async waitForSearchReady(): Promise<void> {
    const deadline = Date.now() + 10 * 60 * 1000;
    let announcedChallenge = false;
    const challengePattern = new RegExp(
      `challenge|verify|${SECURITY_CHECK_TEXT_ZH}|${VERIFY_TEXT_ZH}`,
      "i",
    );

    while (Date.now() < deadline) {
      if (await this.hasVisibleSearchInput()) {
        return;
      }

      const bodyText = await this.page.locator("body").innerText().catch(() => "");
      if (challengePattern.test(bodyText)) {
        this.challengeDetected = true;
        if (!announcedChallenge) {
          console.log(
            "[facebook] Meta challenge detected. Solve it in the opened Chrome window; scraping will resume automatically.",
          );
          announcedChallenge = true;
        }
      }

      await wait(3_000);
    }

    throw new Error("Search UI did not become available before timeout.");
  }

  private async hasVisibleSearchInput(): Promise<boolean> {
    for (const selector of SEARCH_INPUT_SELECTORS) {
      const locator = this.page.locator(selector).first();
      if ((await locator.count()) > 0 && (await locator.isVisible().catch(() => false))) {
        return true;
      }
    }
    return false;
  }

  private async dismissBlockers(): Promise<void> {
    const candidates = [
      /allow all cookies/i,
      /accept all/i,
      /only allow essential cookies/i,
      new RegExp(ESSENTIAL_COOKIES_ZH, "i"),
      new RegExp(ALLOW_ALL_COOKIES_ZH, "i"),
      new RegExp(ACCEPT_ZH, "i"),
      /close/i,
      new RegExp(CLOSE_ZH, "i"),
    ];

    for (const candidate of candidates) {
      const button = this.page.getByRole("button", { name: candidate }).first();
      if ((await button.count()) > 0 && (await button.isVisible().catch(() => false))) {
        await button.click().catch(() => undefined);
        await wait(300);
      }
    }
  }

  private async searchKeyword(keyword: string): Promise<void> {
    for (const selector of SEARCH_INPUT_SELECTORS) {
      const input = this.page.locator(selector).first();
      if ((await input.count()) === 0 || !(await input.isVisible().catch(() => false))) {
        continue;
      }

      await input.click();
      await input.fill("");
      await input.fill(keyword);
      await input.press("Enter").catch(() => undefined);
      await wait(1_500);
      return;
    }

    const currentUrl = new URL(this.page.url());
    const countryCode = currentUrl.searchParams.get("country") ?? "ALL";
    await this.page.goto(buildSearchUrl(keyword, countryCode), { waitUntil: "domcontentloaded" });
    await wait(2_000);
  }

  private async collectVisibleCards(): Promise<CardSnapshot[]> {
    return this.page.evaluate(() => {
      const detailLabels = [
        "see ad details",
        "ad details",
        "\u67e5\u770b\u5e7f\u544a\u8be6\u60c5",
        "\u5e7f\u544a\u8be6\u60c5",
        "\u67e5\u770b\u66f4\u591a\u8be6\u60c5",
      ];
      const keyLabels = [
        "started running on",
        "library id",
        "\u5e7f\u544a\u8d44\u6599\u5e93\u7f16\u53f7",
        "\u5f00\u59cb\u6295\u653e",
        "\u6b27\u76df",
        "european union",
      ];

      const found = new Map<string, HTMLElement>();
      const allElements = Array.from(document.querySelectorAll("div, a, span, section"));
      const scopedWindow = window as Window & { __codexCardSequence?: number };

      for (const element of allElements) {
        const text = (element.textContent ?? "").replace(/\s+/g, " ").trim().toLowerCase();
        if (!text) {
          continue;
        }

        const looksInteresting =
          detailLabels.some((label) => text.includes(label)) ||
          keyLabels.some((label) => text.includes(label));

        if (!looksInteresting) {
          continue;
        }

        let current: Element | null = element;
        let container: HTMLElement | null = null;

        while (current && current !== document.body) {
          const textContent = (current.textContent ?? "").replace(/\s+/g, " ").trim();
          const lowerText = textContent.toLowerCase();

          const idMatches = lowerText.match(/library id|广告资料库编号/g);
          const isTooBig =
            (idMatches && idMatches.length > 1) ||
            lowerText.includes("筛选条件") ||
            lowerText.includes("排序方式") ||
            lowerText.includes("这些结果包含");

          if (isTooBig) {
            break;
          }

          if (textContent.length > 80 && current instanceof HTMLElement) {
            container = current;
            break;
          }
          current = current.parentElement;
        }

        if (!container) {
          continue;
        }

        if (!container.dataset.codexCardId) {
          const sequence = scopedWindow.__codexCardSequence ?? 0;
          scopedWindow.__codexCardSequence = sequence + 1;
          container.dataset.codexCardId = `codex-card-${sequence + 1}`;
        }

        found.set(container.dataset.codexCardId, container);
      }

      const snapshots: CardSnapshot[] = [];
      for (const container of found.values()) {
        const anchors = Array.from(container.querySelectorAll("a"));
        const buttons = Array.from(container.querySelectorAll('button, div[role="button"]'));

        snapshots.push({
          domId: container.dataset.codexCardId ?? "",
          text: (container.textContent ?? "").replace(/\s+/g, " ").trim(),
          html: container.innerHTML,
          anchorTexts: anchors.map((anchor) => (anchor.textContent ?? "").replace(/\s+/g, " ").trim()),
          anchorHrefs: anchors.map((anchor) => anchor.getAttribute("href") ?? ""),
          buttonTexts: buttons.map((button) => (button.textContent ?? "").replace(/\s+/g, " ").trim()),
          imageCount: container.querySelectorAll("img").length,
          videoCount: container.querySelectorAll("video").length,
        });
      }

      return snapshots;
    });
  }

  private needsDetailExpansion(parsed: ReturnType<typeof parseAdSnapshot>): boolean {
    return (
      !parsed.startDate ||
      !parsed.ctaLabel ||
      (!parsed.deliveryCountriesRaw && !parsed.deliveryScope) ||
      (/eu/i.test(parsed.deliveryScope) && parsed.euReachBreakdown.length === 0)
    );
  }

  private async openDetailsAndExtractText(domId: string): Promise<{
    text: string;
    copyText: string;
    targetingInfo: Array<{ group: string; location: string; type: string; action: string }>;
  }> {
    const empty = { text: "", copyText: "", targetingInfo: [] as Array<{ group: string; location: string; type: string; action: string }> };
    const root = this.page.locator(`[data-codex-card-id="${domId}"]`).first();
    if ((await root.count()) === 0) return empty;

    const beforeUrl = this.page.url();
    const triggers = root
      .locator("a, button, div[role='button']")
      .filter({ hasText: DETAIL_TRIGGER_PATTERN });

    if ((await triggers.count()) === 0) return empty;

    await triggers.first().click({ timeout: 5_000 }).catch(() => undefined);
    await wait(2_000);

    const dialog = this.page.locator('[role="dialog"], [aria-modal="true"]').last();
    if ((await dialog.count()) > 0 && (await dialog.isVisible().catch(() => false))) {
      // 真实 DOM 结构：展开按钮是 div[role="link"][tabindex="0"]，内含 aria-level="2" 的 heading
      // 注意：括号为全角 （） ，必须精确匹配
      // 点击这个 role="link" 节点即可展开"广告信息公示（按地区）"折叠面板
      const expandTrigger = dialog
        .locator('[role="link"]')
        .filter({ hasText: /广告信息公示/ })
        .first();
      if ((await expandTrigger.count()) > 0 && (await expandTrigger.isVisible().catch(() => false))) {
        await expandTrigger.click({ timeout: 3_000 }).catch(() => {
          console.log("[facebook] 广告信息公示点击超时，跳过");
        });
        await wait(1_500);
      }

      // 提取广告文案
      const copyTextLoc = dialog.locator('div[style*="white-space: pre-wrap"]').first();
      const copyText = (await copyTextLoc.count()) > 0
        ? await copyTextLoc.innerText().catch(() => "")
        : "";

      // 提取受众地区表格（支持多个选项卡）
      const targetingInfo: Array<{ group: string; location: string; type: string; action: string }> = [];
      try {
        const extractTable = async (groupName: string) => {
          const rows = dialog.locator("table tbody tr");
          const rowCount = await rows.count();
          for (let i = 0; i < rowCount; i++) {
            const cells = rows.nth(i).locator("td");
            if ((await cells.count()) >= 3) {
              const location = (await cells.nth(0).innerText().catch(() => "")).trim();
              const type = (await cells.nth(1).innerText().catch(() => "")).trim();
              const action = (await cells.nth(2).innerText().catch(() => "")).trim();
              if (!location || location === "地区" || location === "Location") continue;
              targetingInfo.push({ group: groupName, location, type, action });
            }
          }
        };

        const tablist = dialog.locator('[role="tablist"]').first();
        if ((await tablist.count()) > 0) {
          const tabs = tablist.locator('[role="tab"]');
          const tabCount = await tabs.count();
          for (let i = 0; i < tabCount; i++) {
            const tab = tabs.nth(i);
            const tabName = (await tab.innerText().catch(() => "")).replace(/\n/g, "").trim();
            await tab.click().catch(() => undefined);
            await wait(1_500);
            await extractTable(tabName || `Tab ${i + 1}`);
          }
        } else {
          await extractTable("Default");
        }
      } catch (e) {
        console.error("[facebook] 提取受众定位表格失败", e);
      }

      const text = await dialog.innerText().catch(() => "");
      await this.page.keyboard.press("Escape").catch(() => undefined);
      await wait(500);
      return { text, copyText, targetingInfo };
    }

    if (this.page.url() !== beforeUrl) {
      const bodyText = await this.page.locator("body").innerText().catch(() => "");
      await this.page.goBack({ waitUntil: "domcontentloaded" }).catch(() => undefined);
      await wait(1_000);
      return { text: bodyText, copyText: "", targetingInfo: [] };
    }

    return empty;
  }

  /**
   * 处理"查看摘要详情"场景：
   * 一个广告主同时投放了多条广告时，搜索结果会聚合为一张摘要卡片。
   * 点击后进入摘要弹窗/页面，里面包含多个子广告，每个子广告有独立的"查看广告详情"。
   */
  private async openSummaryAndExtractAds(domId: string): Promise<Array<ReturnType<typeof parseAdSnapshot>>> {
    const results: Array<ReturnType<typeof parseAdSnapshot>> = [];

    const root = this.page.locator(`[data-codex-card-id="${domId}"]`).first();
    if ((await root.count()) === 0) return results;

    // 点击"查看摘要详情"
    const summaryTrigger = root
      .locator("a, button, div[role='button']")
      .filter({ hasText: SUMMARY_TRIGGER_PATTERN })
      .first();
    if ((await summaryTrigger.count()) === 0) return results;

    const beforeUrl = this.page.url();
    await summaryTrigger.click({ timeout: 5_000 }).catch(() => undefined);
    await wait(3_000);

    // 摘要可能以弹窗或新页面的形式打开
    const dialog = this.page.locator('[role="dialog"], [aria-modal="true"]').last();
    const isDialog = (await dialog.count()) > 0 && (await dialog.isVisible().catch(() => false));
    const scope = isDialog ? dialog : this.page;

    // 在摘要的滚动列表中，先滚动加载所有广告卡片
    try {
      const scrollArea = scope.locator('div[style*="grid-template-areas"]').first();
      if ((await scrollArea.count()) > 0) {
        await scrollArea.evaluate((el) => el.scrollTo(0, el.scrollHeight));
        await wait(1_500);
      }
    } catch { /* 滚动失败不影响主流程 */ }

    // 摘要内每条广告都有各自的"查看广告详情"按钮（div[role="button"]，不是 <button>）
    // 直接搜索所有"查看广告详情"按钮
    const adDetailButtons = scope
      .locator("div[role='button'], a, button")
      .filter({ hasText: new RegExp(`^\\s*(See ad details|${SEE_AD_DETAILS_ZH}|${AD_DETAILS_ZH})\\s*$`, "i") });
    const adCount = await adDetailButtons.count();
    console.log(`[facebook] 摘要内发现 ${adCount} 个"查看广告详情"按钮`);

    for (let i = 0; i < adCount; i++) {
      try {
        // 每次重新查找，因为关闭子弹窗后 DOM 可能重建
        const freshButtons = scope
          .locator("div[role='button'], a, button")
          .filter({ hasText: new RegExp(`^\\s*(See ad details|${SEE_AD_DETAILS_ZH}|${AD_DETAILS_ZH})\\s*$`, "i") });
        if (i >= (await freshButtons.count())) break;

        console.log(`[facebook] 点击摘要内第 ${i + 1}/${adCount} 条广告的详情按钮`);
        await freshButtons.nth(i).click({ timeout: 5_000 }).catch(() => undefined);
        await wait(2_000);

        const subResult = await this.extractFromDetailDialog(domId, i);
        if (subResult) results.push(subResult);
      } catch (e) {
        console.error(`[facebook] 摘要子广告 #${i + 1} 提取失败`, e);
      }
    }

    // 关闭摘要弹窗或返回上一页
    if (isDialog) {
      await this.page.keyboard.press("Escape").catch(() => undefined);
      await wait(500);
    } else if (this.page.url() !== beforeUrl) {
      await this.page.goBack({ waitUntil: "domcontentloaded" }).catch(() => undefined);
      await wait(1_000);
    }

    return results;
  }

  private async extractFromDetailDialog(
    domId: string,
    subIndex: number,
  ): Promise<ReturnType<typeof parseAdSnapshot> | null> {
    const timeoutMs = 30_000;
    const deadline = Date.now() + timeoutMs;
    const checkTimeout = () => { if (Date.now() > deadline) throw new Error("extractFromDetailDialog timeout"); };

    try {
      const subDialog = this.page.locator('[role="dialog"], [aria-modal="true"]').last();
      if ((await subDialog.count()) === 0 || !(await subDialog.isVisible().catch(() => false))) {
        console.log(`[facebook] 子广告 #${subIndex + 1} 未找到弹窗`);
        return null;
      }

      console.log(`[facebook] 子广告 #${subIndex + 1}: 开始提取...`);

      // 展开"广告信息公示（按地区）"— 不是每条广告都有
      // 先检查表格是否已经可见（面板可能已经展开），避免无意义的点击
      const tableAlreadyVisible = (await subDialog.locator("table tbody tr").count()) > 0;
      if (!tableAlreadyVisible) {
        const expandTrigger = subDialog
          .locator('[role="link"]')
          .filter({ hasText: /广告信息公示/ })
          .first();
        if ((await expandTrigger.count()) > 0 && (await expandTrigger.isVisible().catch(() => false))) {
          console.log(`[facebook] 子广告 #${subIndex + 1}: 展开广告信息公示`);
          await expandTrigger.click({ timeout: 3_000 }).catch(() => {
            console.log(`[facebook] 子广告 #${subIndex + 1}: 广告信息公示无需展开或不可用，跳过`);
          });
          await wait(1_500);
        }
      } else {
        console.log(`[facebook] 子广告 #${subIndex + 1}: 广告信息公示已展开，无需点击`);
      }
      checkTimeout();

      // 提取文案
      console.log(`[facebook] 子广告 #${subIndex + 1}: 提取文案`);
      const copyTextLoc = subDialog.locator('div[style*="white-space: pre-wrap"]').first();
      const copyText = (await copyTextLoc.count()) > 0
        ? await copyTextLoc.innerText().catch(() => "")
        : "";
      checkTimeout();

      // 提取受众表格（只在"广告信息公示"区域内查找，避免误匹配）
      console.log(`[facebook] 子广告 #${subIndex + 1}: 提取受众表格`);
      const targetingInfo: Array<{ group: string; location: string; type: string; action: string }> = [];
      try {
        const rows = subDialog.locator("table tbody tr");
        const rowCount = await rows.count();
        for (let r = 0; r < rowCount; r++) {
          checkTimeout();
          const cells = rows.nth(r).locator("td");
          if ((await cells.count()) >= 3) {
            const loc = (await cells.nth(0).innerText().catch(() => "")).trim();
            const typ = (await cells.nth(1).innerText().catch(() => "")).trim();
            const act = (await cells.nth(2).innerText().catch(() => "")).trim();
            if (!loc || loc === "地区" || loc === "Location") continue;
            targetingInfo.push({ group: "Default", location: loc, type: typ, action: act });
          }
        }
      } catch (e) {
        if (!(e instanceof Error && e.message.includes("timeout"))) {
          console.error("[facebook] 受众表格提取失败", e);
        }
      }
      checkTimeout();

      console.log(`[facebook] 子广告 #${subIndex + 1}: 提取完毕 (文案${copyText.length}字, 受众${targetingInfo.length}行)`);

      // 精确提取结构化字段（避免全文正则误匹配）
      console.log(`[facebook] 子广告 #${subIndex + 1}: 提取详情文本`);

      // 提取所有 span 文本，从中搜索日期、资料库编号、投放范围等
      const structuredTexts: string[] = [];
      try {
        const spans = subDialog.locator("span");
        const spanCount = Math.min(await spans.count(), 80);
        for (let s = 0; s < spanCount; s++) {
          const t = (await spans.nth(s).innerText({ timeout: 1_000 }).catch(() => "")).trim();
          if (t && t.length < 200) structuredTexts.push(t);
        }
      } catch { /* 忽略 */ }

      // 也提取 heading 文本
      try {
        const headings = subDialog.locator('[role="heading"]');
        const hCount = Math.min(await headings.count(), 20);
        for (let h = 0; h < hCount; h++) {
          const t = (await headings.nth(h).innerText({ timeout: 1_000 }).catch(() => "")).trim();
          if (t && t.length < 200) structuredTexts.push(t);
        }
      } catch { /* 忽略 */ }

      // 拼接成精简的详情文本（只包含短文本行，排除大段无关内容）
      const detailText = structuredTexts.join("\n");

      // 提取弹窗内的链接（用于 detail_url）
      const anchorHrefs: string[] = [];
      try {
        const anchors = subDialog.locator("a[href]");
        const anchorCount = Math.min(await anchors.count(), 20);
        for (let a = 0; a < anchorCount; a++) {
          const href = await anchors.nth(a).getAttribute("href").catch(() => "");
          if (href) anchorHrefs.push(href);
        }
      } catch { /* 忽略 */ }

      // 提取锚点文本（用于 CTA 和广告主名称）
      const anchorTexts: string[] = [];
      try {
        const anchors = subDialog.locator("a");
        const anchorCount = Math.min(await anchors.count(), 20);
        for (let a = 0; a < anchorCount; a++) {
          const t = (await anchors.nth(a).innerText({ timeout: 1_000 }).catch(() => "")).trim();
          if (t) anchorTexts.push(t);
        }
      } catch { /* 忽略 */ }

      // 提取按钮文本（用于 CTA）
      const buttonTexts: string[] = [];
      try {
        const btns = subDialog.locator("button, div[role='button']");
        const btnCount = Math.min(await btns.count(), 20);
        for (let b = 0; b < btnCount; b++) {
          const t = (await btns.nth(b).innerText({ timeout: 1_000 }).catch(() => "")).trim();
          if (t && t.length < 50) buttonTexts.push(t);
        }
      } catch { /* 忽略 */ }

      // 检测广告类型
      const hasVideo = (await subDialog.locator("video").count()) > 0;
      const hasImage = (await subDialog.locator("img").count()) > 0;

      // 构造 snapshot 用于解析
      const subSnapshot: CardSnapshot = {
        domId: `${domId}-sub-${subIndex}`,
        text: detailText,
        html: "",
        anchorTexts,
        anchorHrefs,
        buttonTexts,
        imageCount: hasImage ? 1 : 0,
        videoCount: hasVideo ? 1 : 0,
      };
      const parsed = parseAdSnapshot(subSnapshot, detailText, copyText, targetingInfo);

      // 从详情视图返回摘要列表：点击"N个广告版本"按钮
      console.log(`[facebook] 子广告 #${subIndex + 1}: 返回摘要列表`);
      const backToListBtn = this.page
        .locator("button")
        .filter({ hasText: /个广告版本|ad versions|ads using/i })
        .first();
      if ((await backToListBtn.count()) > 0 && (await backToListBtn.isVisible().catch(() => false))) {
        await backToListBtn.click().catch(() => undefined);
        await wait(2_000);
      } else {
        await this.page.keyboard.press("Escape").catch(() => undefined);
        await wait(1_000);
      }

      return parsed;
    } catch (e) {
      console.error(`[facebook] 子广告 #${subIndex + 1} 提取异常:`, e instanceof Error ? e.message : e);
      // 尝试恢复到摘要列表
      const backBtn = this.page.locator("button").filter({ hasText: /个广告版本|ad versions/i }).first();
      if ((await backBtn.count().catch(() => 0)) > 0) {
        await backBtn.click().catch(() => undefined);
        await wait(1_500);
      }
      return null;
    }
  }
}
