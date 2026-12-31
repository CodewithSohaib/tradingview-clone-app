# Assay charts

A charting app for gold, stock indices and forex. It draws candles from 1 second to 1 year, with 74 drawing tools, 49 indicators, volume profiles, a script editor, price alerts and a market screener. It only reads prices and never places trades.

Prices come from Yahoo Finance (free and unofficial; gold and indices are futures that arrive 10 minutes late or more) or live from your own broker through MetaTrader 5.

## On an Android phone

1. On the phone, open [Releases](../../releases) and tap `assay.apk`.
2. Allow your browser to install it when Android asks.

Alerts you set on the phone are checked about once a minute, also with the app closed.

### Live broker prices on the phone

This needs a Windows PC with MetaTrader 5, Python and Assay open, and both devices on the same Wi-Fi.

1. On the PC, open Assay, then Settings, then Connect a phone.
2. On the phone, tap the price source at the top, choose My PC and type the code.

Drawings, scripts and the market list are shared. Alerts set this way are watched by the PC, which can send them to the phone anywhere through [ntfy](https://ntfy.sh).

## On a computer

With [Node.js](https://nodejs.org) installed:

```
node server.mjs
```

Then open http://localhost:4173.

## For developers

There is no build step for the page and nothing to install.

| What | How |
| --- | --- |
| Unit tests | `npm test` (the MetaTrader test needs Python with numpy) |
| Browser tests | `node server.mjs`, then `node test/ui.cjs all` (needs Playwright) |
| Prices for the offline view | `node tools/snapshot.mjs` |
| Android app | `android/build.sh debug` (needs the Android SDK and a JDK) |
| Android tests | `node test/android.cjs` with a phone or emulator on adb |

GitHub builds the Android app and tries it on emulators for every change. It puts the signed app under Releases once the signing key is saved as a repository secret named `ASSAY_KEY`; `android/build.sh` describes the format.

The fonts in `android/fonts` are Inter and Inter Tight, under the SIL Open Font License.
