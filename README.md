# Letterbox

A deposit address for a Stellar passkey wallet, with no key.

A passkey wallet on Stellar is a contract, and its address starts with `C`. Exchanges pay out with classic payment operations, and those only reach accounts, addresses that start with `G` ([Stellar docs](https://developers.stellar.org/docs/build/guides/transactions/send-and-receive-payments)). So a person with a passkey wallet cannot withdraw from an exchange to it.

Letterbox gives the wallet a `G` address that an exchange can pay. Nobody holds a key for that address. Everything it will ever do was fixed in advance, and all of it moves the money into the one wallet it was made for. Anyone can check that from the ledger before paying it.

It runs on Stellar testnet. It has not been run on mainnet.

## How to run

Needs Node 22.12 or newer. No keys, no accounts, no environment variables.

```bash
npm install
npm run dev
```

Open http://localhost:3000. On start the server makes throwaway testnet accounts, funds them from friendbot and opens one address to show on the home page, so the first load can take about a minute.

For the same thing without a browser:

```bash
npm run demo
```

That opens a fresh address on testnet and plays twelve scenes against it, asserting after every step: an exchange pays, a stranger posts the instructions and sweeps, the old key is refused, renewals lapse and recover, a whole period is skipped, the address ends, and the wallet's owner spends what arrived. About six minutes.

## How it works

1. **Every instruction is written first.** For each asset and each renewal period, one transaction is built that says `approve(deposit account, forwarder, until ledger N)` on the asset's contract. None is signed. Each has a ledger window and a fixed sequence number.
2. **The forwarder is deployed with those transactions stored inside it.** It is bound to one deposit account and one wallet, and has no owner and no upgrade path.
3. **One transaction creates the account and removes its key.** It installs the hash of every instruction as a pre-authorized signer and sets the weight of the account's own key to zero. From then on no signature exists that the account accepts. A sponsor backs its reserves, so it holds no lumens of its own.
4. **An exchange pays it like any account.**
5. **Anyone posts the next instruction and sweeps.** When an instruction's window opens, anybody can submit it inside a fee bump. It approves the forwarder for one period. `sweep` then pulls the balance into the wallet. The caller pays the fee and chooses nothing.

An approval on Stellar cannot outlive the network's storage limit, which is why there is a schedule at all. A standard address on testnet has 20 instructions: five periods of about six months, two assets, and a spare for each in case the first try fails or is never posted. That is the most an account can hold, and it ends after about 839 days.

## The one property

> Nothing can move money out of a deposit account except into its wallet.

Three things hold it up, and each has code that tries to break it.

| What must be true | Where it is enforced | What tries to break it |
| --- | --- | --- |
| The forwarder only ever pays the wallet it was deployed with. | `sweep` in [contracts/forwarder/src/lib.rs](contracts/forwarder/src/lib.rs) | `every_sweep_lands_in_the_wallet_and_nothing_is_created_or_lost` and `sweep_never_calls_a_contract_that_is_not_an_enrolled_asset` in [test.rs](contracts/forwarder/src/test.rs) |
| Every stored instruction is one approval of that forwarder and nothing else. | `readLink` in [sdk/src/links.ts](sdk/src/links.ts), which rebuilds each one and demands the same bytes | "cannot be altered by one byte and still read as the same link" and the refusals after it in [links.test.ts](sdk/test/links.test.ts) |
| The account's only signers are the hashes of those instructions, and its key has weight zero. | `verify` in [sdk/src/verify.ts](sdk/src/verify.ts), from ledger entries alone | Scenes 2 and 6 of [the demo](sdk/scripts/demo.ts): the original key gets `txBadAuth`, an early instruction `txTooEarly`, a replayed one `txBadSeq` |

`verify` is what a wallet, or a careful person, runs before trusting an address. The web app runs it in the visitor's browser against a public RPC node and shows an address only if all eight checks pass.

## What works, what is stood in, what is not done

| | |
| --- | --- |
| **Works on testnet** | Opening an address for any contract wallet. The eight-check `verify`. Upkeep (`tend`): posting due instructions and sweeping. Renewal, spares, skipping a lost period, the end. A passkey wallet made in the browser, paid through its address, spending with its passkey. All of it is in `npm run demo` or `npm run e2e`. |
| **Stood in** | The exchange is an ordinary testnet account that sends plain payments. The dollar is a test asset the service issues. The sponsor, the fee relayer and the keeper are throwaway testnet accounts the server makes on start. The wallet contract is OpenZeppelin's published testnet smart account, driven by [smart-account-kit](https://github.com/stellar/smart-account-kit). |
| **Not done** | Mainnet. An always-on keeper: upkeep runs while an address page is open, or from `npm run keeper`. Restoring archived instruction entries, which is permissionless but not automated here. Teardown: an account with no key cannot be merged, so the sponsor's reserves stay locked after an address ends. |

## Limits

An account nobody can sign for cannot be rescued either.

- **It ends.** After its final ledger nothing can move a deposit, and a payment that arrives stays there for good. The date is stored on chain when the address is made, and `verify` reports `final` through the whole last period.
- **A renewal nobody posts** leaves deposits waiting until the spare, or the next period, lands. In the last period there is no next one.
- **A failed instruction still uses its place in the queue.** The spare covers one failure per asset per period.
- **Each instruction carries a fixed fee ceiling** (2 XLM of resource fee, four times the measured computation). If an approval ever costs more, it cannot be included.
- **A protocol change** to how these transactions are hashed, priced or authorised can strand the remaining ones. Nobody can write replacements.
- **Assets it was not opened for bounce.** So do payments while an issuer has the trustline frozen.
- **A claimable balance sent to it is stuck**, because claiming needs a signature.
- **The sponsor cannot move deposits**, but it can withdraw its reserve backing once the account holds enough lumens to cover the reserves itself. Those lumens then stay locked.
- **It only receives.** Spending happens from the wallet.

## What an address costs

Measured on testnet for a standard address (20 instructions, two assets): about 14.7 XLM from the sponsor. 11.5 XLM of that is reserves for the account, its 20 signers and one trustline. The rest is fees and storage rent for deploying the forwarder with the instructions inside it. Posting one instruction costs whoever submits it about 0.001 XLM.

## Prior art

- [Nido issue 165](https://github.com/nidohq/nido/issues/165) proposes funding a passkey account through a burner `G` account that grants one allowance and then discards its key. That is the idea this builds on. An allowance expires, and with the key gone nothing can renew it.
- [CAP-72](https://github.com/stellar/stellar-protocol/discussions/1763) and the narrower [contract-signer design](https://gist.github.com/kalepail/39c5378ef5b9330ac4c8f6e887e62421) discussed under it would let the wallet itself sign for a `G` account. That needs a protocol change and has no version set.
- [Rozo](https://docs.rozo.ai/integration/api-doc/bridge-api/stellar-exchange-deposits-withdrawals) and [Manatee Wallet](https://github.com/lightsail-network/manatee-wallet) solve the same problem today with a relay account that has a working key, held by an operator in one case and derived from the passkey in the other.

What is new here is small: the renewals. A chain of pre-authorized approvals, with windows, spares and skip rules, takes the discarded-key allowance past a single expiry on the network as it is today, and storing the chain in the forwarder lets anyone verify an address and keep it running.

## Layout

```
contracts/forwarder   the contract: constructor, sweep, two readers
sdk/src               schedule, links, setup, open, verify, keeper, wallet
sdk/scripts           demo.ts, verify.ts, keeper.ts
web                   the Next.js app; web/app/api holds the testnet service routes
```

More commands are in [AGENTS.md](AGENTS.md).

## License

Apache-2.0. See [LICENSE](LICENSE).
