import {
  Account,
  Address,
  Asset,
  Keypair,
  Memo,
  Networks,
  Operation,
  SorobanDataBuilder,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  APPROVE_AMOUNT,
  type LinkFacts,
  LinkError,
  allowanceKey,
  buildChain,
  RECORD_BYTES,
  buildLink,
  chainFacts,
  encodeLink,
  instanceKey,
  linkSigner,
  packLink,
  readLink,
  readRecord,
  unpackLink,
} from "../src/links.ts";
import { plan } from "../src/schedule.ts";

const NET = Networks.TESTNET;
const contract = (fill: number) => StrKey.encodeContract(Buffer.alloc(32, fill));
const account = (fill: number) => StrKey.encodeEd25519PublicKey(Buffer.alloc(32, fill));

const base: LinkFacts = {
  deposit: account(1),
  forwarder: contract(2),
  asset: Asset.native().contractId(NET),
  amount: APPROVE_AMOUNT,
  liveUntil: 9_000,
  sequence: (500n << 32n) + 1n,
  minSequence: 500n << 32n,
  minLedger: 1_000,
  maxLedger: 8_000,
  inclusionFee: 100,
  costs: { instructions: 2_000_000, diskReadBytes: 0, writeBytes: 1_000, resourceFee: 50_000_000n },
};

const facts: fc.Arbitrary<LinkFacts> = fc
  .record({
    deposit: fc.integer({ min: 0, max: 255 }),
    forwarder: fc.integer({ min: 0, max: 255 }),
    asset: fc.integer({ min: 0, max: 255 }),
    amount: fc.bigInt({ min: 1n, max: APPROVE_AMOUNT }),
    minLedger: fc.integer({ min: 1, max: 2 ** 31 }),
    span: fc.integer({ min: 0, max: 4_000_000 }),
    tail: fc.integer({ min: 1, max: 100_000 }),
    start: fc.bigInt({ min: 1n, max: (1n << 62n) - 64n }),
    index: fc.integer({ min: 0, max: 19 }),
    skips: fc.boolean(),
    inclusionFee: fc.integer({ min: 1, max: 100_000 }),
    instructions: fc.integer({ min: 0, max: 100_000_000 }),
    diskReadBytes: fc.integer({ min: 0, max: 200_000 }),
    writeBytes: fc.integer({ min: 0, max: 130_000 }),
    resourceFee: fc.bigInt({ min: 1n, max: 2_000_000_000n }),
  })
  .map((r) => ({
    deposit: account(r.deposit),
    forwarder: contract(r.forwarder),
    asset: contract(r.asset),
    amount: r.amount,
    liveUntil: r.minLedger + r.span + r.tail,
    sequence: r.start + BigInt(r.index) + 1n,
    minSequence: r.skips ? r.start : null,
    minLedger: r.minLedger,
    maxLedger: r.minLedger + r.span,
    inclusionFee: r.inclusionFee,
    costs: {
      instructions: r.instructions,
      diskReadBytes: r.diskReadBytes,
      writeBytes: r.writeBytes,
      resourceFee: r.resourceFee,
    },
  }));

/** A hand-built transaction from the deposit account, for shapes `buildLink` will not make. */
function forge(change: {
  ops?: xdr.Operation[];
  timebounds?: { minTime: number; maxTime: number };
  extraSigners?: string[];
  auth?: xdr.SorobanAuthorizationEntry[];
  call?: Partial<{ fn: string; args: xdr.ScVal[]; asset: string }>;
  footprint?: { readOnly: xdr.LedgerKey[]; readWrite: xdr.LedgerKey[] };
  opSource?: string;
  noLedgerBounds?: boolean;
  noSoroban?: boolean;
}) {
  const call = new xdr.InvokeContractArgs({
    contractAddress: new Address(change.call?.asset ?? base.asset).toScAddress(),
    functionName: change.call?.fn ?? "approve",
    args: change.call?.args ?? [
      new Address(base.deposit).toScVal(),
      new Address(base.forwarder).toScVal(),
      nativeToScVal(base.amount, { type: "i128" }),
      nativeToScVal(base.liveUntil, { type: "u32" }),
    ],
  });
  const auth = change.auth ?? [
    new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call),
        subInvocations: [],
      }),
    }),
  ];
  const footprint = change.footprint ?? {
    readOnly: [instanceKey(base.asset)],
    readWrite: [allowanceKey(base.asset, base.deposit, base.forwarder)],
  };
  const data = new SorobanDataBuilder()
    .setFootprint(footprint.readOnly, footprint.readWrite)
    .setResources(base.costs.instructions, base.costs.diskReadBytes, base.costs.writeBytes)
    .setResourceFee(base.costs.resourceFee)
    .build();
  const builder = new TransactionBuilder(new Account(base.deposit, (base.sequence - 1n).toString()), {
    fee: "100",
    networkPassphrase: NET,
    timebounds: change.timebounds ?? { minTime: 0, maxTime: 0 },
    ...(change.noLedgerBounds ? {} : { ledgerbounds: { minLedger: base.minLedger, maxLedger: base.maxLedger } }),
    minAccountSequence: base.minSequence!.toString(),
    ...(change.extraSigners ? { extraSigners: change.extraSigners } : {}),
    ...(change.noSoroban ? {} : { sorobanData: data }),
  });
  const ops = change.ops ?? [
    Operation.invokeHostFunction({
      func: xdr.HostFunction.hostFunctionTypeInvokeContract(call),
      auth,
      ...(change.opSource ? { source: change.opSource } : {}),
    }),
  ];
  for (const op of ops) builder.addOperation(op);
  return builder.build();
}

const refuses = (bytes: Uint8Array) => expect(() => readLink(bytes, NET)).toThrow(LinkError);

describe("a link", () => {
  it("reads back as exactly the facts it was built from", () => {
    fc.assert(
      fc.property(facts, (f) => {
        const tx = buildLink(f, NET);
        const read = readLink(encodeLink(tx), NET);
        expect(read.facts).toEqual(f);
        expect(Buffer.from(read.tx.hash())).toEqual(Buffer.from(tx.hash()));
      }),
      { numRuns: 150 },
    );
  }, 60_000);

  it("is one unsigned approve from the deposit account to the forwarder", () => {
    const tx = buildLink(base, NET);
    expect(tx.source).toBe(base.deposit);
    expect(tx.signatures).toHaveLength(0);
    expect(tx.operations).toHaveLength(1);
    expect(tx.sequence).toBe(base.sequence.toString());
    expect(tx.ledgerBounds).toEqual({ minLedger: 1_000, maxLedger: 8_000 });
    expect(tx.minAccountSequence).toBe(base.minSequence!.toString());
    expect(tx.memo.type).toBe("none");
    expect(Number(tx.fee)).toBe(100 + 50_000_000);
    expect(encodeLink(tx).length).toBeLessThanOrEqual(2048);
  });

  it("names a signer that changes with any fact and with the network", () => {
    const signer = linkSigner(buildLink(base, NET));
    expect(StrKey.decodePreAuthTx(signer)).toHaveLength(32);
    expect(linkSigner(buildLink(base, Networks.PUBLIC))).not.toBe(signer);
    const changes: Partial<LinkFacts>[] = [
      { deposit: account(9) },
      { forwarder: contract(9) },
      { asset: contract(9) },
      { amount: 1n },
      { liveUntil: 9_001 },
      { sequence: base.sequence + 1n },
      { minSequence: null },
      { minLedger: 1_001 },
      { maxLedger: 8_001 },
      { inclusionFee: 101 },
      { costs: { ...base.costs, resourceFee: 50_000_001n } },
    ];
    for (const change of changes) expect(linkSigner(buildLink({ ...base, ...change }, NET))).not.toBe(signer);
  });

  it("cannot be altered by one byte and still read as the same link", () => {
    const bytes = encodeLink(buildLink(base, NET));
    const hash = Buffer.from(buildLink(base, NET).hash()).toString("hex");
    fc.assert(
      fc.property(fc.nat(bytes.length - 1), fc.integer({ min: 1, max: 255 }), (at, flip) => {
        const bent = Uint8Array.from(bytes);
        bent[at] = bent[at]! ^ flip;
        try {
          const read = readLink(bent, NET);
          expect(Buffer.from(read.tx.hash()).toString("hex")).not.toBe(hash);
          expect(read.facts).not.toEqual(base);
        } catch (e) {
          expect(e).toBeInstanceOf(LinkError);
        }
      }),
      { numRuns: 1_000 },
    );
  }, 120_000);

  it("accepts the hand-built twin of a real link, so the refusals below are about the change alone", () => {
    expect(readLink(encodeLink(forge({})), NET).facts).toEqual(base);
  });

  const stranger = Keypair.random().publicKey();
  const subCall = new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(contract(5)).toScAddress(),
        functionName: "transfer",
        args: [],
      }),
    ),
    subInvocations: [],
  });
  const approveArgs = (a: Partial<{ from: string; spender: string }>) => [
    new Address(a.from ?? base.deposit).toScVal(),
    new Address(a.spender ?? base.forwarder).toScVal(),
    nativeToScVal(base.amount, { type: "i128" }),
    nativeToScVal(base.liveUntil, { type: "u32" }),
  ];
  const rootFor = (args: xdr.ScVal[], subs: xdr.SorobanAuthorizedInvocation[] = []) =>
    new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(base.asset).toScAddress(),
          functionName: "approve",
          args,
        }),
      ),
      subInvocations: subs,
    });

  it.each<[string, Parameters<typeof forge>[0]]>([
    ["a payment", { ops: [Operation.payment({ destination: stranger, asset: Asset.native(), amount: "1" })], noSoroban: true }],
    ["a new signer", { ops: [Operation.setOptions({ signer: { ed25519PublicKey: stranger, weight: 1 } })], noSoroban: true }],
    ["an account merge", { ops: [Operation.accountMerge({ destination: stranger })], noSoroban: true }],
    ["a call to another function", { call: { fn: "transfer" } }],
    ["a call to burn", { call: { fn: "burn", args: [new Address(base.deposit).toScVal(), nativeToScVal(1n, { type: "i128" })] } }],
    ["an approval on behalf of another account", { call: { args: approveArgs({ from: stranger }) } }],
    ["an approval to a classic account", { call: { args: approveArgs({ spender: stranger }) } }],
    ["a fifth argument", { call: { args: [...approveArgs({}), nativeToScVal(1, { type: "u32" })] } }],
    ["a time window", { timebounds: { minTime: 0, maxTime: 2_000_000_000 } }],
    ["an extra signer requirement", { extraSigners: [stranger] }],
    ["an operation with its own source", { opSource: stranger }],
    ["no ledger window", { noLedgerBounds: true }],
    ["no authorisation entry", { auth: [] }],
    ["an authorisation for a different call", { auth: [new xdr.SorobanAuthorizationEntry({ credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(), rootInvocation: rootFor(approveArgs({ spender: contract(9) })) })] }],
    ["an authorisation that reaches into another contract", { auth: [new xdr.SorobanAuthorizationEntry({ credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(), rootInvocation: rootFor(approveArgs({}), [subCall]) })] }],
    ["a second authorisation entry", { auth: [0, 1].map(() => new xdr.SorobanAuthorizationEntry({ credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(), rootInvocation: rootFor(approveArgs({})) })) }],
    ["a wider footprint", { footprint: { readOnly: [instanceKey(base.asset), instanceKey(contract(5))], readWrite: [allowanceKey(base.asset, base.deposit, base.forwarder)] } }],
    ["a footprint for another spender", { footprint: { readOnly: [instanceKey(base.asset)], readWrite: [allowanceKey(base.asset, base.deposit, contract(9))] } }],
  ])("refuses %s", (_, change) => {
    refuses(encodeLink(forge(change)));
  });

  it("refuses two operations, even two approvals", () => {
    const one = forge({}).toEnvelope();
    if (one.type !== "envelopeTypeTx") throw new Error("unreachable");
    const op = one.v1.tx.operations[0]!;
    const doubled = xdr.TransactionEnvelope.envelopeTypeTx(
      new xdr.TransactionV1Envelope({
        tx: new xdr.Transaction({ ...one.v1.tx, operations: [op, op] }),
        signatures: [],
      }),
    );
    refuses(doubled.toXDR());
  });

  it("refuses a memo", () => {
    const one = forge({}).toEnvelope();
    if (one.type !== "envelopeTypeTx") throw new Error("unreachable");
    const noted = xdr.TransactionEnvelope.envelopeTypeTx(
      new xdr.TransactionV1Envelope({
        tx: new xdr.Transaction({ ...one.v1.tx, memo: Memo.text("hello").toXDRObject() }),
        signatures: [],
      }),
    );
    refuses(noted.toXDR());
  });

  it("refuses a link that already carries a signature", () => {
    const tx = buildLink(base, NET);
    tx.sign(Keypair.random());
    refuses(encodeLink(tx));
  });

  it("refuses a fee bump, a link for another network's hash, and bytes that are not a transaction", () => {
    const link = buildLink(base, NET);
    const bump = TransactionBuilder.buildFeeBumpTransaction(Keypair.random(), "200", link, NET);
    refuses(bump.toEnvelope().toXDR());
    refuses(new Uint8Array(0));
    refuses(new Uint8Array(300).fill(7));
    refuses(encodeLink(link).slice(0, -4));
  });
});

describe("a stored link", () => {
  const whole: fc.Arbitrary<LinkFacts> = facts.map((f) => ({ ...f, amount: APPROVE_AMOUNT }));
  const where = { deposit: base.deposit, forwarder: base.forwarder };

  it("is a fixed 86 bytes, about a ninth of the transaction it stands for", () => {
    const record = packLink(base);
    expect(record).toHaveLength(RECORD_BYTES);
    expect(RECORD_BYTES).toBe(86);
    expect(encodeLink(buildLink(base, NET)).length).toBeGreaterThan(8 * RECORD_BYTES);
  });

  it("unpacks to exactly the facts it was packed from", () => {
    fc.assert(
      fc.property(whole, (f) => {
        expect(unpackLink(packLink(f), f)).toEqual(f);
      }),
      { numRuns: 300 },
    );
  });

  it("rebuilds the very transaction whose hash the account holds", () => {
    fc.assert(
      fc.property(whole, (f) => {
        const read = readRecord(packLink(f), f, NET);
        expect(read.facts).toEqual(f);
        expect(linkSigner(read.tx)).toBe(linkSigner(buildLink(f, NET)));
      }),
      { numRuns: 100 },
    );
  }, 60_000);

  it("cannot be altered by one byte and still stand for the same signer", () => {
    const record = packLink(base);
    const signer = linkSigner(buildLink(base, NET));
    fc.assert(
      fc.property(fc.nat(RECORD_BYTES - 1), fc.integer({ min: 1, max: 255 }), (at, flip) => {
        const bent = Uint8Array.from(record);
        bent[at] = bent[at]! ^ flip;
        try {
          expect(linkSigner(readRecord(bent, where, NET).tx)).not.toBe(signer);
        } catch (e) {
          expect(e).toBeInstanceOf(LinkError);
        }
      }),
      { numRuns: 1_000 },
    );
  }, 120_000);

  it("speaks for whichever account and forwarder it is read under, so a copied record matches no other account's signers", () => {
    const record = packLink(base);
    const here = linkSigner(readRecord(record, where, NET).tx);
    expect(linkSigner(readRecord(record, { ...where, deposit: account(9) }, NET).tx)).not.toBe(here);
    expect(linkSigner(readRecord(record, { ...where, forwarder: contract(9) }, NET).tx)).not.toBe(here);
  });

  it("refuses a partial approval, a wrong size, an unknown version and a muddled skip", () => {
    expect(() => packLink({ ...base, amount: 1n })).toThrow(LinkError);
    expect(() => packLink({ ...base, liveUntil: 2 ** 32 })).toThrow(LinkError);
    const record = packLink(base);
    const bend = (at: number, value: number) => Object.assign(Uint8Array.from(record), { [at]: value });
    const refused = (bytes: Uint8Array) => expect(() => unpackLink(bytes, where)).toThrow(LinkError);
    refused(record.slice(0, -1));
    refused(new Uint8Array(RECORD_BYTES + 1));
    refused(new Uint8Array(0));
    refused(bend(0, 2));
    refused(bend(53, 2));
    const plain = packLink({ ...base, minSequence: null });
    refused(Object.assign(Uint8Array.from(plain), { 61: 1 }));
  });

  it("refuses a record whose transaction would pay no fee", () => {
    const record = packLink({ ...base, inclusionFee: 0 });
    expect(() => readRecord(record, where, NET)).toThrow(LinkError);
  });
});

describe("a chain", () => {
  const spec = {
    passphrase: NET,
    deposit: account(1),
    forwarder: contract(2),
    assets: [contract(3), contract(4)],
    chainStart: 700n << 32n,
    costs: [base.costs, { ...base.costs, writeBytes: 1_200 }],
  };
  const plans = plan({
    startLedger: 600,
    maxEntryTtl: 3_110_400,
    assets: 2,
    periods: 5,
    term: 3_000_000,
    overlap: 200_000,
    tail: 17_280,
    spareSpan: 1_000_000,
  });

  it("gives every link its own sequence number, straight after the chain start", () => {
    const links = buildChain(spec, plans);
    expect(links).toHaveLength(20);
    links.forEach((tx, i) => expect(BigInt(tx.sequence)).toBe(spec.chainStart + BigInt(i) + 1n));
    expect(new Set(links.map(linkSigner)).size).toBe(20);
  });

  it("lets only the first link of each group skip ahead", () => {
    buildChain(spec, plans).forEach((tx, i) => {
      expect(tx.minAccountSequence).toBe(plans[i]!.skips ? spec.chainStart.toString() : undefined);
    });
  });

  it("carries each asset's own costs and windows from the plan", () => {
    buildChain(spec, plans).forEach((tx, i) => {
      const { facts: f } = readLink(encodeLink(tx), NET);
      const p = plans[i]!;
      expect(f.asset).toBe(spec.assets[p.asset]);
      expect(f.costs).toEqual(spec.costs[p.asset]);
      expect([f.minLedger, f.maxLedger, f.liveUntil]).toEqual([p.minLedger, p.maxLedger, p.liveUntil]);
      expect(f.amount).toBe(APPROVE_AMOUNT);
    });
  });

  it("packs into records that rebuild every signer", () => {
    const records = chainFacts(spec, plans).map(packLink);
    const signers = records.map((r) => linkSigner(readRecord(r, spec, NET).tx));
    expect(signers).toEqual(buildChain(spec, plans).map(linkSigner));
  });

  it("refuses a plan for more assets than the chain has", () => {
    expect(() => buildChain({ ...spec, assets: [contract(3)], costs: [base.costs] }, plans)).toThrow(LinkError);
  });
});
