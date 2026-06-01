"use strict";

const zlib = require("node:zlib");
const { readVarInt, writeVarInt, encodeFrame, encodePacketPayload } = require("./varint");

function decodePacketPayload(payload, compressionEnabled) {
  let packetData = payload;
  let compressed = false;
  let declaredDataLength = 0;

  if (compressionEnabled) {
    const dataLength = readVarInt(payload, 0);
    if (!dataLength) {
      throw new Error("Compressed packet is missing data length");
    }

    declaredDataLength = dataLength.value;
    const compressedBody = payload.subarray(dataLength.size);
    if (declaredDataLength > 0) {
      packetData = zlib.inflateSync(compressedBody);
      compressed = true;
    } else {
      packetData = compressedBody;
    }
  }

  const packetId = readVarInt(packetData, 0);
  if (!packetId) {
    throw new Error("Packet payload is missing packet id");
  }

  return {
    packetId: packetId.value,
    packetIdSize: packetId.size,
    body: packetData.subarray(packetId.size),
    packetData,
    rawPayload: payload,
    compressed,
    declaredDataLength
  };
}

function encodePacketFrame(packetId, body, compressionEnabled, compressionThreshold = 256) {
  const packetData = encodePacketPayload(packetId, body);

  if (!compressionEnabled) {
    return encodeFrame(packetData);
  }

  if (compressionThreshold < 0 || packetData.length < compressionThreshold) {
    return encodeFrame(Buffer.concat([writeVarInt(0), packetData]));
  }

  const compressed = zlib.deflateSync(packetData);
  return encodeFrame(Buffer.concat([writeVarInt(packetData.length), compressed]));
}

module.exports = { decodePacketPayload, encodePacketFrame };
