import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const wasm = readFileSync(new URL("../wasm/forwarder.wasm", import.meta.url));
const hash = createHash("sha256").update(wasm).digest("hex");
const lines = wasm.toString("base64").match(/.{1,100}/g).map((l) => `  "${l}",`).join("\n");

writeFileSync(
  new URL("../src/wasm.ts", import.meta.url),
  `// Written by scripts/embed-wasm.mjs from wasm/forwarder.wasm. A test fails if the two disagree.

/**
 * SHA-256 of the forwarder as built from \`contracts/forwarder\`. \`verify\`
 * expects to find exactly this code running at a forwarder's address.
 */
export const FORWARDER_WASM_HASH = "${hash}";

/** The forwarder itself, base64, so it can be uploaded from anywhere the library runs. */
export const FORWARDER_WASM_BASE64 = [
${lines}
].join("");
`,
);
console.log(hash);
