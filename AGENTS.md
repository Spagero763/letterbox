# Running this repository

Needs Node 22.12 or newer. Rust is only needed to rebuild the contract.

## The app

```bash
npm install
npm run dev
```

Open http://localhost:3000. No keys or environment variables are needed. On start the server makes throwaway testnet accounts, funds them from friendbot and opens one address to show on the home page. The first page load can take about a minute while that happens.

Set `LETTERBOX_SEED` to 64 hex characters to keep the same service accounts between restarts. Without it they are random and forgotten on exit.

## The scripted run

```bash
npm run demo
```

Opens a fresh address on testnet and plays thirteen scenes against it, with an assertion after every step. Takes about seven minutes and exits non-zero if any assertion fails.

## Tests

```bash
npm test          # library: schedule, link builder, keeper
npm run typecheck
cargo test        # forwarder contract
npm run e2e       # browser flow on testnet with a virtual passkey, about seven minutes
```

`npm run e2e` uses Playwright's Chromium (`npx playwright install chromium` once), or an installed Chrome with `E2E_BROWSER=chrome`. To run it against a server that is already up, set `E2E_URL=http://localhost:3000`.

## Tools

```bash
npm run verify -- G...   # recheck any deposit address from ledger entries
npm run keeper -- G...   # one pass of upkeep, paid by a throwaway testnet account
npm run build:contract   # rebuild the forwarder and re-embed it (needs the stellar CLI)
```

## Layout

- `contracts/forwarder` the contract: one state-changing function, `sweep`
- `sdk/src` the library: `schedule`, `links`, `setup`, `open`, `verify`, `keeper`, `wallet`
- `sdk/scripts` the demo and the two command-line tools
- `web` the Next.js app; `web/app/api` holds the testnet service routes
