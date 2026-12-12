# AIS reliability patch

Source: Open Waters AIS public API documentation, https://openwaters.io/api/ais/ (checked 2026-12-11). Anonymous regional access is supported subject to provider terms and limits. No new credentials or fees are required for this implementation. Coverage is not guaranteed, and terrestrial AIS does not cover the entire ocean.

## Changes
- Initial snapshot failures retry at 15/30/60/120-second intervals. Requests cancel on feed change. Empty valid snapshots remain empty; malformed responses are errors.
- Regional SSE is backed by sequential REST polling; polling failures back off. The worldwide option gradually populates major regions instead of issuing a startup burst. Each request stays within the existing region limits.
- Feed health is checked every five seconds and goes offline when communication is lost or stale. Feed reachability and observation freshness are separate. Static messages cannot create position reports or update their timestamps. No invented timestamps or synthetic fallback.
- Existing assets and rendering modes retained. This patch is not a navigation or enforcement system.

## Actual checks
- 23/23 dependency-free Node tests passed (16 existing, 7 new). Network conditions in the new tests are simulated, not actual live observations.
- Actual REST smoke check failed in this environment due to DNS/network failure (`ENOTFOUND`/fetch failed). npm registry resolution also failed. Production build, Vitest suite, SSE delivery and browser/GPU tests remain unverified.
- Run `CHECK-AIS.bat` first with Node 22.16+. Exit 0 requires at least one recent actual REST observation; exit 2 means reachable but no recent data; exit 1 means request failed. Then run `VERIFY.bat` for the dependency installation, tests and production build. Start via `START.bat` and select Live AIS. Check disconnect and reconnect in the browser. The smoke check does not certify SSE or GPU rendering.
