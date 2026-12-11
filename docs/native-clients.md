# Native clients

The daemon boundary is a WebSocket RPC surface, not an internal API, so clients outside this repo exist. This doc records what is out there and what constrains anything that isn't this repo's app.

## Third-party clients

Surveyed 2026-12-09 from GitHub search, fork trees, and the projects' own docs. Stars and push dates are from that date.

| Repo                                                                          | Platform                    | Shape                                                             |
| ----------------------------------------------------------------------------- | --------------------------- | ----------------------------------------------------------------- |
| [gavinguo521/paseo-native](https://github.com/gavinguo521/paseo-native) (24★) | macOS, iOS, iPadOS, watchOS | SwiftUI, one codebase, notarized DMGs, can host the daemon itself |
| [chicagobuss/crusteo](https://github.com/chicagobuss/crusteo) (23★)           | macOS, Windows, Linux       | Rust/GPUI, ships its own protocol-compatible daemon               |
| [gpambrozio/paseo-menubar](https://github.com/gpambrozio/paseo-menubar) (13★) | macOS                       | Swift menu bar, agent status only, deep-links into this app       |
| [cnaron/paseo-mac](https://github.com/cnaron/paseo-mac) (6★)                  | macOS                       | SwiftUI replacement for the Electron window, unsigned zips        |
| [jakubdyszkiewicz/pazedo](https://github.com/jakubdyszkiewicz/pazedo) (6★)    | macOS, Linux                | Fork of the Zed editor used as a daemon client                    |
| [xorpse/paseo-client](https://github.com/xorpse/paseo-client) (1★)            | library                     | Rust SDK for the protocol, no UI                                  |
| [cprecioso/garbeo](https://github.com/cprecioso/garbeo)                       | macOS, iOS                  | SwiftUI, pairing and relay offer handling                         |
| [arfct/visor](https://github.com/arfct/visor)                                 | macOS                       | Notch panel, read-only, request allowlist                         |
| [geesawra/agent-slinger](https://github.com/geesawra/agent-slinger)           | iOS, iPadOS, Mac Catalyst   | Swift, no AppKit target                                           |

Only `paseo-native` publishes signed and notarized builds. The rest are unsigned zips or CI artifacts, and none is in Homebrew or served by a Sparkle appcast, so users install them by hand.

The reason these exist is memory. `cnaron/paseo-mac`'s `PLAN.md` measures Electron at ~1.4 GB and the iOS build on Mac at ~450 MB with a paste-image blocker, against ~80 MB RSS for the SwiftUI client. Treat those as the author's measurements, not ours.

## Upstream's native renderer

`packages/app/gpui/` runs this repo's React Native app in a GPUI window, reusing the RN tree rather than reimplementing the UI. It is opt-in: the README states the normal desktop build remains Electron, the macOS bundle is ad-hoc signed and not notarized, and it connects to a daemon it never starts. `.github/workflows/gpui-nightly.yml` builds it; nothing is published as a release.

The renderer is [getpaseo/react-native-gpui](https://github.com/getpaseo/react-native-gpui), a fork of streetwriters' project. PR #8508 compared four runtimes and chose that one; it also lists production desktop replacement and feature parity as non-goals.

## Constraints on any native client

- **Endpoint.** Direct is `ws://host:port/ws`, default `127.0.0.1:6767`. Relay is `ws(s)://relayHost:port/ws?serverId=&role=client&v=2` wrapping the same app layer in Noise_NK_25519_ChaChaPoly_SHA256 records. Both are in [relay-endpoint-security.md](relay-endpoint-security.md).
- **No wire spec.** There is no published protocol document. Every third-party client reverse-engineered `packages/protocol`, and `cnaron/paseo-mac` says so outright: "based on observation, not documentation. Any protocol update can silently break it." Treat wire drift as the failure mode that matters, not GUI code.
- **No discovery.** `docs/` and `packages/server/src` contain no mDNS, Bonjour, or zeroconf code. A client must be given host:port or a pairing offer.
- **Separate processes.** The daemon is started by the user or by the client itself; a desktop shell that assumes it owns the daemon lifecycle will fight `paseo daemon stop`.

## Searching for these

`paseo` is also a Polkadot testnet. `paseo-runtimes`, `paseo-ahm`, and most `--language=rust` hits are that network, not agent tooling. GitHub's fork API also reports `language: null` for most forks of this repo, so fork language metadata cannot be used to find native clients — inspect trees instead.

## Unverified

- No third-party client has been run against a current daemon. `@getpaseo/server` was 0.20.2 on 2026-12-09; `paseo-native` targets tag `v0.14.0` and `paseo-mac` stopped in July. The measurement that settles drift is connecting each client to a current daemon and logging which RPCs fail.
- `Xenonesis/Kronos` (Tauri shell, 160 paths under `packages/desktop-tauri/`) and `jakiejj/paseo` (353 paths under `rust/crates/`) exist but were not read past their file listings.
- No fork of this repo contains a standalone native app: of 348 fork trees inspected, zero contain `Package.swift`, an `.xcodeproj`, or `.swift` outside Expo's iOS modules.
