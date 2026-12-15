import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { FORWARDER_WASM_BASE64, FORWARDER_WASM_HASH } from "../src/wasm.ts";

const wasm = readFileSync(new URL("../wasm/forwarder.wasm", import.meta.url));

it("pins the hash of the forwarder that ships in this package", () => {
  expect(createHash("sha256").update(wasm).digest("hex")).toBe(FORWARDER_WASM_HASH);
});

it("embeds the same bytes it ships as a file", () => {
  expect(Buffer.from(FORWARDER_WASM_BASE64, "base64").equals(wasm)).toBe(true);
});
