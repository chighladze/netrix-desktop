# Netrix Console

A free, MIT-licensed desktop workspace for SSH, Telnet, Serial and SFTP.
Keep connections, terminals, files, snippets and network maps on your computer.

[![Netrix demo preview showing side-by-side terminal sessions](https://netrix-console.com/media/terminaltrove/netrix-preview.gif)](https://netrix-console.com/media/terminaltrove/netrix-preview.mp4)

This branch prepares [beta.15 SSH compatibility](docs/SSH_COMPATIBILITY.md). The downloads below refer to the previous release.

**Netrix Console 0.3.0-beta.14** is an unsigned Windows x64 prerelease. Export an encrypted backup before upgrading.

**[Download Lightweight for Windows x64 (9.2 MB)](https://github.com/chighladze/netrix-releases/releases/download/v0.3.0-beta.14/Netrix_0.3.0-beta.14_x64-lightweight-setup.exe)** · [Offline Full with WebView2 (306.9 MB)](https://github.com/chighladze/netrix-releases/releases/download/v0.3.0-beta.14/Netrix_0.3.0-beta.14_x64-offline-full-setup.exe) · [Portable ZIP (10.1 MB)](https://github.com/chighladze/netrix-releases/releases/download/v0.3.0-beta.14/Netrix_0.3.0-beta.14_x64-portable.zip)

[Watch the full 24-second demo](https://netrix-console.com/media/terminaltrove/netrix-preview.mp4) · [Website](https://netrix-console.com) · [Build from source](docs/build_instructions.md) · [Customize Netrix](docs/CUSTOMIZATION.md) · [Report a bug](https://github.com/chighladze/netrix-releases/issues/new?template=bug-report.yml)

![Windows checks](https://github.com/chighladze/netrix-desktop/actions/workflows/windows.yml/badge.svg)

## Install and run

1. Choose **Lightweight** for most Windows x64 PCs. It uses the installed WebView2 runtime or downloads it from Microsoft if needed. **Offline Full** includes the complete runtime for a disconnected PC.
2. Run the installer and open Netrix. Both installers can upgrade an existing installed workspace.
3. Create a local workspace and keep its master password safe. On **Add your first host**, choose **Import SSH config** to preview OpenSSH aliases and select hosts to save, or choose **New Host** to enter one manually.

Extract **Portable ZIP** to a writable local NTFS folder on a PC with WebView2 Evergreen installed and open `Netrix.exe`. To move your workspace, close Netrix and copy the entire folder, including `Netrix.portable` and `Data`. Use the same master password on the next PC.

The Netrix executables and installers are unsigned. Windows may display an unknown-publisher warning. See the [release notes](https://github.com/chighladze/netrix-releases/releases/tag/v0.3.0-beta.14) and [SHA-256 checksums](https://github.com/chighladze/netrix-releases/releases/download/v0.3.0-beta.14/installer-hashes.sha256).

GitHub’s **Source code** archives contain the project files for building Netrix. The ready-to-run archive is named `Netrix_0.3.0-beta.14_x64-portable.zip`.

## Build your own version

Development and packaging currently target Windows x64. Install Git, Node.js 24,
Rust stable with the MSVC toolchain, Microsoft C++ Build Tools and WebView2.
See the [complete setup guide](docs/build_instructions.md) for prerequisites.

```powershell
git clone https://github.com/chighladze/netrix-desktop.git
cd netrix-desktop
npm ci --engine-strict
npm ci --engine-strict --prefix frontend
npm run dev
```

Create a local Lightweight installer with `npm run build`, or build both installers
and their SHA-256 manifest with `npm run build:windows:installers`. The pair is in
`src-tauri/target/release/bundle/windows-installers/<version>/`.
The [Windows build guide](docs/build_instructions.md#build-the-portable-zip) also covers packaging the Portable ZIP.
Building can download Rust/npm dependencies, Tauri packaging tools and Microsoft's
WebView2 installer. This repository does not require a Netrix account or private
repository credentials.

## Make it yours

Fork this repository, create a branch, and change the application:

| Area | Start here |
| --- | --- |
| Interface, layouts, appearance | `frontend/src/` |
| Hosts, SSH/SFTP, vault and network tools | `backend-rs/src/` |
| Native windows, permissions and packaging | `src-tauri/` |
| Architecture and data model | `docs/architecture.md`, `docs/DATABASE_STRUCTURE.md` |

The [customization guide](docs/CUSTOMIZATION.md) explains the extension points and
how to keep a fork's workspace separate. Preserve localhost authentication, vault
encryption and SSH host verification when extending the app.

## Contribute

Pull requests are welcome here. Follow [CONTRIBUTING.md](CONTRIBUTING.md) and run
`npm run check` before proposing a change. Public bug reports and feature requests
stay in [netrix-releases/issues](https://github.com/chighladze/netrix-releases/issues),
so existing reports and installer links remain in one place. Never include
credentials, private keys or workspace databases in public reports.

GitHub Actions checks the Windows source on pushes and pull requests. From the
**Actions → Windows checks and optional installer → Run workflow** menu, the
maintainer of a fork can also build an unsigned installer artifact. This does not
publish an official release or provide a publisher signature.

## Version and license

The [beta.14 tag](https://github.com/chighladze/netrix-desktop/tree/v0.3.0-beta.14) contains the application code, assets and lockfiles for this prerelease. See [source and release provenance](SOURCE_SNAPSHOT.md).

Netrix is licensed under [MIT](LICENSE). You may use, modify and redistribute it
under that license, retaining its notice. Third-party dependencies retain their
own licenses; vendored notices are preserved. Security reports follow
[SECURITY.md](SECURITY.md).
