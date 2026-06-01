"use strict";

const MAX_VARINT_BYTES = 5;
const SEGMENT_BITS = 0x7f;
const CONTINUE_BIT = 0x80;

function readVarInt(buffer, offset = 0) {
  let value = 0;
  let position = 0;

  for (let i = 0; i < MAX_VARINT_BYTES; i += 1) {
    if (offset + i >= buffer.length) {
      return null;
    }

    const currentByte = buffer[offset + i];
    value |= (currentByte & SEGMENT_BITS) << position;

    if ((currentByte & CONTINUE_BIT) === 0) {
      return { value: value | 0, size: i + 1 };
    }

    position += 7;
  }

  throw new Error("VarInt is too big");
}

function writeVarInt(value) {
  let unsigned = value >>> 0;
  const bytes = [];

  while (true) {
    if ((unsigned & ~SEGMENT_BITS) === 0) {
      bytes.push(unsigned);
      break;
    }

    bytes.push((unsigned & SEGMENT_BITS) | CONTINUE_BIT);
    unsigned >>>= 7;
  }

  return Buffer.from(bytes);
}

function readString(buffer, offset = 0) {
  const length = readVarInt(buffer, offset);
  if (!length) {
    return null;
  }

  const start = offset + length.size;
  const end = start + length.value;
  if (length.value < 0 || end > buffer.length) {
    return null;
  }

  return {
    value: buffer.subarray(start, end).toString("utf8"),
    size: length.size + length.value
  };
}

function writeString(value) {
  const body = Buffer.from(String(value), "utf8");
  return Buffer.concat([writeVarInt(body.length), body]);
}

function encodeFrame(payload) {
  return Buffer.concat([writeVarInt(payload.length), payload]);
}

function encodePacketPayload(packetId, body = Buffer.alloc(0)) {
  return Buffer.concat([writeVarInt(packetId), body]);
}

module.exports = {
  MAX_VARINT_BYTES,
  readVarInt,
  writeVarInt,
  readString,
  writeString,
  encodeFrame,
  encodePacketPayload
};
