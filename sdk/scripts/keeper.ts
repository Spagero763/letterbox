import { Keypair } from "@stellar/stellar-sdk";
import { PUBLIC, TESTNET, connect, tend } from "../src/index.ts";

const [deposit, where] = process.argv.slice(2);
if (!deposit) {
  console.error("usage: npm run keeper -- <deposit address> [public]");
  process.exit(2);
}
const net = where === "public" ? PUBLIC : TESTNET;
const server = connect(net);

// The payer only pays fees. On testnet a fresh funded key is enough.
let payer: Keypair;
if (process.env.KEEPER_SECRET) payer = Keypair.fromSecret(process.env.KEEPER_SECRET);
else if (net === TESTNET) {
  payer = Keypair.random();
  await server.fundAddress(payer.publicKey());
} else {
  console.error("set KEEPER_SECRET to an account that can pay fees");
  process.exit(2);
}
console.log(`tending ${deposit} on ${net.name}, fees paid by ${payer.publicKey()}`);

for (;;) {
  const pass = await tend(server, net, payer, { deposit });
  for (const a of pass.actions) {
    if (a.kind === "link") console.log(`  ledger ${a.ledger}: instruction ${a.index} ${a.ok ? "landed" : "failed"} ${a.hash}`);
    if (a.kind === "sweep") console.log(`  swept ${a.amount} of ${a.asset}: ${a.ok ? a.hash : a.reason}`);
    if (a.kind === "extend") console.log(`  extended the forwarder's life: ${a.ok ? a.hash : a.reason}`);
  }
  if (pass.after.status === "broken" || pass.after.status === "ended") {
    console.log(`status ${pass.after.status}, nothing more to do`);
    break;
  }
  await new Promise((r) => setTimeout(r, 15_000));
}
