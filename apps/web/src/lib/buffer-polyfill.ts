import { Buffer } from "buffer";

// The SDK and web3.js reach for the Node `Buffer` global, which browsers lack. Import this module
// before any SDK call on the client.
globalThis.Buffer ??= Buffer;
