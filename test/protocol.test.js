"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { PacketFramer } = require("../src/protocol/framer");
const {
  readVarInt,
  writeVarInt,
  writeString,
  encodeFrame,
  encodePacketPayload
} = require("../src/protocol/varint");
const { decodePacketPayload, encodePacketFrame } = require("../src/protocol/codec");
const {
  parseHandshakeBody,
  buildHandshakeBody,
  fallbackPacketName,
  looksLikePlayerMessage,
  looksLikePlayerCommand
} = require("../src/protocol/packets");
const { MappingStore } = require("../src/protocol/mappings");
const {
  formatPlayerChatMessage,
  extractPlayerChatMessage,
  canObservePlayerChat
} = require("../src/session");

test("VarInt round trips representative values", () => {
  for (const value of [0, 1, 2, 127, 128, 255, 25565, 765, 2147483647, -1]) {
    const encoded = writeVarInt(value);
    const decoded = readVarInt(encoded);
    assert.equal(decoded.value, value);
    assert.equal(decoded.size, encoded.length);
  }
});

test("PacketFramer reads split packet frames", () => {
  const framer = new PacketFramer();
  const payload = Buffer.from([0x00, 0x01, 0x02, 0x03]);
  const frame = encodeFrame(payload);

  framer.append(frame.subarray(0, 2));
  assert.equal(framer.readFrame(), null);

  framer.append(frame.subarray(2));
  assert.deepEqual(framer.readFrame(), payload);
  assert.equal(framer.readFrame(), null);
});

test("Codec decodes uncompressed packet payload", () => {
  const framePayload = encodePacketPayload(0x0f, Buffer.from([0xaa, 0xbb]));
  const decoded = decodePacketPayload(framePayload, false);

  assert.equal(decoded.packetId, 0x0f);
  assert.deepEqual(decoded.body, Buffer.from([0xaa, 0xbb]));
});

test("Codec decodes compressed packet payload", () => {
  const frame = encodePacketFrame(0x0f, Buffer.concat([writeString("hello")]), true, 1);
  const framer = new PacketFramer();
  framer.append(frame);
  const decoded = decodePacketPayload(framer.readFrame(), true);

  assert.equal(decoded.packetId, 0x0f);
  assert.equal(decoded.compressed, true);
});

test("Handshake parse/build preserves fields", () => {
  const body = buildHandshakeBody({
    protocolVersion: 765,
    serverAddress: "example.org",
    serverPort: 25565,
    nextState: 2
  });

  assert.deepEqual(parseHandshakeBody(body), {
    protocolVersion: 765,
    serverAddress: "example.org",
    serverPort: 25565,
    nextState: 2
  });
});

test("MappingStore displays generated version aliases and fallback protocol labels", () => {
  const mappings = new MappingStore();
  mappings.addMapping({ version: "1.16.4", protocol: 754, states: {} });
  mappings.addMapping({ version: "1.16.5", protocol: 754, states: {} });

  assert.equal(mappings.getVersionLabel(754), "1.16.5 -> 1.16.4");
  assert.equal(mappings.getVersionLabel(774), "1.21.11");
  assert.equal(mappings.getVersionLabel(999999), "protocol 999999");
});

test("Fallback packet names include modern serverbound chat packets", () => {
  assert.equal(fallbackPacketName("configuration", "clientbound", 0x03, 774), "finish_configuration");
  assert.equal(fallbackPacketName("configuration", "serverbound", 0x03, 774), "finish_configuration");
  assert.equal(fallbackPacketName("play", "serverbound", 0x06, 774), "chat_command");
  assert.equal(fallbackPacketName("play", "serverbound", 0x07, 774), "chat_command_signed");
  assert.equal(fallbackPacketName("play", "serverbound", 0x08, 774), "chat_message");
  assert.equal(fallbackPacketName("play", "serverbound", 0x0e, 774), "packet_0x0e");
  assert.equal(looksLikePlayerMessage("chat_command_signed"), true);
  assert.equal(looksLikePlayerCommand("packet_chat_command"), true);
});

test("Chat formatter skips empty and invisible startup packets", () => {
  assert.equal(formatPlayerChatMessage("chat_message", 0x07, ""), null);
  assert.equal(formatPlayerChatMessage("chat_message", 0x07, "   "), null);
  assert.equal(formatPlayerChatMessage("chat_message", 0x07, "\u0000\u0001"), null);
  assert.equal(formatPlayerChatMessage("chat_message", 0x07, "\u200b\ufeff\u2060"), null);
  assert.equal(formatPlayerChatMessage("chat_message", 0x07, "minecraft:brand"), null);
  assert.equal(formatPlayerChatMessage("chat_message", 0x07, " hello "), "hello");
  assert.equal(formatPlayerChatMessage("chat_message", 0x07, "добрый день"), "добрый день");
  assert.equal(formatPlayerChatMessage("chat_message", 0x07, "?!"), "?!");
  assert.equal(formatPlayerChatMessage("chat_command", 0x06, "spawn", 774), "/spawn");
});

test("Chat extractor logs normal messages without slash", () => {
  assert.equal(
    extractPlayerChatMessage("packet_0x08", 0x08, writeString("dsa"), 774),
    "dsa"
  );
  assert.equal(
    extractPlayerChatMessage("packet_0x06", 0x06, writeString("spawn"), 774),
    "/spawn"
  );
});

test("Chat observer works after login even if modern state is still configuration", () => {
  assert.equal(canObservePlayerChat("configuration", "i2qh", "packet_0x08", 0x08, 774), true);
  assert.equal(canObservePlayerChat("configuration", "i2qh", "packet_0x0e", 0x0e, 774), false);
  assert.equal(canObservePlayerChat("configuration", null, "packet_0x08", 0x08, 774), false);
  assert.equal(canObservePlayerChat("status", "i2qh", "packet_0x08", 0x08, 774), false);
});
