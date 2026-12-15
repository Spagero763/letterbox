import { Address, Asset, StrKey, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { hex, unhex } from "./bytes.ts";
import { type LinkFacts, allowanceKey, instanceKey, readRecord } from "./links.ts";
import type { Network } from "./network.ts";
import { POINTER } from "./setup.ts";
import { FORWARDER_WASM_HASH } from "./wasm.ts";

/** Stroops an account must keep per reserve unit. Half a lumen on both networks. */
const BASE_RESERVE = 5_000_000n;

export interface Check {
  id: "account" | "keyless" | "code" | "binding" | "links" | "signers" | "sequence" | "trustlines";
  ok: boolean;
  /** What must be true, in plain words. */
  claim: string;
  /** What the chain says. */
  found: string;
}

export type LinkState =
  /** Its signer is gone, so it was included in a ledger. */
  | "used"
  /** A later link landed first. It can never be included, and its signer is dead weight. */
  | "passed"
  /** Can be submitted now. */
  | "open"
  /** Its window has not opened yet. */
  | "waiting"
  /** Its window closed, or it sits behind a link that can no longer land. */
  | "missed";

export interface LinkView extends LinkFacts {
  index: number;
  signer: string;
  state: LinkState;
}

export interface AssetView {
  contract: string;
  /** `native` or `CODE:ISSUER`. */
  name: string;
  /** Stroops sitting in the deposit account that a sweep can move now. */
  waiting: bigint;
  /** Last ledger the live approval covers, if there is one. */
  armedUntil: number | null;
  /** Last ledger any approval, live or still to come, can cover. Null once nothing can. Deposits after it are stranded. */
  coveredUntil: number | null;
  trustline: "not needed" | "open" | "missing" | "frozen";
}

export type Status =
  /** A check failed. Do not use this address. */
  | "broken"
  /** Nothing can move a deposit any more. */
  | "ended"
  /** In its last period. Stop handing it out. */
  | "final"
  /** Safe to pay, but a link has to be submitted before deposits move on. */
  | "unarmed"
  | "ready";

export interface Report {
  status: Status;
  ledger: number;
  deposit: string;
  forwarder: string | null;
  destination: string | null;
  /** Backs the account's reserves. It can withdraw that backing but cannot move deposits. */
  sponsor: string | null;
  assets: AssetView[];
  links: LinkView[];
  /** How many sequence numbers past the chain start the account is. */
  position: number;
  /** Ledger after which some asset can no longer be moved. Null once that has happened. */
  endLedger: number | null;
  /** From this ledger on the address is in its last period. */
  finalFrom: number | null;
  checks: Check[];
}

export interface VerifyInput {
  deposit: string;
  /** Leave out to read it from the account. */
  forwarder?: string;
  /** SHA-256 of the forwarder code to expect, as hex. Defaults to the code this library ships. */
  wasmHash?: string;
}

function linkKey(forwarder: string, index: number): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(forwarder).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Link"), xdr.ScVal.scvU32(index)]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
}

function accountKey(account: string): xdr.LedgerKey {
  return xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: xdr.PublicKey.publicKeyTypeEd25519(StrKey.decodeEd25519PublicKey(account)) }));
}

function pointerKey(account: string): xdr.LedgerKey {
  return xdr.LedgerKey.data(
    new xdr.LedgerKeyData({
      accountId: xdr.PublicKey.publicKeyTypeEd25519(StrKey.decodeEd25519PublicKey(account)),
      dataName: POINTER,
    }),
  );
}

async function fetchAll(server: rpc.Server, keys: xdr.LedgerKey[]) {
  const found = new Map<string, rpc.Api.LedgerEntryResult>();
  let ledger = 0;
  for (let i = 0; i < keys.length; i += 100) {
    const batch = await server.getLedgerEntries(...keys.slice(i, i + 100));
    ledger = batch.latestLedger;
    for (const entry of batch.entries) found.set(entry.key.toXDR("base64"), entry);
  }
  return { ledger, get: (key: xdr.LedgerKey) => found.get(key.toXDR("base64")) };
}

function instanceOf(entry: rpc.Api.LedgerEntryResult | undefined) {
  if (entry?.val.type !== "contractData") return null;
  const val = entry.val.contractData.val;
  return val.type === "scvContractInstance" ? val.instance : null;
}

function stored(instance: xdr.ScContractInstance, name: string): unknown {
  for (const entry of instance.storage ?? []) {
    const key = scValToNative(entry.key);
    if (key === name || (Array.isArray(key) && key.length === 1 && key[0] === name)) return scValToNative(entry.val);
  }
  return undefined;
}

/**
 * Where each link stands, given how far the account's sequence has moved,
 * which links are still installed as signers, and the current ledger.
 */
export function classify(
  links: Pick<LinkFacts, "minLedger" | "maxLedger" | "minSequence">[],
  position: number,
  held: ReadonlySet<number>,
  ledger: number,
): LinkState[] {
  let reach = position;
  return links.map((link, index) => {
    if (index < position) return held.has(index) ? "passed" : "used";
    const reachable = link.minSequence !== null || reach === index;
    if (ledger > link.maxLedger || !reachable) return "missed";
    reach = index + 1;
    return ledger >= link.minLedger ? "open" : "waiting";
  });
}

/**
 * Rechecks a deposit address from ledger entries alone. Nothing the service
 * said is taken on trust: the account must have no working key, its only
 * signers must be the hashes of the links stored in the forwarder, every one
 * of those links must be a plain approval of that forwarder, and the forwarder
 * must be the shipped code bound to one wallet.
 */
export async function verify(server: rpc.Server, network: Network, input: VerifyInput): Promise<Report> {
  const { deposit } = input;
  const expected = input.wasmHash ?? FORWARDER_WASM_HASH;
  const checks: Check[] = [];
  const check = (id: Check["id"], ok: boolean, claim: string, found: string) => {
    checks.push({ id, ok, claim, found });
    return ok;
  };
  const report = (partial: Partial<Report>): Report => ({
    status: "broken",
    ledger: 0,
    deposit,
    forwarder: null,
    destination: null,
    sponsor: null,
    assets: [],
    links: [],
    position: 0,
    endLedger: null,
    finalFrom: null,
    checks,
    ...partial,
  });

  const first = await fetchAll(server, [accountKey(deposit), pointerKey(deposit)]);
  const accountEntry = first.get(accountKey(deposit));
  const account = accountEntry?.val.type === "account" ? accountEntry.val.account : null;
  if (!check("account", account !== null, "The deposit account exists.", account ? "found" : "no such account")) {
    return report({ ledger: first.ledger });
  }
  const v1 = account!.ext.type === "v1" ? account!.ext.v1 : null;
  const v2 = v1?.ext.type === "v2" ? v1.ext.v2 : null;
  const backers = new Set((v2?.signerSponsoringIDs ?? []).filter((id) => id !== null).map((id) => StrKey.encodeEd25519PublicKey(id!.ed25519.value)));
  const sponsor = backers.size === 1 ? [...backers][0]! : null;

  const weights = [...account!.thresholds.toXDR()];
  check(
    "keyless",
    weights.join() === "0,1,1,1",
    "The account's own key has weight zero, so no key can sign for it.",
    `key weight ${weights[0]}, thresholds ${weights.slice(1).join("/")}`,
  );

  // The account names its forwarder. Whatever it names still has to pass every
  // check below, so the pointer saves a lookup and proves nothing by itself.
  const pointerEntry = first.get(pointerKey(deposit));
  const pointer = pointerEntry?.val.type === "data" ? pointerEntry.val.data.dataValue.value : null;
  const forwarder = input.forwarder ?? (pointer?.length === 32 ? StrKey.encodeContract(pointer) : null);
  if (!forwarder) {
    check("code", false, "The forwarder is the published code.", "this account does not name a forwarder");
    return report({ ledger: first.ledger, sponsor });
  }

  const second = await fetchAll(server, [instanceKey(forwarder)]);
  const instance = instanceOf(second.get(instanceKey(forwarder)));
  const code = instance?.executable.type === "contractExecutableWasm" ? hex(instance.executable.wasmHash.value) : null;
  check(
    "code",
    code === expected,
    "The forwarder runs the published code, which can only pay one wallet.",
    code ? `code ${code.slice(0, 12)}` : "no contract at that address",
  );
  const config = instance ? (stored(instance, "Config") as { deposit: string; destination: string; assets: string[]; links: number } | undefined) : undefined;
  const bound =
    !!config && config.deposit === deposit && StrKey.isValidContract(config.destination) && config.destination !== forwarder;
  check(
    "binding",
    bound,
    "The forwarder pulls from this account and pays a single contract wallet.",
    config ? `pulls from ${config.deposit.slice(0, 6)}, pays ${config.destination.slice(0, 6)}` : "no configuration stored",
  );
  if (!config || !bound || code !== expected) {
    return report({ ledger: second.ledger, forwarder, sponsor, destination: config?.destination ?? null });
  }

  const assets = config.assets;
  const linkKeys = Array.from({ length: config.links }, (_, i) => linkKey(forwarder, i));
  const allowanceKeys = assets.map((a) => allowanceKey(a, deposit, forwarder));
  const third = await fetchAll(server, [accountKey(deposit), ...linkKeys, ...allowanceKeys, ...assets.map(instanceKey)]);
  const ledger = third.ledger;
  const latest = third.get(accountKey(deposit));
  const live = latest?.val.type === "account" ? latest.val.account : account!;

  const parsed: { facts: LinkFacts; signer: string }[] = [];
  let linkFault = "";
  for (let i = 0; i < config.links && !linkFault; i++) {
    const entry = third.get(linkKeys[i]!);
    const val = entry?.val.type === "contractData" ? entry.val.contractData.val : null;
    if (val?.type !== "scvBytes") {
      linkFault = `instruction ${i} cannot be read`;
      break;
    }
    try {
      const { facts, tx } = readRecord(val.bytes.value, { deposit, forwarder }, network.passphrase);
      if (!assets.includes(facts.asset)) linkFault = `instruction ${i} is for an asset the forwarder does not handle`;
      else if (facts.liveUntil <= facts.maxLedger) linkFault = `instruction ${i} can land after its approval has lapsed`;
      parsed.push({ facts, signer: hex(tx.hash()) });
    } catch (e) {
      linkFault = `instruction ${i}: ${(e as Error).message}`;
    }
  }
  const start = parsed[0] ? parsed[0].facts.sequence - 1n : 0n;
  if (!linkFault) {
    parsed.forEach(({ facts }, i) => {
      if (facts.sequence !== start + BigInt(i) + 1n) linkFault ||= `instruction ${i} is out of order`;
      if (facts.minSequence !== null && facts.minSequence !== start) linkFault ||= `instruction ${i} skips from the wrong place`;
    });
  }
  check(
    "links",
    !linkFault,
    "Every instruction stored in the forwarder is one approval of that forwarder and nothing else.",
    linkFault || `${parsed.length} instructions rebuilt, each one an approval`,
  );

  const known = new Map(parsed.map((p, i) => [p.signer, i]));
  const held = new Set<number>();
  let signerFault = "";
  for (const signer of live.signers) {
    const index = signer.key.type === "signerKeyTypePreAuthTx" ? known.get(hex(signer.key.preAuthTx.value)) : undefined;
    if (index === undefined) signerFault ||= "the account has a signer that is not a stored instruction";
    else if (signer.weight !== 1) signerFault ||= `instruction ${index} has weight ${signer.weight}`;
    else held.add(index);
  }
  const position = Number(live.seqNum - start);
  const inRange = !linkFault && live.seqNum >= start && live.seqNum <= start + BigInt(parsed.length);
  if (inRange) {
    for (let i = position; i < parsed.length; i++) if (!held.has(i)) signerFault ||= `instruction ${i} is not installed on the account`;
  }
  check(
    "signers",
    !signerFault && !linkFault,
    "The account's only signers are the hashes of those instructions.",
    signerFault || `${live.signers.length} signers, each one a stored instruction`,
  );
  check(
    "sequence",
    inRange,
    "The account's sequence number is where the instructions expect it.",
    inRange ? `${position} of ${parsed.length} sequence numbers used` : "the sequence number is outside the chain",
  );

  const names = assets.map((a) => String((stored(instanceOf(third.get(instanceKey(a))) ?? new xdr.ScContractInstance({ executable: xdr.ContractExecutable.contractExecutableStellarAsset(), storage: null }), "METADATA") as { name?: string } | undefined)?.name ?? ""));
  const classic = names.map((name) => {
    if (name === "native") return Asset.native();
    const [code, issuer] = name.split(":");
    return code && issuer && StrKey.isValidEd25519PublicKey(issuer) ? new Asset(code, issuer) : null;
  });
  const trustKeys = classic.map((asset) =>
    asset && !asset.isNative()
      ? xdr.LedgerKey.trustline(
          new xdr.LedgerKeyTrustLine({
            accountId: xdr.PublicKey.publicKeyTypeEd25519(StrKey.decodeEd25519PublicKey(deposit)),
            asset: asset.toTrustLineXDRObject(),
          }),
        )
      : null,
  );
  const fourth = await fetchAll(server, trustKeys.filter((k) => k !== null));

  const reserveUnits = BigInt(2 + live.numSubEntries + (v2?.numSponsoring ?? 0) - (v2?.numSponsored ?? 0));
  const spendableLumens = live.balance - reserveUnits * BASE_RESERVE - (v1?.liabilities.selling ?? 0n);

  const states = classify(parsed.map((p) => p.facts), position, held, ledger);
  const views: LinkView[] = parsed.map(({ facts, signer }, index) => ({
    ...facts,
    index,
    signer: StrKey.encodePreAuthTx(unhex(signer)),
    state: states[index]!,
  }));

  let trustFault = "";
  const assetViews: AssetView[] = assets.map((contract, i) => {
    const entry = third.get(allowanceKeys[i]!);
    const value = entry?.val.type === "contractData" ? (scValToNative(entry.val.contractData.val) as { amount: bigint; live_until_ledger: number }) : null;
    const armedUntil = value && value.amount > 0n && value.live_until_ledger >= ledger ? value.live_until_ledger : null;
    const coming = views.filter((l) => l.asset === contract && (l.state === "open" || l.state === "waiting")).map((l) => l.liveUntil);
    const trustKey = trustKeys[i] ?? null;
    const line = trustKey ? fourth.get(trustKey) : undefined;
    const trust = line?.val.type === "trustline" ? line.val.trustLine : null;
    let trustline: AssetView["trustline"] = "not needed";
    let waiting = spendableLumens > 0n ? spendableLumens : 0n;
    if (classic[i] === null) {
      trustline = "missing";
      waiting = 0n;
      trustFault ||= `cannot tell which asset ${contract.slice(0, 6)} is`;
    } else if (trustKey) {
      trustline = !trust ? "missing" : (trust.flags & 1) === 1 ? "open" : "frozen";
      waiting = trust ? trust.balance : 0n;
      if (trustline !== "open") trustFault ||= `the ${names[i]!.split(":")[0]} trustline is ${trustline}`;
    }
    return {
      contract,
      name: names[i]!,
      waiting,
      armedUntil,
      coveredUntil: armedUntil === null && coming.length === 0 ? null : Math.max(armedUntil ?? 0, ...coming),
      trustline,
    };
  });
  check(
    "trustlines",
    !trustFault,
    "The account can receive every asset the address is for.",
    trustFault || assetViews.map((a) => (a.name === "native" ? "XLM" : a.name.split(":")[0])).join(", "),
  );

  const covers = assetViews.map((a) => a.coveredUntil);
  const endLedger = covers.length === 0 || covers.includes(null) ? null : Math.min(...(covers as number[]));
  const lastLapse = Math.max(0, ...views.map((l) => l.liveUntil));
  const finalFrom = Math.min(...views.filter((l) => l.liveUntil === lastLapse).map((l) => l.minLedger));
  let status: Status = "ready";
  if (checks.some((c) => !c.ok)) status = "broken";
  else if (endLedger === null || ledger > endLedger) status = "ended";
  else if (ledger >= finalFrom || endLedger < lastLapse) status = "final";
  else if (assetViews.some((a) => a.armedUntil === null)) status = "unarmed";

  return {
    status,
    ledger,
    deposit,
    forwarder,
    destination: config.destination,
    sponsor,
    assets: assetViews,
    links: views,
    position,
    endLedger,
    finalFrom,
    checks,
  };
}

export interface Landing {
  index: number;
  ledger: number;
  /** Unix seconds the ledger closed at. */
  closedAt: number;
  /** False when the link was included but its approval failed. Its signer is spent either way. */
  ok: boolean;
  /** Hash of the transaction that carried it: the fee bump around it, or the link itself if it was sent bare. */
  hash: string;
}

/**
 * Where and when each used link landed, for as far back as the RPC server
 * remembers. Older ones are simply left out.
 */
export async function landings(server: rpc.Server, network: Network, links: LinkView[]): Promise<Landing[]> {
  const used = links.filter((l) => l.state === "used");
  const found = await Promise.all(
    used.map(async (link): Promise<Landing | null> => {
      try {
        const tx = await server.getTransaction(hex(StrKey.decodePreAuthTx(link.signer)));
        if (tx.status === rpc.Api.GetTransactionStatus.NOT_FOUND) return null;
        const carrier = hex(TransactionBuilder.fromXDR(tx.envelopeXdr, network.passphrase).hash());
        return {
          index: link.index,
          ledger: tx.ledger,
          closedAt: Number(tx.createdAt),
          ok: tx.status === rpc.Api.GetTransactionStatus.SUCCESS,
          hash: carrier,
        };
      } catch {
        return null;
      }
    }),
  );
  return found.filter((l) => l !== null);
}
