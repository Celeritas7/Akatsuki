# T2 — Solitro real service-contract pilot (isolated)

## Selection and boundaries

T1 PR #61 merged; Akatsuki main `b0b330dde1f253857c75566c8e63f7c482fb2ae1`, build R085-R3A. Revised roadmap permits one first service based on API readiness (Shared Vocabulary or Solitro). No actual live credential, publication, registry activation or installation is authorized.

- Shared Vocabulary: Catalyst main `42ec4a3c84279ee2b391dc73541c7c6b27613272`, F1A describes planned `lex-v1` routes, F1B SQL is deny-by-default foundation only. No implemented lex-v1 API found in that repository. Keep it proposed; no substitute service or importer is built in Akatsuki.
- Solitro: `Celeritas7/transit-atlas` main `08b2275b66d81927e24f1035e5221d129218bfaf`, application 0.7.10; [Phase 5 API](https://github.com/Celeritas7/transit-atlas/blob/08b2275b66d81927e24f1035e5221d129218bfaf/docs/phase-5-api.md), [B3 preparation](https://github.com/Celeritas7/transit-atlas/blob/08b2275b66d81927e24f1035e5221d129218bfaf/docs/phase-b3-controlled-installation.md). Its actual v1 HTTP handler, generated engine, service adapter and server-consumer example exist. Exact main [app and database checks](https://github.com/Celeritas7/transit-atlas/actions/runs/46402026935) passed, including 389 app tests, real client/handler tests and native database authorization checks. This is repository evidence, not hosted activation. B3 hosted installation and optional shared API remain separately gated.
- Setu main `74b1c929f673899040728ff98fbca68655e593c7` is a plausible later transport consumer, but no real Setu server adapter is asserted or added. Use Solitro's existing server-consumer example as the single isolated pilot consumer. Do not expose server credentials in a browser or create another backend to force the pilot.

## Narrow proposed metadata

| Field | Pilot value |
| --- | --- |
| Service / contract | solitro / solitro-stations-v1 |
| Registry version / API envelope | 1.0.0 (proposed registry mapping) / 1.0 (actual provider API) |
| Consumer key | solitro-pilot (test-only example) |
| Registry operation / actual provider scope | stations.read / stations:read |
| Required auth label | scoped-server-credential (mapped to the provider's opaque server-only token) |
| Read | GET /functions/v1/transit-atlas-client/v1/stations with networkId, exact published revision and optional q |
| Compatibility | [1.0.0, 2.0.0), read-only, no offline fallback or implicit authorization |
| Service state | Implemented in repository; hosted availability unknown, optional deployment deferred |

The shared proposed specification is `tests/fixtures/t2-solitro-stations.json`. It describes only station lookup, not the full API, does not advertise a working hosted URL, does not include any credential, network identifier, or live health observation. API version and published network revision are distinct. A compatible declaration or approved registry request never supplies a token. The provider verifies its own credential, scope, current membership and publication. The registry must not proxy data or issue a service credential. The browser owner path is separate and not part of this pilot.

## Isolated implementation verification

The four exact pinned provider implementation files are test-only snapshots under `.github/fixtures/t2-solitro/`, kept out of product imports and separate from web application assets. Manifest records source paths, Git blob SHA and size. Tests independently verify the source bytes. Snapshots avoid an authenticated cross-repository checkout or new CI secret; there is no runtime provider fork, build, cache or dependency. Update only by a future deliberate provider-contract review, not by automatic sync. No provider source configuration, data or credentials are copied.

- `tests/solitro-service-pilot.test.cjs` exercises actual provider code and the actual example client with in-process Fetch and a synthetic independent service resolver. It uses only built-in demo network data, a fake credential and .invalid hosts. Confirm direct station lookup, exact publication/revision response, metadata-only health, unauthenticated and browser denial, credential hash, station scope, wrong network, expiry, revoked credential, backend failure and no fallback. Akatsuki's actual compatibility evaluator sees the narrow metadata; compatibility does not grant actual access. The synthetic resolver does not consult registry metadata.
- `tests/contract-registry-t2.sql` runs actual registry registration, draft/review/publication, request/approval, dependency, exact specification digest, activity and other-owner denial in the existing disposable PostgreSQL CI. The contract text comes from the same fixture. This isolated registry publication is not a production publication; no health event is fabricated. The Node service test and SQL registry test are complementary, not a single hosted end-to-end transaction. Solitro's existing database checks provide provider resolver implementation evidence; the new Node resolver is synthetic, not actual deployed Supabase authentication.

## Disposition and remaining gates

T2 isolated pilot is complete only after exact PR head checks pass. Live service acceptance remains **NO-GO**. Do not install the Solitro schema, enable its optional API, publish a network, mint a credential, request production access, write to Supabase, change source-app permissions, or perform PC recovery in this phase. Any eventual live pilot must verify deployed function and Auth, independently authorized station-only server credential, exact owner/revision, cross-owner denial/revocation and a single approved real consumer. Do not make Setu or another browser app store an opaque server credential; choose a suitable approved server-side consumer or separately review the provider's owner-auth path. The T1 Chatak/Cost account lifecycle finding remains open; fix before live cross-account acceptance. Physical-device and security gates remain separate. Manual merge only.
