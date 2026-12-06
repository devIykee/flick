// `buffer/` (trailing slash) is the real `buffer` package, v6. The bare specifier, and the
// `Buffer` that Turbopack injects into any module using the name without importing it, are Next's
// own bundled copy, which predates the BigInt read/write methods. The SDK's `open_position`
// builder calls `writeBigUInt64LE`, so without this every perp swipe threw before sending.
import { Buffer as BufferV6 } from "buffer/";

const BIGINT_METHODS = [
  "readBigInt64BE",
  "readBigInt64LE",
  "readBigUInt64BE",
  "readBigUInt64LE",
  "writeBigInt64BE",
  "writeBigInt64LE",
  "writeBigUInt64BE",
  "writeBigUInt64LE",
] as const;

// Browsers have no Node `Buffer` global; web3.js and the SDK expect one. Import this module
// before any SDK call on the client.
globalThis.Buffer ??= BufferV6 as unknown as typeof globalThis.Buffer;

// `Buffer` here is whatever Turbopack injects into modules (the same copy the SDK gets). v6's
// implementations only touch the bytes through `this`, so they work on that copy's instances.
for (const target of [Buffer.prototype, globalThis.Buffer.prototype]) {
  for (const name of BIGINT_METHODS) {
    if (typeof target[name] !== "function") {
      Object.defineProperty(target, name, { value: BufferV6.prototype[name], writable: true, configurable: true });
    }
  }
}
