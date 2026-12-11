# Provider-subagent golden payloads

Real `agent.provider_subagents.*` traffic, checked in byte-for-byte so a contract change
fails a build in every repo that copies them, instead of being caught by an audit later.
The native client (`paseo-native`) keeps an identical copy under `AppTests/Fixtures/`.

**These files are data, not source.** Do not reformat, pretty-print, re-serialize or
hand-edit them: `SHA256SUMS` is what proves the two repos hold the same bytes, and the
formatter would silently break it. `packages/protocol/tests/fixtures/provider-subagents/`
is in `.oxfmtrc.json`'s `ignorePatterns` for that reason. To add a capture, add the raw
bytes and regenerate the manifest (below); never edit one that already exists.

## Files

| File | Kind | What it pins |
|---|---|---|
| `provider-subagent-list.json` | captured (daemon 0.20.2) | `agent.provider_subagents.list.response` with 10 `pi` rows: 9 `completed` with `capabilities: []`, 1 `running` with `["stop","background"]`; `cwd: null` and `toolCallId === id` on every row; no `controlChannel` key anywhere (the capture predates v0.21.0) |
| `provider-subagent-control-success.json` | captured (R2, daemon 0.20.2) | `control.response` for a successful `stop`. Returns the provider's **pre-action** state, so `status` is still `running`. No `accepted`/`error`/`code`/`reason` — success carries none of them |
| `provider-subagent-control-refusal.json` | captured | A provider refusal: `ok: false`, a prose `reason`, and **no `code`** — the refusal was the provider's, not the daemon's |
| `provider-subagent-control-refusal-coded.json` | captured | A daemon refusal: `ok: false` with `code: "subagent_missing"`, which is the only kind of refusal a client may branch on |
| `provider-subagent-statuses.json` | hand-built | The status vocabulary: the four protocol values plus two wire values outside it (`errored`, `""`). The protocol schema rejects the latter two; a client is expected to keep them verbatim and render "unknown" |

The two refusal files and the success file predate `accepted`/`error`
(`COMPAT(control-envelope)`), so the conformance test parses each of them both as
captured and with the envelope added. That is the point of keeping the older bytes:
they are what an old daemon still sends.

## Verifying the sha256 manifest

`SHA256SUMS` is `shasum -a 256` output — `<64 hex>  <filename>`, one payload per line,
sorted by filename. It covers the payloads only, never itself or this README.

In this repo, from the fixture directory:

```sh
cd packages/protocol/tests/fixtures/provider-subagents && shasum -a 256 -c SHA256SUMS
```

In `paseo-native` (the sibling checkout — the copies are what gets checked, not this repo's
originals). Either copy `SHA256SUMS` next to them and run `shasum -a 256 -c SHA256SUMS` from
there, or check against this repo's manifest directly:

```sh
cd AppTests/Fixtures && shasum -a 256 -c ../../../paseo/packages/protocol/tests/fixtures/provider-subagents/SHA256SUMS
```

Both print `provider-subagent-*.json: OK` per file and exit non-zero on the first
mismatch. `packages/protocol/tests/provider-subagent-fixtures.test.ts` recomputes the
same digests, and additionally fails when a payload exists that the manifest does not
list (or the reverse), so an added file cannot skip the check.

Regenerating after an intentional capture change:

```sh
cd packages/protocol/tests/fixtures/provider-subagents && LC_ALL=C shasum -a 256 *.json > SHA256SUMS
```

Then copy both the payloads and `SHA256SUMS` to the native repo in the same commit that
changes them here.
