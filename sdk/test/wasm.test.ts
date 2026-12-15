import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { FORWARDER_WASM_HASH } from "../src/wasm.ts";

it("pins the hash of the forwarder that ships in this package", () => {
  const wasm = readFileSync(new URL("../wasm/forwarder.wasm", import.meta.url));
  expect(createHash("sha256").update(wasm).digest("hex")).toBe(FORWARDER_WASM_HASH);
});
