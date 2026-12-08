# @tanaybpatel/totp-qr

Time-sliced, offline-verifiable ticket codes (RFC 6238 TOTP profile).

Static QR payloads are screenshot-replayable the moment they are issued. This
package rotates a 6-digit code every **15 seconds** so a leaked screenshot is
worthless within one window — while still letting venue scanners validate
**without any network call**.

## Install

```bash
npm install @tanaybpatel/totp-qr
```

> Published to GitHub Packages. Configure the @tanaybpatel scope and a token first — see the [repo README](../../README.md).

## Usage

```js
import {
  generateSharedSecretSeed,
  generateTOTP,
  verifyTOTP,
} from '@tanaybpatel/totp-qr';

const seed = generateSharedSecretSeed();          // 32 hex chars (128-bit)

const { totp, nextRotationIn } = generateTOTP(seed);
// totp: "042917", nextRotationIn: 9

verifyTOTP(seed, totp);                            // { valid: true, windowOffset: 0 }
verifyTOTP(seed, '000000');                        // { valid: false, windowOffset: null }
```

The clock can be injected for deterministic tests:

```js
generateTOTP(seed, 1_700_000_000_000);
verifyTOTP(seed, code, 1_700_000_015_000);        // accepts one previous window
```

## Design

| Property | Value | Why |
| --- | --- | --- |
| Hash | HMAC-SHA1 (RFC 4226/6238) | Universally supported, hardware-friendly |
| Step | 15 s | Short replay window without punishing manual typing |
| Digits | 6 | 1-in-1,000,000 guess space per window |
| Skew | ±1 window | Tolerates scanner clocks a few seconds behind |
| Dependencies | `node:crypto` only | Runs on edge functions and mobile scanners |

Verification is a pure function of `(seed, code, clock)`, so a scanner can keep
working during a venue network outage. The server records the consumed window to
prevent reuse after reconnection.

See [`docs/ALGORITHMS.md`](../../docs/ALGORITHMS.md#4-time-sliced-offline-ticket-verification-totp)
for the security analysis.

## License

Apache-2.0
