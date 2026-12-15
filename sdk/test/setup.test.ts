import { Account, Asset, StrKey } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { TESTNET } from "../src/network.ts";
import { POINTER, buildSetup, chainStartAt, forwarderAddress } from "../src/setup.ts";

const account = (fill: number) => StrKey.encodeEd25519PublicKey(Buffer.alloc(32, fill));
const sponsor = account(1);
const deposit = account(2);
const forwarder = forwarderAddress(TESTNET, sponsor, deposit);
const signers = [3, 4, 5].map((fill) => StrKey.encodePreAuthTx(Buffer.alloc(32, fill)));

const setup = (maxLedger = 1_000) =>
  buildSetup({
    network: TESTNET,
    sponsor: new Account(sponsor, "7"),
    deposit,
    forwarder,
    chainStart: chainStartAt(1_001),
    trustlines: [new Asset("USD", account(9))],
    signers,
    maxLedger,
  });

describe("setup", () => {
  const ops = setup().operations;
  const kinds = ops.map((op) => op.type);

  it("does everything in one transaction, in an order that leaves no gap", () => {
    expect(kinds).toEqual([
      "beginSponsoringFutureReserves",
      "createAccount",
      "bumpSequence",
      "manageData",
      "changeTrust",
      "setOptions",
      "setOptions",
      "setOptions",
      "endSponsoringFutureReserves",
      "setOptions",
    ]);
  });

  it("writes the forwarder's contract id onto the account", () => {
    const op = ops[3]!;
    if (op.type !== "manageData") throw new Error("not a data entry");
    expect(op.source).toBe(deposit);
    expect(op.name).toBe(POINTER);
    expect(StrKey.encodeContract(op.value!)).toBe(forwarder);
  });

  it("gives up the key last, after the sponsor has stopped paying", () => {
    const last = ops.at(-1)!;
    if (last.type !== "setOptions") throw new Error("not setOptions");
    expect(last.source).toBe(deposit);
    expect(last.masterWeight).toBe(0);
    expect([last.lowThreshold, last.medThreshold, last.highThreshold]).toEqual([1, 1, 1]);
    expect(last.signer).toBeUndefined();
  });

  it("installs each link as a signer of weight one", () => {
    const installed = ops.slice(5, 8).map((op) => {
      if (op.type !== "setOptions") throw new Error("not setOptions");
      const signer = op.signer as { preAuthTx: Buffer; weight: number };
      return [StrKey.encodePreAuthTx(signer.preAuthTx), signer.weight];
    });
    expect(installed).toEqual(signers.map((s) => [s, 1]));
  });

  it("refuses a deadline that could land after the sequence number it fixes", () => {
    expect(() => setup(1_001)).toThrow(/could land after/);
  });
});
