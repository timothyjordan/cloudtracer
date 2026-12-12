# Changelog

## [0.2.1](https://github.com/timothyjordan/cloudtracer/compare/cloudtracer-v0.2.0...cloudtracer-v0.2.1) (2026-12-12)


### Features

* **providers:** expand Shopify CDN CNAME and header test coverage (TJ-2108) ([#62](https://github.com/timothyjordan/cloudtracer/issues/62)) ([0cf1c00](https://github.com/timothyjordan/cloudtracer/commit/0cf1c000fbc73cf0a430b6a14da8c66bf82f7807))
* **telemetry:** migrate CLI, Chrome extension, and site analytics to GA4 (TJ-182) ([#65](https://github.com/timothyjordan/cloudtracer/issues/65)) ([9343799](https://github.com/timothyjordan/cloudtracer/commit/93437997c1be944800fdbca7e63b63b31c6f8957))


### Bug Fixes

* **audit:** resolve weekly audit issues for Vercel DNS and BunnyCDN hosting (TJ-2141) ([#60](https://github.com/timothyjordan/cloudtracer/issues/60)) ([0fbe13a](https://github.com/timothyjordan/cloudtracer/commit/0fbe13a4ad08020ae03da5331590539eeed1aa62))
* **providers:** reject duplicate JSON keys in provider validator (TJ-2120) ([#61](https://github.com/timothyjordan/cloudtracer/issues/61)) ([e4ae07f](https://github.com/timothyjordan/cloudtracer/commit/e4ae07f19fe66c465e73770a3e9046eee101975e))
* **site:** resolve all a14y failures across docs and Cloudflare Worker (TJ-289) ([#57](https://github.com/timothyjordan/cloudtracer/issues/57)) ([ab2856a](https://github.com/timothyjordan/cloudtracer/commit/ab2856a228160521015afa5c035df3af629659d2))
* **worker:** include charset=utf-8 on text/html responses (TJ-289) ([#59](https://github.com/timothyjordan/cloudtracer/issues/59)) ([d4f558e](https://github.com/timothyjordan/cloudtracer/commit/d4f558ec3c21abc3ab6b1b35023602bc877d0754))

## [0.2.0](https://github.com/timothyjordan/cloudtracer/compare/cloudtracer-v0.1.4...cloudtracer-v0.2.0) (2026-12-05)


### ⚠ BREAKING CHANGES

* bump minimum Node.js version from 20 to 22 (TJ-2121) ([#52](https://github.com/timothyjordan/cloudtracer/issues/52))

### Features

* **audit:** unified weekly audit workflow with Linear issue reporting (TJ-2082) ([#48](https://github.com/timothyjordan/cloudtracer/issues/48)) ([6b32a0c](https://github.com/timothyjordan/cloudtracer/commit/6b32a0c3f3b58105719d0effa0ed7024d7421044))
* automated provider-freshness verification harness and drift cadence (TJ-1994) ([#42](https://github.com/timothyjordan/cloudtracer/issues/42)) ([c6c3d71](https://github.com/timothyjordan/cloudtracer/commit/c6c3d71300d730dc9fe1b10589c322d111d68dc4))
* **providers:** implement 11 open provider definition issues (TJ-2109) ([#51](https://github.com/timothyjordan/cloudtracer/issues/51)) ([6914296](https://github.com/timothyjordan/cloudtracer/commit/691429645a903285fef3e67f28ed91a7c1e38774))
* **site:** overhaul landing page, add web scanner & compare page, migrate to Cloudflare Workers (TJ-1998) ([#46](https://github.com/timothyjordan/cloudtracer/issues/46)) ([80378c7](https://github.com/timothyjordan/cloudtracer/commit/80378c7eb313115abb6df348c1f3dfe0af5631a7))


### Bug Fixes

* resolve 2026-12-04 weekly audit failures (TJ-2087) ([#50](https://github.com/timothyjordan/cloudtracer/issues/50)) ([3054479](https://github.com/timothyjordan/cloudtracer/commit/305447902fd47185815ca2ea3c45f5a37bf09c66))
* **ssl:** use CertSpotter CT API with crt.sh fallback (TJ-2080) ([#47](https://github.com/timothyjordan/cloudtracer/issues/47)) ([c68063a](https://github.com/timothyjordan/cloudtracer/commit/c68063a798cb4e1f475260730e90ee0c8e72ca9b))


### Miscellaneous Chores

* bump minimum Node.js version from 20 to 22 (TJ-2121) ([#52](https://github.com/timothyjordan/cloudtracer/issues/52)) ([d790ef1](https://github.com/timothyjordan/cloudtracer/commit/d790ef1179ca171a3159ba5a684b95ebbe43a7df))

## [0.1.4](https://github.com/timothyjordan/cloudtracer/compare/cloudtracer-v0.1.3...cloudtracer-v0.1.4) (2026-11-20)


### Features

* pre-launch Chrome extension and detection accuracy release (TJ-1983) ([#26](https://github.com/timothyjordan/cloudtracer/issues/26)) ([35154a7](https://github.com/timothyjordan/cloudtracer/commit/35154a72b0bed324eb35fc74b7a8f641068cf62c))

## [0.1.3](https://github.com/timothyjordan/cloudtracer/compare/cloudtracer-v0.1.2...cloudtracer-v0.1.3) (2026-11-07)


### Features

* add extension telemetry with a visible toggle and inline notice (TJ-1909) ([#21](https://github.com/timothyjordan/cloudtracer/issues/21)) ([1146a21](https://github.com/timothyjordan/cloudtracer/commit/1146a216e2130970d5be43047bf29f2812c87ac1))
* add shared telemetry core with PostHog and noop adapters (TJ-1907) ([#18](https://github.com/timothyjordan/cloudtracer/issues/18)) ([35f875d](https://github.com/timothyjordan/cloudtracer/commit/35f875d6759afe54e2f080757197c8a1a75608cc))
* cookieless site analytics plus the privacy policy (TJ-1910, TJ-1911) ([#22](https://github.com/timothyjordan/cloudtracer/issues/22)) ([95d11c4](https://github.com/timothyjordan/cloudtracer/commit/95d11c40d573bf9e3a41e5eefb6dac9c17ed066e))
* wire telemetry into the CLI with an opt-out and first-run notice (TJ-1908) ([#20](https://github.com/timothyjordan/cloudtracer/issues/20)) ([6d59a7c](https://github.com/timothyjordan/cloudtracer/commit/6d59a7c6d7f2004783612676aa5fbea61572bf37))

## [0.1.2](https://github.com/timothyjordan/cloudtracer/compare/cloudtracer-v0.1.1...cloudtracer-v0.1.2) (2026-11-06)


### Bug Fixes

* publish from Node 24 and stop drafting the cloudtracer release (TJ-1902) ([#16](https://github.com/timothyjordan/cloudtracer/issues/16)) ([1c49aa3](https://github.com/timothyjordan/cloudtracer/commit/1c49aa3c98158b8904972d669495a045afeb514d))

## [0.1.1](https://github.com/timothyjordan/cloudtracer/compare/cloudtracer-v0.1.0...cloudtracer-v0.1.1) (2026-11-04)


### Features

* release the CLI and the Chrome extension independently (TJ-837) ([#13](https://github.com/timothyjordan/cloudtracer/issues/13)) ([58fb505](https://github.com/timothyjordan/cloudtracer/commit/58fb5053112dd85ad44cb13970775eea4dca38bd))
