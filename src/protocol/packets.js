"use strict";

const { readVarInt, writeVarInt, readString, writeString } = require("./varint");

function parseHandshakeBody(body) {
  let offset = 0;

  const protocolVersion = readVarInt(body, offset);
  if (!protocolVersion) {
    throw new Error("Handshake is missing protocol version");
  }
  offset += protocolVersion.size;

  const serverAddress = readString(body, offset);
  if (!serverAddress) {
    throw new Error("Handshake is missing server address");
  }
  offset += serverAddress.size;

  if (offset + 2 > body.length) {
    throw new Error("Handshake is missing server port");
  }
  const serverPort = body.readUInt16BE(offset);
  offset += 2;

  const nextState = readVarInt(body, offset);
  if (!nextState) {
    throw new Error("Handshake is missing next state");
  }

  return {
    protocolVersion: protocolVersion.value,
    serverAddress: serverAddress.value,
    serverPort,
    nextState: nextState.value
  };
}

function buildHandshakeBody({ protocolVersion, serverAddress, serverPort, nextState }) {
  const port = Buffer.alloc(2);
  port.writeUInt16BE(serverPort);
  return Buffer.concat([
    writeVarInt(protocolVersion),
    writeString(serverAddress),
    port,
    writeVarInt(nextState)
  ]);
}

function parseLoginStartBody(body) {
  const username = readString(body, 0);
  return username ? username.value : null;
}

function parseFirstString(body) {
  const parsed = readString(body, 0);
  return parsed ? parsed.value : null;
}

function fallbackPacketName(state, direction, packetId, protocolVersion = null) {
  const modernConfigurationName = modernConfigurationFallback(protocolVersion, state, direction, packetId);
  if (modernConfigurationName) {
    return modernConfigurationName;
  }

  const modernPlayName = modernPlayServerboundFallback(protocolVersion, state, direction, packetId);
  if (modernPlayName) {
    return modernPlayName;
  }

  const key = `${state}:${direction}:${packetId}`;
  const names = {
    "handshake:serverbound:0": "handshake",
    "status:serverbound:0": "status_request",
    "status:serverbound:1": "ping_request",
    "status:clientbound:0": "status_response",
    "status:clientbound:1": "pong_response",
    "login:serverbound:0": "login_start",
    "login:serverbound:1": "encryption_response",
    "login:clientbound:0": "login_disconnect",
    "login:clientbound:1": "encryption_request",
    "login:clientbound:2": "login_success",
    "login:clientbound:3": "set_compression"
  };
  return names[key] || `packet_0x${packetId.toString(16).padStart(2, "0")}`;
}

function modernConfigurationFallback(protocolVersion, state, _direction, packetId) {
  if (
    state !== "configuration" ||
    !Number.isInteger(protocolVersion) ||
    protocolVersion < 764 ||
    protocolVersion > 774
  ) {
    return null;
  }

  if (packetId === 0x03) {
    return "finish_configuration";
  }

  return null;
}

function modernPlayServerboundFallback(protocolVersion, state, direction, packetId) {
  if (
    state !== "play" ||
    direction !== "serverbound" ||
    !Number.isInteger(protocolVersion) ||
    protocolVersion < 768 ||
    protocolVersion > 774
  ) {
    return null;
  }

  const names = {
    0x06: "chat_command",
    0x07: "chat_command_signed",
    0x08: "chat_message"
  };

  return names[packetId] || null;
}

function stateFromHandshakeNext(nextState) {
  if (nextState === 1) {
    return "status";
  }
  if (nextState === 2) {
    return "login";
  }
  return "login";
}

function looksLikePlayerMessage(packetName) {
  return (
    packetName === "chat" ||
    packetName === "chat_message" ||
    packetName === "chat_command" ||
    packetName === "chat_command_signed" ||
    packetName === "packet_chat_message" ||
    packetName === "packet_chat_command" ||
    packetName === "packet_chat_command_signed" ||
    packetName.includes("chat_message") ||
    packetName.includes("chat_command")
  );
}

function looksLikePlayerCommand(packetName) {
  return (
    packetName === "chat_command" ||
    packetName === "chat_command_signed" ||
    packetName === "packet_chat_command" ||
    packetName === "packet_chat_command_signed" ||
    packetName.includes("chat_command")
  );
}

function looksLikeServerMessage(packetName) {
  return (
    packetName === "chat" ||
    packetName === "system_chat" ||
    packetName === "player_chat" ||
    packetName === "disguised_chat" ||
    packetName.includes("server_message") ||
    packetName.includes("system_chat") ||
    packetName.includes("player_chat")
  );
}

module.exports = {
  parseHandshakeBody,
  buildHandshakeBody,
  parseLoginStartBody,
  parseFirstString,
  fallbackPacketName,
  stateFromHandshakeNext,
  looksLikePlayerMessage,
  looksLikePlayerCommand,
  looksLikeServerMessage
};
