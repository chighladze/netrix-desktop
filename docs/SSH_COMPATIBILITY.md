# SSH compatibility in Console beta.15

## What the error means

A key exchange (KEX) mismatch occurs before login. An encryption menu listing AES or 3DES cannot establish which KEX methods a device offered. Technical details identify the failing step and show a bounded list of valid names from the server. Later steps have yet to be tested.

For a Cisco ASR 920 report, record the IOS XE version and only the KEX, host key, encryption and MAC lines from `show ip ssh`, where available. Remove addresses and account information. Never request a password, a private key, a workspace or the full router configuration. The IOS-like test below is a synthetic case. The actual device needs a separate retest.

## Behavior and boundaries

| Stage | Behavior | Operator action |
| --- | --- | --- |
| DNS and TCP | Address resolution, refusal, route errors and timeout are reported separately. | Verify the address, port and network path. |
| Handshake | Existing KEX choices stay first, followed by `ecdh-sha2-nistp256`, `ecdh-sha2-nistp384` and `ecdh-sha2-nistp521` before extension markers. Host key algorithms, ciphers, integrity and compression have their own mismatch codes. | Compare the reported category with policy on the device. Prefer a current compatible server configuration. |
| Host verification | A changed key and a local trust store failure have separate messages. Both stop before authentication. | Verify an unexpected change with the administrator through an independent channel. Protect the original trust store. |
| Login | A configured key may be followed by a configured password only when the server offers password. One supplied password produces at most one password request per connection. A credential-free request can use SSH `none`. | Check the key or credential. Partial success requires another factor. An interactive-only challenge cannot be answered in this release. |
| Terminal | A session becomes connected after channel open, PTY acceptance and shell acceptance. Early output is buffered up to 64 KiB. A quiet accepted shell is valid. | Check channel limits, PTY permissions or shell access according to the error. A denial does not open an unconfirmed shell. |
| SFTP | File operations use a separate transport and the same algorithm and login policy. A missing subsystem is distinct from a failed handshake. | Check file access and the server subsystem separately from shell access. |

The shared preferences also cover exec and forwarding. No SHA-1 KEX, CBC or 3DES fallback was added. An AES-128-GCM-only offer remains outside this client preference list. With supported authenticated encryption, a separate MAC overlap is unnecessary.

The terminal sidecar makes a single connection attempt per request. The controller owns optional automatic reconnect and applies the configured attempt limit. A structured permanent error, including authentication or host verification failure, stops the loop. A dropped established session follows the existing recovery flow. The direct SSH cooldown counts three transient transport failures within five minutes and expires five minutes after the last counted failure. A successful handshake clears the counter. Failures on another port or protocol do not count. Saved jump routes remain unsupported.

## Repeatable regression check

With a trusted Windows backend from the candidate, run the [loopback checks](TESTING.md#ssh-compatibility). The IOS-like server offers only the three NIST curves and group14 with SHA-1, an RSA host key, AES-CTR and SHA-2 MACs. Check both terminal and standalone SFTP. Require one TCP connection for each, no empty password attempts and no host key replacement. The independent single-curve cases prove each curve works. A modern control keeps Curve25519 ahead of the added curves.

Keep the backend SHA-256 with the evidence. Pair these checks with the Rust transport tests for real channel replies, credentials, saved sessions and forwarding, and with the controller tests for retry decisions, credential replacement, disconnect and handoff. Repeat on the extracted release backend after packaging.
