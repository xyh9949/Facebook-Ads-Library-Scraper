export interface CliOptions {
  keywordsPath: string;
  outputRoot: string;
  maxAds?: number;
  profileDir: string;
  chromeExecutablePath: string;
  headless: boolean;
}

export interface AdRecord {
  keyword: string;
  search_country_code: string;
  search_country_name: string;
  position: number;
  ad_archive_id: string;
  advertiser_name: string;
  advertiser_profile_url: string;
  copy_text: string;
  cta_label: string;
  creative_type: "image" | "video" | "carousel" | "unknown";
  start_date: string;
  delivery_scope: string;
  delivery_countries_raw: string;
  detail_url: string;
  scraped_at: string;
  raw_snapshot_json: string;
}

export interface EuReachBreakdownRecord {
  keyword: string;
  search_country_code: string;
  search_country_name: string;
  ad_archive_id: string;
  position: number;
  country_or_region: string;
  audience_value_raw: string;
  audience_percent: string;
  source_text: string;
  scraped_at: string;
}

export interface TargetingInfoRecord {
  keyword: string;
  search_country_code: string;
  search_country_name: string;
  ad_archive_id: string;
  position: number;
  location_group: string;
  location: string;
  location_type: string;
  action: string;
  scraped_at: string;
}

export interface CardSnapshot {
  domId: string;
  text: string;
  html: string;
  anchorTexts: string[];
  anchorHrefs: string[];
  buttonTexts: string[];
  imageCount: number;
  videoCount: number;
}

export interface ParsedAdSnapshot {
  adArchiveId: string;
  advertiserName: string;
  advertiserProfileUrl: string;
  copyText: string;
  ctaLabel: string;
  creativeType: "image" | "video" | "carousel" | "unknown";
  startDate: string;
  deliveryScope: string;
  deliveryCountriesRaw: string;
  detailUrl: string;
  euReachBreakdown: Array<{
    countryOrRegion: string;
    audienceValueRaw: string;
    audiencePercent: string;
    sourceText: string;
  }>;
  targetingInfo: Array<{
    group: string;
    location: string;
    type: string;
    action: string;
  }>;
}

export interface ScrapeKeywordResult {
  keyword: string;
  searchCountryCode: string;
  searchCountryName: string;
  ads: AdRecord[];
  euBreakdowns: EuReachBreakdownRecord[];
  targetingInfoList: TargetingInfoRecord[];
  summary: {
    seenCards: number;
    writtenAds: number;
    challengeDetected: boolean;
  };
}
