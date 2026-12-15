import { REPO, SUITES } from "@/lib/site";

const COMMANDS = [
  {
    run: "npm run demo",
    does: `Opens a fresh address on testnet and plays ${SUITES.demoScenes} scenes against it: payment, renewal, a skipped period, the dead key, the end. ${SUITES.demoChecks} assertions, each read back from the ledger.`,
  },
  {
    run: "npm test",
    does: `${SUITES.library} tests of the schedule, the instruction builder and the upkeep logic, most of them properties run over generated chains.`,
  },
  {
    run: "cargo test",
    does: `${SUITES.contract} tests of the forwarder, including every way a sweep should be refused.`,
  },
  {
    run: "npm run verify -- G…",
    does: "The eight checks above for any address, from a terminal.",
  },
];

const SNIPPET = `import { TESTNET, connect, open, tend, verify } from "@letterbox/sdk";

const server = connect(TESTNET);

// once, when the user asks for a deposit address
const made = await open({
  server,
  network: TESTNET,
  sponsor,              // pays for setup and backs the reserves
  destination: wallet,  // the C address deposits end up in
  assets,
  wasmHash,
});

// before showing it, and any time after
const report = await verify(server, TESTNET, { deposit: made.deposit });
if (report.status === "broken") throw new Error("do not show this address");

// on a timer, or when the user opens the app
await tend(server, TESTNET, payer, { deposit: made.deposit });`;

export function Proof() {
  return (
    <div className="proof">
      <div className="proof-run">
        <h3>Run all of it yourself</h3>
        <ul>
          {COMMANDS.map((c) => (
            <li key={c.run}>
              <code className="mono">{c.run}</code>
              <p>{c.does}</p>
            </li>
          ))}
        </ul>
        {REPO ? (
          <a className="textlink" href={REPO} target="_blank" rel="noreferrer">
            Read the source
          </a>
        ) : null}
      </div>
      <div className="proof-use">
        <h3>Three calls for a wallet</h3>
        <p>
          The library is what this site runs on. A wallet can open addresses for its users with its own sponsor account, and nothing
          about an address depends on this site staying up.
        </p>
        <pre className="source-code mono">
          <code>{SNIPPET}</code>
        </pre>
      </div>
    </div>
  );
}
