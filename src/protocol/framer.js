"use strict";

const { readVarInt } = require("./varint");

class PacketFramer {
  constructor({ maxFrameSize = 8 * 1024 * 1024 } = {}) {
    this.maxFrameSize = maxFrameSize;
    this.buffer = Buffer.alloc(0);
  }

  append(chunk) {
    if (!chunk || chunk.length === 0) {
      return;
    }
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
  }

  readFrame() {
    const length = readVarInt(this.buffer, 0);
    if (!length) {
      return null;
    }
    if (length.value < 0 || length.value > this.maxFrameSize) {
      throw new Error(`Invalid packet frame length: ${length.value}`);
    }

    const frameStart = length.size;
    const frameEnd = frameStart + length.value;
    if (this.buffer.length < frameEnd) {
      return null;
    }

    const payload = this.buffer.subarray(frameStart, frameEnd);
    this.buffer = this.buffer.subarray(frameEnd);
    return payload;
  }

  takeRemainder() {
    const remainder = this.buffer;
    this.buffer = Buffer.alloc(0);
    return remainder;
  }
}

module.exports = { PacketFramer };
