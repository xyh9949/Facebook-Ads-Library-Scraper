# Facebook Ads Library Scraper

基于 Playwright + TypeScript 的 Facebook 广告资料库爬虫，用于抓取竞品广告投放数据。

## 功能特性

- 🔍 按关键词批量搜索 Facebook 广告资料库
- 🌍 支持指定国家/地区搜索（200+ 国家代码）
- 📊 自动提取广告文案、CTA、投放日期、受众定位等字段
- 📄 支持**摘要聚合广告**（同一广告主多条广告版本自动展开提取）
- 🗂️ 自动展开"广告信息公示（按地区）"面板，提取受众表格数据
- 📁 输出为结构化 CSV，每次运行自动创建带时间戳的目录

## 环境要求

- **Node.js** ≥ 18
- **Google Chrome** 浏览器
- **Windows / macOS / Linux**

## 安装

```bash
npm install
```

## 运行

### 基础用法

```bash
npm run scrape -- --keywords ./keywords.txt --out ./output
```

### 指定国家

使用 `--country` 参数指定搜索的国家/地区代码（ISO 3166-1 alpha-2），多个国家用逗号分隔：

```bash
# 单个国家
npm run scrape -- --keywords ./keywords.txt --out ./output --country FR

# 多个国家
npm run scrape -- --keywords ./keywords.txt --out ./output --country FR,DE,US

# 不指定则搜索所有支持的国家
npm run scrape -- --keywords ./keywords.txt --out ./output
```

常用国家代码示例：

| 代码 | 国家 | 代码 | 国家 |
|------|------|------|------|
| US | 美国 | GB | 英国 |
| FR | 法国 | DE | 德国 |
| JP | 日本 | KR | 韩国 |
| AU | 澳大利亚 | CA | 加拿大 |
| SG | 新加坡 | HK | 中国香港 |
| TW | 中国台湾 | IN | 印度 |
| IT | 意大利 | ES | 西班牙 |
| OM | 阿曼 | AE | 阿联酋 |
| SA | 沙特阿拉伯 | BR | 巴西 |

> 完整列表请参阅 `src/facebook/countries.ts`

## 全部参数

| 参数 | 必填 | 默认值 | 说明 |
|------|------|--------|------|
| `--keywords` | ✅ | — | 关键词文件路径（`.txt` 每行一个关键词，或 `.csv` 含 `keyword` 列） |
| `--out` | ✅ | — | 输出目录根路径 |
| `--country` | — | 所有国家 | 搜索的国家代码，多个用逗号分隔（如 `FR,DE,US`） |
| `--max-ads` | — | 无限制 | 每个关键词最多抓取的广告数量 |
| `--profile-dir` | — | `.chrome-profile` | Chrome 持久化用户数据目录（用于保持登录状态） |
| `--chrome` | — | `C:\Program Files\Google\Chrome\Application\chrome.exe` | Chrome 可执行文件路径 |
| `--headless` | — | `false` | 是否以无头模式运行（`true` / `false`） |

## 关键词文件格式

### TXT 格式（每行一个关键词）

```
Wall Paneling
Hotel Furniture
Luxury Bathroom
```

### CSV 格式（含 keyword 列）

```csv
keyword
Wall Paneling
Hotel Furniture
Luxury Bathroom
```

## 输出说明

每次运行会在 `--out` 目录下创建一个带时间戳的子目录（如 `2026-05-16T11-30-00Z/`），包含以下文件：

### `ads.csv` — 广告主数据

| 字段 | 说明 |
|------|------|
| `keyword` | 搜索关键词 |
| `search_country_code` | 搜索的国家代码 |
| `search_country_name` | 搜索的国家名称 |
| `position` | 搜索结果中的位置序号 |
| `ad_archive_id` | Facebook 广告资料库编号 |
| `advertiser_name` | 广告主名称 |
| `advertiser_profile_url` | 广告主主页链接 |
| `copy_text` | 广告文案 |
| `cta_label` | CTA 按钮文案（如 "Shop Now"） |
| `creative_type` | 素材类型（`video` / `image` / `carousel` / `unknown`） |
| `start_date` | 投放开始日期 |
| `delivery_scope` | 投放范围（`EU` / `COUNTRY_OR_REGION`） |
| `delivery_countries_raw` | 投放国家/地区原始文本 |
| `detail_url` | 广告详情页链接 |
| `scraped_at` | 抓取时间 |

### `eu_reach_breakdown.csv` — 欧盟受众触达分布

| 字段 | 说明 |
|------|------|
| `ad_archive_id` | 关联的广告编号 |
| `country_or_region` | 国家/地区 |
| `audience_percent` | 受众占比 |
| `audience_value_raw` | 原始受众数据 |

### `targeting_info.csv` — 受众定向信息

| 字段 | 说明 |
|------|------|
| `ad_archive_id` | 关联的广告编号 |
| `location_group` | 定向分组 |
| `location` | 地区 |
| `location_type` | 地区类型 |
| `action` | 定向行为（包含/排除） |

### `run_summary.json` — 运行概览

包含本次运行的参数、关键词列表、每个关键词的抓取统计等元信息。

## 使用技巧

### 首次运行

首次运行时会打开 Chrome 窗口，请手动完成以下操作：

1. 登录 Facebook 账号
2. 通过可能出现的验证（如手机验证码）
3. 关闭 Cookie 提示弹窗

之后的运行会复用 `--profile-dir` 中保存的登录状态。

### 反爬注意事项

- 建议使用 `--headless false`（默认）运行，模拟真实浏览器行为
- 避免短时间内大量请求，Facebook 可能触发人机验证
- 如遇验证码，在浏览器中手动完成即可，脚本会自动继续

## 技术栈

- **Playwright** — 浏览器自动化
- **TypeScript** + **tsx** — 运行时
- **Node.js** — 文件 I/O 和 CSV 输出
