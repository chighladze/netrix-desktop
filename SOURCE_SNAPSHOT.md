# Netrix Console 0.3.0-beta.14 source candidate

The unsigned Windows x64 candidate was built from commit `02605954ca68c5469887a52c51bb644054f9dfac`. The complete `frontend/`, `backend-rs/` and `src-tauri/` trees and both root npm files match that build source. The public repository maintains its own development guides and Windows CI. Its history begins with the [beta.8 source snapshot](https://github.com/chighladze/netrix-desktop/tree/v0.3.0-beta.8).

The table identifies the candidate files under test. Rebuilding locally can produce different hashes. The [beta.13 release](https://github.com/chighladze/netrix-releases/releases/tag/v0.3.0-beta.13) and its [matching source](https://github.com/chighladze/netrix-desktop/tree/v0.3.0-beta.13) remain available.

| Windows x64 candidate | Bytes | SHA-256 |
| --- | ---: | --- |
| Lightweight | 9,221,989 | `285990cb8b683da8a3ec3c210bc88b00cd2848eeb32c449e0f9f89b04bcb0e08` |
| Offline Full | 306,924,788 | `094b57ff1278a18b37d46225ca65fd00407261c86d92d5d020cfb7ad6314b717` |
| Portable ZIP | 10,131,962 | `bca281c020b438be85d598aa4887334aa7c90b198463a9cb3deadfbd388dd5aa` |

See the [Windows build guide](docs/build_instructions.md) and [Portable backup recovery test](docs/TESTING.md#portable-backup-recovery). Save an encrypted backup before testing an upgrade.

The public source workflow scans with Gitleaks 8.30.1. Its fixture-specific
exceptions cover upstream russh test keys, the RFC 6455 example WebSocket nonce
and a static JWT decoder example. The exceptions are listed in
[`.gitleaksignore`](.gitleaksignore).
