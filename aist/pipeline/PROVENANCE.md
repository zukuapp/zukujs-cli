# ZGIS for ZUKU Aist

The CLI uses an unmodified copy of the [ZGIS SDK 27.261207.3](https://git.zuku.kr/open-source/downloads/zgis-sdk-27.261207.3.tgz) in `vendor/zgis/`. To reproduce it, verify the archive and extract its contents with the top-level `package/` prefix removed.

| Input | SHA-256 | Rights and use |
| --- | --- | --- |
| SDK archive | `888aeb81963808a679053e462dc6793bc056ed0d92135a1b9e4c3ab86424d134` | MIT. Local compiler, package verification, testing, player and API reference for prompt instructions. See [license](vendor/zgis/LICENSE) and [Rust notices](vendor/zgis/THIRD_PARTY_NOTICES). |
| Star collector example, UTF-8 `demoText` from `game.mjs` | `41ce582ed1a18a061f661a9380546d710a8d0c2d54146676343b8e919b56f015` | Original synthetic example, Apache-2.0. Offline demo and regression tests. |
| Game generation instructions, UTF-8 `instructions` from `game.mjs` | `65ea42f7e84d0cd50b81150dd077f5961705fddd4ffd07b7b9aae7295530ffe0` | Original instructions, Apache-2.0. Sent to the selected provider with the game description when the user requests generation. |

The SDK archive includes compatibility code for unrelated commands. The local game builder calls only the versioned SDK compiler, test runner, package builder, inspector, headless VM and static web exporter. It generates a fresh development signing key per build and retains the public verification key in `dist/public.pem`. Each local build has its own game ID, key and SHA-256. The exported player includes the upstream notices.

Run `node --test test/pipeline.test.mjs` in this folder with Node.js 22.15 or later to verify the offline flow. The tests use synthetic data only.
