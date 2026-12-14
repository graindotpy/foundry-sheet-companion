import test from "node:test";
import assert from "node:assert/strict";
import { normaliseAddress } from "../web/model/address.mjs";

test("game addresses as people type them", () => {
  const cases = {
    "foundry.example.com": "https://foundry.example.com",
    " Foundry.Example.com/ ": "https://foundry.example.com",
    "https://foundry.example.com/game": "https://foundry.example.com",
    "https://foundry.example.com/join/": "https://foundry.example.com",
    "http://foundry.example.com": "http://foundry.example.com",
    "192.168.1.5:30000": "http://192.168.1.5:30000",
    "192.168.1.5:30000/game": "http://192.168.1.5:30000",
    "example.com:30000": "http://example.com:30000",
    "localhost:30000": "http://localhost:30000",
    "https://example.com/vtt/join": "https://example.com/vtt",
    "https://example.com/vtt": "https://example.com/vtt",
    "": "",
    "not an address": "",
    "ftp://example.com": "",
    "javascript:alert(1)": "",
    "nodots": ""
  };
  for ( const [input, expected] of Object.entries(cases) ) assert.equal(normaliseAddress(input), expected, input);
  assert.equal(normaliseAddress(null), "");
});
