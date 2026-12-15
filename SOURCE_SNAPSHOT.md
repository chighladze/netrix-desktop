# Netrix Console 0.3.0-beta.15 source

The [Windows release metadata](https://github.com/chighladze/netrix-releases/releases/download/v0.3.0-beta.15/release.json) identifies the build source as `8d7221f0fa2def33f0e4daa5b880d540b52c3fb7`. The public [source tag](https://github.com/chighladze/netrix-desktop/tree/v0.3.0-beta.15) matches its `frontend/`, `backend-rs/` and `src-tauri/` trees, root npm manifest and lockfile. See [Windows and frontend checks](https://github.com/chighladze/netrix-desktop/actions/runs/49587010837) and [SSH compatibility](docs/SSH_COMPATIBILITY.md).

Windows tests covered Offline Full installation without network access, Lightweight installation with WebView2, upgrades from beta.13 and beta.14, transfer of the Portable workspace between two virtual machines and preservation of the Vault and SSH trust records. The packaged backend passed 43 local SSH cases. The IOS-like profile was simulated. Device compatibility depends on the server configuration.

The Netrix executables and installers are unsigned. Compare downloads with [the release checksums](https://github.com/chighladze/netrix-releases/releases/download/v0.3.0-beta.15/installer-hashes.sha256).

| Windows x64 download | Bytes | SHA-256 |
| --- | ---: | --- |
| Lightweight | 9,231,837 | `cc550267b2e2a93005c3041696623ff3ddacc366405ac4fa4d83a477a397fc26` |
| Offline Full | 306,934,842 | `ccefef4e83dff92a834854fb88b8ed54444024e767b55df1ce963a5e1d928f31` |
| Portable ZIP | 10,151,634 | `d66bc445252b218697e795050e2cfcd350cc5fee26a4e0c960e84fdcafd0d73e` |
