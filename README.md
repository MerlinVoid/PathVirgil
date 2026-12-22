# PathVirgil

**Offline-first, multilingual tourist-safety Progressive Web App (PWA) for extreme-weather events.**

*Travel with clarity, even in uncertainty.*

[![Live app](https://img.shields.io/badge/Live%20App-Cloudflare%20Pages-orange)](https://pathvirgil.pages.dev/)
![PWA](https://img.shields.io/badge/PWA-Offline--First-2563eb)
![Database](https://img.shields.io/badge/Database-Cloudflare%20D1-f59e0b)
![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13.0-339933)

---

## Overview

PathVirgil is a TravelTech web application designed to help travelers make informed safety decisions during extreme weather. Built for the **Bits and Bytes Hackathon at IIITDM Kancheepuram**—where it reached the **final round in the TravelTech domain**—it unifies official weather alerts, forecasts, localized emergency guidance, nearby assistance, and moderated community hazard reports in a single installable PWA.

Because extreme weather often disrupts mobile networks, PathVirgil prioritizes keeping essential guidance, saved emergency information, and offline report queuing usable when connectivity is limited.

**Try the live app:** [https://pathvirgil.pages.dev/](https://pathvirgil.pages.dev/)

## Problem Statement

Tourists caught in severe weather face compounded challenges that general weather apps rarely solve together:

- **Unfamiliar surroundings** — difficulty locating nearby hospitals, police stations, and local emergency contacts.
- **Language barriers** — critical alerts and safety instructions are frequently published only in regional or English text.
- **Unreliable connectivity** — network outages and congestion cut off cloud-only apps when information matters most.
- **Fragmented and unverified reports** — travelers struggle to separate official government bulletins from unverified crowdsourced claims.

## Key Features

- **Offline-first PWA:** Uses a versioned service worker and IndexedDB so users who complete an initial online setup can save an **Offline Kit** (guidance, contacts, pilot map data, and last fetched snapshots) and queue incident reports while disconnected.
- **Multilingual safety guidance (15 languages):** Provides full interface localization in **English, Hindi, Tamil, and French**, plus localized safety guidance and high-impact warning labels in **11 additional languages** (Telugu, Kannada, Malayalam, Bengali, Marathi, Gujarati, Punjabi, Spanish, German, Arabic, and Japanese). Non-critical labels fall back to English where untranslated.
- **Weather forecasts & official alerts:** Combines current/48-hour forecast estimates from **Open-Meteo** (with **MET Norway** fallback), **NDMA SACHET CAP** official bulletins for the pilot region, and timestamped **EUMETSAT** infrared satellite imagery.
- **Nearby help & pilot map:** Displays an interactive **Leaflet** map with bundled OpenStreetMap pilot data for nearby hospitals and police stations, alongside emergency contact numbers.
- **Community incident reporting:** Lets users submit hazard reports (location details and optional photo evidence). Reports are stored locally in IndexedDB with a UUID and private receipt when offline, and uploaded once connectivity returns.
- **Protected moderation workflow:** Incoming reports remain pending and excluded from public feeds until a configured reviewer assesses them. App-reviewed publication requires explicit independent-evidence attestation and records an audit trail in D1.
- **Optional on-device image screening:** Integrates an experimental **Transformers.js / ONNX Runtime** WASM worker for client-side image metadata and screening hints. Its scores never authorize server-side status changes.

## Screenshots

No product screenshots are currently checked into this repository. To inspect the mobile and desktop experience directly, open the [live application](https://pathvirgil.pages.dev/).

*(If you fork or extend this project, recommended captures are a 360×800 / 390×844 phone view and a desktop view showing alerts, multilingual guidance, nearby help, and the offline report queue.)*

## How It Works

1. **Initial online visit:** The service worker precaches the local application shell (`public/app/`), while the client fetches live forecasts, alerts, and satellite frames from `/api/*`.
2. **Offline preparation:** Users can save an Offline Kit to IndexedDB. Readiness checks verify cached assets and perform an IndexedDB read/write probe rather than relying only on `navigator.onLine`.
3. **Offline incident queuing:** New reports and optional photo blobs are written to IndexedDB before any network call. When open and connected again, the client retries uploads using a UUID and private 256-bit receipt; the server stores only the receipt hash with a unique `(client_id, receipt_hash)` index to prevent duplicate submissions.
4. **Review and publication:** Moderators review pending reports, check EXIF/duplicate signals, and publish cautions atomically with audit logs in Cloudflare D1. Expired alerts and cautions are filtered out of public listings.

```mermaid
flowchart LR
    U["Traveler (Browser / Installed PWA)"]
    subgraph Client["Offline-Capable Client"]
        UI["ES Modules + Leaflet Map + 15-Locale Guidance"]
        SW["Versioned Service Worker (App Shell Cache)"]
        IDB["IndexedDB (Snapshots, Outbox & Receipt)"]
        ML["Optional ONNX WASM Worker (Experimental)"]
    end
    subgraph Edge["Cloudflare Pages & Workers"]
        API["Pages Functions / Worker API (/api/*)"]
        D1[("Cloudflare D1 (Drizzle SQLite)")]
        R2[("Private Photo Storage (R2 / D1)")]
    end
    subgraph Ext["External Data Sources"]
        WX["Open-Meteo & MET Norway"]
        CAP["NDMA SACHET (CAP / RSS)"]
        SAT["EUMETSAT (IR Imagery)"]
        OSM["OpenStreetMap"]
    end

    U --> UI
    UI <--> SW
    UI <--> IDB
    UI -.-> ML
    UI <-->|HTTPS| API
    API <--> D1
    API <--> R2
    API --> WX
    API --> CAP
    API --> SAT
    UI -.->|Online Tiles| OSM
```

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend & Offline** | Vanilla ES modules, HTML, responsive CSS, Leaflet 1.9.4, Service Worker, IndexedDB, Web App Manifest |
| **Backend & Hosting** | Cloudflare Pages, Cloudflare Pages Functions (`functions/api/[[path]].ts`), Cloudflare Workers, Vinext / Vite / React / Next.js starter build tooling |
| **Database & Storage** | Cloudflare D1 (SQLite) with Drizzle ORM / Drizzle Kit migrations; private photo storage via Cloudflare R2 (or D1-backed photo schema) |
| **External Data & Parsing** | Open-Meteo, MET Norway, NDMA SACHET CAP/RSS (`fast-xml-parser`), EUMETSAT, OpenStreetMap (ODbL), `exifr` (photo metadata) |
| **Optional Client ML** | `@huggingface/transformers` (Transformers.js 3.8.1), ONNX Runtime WASM (`onnx-community/ai-image-detection-ONNX`) |
| **Testing & Tooling** | Node.js built-in test runner (`tsx`), `happy-dom`, `fake-indexeddb`, TypeScript, ESLint, Wrangler 4 |

## Offline Behaviour

PathVirgil is **offline-capable after an initial online setup**, not completely independent of connectivity.

| Available offline (after setup) | Requires connectivity |
| --- | --- |
| Cached app shell & emergency guides | Live weather forecasts & radar/satellite frames |
| Saved emergency contacts & pilot place list | New official NDMA SACHET alerts |
| Last fetched source snapshots (marked stale when outdated) | Fresh map tiles & online geocoding |
| Local report drafting & IndexedDB outbox queuing | Uploading queued reports & server-side moderation |
|  | Placing cellular emergency calls (requires mobile network) |

## Local Setup & Development

### Requirements

- **Node.js** `>=22.13.0` (Node 24 recommended)
- **pnpm** `11.25.0` (pinned via `packageManager` in `package.json`)

### Install, Build & Validate

```bash
corepack enable
corepack prepare pnpm@11.25.0 --activate
pnpm install --frozen-lockfile

pnpm offline:build   # Copy vendor assets and generate the service worker
pnpm test            # Run the Node test suite
pnpm typecheck       # Run TypeScript checks (tsc --noEmit)
pnpm build           # Build the framework output
```

### Start Local Development Server

```bash
pnpm dev
```

For local D1 bindings, migrations, environment variables, and deployment guidance, see [Pages deployment](docs/PAGES_DEPLOYMENT.md). Do not create a replacement Cloudflare Pages project or D1 database when updating the existing deployment.

## Limitations & Pilot Scope

- **Pilot geography:** Local emergency contacts, map extracts, and help-place data are scoped specifically to **Mamallapuram (Chengalpattu district, Tamil Nadu, India)**—not worldwide or nationwide coverage.
- **Prototype status:** PathVirgil is a hackathon prototype, not an operational emergency-dispatch service and not a guarantee that any route or location is safe. Always follow instructions from local authorities.
- **Community reports vs. official warnings:** Community submissions are not government alerts. "App-reviewed" means a moderator examined a report; it does not independently prove an incident occurred.
- **Translation review:** Safety translations outside the original drafts require review by fluent speakers and local emergency authorities before real-world reliance. See [Translation review](docs/PATHVIRGIL_TRANSLATION_REVIEW.md).
- **Experimental ML:** The optional image classifier outputs raw model scores and cannot establish authenticity, location, or time. C2PA verification and reverse-image search are not implemented.
- **Platform constraints:** Cached data can become stale or be cleared by the browser. Background push notifications, guaranteed background sync while the app is closed, and verified safe routing are not implemented.

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — components, offline lifecycle, moderation, and source update rules
- [Testing](docs/TESTING.md) — automated and manual verification details
- [Evaluation](docs/EVALUATION.md) — project evaluation notes
- [Privacy](docs/PRIVACY.md) — location, receipts, photos, and data handling
- [Dependencies & data sources](docs/DEPENDENCIES.md) — licenses, API attributions, and model disclosures
- [Pages deployment](docs/PAGES_DEPLOYMENT.md) — Cloudflare Pages and D1 setup/update workflow
- [Translation review](docs/PATHVIRGIL_TRANSLATION_REVIEW.md) — scope and review status for localized safety text
- [Submission details](docs/SUBMISSION.md) — hackathon submission summary

## Hackathon Context & Acknowledgements

Built for the **Bits and Bytes Hackathon at IIITDM Kancheepuram** (TravelTech domain, final round).

PathVirgil builds on open-source software and public meteorological/mapping data from OpenStreetMap contributors, NDMA SACHET, Open-Meteo, MET Norway, EUMETSAT, IMD Chennai, and ERSS/Chengalpattu district sources. See [DEPENDENCIES.md](docs/DEPENDENCIES.md) for full attribution and licensing disclosures.
