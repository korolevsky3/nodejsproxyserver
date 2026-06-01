"use strict";

const net = require("node:net");
const { PacketFramer } = require("./protocol/framer");
const { decodePacketPayload } = require("./protocol/codec");
const { encodeFrame, encodePacketPayload, readVarInt } = require("./protocol/varint");
const {
  parseHandshakeBody,
  buildHandshakeBody,
  parseLoginStartBody,
  parseFirstString,
  fallbackPacketName,
  stateFromHandshakeNext,
  looksLikePlayerMessage,
  looksLikePlayerCommand,
  looksLikeServerMessage
} = require("./protocol/packets");

let nextSessionId = 1;

class ProxySession {
  constructor({ proxy, clientSocket }) {
    this.proxy = proxy;
    this.clientSocket = clientSocket;
    this.targetSocket = null;
    this.id = nextSessionId;
    nextSessionId += 1;

    this.remoteAddress = normalizeAddress(clientSocket.remoteAddress);
    this.remotePort = clientSocket.remotePort;
    this.username = null;
    this.state = "handshake";
    this.protocolVersion = null;
    this.requestedHost = null;
    this.requestedPort = null;
    this.nextState = null;

    this.compressionEnabled = false;
    this.compressionThreshold = 256;
    this.encryptionRequested = false;
    this.encryptionNoticePrinted = false;
    this.rawTunnel = false;

    this.muted = false;
    this.deaf = false;
    this.closed = false;
    this.loggedOutAnnounced = false;

    this.clientFramer = new PacketFramer();
    this.serverFramer = new PacketFramer();
  }

  start() {
    this.targetSocket = net.createConnection({
      host: this.proxy.targetHost,
      port: this.proxy.targetPort
    });

    this.targetSocket.on("connect", () => {
      this.proxy.logger.debug(
        `#${this.id} connected ${this.remoteAddress}:${this.remotePort} -> ${this.proxy.targetHost}:${this.proxy.targetPort}`
      );
    });

    this.clientSocket.on("data", (chunk) => this.handleData("serverbound", chunk));
    this.targetSocket.on("data", (chunk) => this.handleData("clientbound", chunk));

    this.clientSocket.on("error", (error) => this.close(`client error: ${error.message}`));
    this.targetSocket.on("error", (error) => this.close(`target error: ${error.message}`));
    this.clientSocket.on("close", () => this.close("client closed"));
    this.targetSocket.on("close", () => this.close("target closed"));
  }

  handleData(direction, chunk) {
    if (this.closed) {
      return;
    }

    const destination = direction === "serverbound" ? this.targetSocket : this.clientSocket;
    if (this.rawTunnel) {
      destination.write(chunk);
      return;
    }

    const framer = direction === "serverbound" ? this.clientFramer : this.serverFramer;
    try {
      framer.append(chunk);
      while (!this.rawTunnel) {
        const payload = framer.readFrame();
        if (!payload) {
          break;
        }
        this.processPacket(direction, payload);
      }

      if (this.rawTunnel) {
        const remainder = framer.takeRemainder();
        if (remainder.length > 0) {
          destination.write(remainder);
        }
      }
    } catch (error) {
      this.close(`packet error: ${error.message}`);
    }
  }

  processPacket(direction, payload) {
    const stateBefore = this.state;
    const parsed = decodePacketPayload(payload, this.compressionEnabled);
    const mappingDirection = direction;
    let packetName = this.proxy.mappings.resolve(
      this.protocolVersion,
      this.state,
      mappingDirection,
      parsed.packetId
    );
    packetName ||= fallbackPacketName(
      this.state,
      mappingDirection,
      parsed.packetId,
      this.protocolVersion
    );

    const event = this.buildPacketEvent(direction, parsed, packetName);
    const packetHookName = direction === "serverbound" ? "player_packet" : "server_packet";
    const packetHook = this.proxy.scripts.emitCancelable(packetHookName, event);
    const cancelReasons = [...packetHook.reasons];

    const beforeForward = [];
    let outgoingPayload = payload;

    if (direction === "serverbound") {
      beforeForward.push(...this.handleServerbound(parsed, packetName, cancelReasons));
      if (stateBefore === "handshake" && parsed.packetId === 0 && this.proxy.rewriteHost) {
        outgoingPayload = this.rewriteHandshake(parsed.body);
      }
    } else {
      beforeForward.push(...this.handleClientbound(parsed, packetName, cancelReasons));
    }

    if (cancelReasons.length > 0) {
      this.proxy.logger.debug(
        `#${this.id} cancelled ${direction} ${this.state}/${packetName}: ${cancelReasons.join("; ")}`
      );
      return;
    }

    const destination = direction === "serverbound" ? this.targetSocket : this.clientSocket;
    destination.write(encodeFrame(outgoingPayload));

    for (const action of beforeForward) {
      action();
    }
  }

  handleServerbound(parsed, packetName, cancelReasons) {
    const afterForward = [];

    if (this.state === "handshake" && parsed.packetId === 0) {
      const handshake = parseHandshakeBody(parsed.body);
      this.protocolVersion = handshake.protocolVersion;
      this.requestedHost = handshake.serverAddress;
      this.requestedPort = handshake.serverPort;
      this.nextState = handshake.nextState;
      this.state = stateFromHandshakeNext(handshake.nextState);
      this.proxy.logger.debug(
        `#${this.id} handshake protocol=${handshake.protocolVersion} requested=${handshake.serverAddress}:${handshake.serverPort} state=${this.state}`
      );
      return afterForward;
    }

    if (this.state === "login" && packetName === "login_start") {
      const username = parseLoginStartBody(parsed.body);
      if (username && !this.username) {
        this.username = username;
        const minecraftVersion = this.minecraftVersionLabel();
        this.proxy.logger.info(
          `[+] New player joined: ${username} (${this.remoteAddress}, ${minecraftVersion})`
        );
        this.proxy.scripts.emit("playerJoin", this.buildBaseEvent({ username, minecraftVersion }));
      }
    }

    if (this.state === "login" && this.encryptionRequested && packetName === "encryption_response") {
      afterForward.push(() => {
        this.rawTunnel = true;
        if (!this.encryptionNoticePrinted) {
          this.encryptionNoticePrinted = true;
          this.proxy.logger.warn(
            `Encrypted session for ${this.displayName()}; chat and command packets cannot be logged through raw forwarding.`
          );
        }
        this.proxy.logger.debug(
          `#${this.id} switched to raw encrypted tunnel; packet observation is paused for this session`
        );
      });
    }

    if (this.state === "configuration" && packetName.includes("finish_configuration")) {
      afterForward.push(() => {
        this.state = "play";
      });
    }

    if (canObservePlayerChat(this.state, this.username, packetName, parsed.packetId, this.protocolVersion)) {
      const message = extractPlayerChatMessage(
        packetName,
        parsed.packetId,
        parsed.body,
        this.protocolVersion
      );
      if (!message) {
        return afterForward;
      }

      const messageEvent = this.buildBaseEvent({
        message,
        packetName,
        packetId: parsed.packetId
      });
      const messageHook = this.proxy.scripts.emitCancelable("player_message", messageEvent);
      cancelReasons.push(...messageHook.reasons);

      if (this.muted) {
        cancelReasons.push("player is muted");
      }
      this.proxy.logger.info(`[CHAT] ${this.displayName()}: ${message}`);
    }

    return afterForward;
  }

  handleClientbound(parsed, packetName, cancelReasons) {
    const afterForward = [];

    if (this.state === "login" && packetName === "encryption_request") {
      this.encryptionRequested = true;
    }

    if (this.state === "login" && (packetName === "set_compression" || packetName.includes("compression"))) {
      const threshold = readVarInt(parsed.body, 0);
      if (threshold) {
        afterForward.push(() => {
          this.compressionEnabled = true;
          this.compressionThreshold = threshold.value;
          this.proxy.logger.debug(`#${this.id} compression threshold ${threshold.value}`);
        });
      }
    }

    if (this.state === "login" && packetName === "login_success") {
      afterForward.push(() => {
        this.state = this.protocolVersion >= 764 ? "configuration" : "play";
      });
    }

    if (this.state === "configuration" && packetName.includes("finish_configuration")) {
      afterForward.push(() => {
        this.state = "play";
      });
    }

    if (this.state === "play" && looksLikeServerMessage(packetName)) {
      const message = parseFirstString(parsed.body);
      const messageHook = this.proxy.scripts.emitCancelable("server_message", this.buildBaseEvent({
        message,
        packetName,
        packetId: parsed.packetId
      }));
      cancelReasons.push(...messageHook.reasons);

      if (this.deaf) {
        cancelReasons.push("player is deaf");
      }
      if (message) {
        this.proxy.logger.log(`#${this.id} server -> ${this.displayName()}: ${message}`);
      }
    }

    return afterForward;
  }

  rewriteHandshake(body) {
    const handshake = parseHandshakeBody(body);
    const rewritten = buildHandshakeBody({
      protocolVersion: handshake.protocolVersion,
      serverAddress: this.proxy.targetHost,
      serverPort: this.proxy.targetPort,
      nextState: handshake.nextState
    });
    return encodePacketPayload(0, rewritten);
  }

  buildPacketEvent(direction, parsed, packetName) {
    return this.buildBaseEvent({
      direction,
      state: this.state,
      packetId: parsed.packetId,
      packetName,
      packetLength: parsed.rawPayload.length,
      compressed: parsed.compressed,
      bodyHex: parsed.body.toString("hex")
    });
  }

  buildBaseEvent(extra = {}) {
    return {
      sessionId: this.id,
      username: this.username,
      remoteAddress: this.remoteAddress,
      protocolVersion: this.protocolVersion,
      state: this.state,
      ...extra
    };
  }

  displayName() {
    return this.username || `${this.remoteAddress}#${this.id}`;
  }

  minecraftVersionLabel() {
    return this.proxy.mappings.getVersionLabel(this.protocolVersion);
  }

  setMute(value) {
    this.muted = value;
  }

  setDeaf(value) {
    this.deaf = value;
  }

  kick(reason = "Kicked by proxy") {
    this.proxy.logger.plain(`#${this.id} kick ${this.displayName()}: ${reason}`);
    this.close(reason);
  }

  close(reason) {
    if (this.closed) {
      return;
    }
    this.closed = true;

    if (this.username && !this.loggedOutAnnounced) {
      this.loggedOutAnnounced = true;
      this.proxy.logger.info(
        `[-] Player logged out: ${this.username} (${this.remoteAddress}, ${this.minecraftVersionLabel()})`
      );
    }

    this.proxy.scripts.emit("leave", this.buildBaseEvent({ reason }));
    this.proxy.removeSession(this);

    for (const socket of [this.clientSocket, this.targetSocket]) {
      if (socket && !socket.destroyed) {
        socket.destroy();
      }
    }

    this.proxy.logger.debug(`#${this.id} closed ${this.displayName()}: ${reason}`);
  }

  summary() {
    return {
      id: this.id,
      username: this.username || "(login pending)",
      remoteAddress: this.remoteAddress,
      state: this.state,
      protocolVersion: this.protocolVersion || "unknown",
      minecraftVersion: this.minecraftVersionLabel(),
      encrypted: this.rawTunnel,
      muted: this.muted,
      deaf: this.deaf
    };
  }
}

function normalizeAddress(address) {
  return String(address || "unknown").replace(/^::ffff:/, "");
}

function extractPlayerChatMessage(packetName, packetId, body, protocolVersion) {
  const rawMessage = parseFirstString(body);
  return formatPlayerChatMessage(packetName, packetId, rawMessage, protocolVersion);
}

function formatPlayerChatMessage(packetName, packetId, message, protocolVersion = null) {
  const cleaned = cleanVisibleChatMessage(message);
  if (!cleaned) {
    return null;
  }
  if (isLikelyProtocolNoise(cleaned)) {
    return null;
  }

  const isCommand = looksLikePlayerCommand(packetName) ||
    isModernCommandPacketId(protocolVersion, packetId);

  if (isCommand && !cleaned.startsWith("/")) {
    return `/${cleaned}`;
  }
  return cleaned;
}

function canContainPlayerChat(packetName, packetId, protocolVersion) {
  return looksLikePlayerMessage(packetName) ||
    isModernTextPacketCandidate(protocolVersion, packetId);
}

function canObservePlayerChat(state, username, packetName, packetId, protocolVersion) {
  if (!username || !canContainPlayerChat(packetName, packetId, protocolVersion)) {
    return false;
  }

  return state === "play" ||
    (state === "configuration" && isModernTextPacketCandidate(protocolVersion, packetId));
}

function isModernTextPacketCandidate(protocolVersion, packetId) {
  return Number.isInteger(protocolVersion) &&
    protocolVersion >= 759 &&
    protocolVersion <= 774 &&
    (
      packetId === modernChatCommandPacketId(protocolVersion) ||
      packetId === modernChatCommandSignedPacketId(protocolVersion) ||
      packetId === modernChatMessagePacketId(protocolVersion)
    );
}

function isModernCommandPacketId(protocolVersion, packetId) {
  if (!Number.isInteger(protocolVersion)) {
    return false;
  }

  return packetId === modernChatCommandPacketId(protocolVersion) ||
    packetId === modernChatCommandSignedPacketId(protocolVersion);
}

function modernChatCommandPacketId(protocolVersion) {
  if (protocolVersion >= 768 && protocolVersion <= 774) {
    return 0x06;
  }
  if (protocolVersion >= 764 && protocolVersion <= 767) {
    return 0x04;
  }
  if (protocolVersion >= 759 && protocolVersion <= 763) {
    return 0x04;
  }

  return null;
}

function modernChatCommandSignedPacketId(protocolVersion) {
  if (protocolVersion >= 768 && protocolVersion <= 774) {
    return 0x07;
  }
  if (protocolVersion >= 764 && protocolVersion <= 767) {
    return 0x05;
  }

  return null;
}

function modernChatMessagePacketId(protocolVersion) {
  if (protocolVersion >= 768 && protocolVersion <= 774) {
    return 0x08;
  }
  if (protocolVersion >= 764 && protocolVersion <= 767) {
    return 0x06;
  }
  if (protocolVersion >= 759 && protocolVersion <= 763) {
    return 0x05;
  }

  return null;
}

function cleanVisibleChatMessage(message) {
  if (typeof message !== "string") {
    return null;
  }

  const cleaned = message
    .replace(/\u00a7[0-9a-fk-or]/gi, "")
    .replace(/\p{C}/gu, "")
    .trim();

  return cleaned.length > 0 ? cleaned : null;
}

function isLikelyProtocolNoise(message) {
  if (message.length > 256) {
    return true;
  }
  if (!/[\p{L}\p{N}\p{P}\p{S}]/u.test(message)) {
    return true;
  }
  if (message.includes("\uFFFD")) {
    return true;
  }
  if (/^[a-z0-9_.-]+:[a-z0-9_./-]+$/i.test(message)) {
    return true;
  }

  return false;
}

module.exports = {
  ProxySession,
  formatPlayerChatMessage,
  extractPlayerChatMessage,
  canObservePlayerChat
};
