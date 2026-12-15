import { PUBLIC, TESTNET, connect, verify } from "../src/index.ts";

const [deposit, where] = process.argv.slice(2);
if (!deposit) {
  console.error("usage: npm run verify -- <deposit address> [public]");
  process.exit(2);
}
const net = where === "public" ? PUBLIC : TESTNET;
const report = await verify(connect(net), net, { deposit });

console.log(`${deposit} on ${net.name}, ledger ${report.ledger}`);
for (const c of report.checks) console.log(`  ${c.ok ? "ok  " : "FAIL"} ${c.claim} (${c.found})`);
if (report.destination) console.log(`  pays ${report.destination}`);
if (report.sponsor) console.log(`  reserves backed by ${report.sponsor}`);
for (const a of report.assets) {
  const name = a.name === "native" ? "XLM" : a.name.split(":")[0];
  const armed = a.armedUntil === null ? "no live approval" : `approved until ledger ${a.armedUntil}`;
  const cover = a.coveredUntil === null ? "nothing can move it any more" : `can be moved until ledger ${a.coveredUntil}`;
  console.log(`  ${name}: ${a.waiting} stroops waiting, ${armed}, ${cover}`);
}
for (const l of report.links) {
  const window = `ledgers ${l.minLedger} to ${l.maxLedger}, approval to ${l.liveUntil}`;
  console.log(`  instruction ${String(l.index).padStart(2)} ${l.state.padEnd(7)} ${window}`);
}
console.log(`status: ${report.status}`);
process.exit(report.status === "broken" ? 1 : 0);
