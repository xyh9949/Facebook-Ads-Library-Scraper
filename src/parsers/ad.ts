import { readFile } from "node:fs/promises";
import { extname } from "node:path";

import type { CardSnapshot, ParsedAdSnapshot } from "../types.js";

const CTA_CANDIDATES = [
  "shop now",
  "learn more",
  "sign up",
  "apply now",
  "book now",
  "contact us",
  "download",
  "watch more",
  "get offer",
  "subscribe",
  "donate now",
  "listen now",
  "send message",
  "send whatsapp message",
  "play game",
  "order now",
  "see menu",
  "get quote",
  "buy now",
  "去逛逛",
  "立即购买",
  "了解更多",
  "立即注册",
  "立即申请",
  "立即预订",
  "联系我们",
  "下载",
  "观看更多",
  "获取优惠",
  "订阅",
  "捐赠",
  "发送消息",
  "立即下单",
  "查看菜单",
  "获取报价",
  "赞公共主页",
  "发送 WhatsApp 消息",
  "访问 Instagram 主页",
  "详细了解",
  "发信息"
];

const DETAIL_LABELS = [
  "see ad details",
  "ad details",
  "查看广告详情",
  "广告详情",
  "查看更多详情",
];

const MONTHS: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

function cleanWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function firstNonEmpty(values: string[]): string {
  return values.map((value) => cleanWhitespace(value)).find(Boolean) ?? "";
}

function dedupe(values: string[]): string[] {
  return [...new Set(values.map((value) => cleanWhitespace(value)).filter(Boolean))];
}

export async function loadKeywords(filePath: string): Promise<string[]> {
  const content = await readFile(filePath, "utf8");
  const extension = extname(filePath).toLowerCase();

  if (extension === ".csv") {
    const lines = content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      return [];
    }

    const header = lines[0].split(",").map((cell) => cell.trim().replace(/^"|"$/g, ""));
    const keywordIndex = header.findIndex((cell) => cell.toLowerCase() === "keyword");
    const targetIndex = keywordIndex >= 0 ? keywordIndex : 0;

    return dedupe(
      lines.slice(1).map((line) => {
        const cells = line.split(",").map((cell) => cell.trim().replace(/^"|"$/g, ""));
        return cells[targetIndex] ?? "";
      }),
    );
  }

  return dedupe(content.split(/\r?\n/));
}

export function normalizeDate(rawText: string): string {
  const englishMatch = rawText.match(
    /\b([A-Z][a-z]+)\s+(\d{1,2}),\s*(\d{4})\b/,
  );

  if (englishMatch) {
    const [, monthName, day, year] = englishMatch;
    const month = MONTHS[monthName.toLowerCase()];
    if (month) {
      return `${year}-${String(month).padStart(2, "0")}-${String(Number(day)).padStart(2, "0")}`;
    }
  }

  const chineseMatch = rawText.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
  if (chineseMatch) {
    const [, year, month, day] = chineseMatch;
    return `${year}-${String(Number(month)).padStart(2, "0")}-${String(Number(day)).padStart(2, "0")}`;
  }

  const isoMatch = rawText.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    return isoMatch[1];
  }

  return cleanWhitespace(rawText);
}

function extractStartDate(text: string): string {
  const match = text.match(
    /(Started running on|Start date|开始投放(?:于)?|开始日期|开始展示(?:于)?|Started running)\s*[:：]?\s*([^\n]+)/i,
  );
  if (!match) {
    return "";
  }
  return normalizeDate(match[2]);
}

function extractAdArchiveId(text: string, hrefs: string[]): string {
  for (const href of hrefs) {
    const hrefMatch = href.match(/[?&]id=(\d{5,})/);
    if (hrefMatch) {
      return hrefMatch[1];
    }
  }

  const textMatch = text.match(
    /(Library ID|Ad ID|广告资料库编号|广告编号|资料库编号)\s*[:：]?\s*(\d{5,17})/i,
  );
  if (textMatch) {
    return textMatch[2];
  }

  return "";
}

function extractDeliveryCountries(text: string): {
  deliveryScope: string;
  deliveryCountriesRaw: string;
} {
  const normalized = cleanWhitespace(text);
  const lineMatch = normalized.match(
    /(Countries\/regions|Countries reached|Country|国家\/地区|投放国家\/地区|投放地区|覆盖国家\/地区)\s*[:：]?\s*([^|]+?)(?=(Library ID|Started running on|广告资料库编号|开始投放|$))/i,
  );

  if (lineMatch) {
    const raw = cleanWhitespace(lineMatch[2]);
    const scope = /european union|欧盟/i.test(raw) ? "EU" : "COUNTRY_OR_REGION";
    return { deliveryScope: scope, deliveryCountriesRaw: raw };
  }

  if (/european union|欧盟/i.test(normalized)) {
    return { deliveryScope: "EU", deliveryCountriesRaw: "European Union" };
  }

  return { deliveryScope: "", deliveryCountriesRaw: "" };
}

function extractAdvertiserName(text: string, anchorTexts: string[]): string {
  const candidateAnchors = dedupe(anchorTexts).filter((value) => {
    const lower = value.toLowerCase();
    return !CTA_CANDIDATES.includes(lower) &&
      !DETAIL_LABELS.includes(lower) &&
      !lower.includes("meta 广告资料库") &&
      !lower.includes("meta ads library") &&
      !lower.includes("report ad") &&
      !lower.includes("举报广告");
  });

  if (candidateAnchors.length > 0) {
    return candidateAnchors[0];
  }

  const lines = text
    .split(/\r?\n/)
    .map((line) => cleanWhitespace(line))
    .filter(Boolean)
    .filter((line) => !/(started running on|开始投放|library id|广告资料库编号)/i.test(line));

  return lines[0] ?? "";
}

function extractAdvertiserProfileUrl(anchorTexts: string[], hrefs: string[]): string {
  for (let index = 0; index < hrefs.length; index += 1) {
    const href = hrefs[index] ?? "";
    const text = anchorTexts[index] ?? "";
    const lower = text.toLowerCase();
    if (!href) {
      continue;
    }
    if (/[?&]id=\d{5,}/.test(href)) {
      continue;
    }
    if (
      DETAIL_LABELS.includes(lower) ||
      lower.includes("meta 广告资料库") ||
      lower.includes("meta ads library") ||
      lower.includes("report ad") ||
      lower.includes("举报广告")
    ) {
      continue;
    }
    return href;
  }
  return "";
}

function extractDetailUrl(hrefs: string[]): string {
  return hrefs.find((href) => /\/ads\/library\/\?/.test(href) || /[?&]id=\d{5,}/.test(href)) ?? "";
}

function extractCta(snapshot: CardSnapshot): string {
  const candidates = [...snapshot.buttonTexts, ...snapshot.anchorTexts].map(cleanWhitespace);
  for (const candidate of candidates) {
    const lower = candidate.toLowerCase();
    if (CTA_CANDIDATES.includes(lower)) {
      return candidate;
    }
  }
  return "";
}

function extractCopyText(text: string, advertiserName: string, ctaLabel: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) => cleanWhitespace(line))
    .filter(Boolean)
    .filter((line) => line !== advertiserName)
    .filter((line) => line !== ctaLabel)
    .filter((line) => !/(started running on|开始投放|library id|广告资料库编号|see ad details|广告详情)/i.test(line));

  return lines.join("\n");
}

export function normalizeCreativeType(snapshot: Pick<CardSnapshot, "text" | "html" | "imageCount" | "videoCount">): ParsedAdSnapshot["creativeType"] {
  const normalized = `${snapshot.text} ${snapshot.html}`.toLowerCase();
  if (snapshot.videoCount > 0 || /\bvideo\b|视频/.test(normalized)) {
    return "video";
  }
  if (snapshot.imageCount > 1 || /\bcarousel\b|轮播/.test(normalized)) {
    return "carousel";
  }
  if (snapshot.imageCount > 0 || /\bimage\b|图片/.test(normalized)) {
    return "image";
  }
  return "unknown";
}

export function parseEuReachBreakdown(text: string): ParsedAdSnapshot["euReachBreakdown"] {
  const normalizedText = text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/div>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  const lines = normalizedText
    .split(/\r?\n/)
    .map((line) => cleanWhitespace(line))
    .filter(Boolean);

  const results: ParsedAdSnapshot["euReachBreakdown"] = [];

  for (const line of lines) {
    const percentMatch = line.match(/(\d{1,3}(?:\.\d+)?)\s*%/);
    if (!percentMatch) {
      continue;
    }

    const countryMatch = line.match(/^(.+?)\s+(\d{1,3}(?:\.\d+)?)\s*%/);
    if (!countryMatch) {
      continue;
    }

    const countryOrRegion = cleanWhitespace(countryMatch[1]);
    const audienceValueRaw = cleanWhitespace(line.slice(line.indexOf(percentMatch[0]) + percentMatch[0].length));

    results.push({
      countryOrRegion,
      audienceValueRaw,
      audiencePercent: percentMatch[1],
      sourceText: line,
    });
  }

  return results;
}

export function parseAdSnapshot(
  snapshot: CardSnapshot,
  detailText = "",
  detailCopyText = "",
  targetingInfo: Array<{ group: string; location: string; type: string; action: string }> = [],
): ParsedAdSnapshot {
  const mergedText = cleanWhitespace([snapshot.text, detailText].filter(Boolean).join("\n"));
  const adArchiveId = extractAdArchiveId(mergedText, snapshot.anchorHrefs);
  const advertiserName = extractAdvertiserName(snapshot.text, snapshot.anchorTexts);
  const ctaLabel = extractCta(snapshot);
  const delivery = extractDeliveryCountries(mergedText);
  const euReachBreakdown = parseEuReachBreakdown(detailText);

  return {
    adArchiveId,
    advertiserName,
    advertiserProfileUrl: extractAdvertiserProfileUrl(snapshot.anchorTexts, snapshot.anchorHrefs),
    copyText: detailCopyText ? detailCopyText : extractCopyText(snapshot.text, advertiserName, ctaLabel),
    ctaLabel,
    creativeType: normalizeCreativeType(snapshot),
    startDate: extractStartDate(mergedText),
    deliveryScope:
      euReachBreakdown.length > 0 ? "EU" : delivery.deliveryScope,
    deliveryCountriesRaw:
      (euReachBreakdown.length > 0 && (!delivery.deliveryCountriesRaw || /查看位置|see locations/i.test(delivery.deliveryCountriesRaw)))
        ? "European Union"
        : delivery.deliveryCountriesRaw.replace(/(查看位置|see locations)\s*\d*/i, "").trim(),
    detailUrl: extractDetailUrl(snapshot.anchorHrefs),
    euReachBreakdown,
    targetingInfo,
  };
}
