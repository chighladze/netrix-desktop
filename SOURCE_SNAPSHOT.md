# Netrix Console 0.3.0-beta.14 source

The [release metadata](https://github.com/chighladze/netrix-releases/releases/download/v0.3.0-beta.14/release.json) identifies the build commit as `02605954ca68c5469887a52c51bb644054f9dfac`. The [public source tag](https://github.com/chighladze/netrix-desktop/tree/v0.3.0-beta.14) matches that build in `frontend/`, `backend-rs/`, `src-tauri/`, `package.json` and `package-lock.json`. The public repository maintains its own guides, Windows CI and commit history.

These SHA-256 digests identify the unsigned [Windows x64 prerelease](https://github.com/chighladze/netrix-releases/releases/tag/v0.3.0-beta.14). A local rebuild can produce different hashes. [Download the checksum manifest](https://github.com/chighladze/netrix-releases/releases/download/v0.3.0-beta.14/installer-hashes.sha256).

| Windows x64 download | Bytes | SHA-256 |
| --- | ---: | --- |
| Lightweight | 9,221,989 | `285990cb8b683da8a3ec3c210bc88b00cd2848eeb32c449e0f9f89b04bcb0e08` |
| Offline Full | 306,924,788 | `094b57ff1278a18b37d46225ca65fd00407261c86d92d5d020cfb7ad6314b717` |
| Portable ZIP | 10,131,962 | `bca281c020b438be85d598aa4887334aa7c90b198463a9cb3deadfbd388dd5aa` |

## Windows checks

Automated checks ran under standard accounts on Windows 10 Enterprise LTSC virtual machines (build 19044). Offline Full installed WebView2 without network access. Lightweight installed with an existing runtime and downloaded a Microsoft-signed runtime on a clean system. An installed beta.13 workspace retained its host and Vault after upgrading.

Portable reopened an encrypted workspace on a second Windows installation with a different user account and drive letter. Both virtual machines ran on the same physical host. Initial setup on a writable virtual exFAT disk displayed the NTFS requirement and left the Data folder empty.

See the [Windows build guide](docs/build_instructions.md) and [Portable backup recovery test](docs/TESTING.md#portable-backup-recovery). Save an encrypted backup before upgrading.

The public source workflow scans with Gitleaks 8.30.1. Its fixture-specific
exceptions cover upstream russh test keys, the RFC 6455 example WebSocket nonce
and a static JWT decoder example. The exceptions are listed in
[`.gitleaksignore`](.gitleaksignore).
