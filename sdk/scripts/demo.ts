import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Asset, Claimant, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import {
  ChainError,
  FORWARDER_WASM_HASH,
  POINTER,
  RECORD_BYTES,
  TESTNET,
  type Report,
  connect,
  deployWallet,
  invoke,
  latestLedger,
  open,
  refusal,
  send,
  spend,
  sponsored,
  submit,
  sweepCall,
  tend,
  verify,
  waitForLedger,
} from "../src/index.ts";

const net = TESTNET;
const server = connect(net);
const XLM = Asset.native();
const lumens = (n: number) => BigInt(n) * 10_000_000n;

let passed = 0;
const say = (line = "") => console.log(line);
const scene = (title: string) => say(`\n${title}`);
const link = (kind: "tx" | "account" | "contract", id: string) => `${net.explorer}/${kind}/${id}`;
function ok(condition: unknown, what: string): asserts condition {
  if (!condition) throw new Error(`check failed: ${what}`);
  passed++;
  say(`  ok   ${what}`);
}
async function refused(work: () => Promise<unknown>): Promise<boolean> {
  try {
    await work();
    return false;
  } catch (e) {
    if (e instanceof ChainError) return true;
    throw e;
  }
}
async function walletHolds(wallet: string, asset: Asset): Promise<bigint> {
  const found = await server.getSACBalance(wallet, asset, net.passphrase);
  return BigInt(found.balanceEntry?.amount ?? "0");
}
const waiting = (report: Report, asset: Asset) =>
  report.assets.find((a) => a.contract === asset.contractId(net.passphrase))!.waiting;
async function until(ledger: number, why: string) {
  const now = await latestLedger(server);
  if (now >= ledger) return;
  process.stdout.write(`  ...  waiting ${ledger - now} ledgers ${why}`);
  await waitForLedger(server, ledger, () => process.stdout.write("."));
  process.stdout.write("\n");
}

scene("Cast. Every key is made here, lives only in this process and holds testnet funds.");
const sponsor = Keypair.random();
const exchange = Keypair.random();
const issuer = Keypair.random();
const stranger = Keypair.random();
const owner = Keypair.random();
const depositKey = Keypair.random();
await Promise.all([sponsor, exchange, issuer, stranger].map((k) => server.fundAddress(k.publicKey())));
say(`  sponsor   ${sponsor.publicKey()}  pays to open the address`);
say(`  exchange  ${exchange.publicKey()}  stands in for an exchange hot wallet`);
say(`  stranger  ${stranger.publicKey()}  nobody in particular, pays a few fees`);

const USD = new Asset("USD", issuer.publicKey());
const EUR = new Asset("EUR", issuer.publicKey());
await invoke(server, net, issuer, Operation.createStellarAssetContract({ asset: USD }));
await send(server, net, [exchange], [Operation.changeTrust({ asset: USD }), Operation.changeTrust({ asset: EUR })]);
await send(server, net, [issuer], [
  Operation.payment({ destination: exchange.publicKey(), asset: USD, amount: "1000" }),
  Operation.payment({ destination: exchange.publicKey(), asset: EUR, amount: "1000" }),
]);
say(`  a test dollar issued for this run: ${link("contract", USD.contractId(net.passphrase))}`);

const wasm = readFileSync(new URL("../wasm/forwarder.wasm", import.meta.url));
ok(createHash("sha256").update(wasm).digest("hex") === FORWARDER_WASM_HASH, "the forwarder file matches the hash verify pins");
await invoke(server, net, sponsor, Operation.uploadContractWasm({ wasm }));

const wallet = await deployWallet(server, net, sponsor, owner);
say(`  smart wallet (a contract, so no exchange can pay it directly): ${link("contract", wallet)}`);

scene("1. Open a deposit address for the wallet.");
const opened = await open({
  server,
  network: net,
  sponsor,
  destination: wallet,
  assets: [USD, XLM],
  wasmHash: Buffer.from(FORWARDER_WASM_HASH, "hex"),
  // Three periods of two minutes, so the whole life of an address fits in one run.
  shape: { periods: 3, term: 24, overlap: 10, tail: 3, spareSpan: 16 },
  key: depositKey,
  onStep: (s) => say(`  ...  ${s}`),
});
const { deposit, forwarder, plans, links } = opened;
const lapse = (period: number) => plans.find((p) => p.period === period)!.liveUntil;
say(`  deposit address  ${link("account", deposit)}`);
say(`  forwarder        ${link("contract", forwarder)}`);
say(`  setup            ${link("tx", opened.setupHash)}`);
say(`  ${links.length} instructions, kept in the forwarder as ${RECORD_BYTES} bytes each, last approval lapses at ledger ${opened.endLedger}`);

let report = await verify(server, net, { deposit });
for (const c of report.checks) ok(c.ok, `${c.claim} (${c.found})`);
ok(report.destination === wallet, "the forwarder pays the wallet we asked for and nobody else");
ok(report.status === "unarmed", "status is unarmed: safe to pay, nothing approved yet");
ok(report.links.every((l) => l.state === (l.index < 2 ? "open" : "waiting")), "the first two instructions are open, the rest wait for their ledgers");

scene("2. The key that made the account cannot touch it.");
{
  const account = await server.getAccount(deposit);
  const theft = new TransactionBuilder(account, { fee: "1000", networkPassphrase: net.passphrase })
    .addOperation(Operation.payment({ destination: stranger.publicKey(), asset: XLM, amount: "1" }))
    .setTimeout(60)
    .build();
  theft.sign(depositKey);
  ok((await refusal(server, theft)) === "txBadAuth", "a payment signed by the deposit key is refused with txBadAuth");
}

scene("3. An exchange pays the address like any other account.");
const paid = await send(server, net, [exchange], [
  Operation.payment({ destination: deposit, asset: XLM, amount: "25" }),
  Operation.payment({ destination: deposit, asset: USD, amount: "100" }),
]);
ok(paid.ok, `25 XLM and 100 USD paid in one ordinary transaction: ${link("tx", paid.hash)}`);
ok(await refused(() => invoke(server, net, stranger, sweepCall(forwarder, XLM.contractId(net.passphrase), lumens(25)))), "before any instruction lands, a sweep is refused");

scene("4. A stranger submits the first instructions. They carry no signature.");
for (const i of [0, 1]) {
  const landed = await submit(server, sponsored(links[i]!, stranger, net));
  ok(landed.ok, `instruction ${i} accepted at ledger ${landed.ledger}: ${link("tx", landed.hash)}`);
}
report = await verify(server, net, { deposit });
ok(report.status === "ready", "status is ready");
ok(report.assets.every((a) => a.armedUntil === lapse(0)), `both assets are approved until ledger ${lapse(0)}`);
ok(waiting(report, XLM) === lumens(25) && waiting(report, USD) === lumens(100), "verify sees the whole deposit waiting, with no reserve held back");

scene("5. The stranger sweeps. The money can only go to the wallet.");
for (const [asset, amount] of [[USD, 100], [XLM, 25]] as const) {
  const swept = await invoke(server, net, stranger, sweepCall(forwarder, asset.contractId(net.passphrase), lumens(amount)));
  ok(swept.ok, `${amount} ${asset.code} swept: ${link("tx", swept.hash)}`);
}
ok((await walletHolds(wallet, XLM)) === lumens(25), "the wallet holds 25 XLM");
ok((await walletHolds(wallet, USD)) === lumens(100), "the wallet holds 100 USD");
report = await verify(server, net, { deposit });
ok(waiting(report, XLM) === 0n && waiting(report, USD) === 0n, "the deposit account is empty");

scene("6. What an outsider cannot do with the instructions.");
ok((await refusal(server, sponsored(links[8]!, stranger, net))) === "inner txTooEarly", "an instruction from a later period is refused before its ledger (txTooEarly)");
await until(plans[2]!.minLedger, "for the spare instructions to open");
ok((await refusal(server, sponsored(links[3]!, stranger, net))) === "inner txBadSeq", "the second spare cannot jump ahead of the first to knock it out (txBadSeq)");

scene("7. Payments the address cannot take fail on the sender's side or are lost. These are the limits.");
{
  const bounced = await send(server, net, [exchange], [Operation.createAccount({ destination: deposit, startingBalance: "5" })]);
  ok(!bounced.ok, "a create-account payment bounces, because the account already exists");
  const noTrust = await send(server, net, [exchange], [Operation.payment({ destination: deposit, asset: EUR, amount: "5" })]);
  ok(!noTrust.ok, "an asset the address was not opened for bounces, because there is no trustline");
  const locked = await send(server, net, [exchange], [
    Operation.createClaimableBalance({ asset: XLM, amount: "1", claimants: [new Claimant(deposit)] }),
  ]);
  ok(locked.ok, "a claimable balance is accepted by the network, and is then stuck: the account can never sign the claim");
}

scene("8. Nobody renews. The approval lapses with money waiting.");
const second = await send(server, net, [exchange], [
  Operation.payment({ destination: deposit, asset: XLM, amount: "10" }),
  Operation.payment({ destination: deposit, asset: USD, amount: "40" }),
]);
ok(second.ok, "10 XLM and 40 USD paid in");
await until(lapse(0) + 1, "for the first approval to lapse");
report = await verify(server, net, { deposit });
ok(report.assets.every((a) => a.armedUntil === null), "no approval is live");
ok(await refused(() => invoke(server, net, stranger, sweepCall(forwarder, USD.contractId(net.passphrase), lumens(40)))), "a sweep is refused");
ok(waiting(report, XLM) === lumens(10) && waiting(report, USD) === lumens(40), "the money is still in the account, untouched");

scene("9. Anyone runs one pass of upkeep and the money moves again.");
{
  const pass = await tend(server, net, stranger, { deposit });
  const renewed = pass.actions.filter((a) => a.kind === "link");
  ok(renewed.length === 2 && renewed.every((a) => a.ok && (a.index === 4 || a.index === 5)), "upkeep submitted the next period's two instructions and no others");
  ok(pass.actions.filter((a) => a.kind === "sweep" && a.ok).length === 2, "upkeep swept both assets");
  ok((await walletHolds(wallet, XLM)) === lumens(35), "the wallet holds 35 XLM");
  ok((await walletHolds(wallet, USD)) === lumens(140), "the wallet holds 140 USD");
  ok(pass.after.links[2]!.state === "passed" && pass.after.links[3]!.state === "passed", "the unused spares were passed over and can never be used");
}

scene("10. A whole set of instructions is lost. A spare skips over it.");
const third = await send(server, net, [exchange], [
  Operation.payment({ destination: deposit, asset: XLM, amount: "5" }),
  Operation.payment({ destination: deposit, asset: USD, amount: "20" }),
]);
ok(third.ok, "5 XLM and 20 USD paid in");
await until(plans[10]!.minLedger, "for the last period's spares to open, leaving instructions 6 to 9 unsent");
{
  const skip = await submit(server, sponsored(links[10]!, stranger, net));
  ok(skip.ok, `instruction 10 accepted with instructions 6 to 9 never sent: ${link("tx", skip.hash)}`);
  const pass = await tend(server, net, stranger, { deposit });
  ok(pass.actions.some((a) => a.kind === "link" && a.index === 11 && a.ok), "upkeep sent instruction 11 to cover the other asset");
  ok(pass.after.assets.every((a) => a.armedUntil === lapse(2)), `both assets are approved until ledger ${lapse(2)}, the end of the chain`);
  ok(pass.after.status === "final", "status is final: the address should not be handed out any more");
  ok((await walletHolds(wallet, XLM)) === lumens(40), "the wallet holds 40 XLM");
  ok((await walletHolds(wallet, USD)) === lumens(160), "the wallet holds 160 USD");
}

scene("11. The end. This is the cost of having no key.");
await until(opened.endLedger + 1, "for the last approval to lapse");
const late = await send(server, net, [exchange], [Operation.payment({ destination: deposit, asset: XLM, amount: "1" })]);
ok(late.ok, "a payment after the end is still accepted by the network");
report = await verify(server, net, { deposit });
ok(report.status === "ended", "status is ended");
ok(waiting(report, XLM) === lumens(1), "1 XLM sits in the account");
ok(await refused(() => invoke(server, net, stranger, sweepCall(forwarder, XLM.contractId(net.passphrase), lumens(1)))), "a sweep is refused, and no instruction is left to change that");
{
  const pass = await tend(server, net, stranger, { deposit });
  ok(pass.actions.every((a) => a.kind !== "link" && !(a.kind === "sweep" && a.ok)), "upkeep finds nothing it can do");
}
ok((await walletHolds(wallet, XLM)) === lumens(40) && (await walletHolds(wallet, USD)) === lumens(160), "the wallet still holds exactly what was swept: 40 XLM and 160 USD");

scene("12. The wallet is a real account. Its owner spends what arrived.");
{
  const out = await spend(server, net, stranger, owner, wallet, {
    asset: USD.contractId(net.passphrase),
    to: exchange.publicKey(),
    amount: lumens(60),
  });
  ok(out.ok, `the owner signs and 60 USD leaves the wallet: ${link("tx", out.hash)}`);
  ok((await walletHolds(wallet, USD)) === lumens(100), "the wallet holds 100 USD");
  const forged = await refused(() =>
    spend(server, net, stranger, Keypair.random(), wallet, { asset: USD.contractId(net.passphrase), to: stranger.publicKey(), amount: lumens(1) }),
  );
  ok(forged, "a signature from any other key is refused");
}

scene("13. The sponsor walks away. It can take back its reserve, and nothing else.");
{
  const second = await open({
    server,
    network: net,
    sponsor,
    destination: wallet,
    assets: [XLM],
    wasmHash: Buffer.from(FORWARDER_WASM_HASH, "hex"),
    shape: { periods: 2, term: 24, overlap: 10, tail: 3, spareSpan: 16 },
  });
  say(`  a second address, for lumens only: ${link("account", second.deposit)}`);
  const withdraw = () =>
    send(server, net, [sponsor], [
      Operation.revokeAccountSponsorship({ account: second.deposit }),
      Operation.revokeDataSponsorship({ account: second.deposit, name: POINTER }),
      ...second.links.map((tx) =>
        Operation.revokeSignerSponsorship({ account: second.deposit, signer: { preAuthTx: Buffer.from(tx.hash()).toString("hex") } }),
      ),
    ]);
  const early = await withdraw();
  ok(!early.ok, "while the address is empty the sponsor cannot withdraw: the account could not cover its own reserve");

  await send(server, net, [exchange], [Operation.payment({ destination: second.deposit, asset: XLM, amount: "40" })]);
  const gone = await withdraw();
  ok(gone.ok, `with 40 XLM sitting in the address, the sponsor withdraws its backing: ${link("tx", gone.hash)}`);

  const after = await verify(server, net, { deposit: second.deposit });
  ok(after.checks.every((c) => c.ok), "the address still passes every check, found from the address alone");
  ok(after.sponsor === null && after.forwarder === second.forwarder, "it has no sponsor now, and still names its forwarder");
  const account = await server.getAccountEntry(second.deposit);
  const held = BigInt(2 + account.numSubEntries) * 5_000_000n;
  ok(held === 35_000_000n, "the account now holds its own reserve: 3.5 XLM of the deposit");
  ok(waiting(after, XLM) === lumens(40) - held, "the other 36.5 XLM can still move");

  const pass = await tend(server, net, stranger, { deposit: second.deposit });
  ok(pass.actions.some((a) => a.kind === "sweep" && a.ok), "upkeep by a stranger moves it");
  ok((await walletHolds(wallet, XLM)) >= lumens(40) + lumens(40) - held, "the wallet received everything but that reserve");
}

say(`\n${passed} checks passed.`);
say(`Look at the address yourself: ${link("account", deposit)}`);
