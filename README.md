# PathVirgil

**Offline-first, multilingual tourist-safety Progressive Web App (PWA)**

[![Live app](https://img.shields.io/badge/Live%20App-Cloudflare%20Pages-orange)](https://pathvirgil.pages.dev/)

PathVirgil is a TravelTech project built for the **Bits and Bytes Hackathon at IIITDM Kancheepuram**, where it reached the **final round in the TravelTech domain**. It addresses the challenge of communicating timely, localized safety information to tourists during extreme-weather events.

The application brings together official weather alerts, forecasts, emergency guidance and community-reported hazards in an installable web experience designed to remain useful when connectivity is limited.

## Highlights

- **Offline-ready PWA:** Caches the application shell and selected safety information after an online setup. Users can save an Offline Kit and queue incident reports locally.
- **Multilingual safety guidance:** Offers 15 selectable languages, with essential emergency guidance localized. Some non-critical interface text may fall back to English; translations require further review.
- **Weather and official alerts:** Integrates forecast information from Open-Meteo / MET Norway and NDMA SACHET CAP alerts for the pilot location.
- **Community incident reporting:** Lets users submit hazard reports with location details and optional photos. Reports can be queued in IndexedDB while offline and uploaded after connectivity returns.
- **Moderation workflow:** Provides protected reviewer tools to assess reports before reviewed community cautions are published.
- **Situational context:** Includes timestamped weather imagery and map-based information such as nearby hospitals and police locations.

## Screenshots and demo

Add current screenshots or a short product walkthrough here. Capture the interface at phone-sized dimensions as well as desktop so visitors can quickly understand the mobile experience.

**Live application:** https://pathvirgil.pages.dev/

## Technology

- **Client:** Progressive Web App, service worker, IndexedDB
- **Backend / hosting:** Cloudflare Pages and Workers
- **Database:** Cloudflare D1
- **External data:** Open-Meteo, MET Norway, NDMA SACHET, EUMETSAT and OpenStreetMap data

## Offline behaviour

PathVirgil is not fully independent of connectivity. After the user opens the app online and successfully saves the Offline Kit, selected guidance, contacts and previously downloaded information can remain available offline. Incident reports can be queued locally.

Live weather updates, new official alerts, fresh map/geocoding requests, server-side moderation and report uploads require an internet connection. Cached information can become stale, so users should check its source and last-updated time. Browser storage may be cleared, and emergency calls still require cellular connectivity.

## Run locally

### Requirements

- Node.js 24 recommended
- pnpm 11.25.0 (the repository pins this version)

### Install and validate

```bash
corepack enable
corepack prepare pnpm@11.25.0 --activate
pnpm install --frozen-lockfile
pnpm offline:build
pnpm test
pnpm typecheck
pnpm build
```

Start the development server:

```bash
pnpm dev
```

Use the repository's deployment and database documentation for local D1 bindings, migrations and environment configuration. Do not create a replacement Cloudflare Pages project or D1 database when updating the existing deployment.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Testing](docs/TESTING.md)
- [Evaluation](docs/EVALUATION.md)
- [Privacy](docs/PRIVACY.md)
- [Dependencies and data sources](docs/DEPENDENCIES.md)
- [Pages deployment](docs/PAGES_DEPLOYMENT.md)

## Limitations and safety

PathVirgil is a hackathon prototype, not an emergency-response service and not a guarantee that any route or location is safe. Follow current instructions from local authorities.

Community reports are not official government alerts. A moderation review means a report has been examined; it does not independently prove that an incident occurred. The optional image classifier is experimental and cannot establish authenticity, location or time. The current data coverage is limited to the configured pilot location, not worldwide.

Offline access depends on a successful prior setup and browser storage retention. Background push alerts, guaranteed background synchronization while the app is closed, emergency dispatch, verified safe routing and nationwide shelter coverage are not implemented.

## Acknowledgements

PathVirgil uses open-source libraries and external data services. See [DEPENDENCIES.md](docs/DEPENDENCIES.md) for the project's dependency and API disclosures.
