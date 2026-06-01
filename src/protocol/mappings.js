"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  fallbackProtocolVersionLabel,
  versionLabelFromAliases,
  compareMinecraftVersions
} = require("./versions");

const DIRECTIONS = ["serverbound", "clientbound"];
const STATES = ["handshake", "status", "login", "configuration", "play"];

class MappingStore {
  constructor() {
    this.byProtocol = new Map();
    this.versionAliases = new Map();
    this.files = [];
  }

  loadDirectory(directory) {
    this.byProtocol.clear();
    this.versionAliases.clear();
    this.files = [];

    if (!fs.existsSync(directory)) {
      return;
    }

    const entries = fs.readdirSync(directory)
      .filter((entry) => entry.toLowerCase().endsWith(".json"))
      .sort();

    for (const entry of entries) {
      const filePath = path.join(directory, entry);
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      this.addMapping(parsed, filePath);
    }
  }

  addMapping(mapping, filePath = "<memory>") {
    if (!Number.isInteger(mapping.protocol)) {
      throw new Error(`Mapping ${filePath} is missing integer protocol`);
    }

    const normalized = {
      version: mapping.version || `protocol-${mapping.protocol}`,
      protocol: mapping.protocol,
      states: {}
    };

    for (const state of STATES) {
      const stateMap = mapping.states?.[state];
      if (!stateMap) {
        continue;
      }
      normalized.states[state] = {};

      for (const direction of DIRECTIONS) {
        normalized.states[state][direction] = normalizePacketMap(stateMap[direction]);
      }
    }

    this.byProtocol.set(mapping.protocol, normalized);
    this.addVersionAlias(mapping.protocol, normalized.version);
    this.files.push(filePath);
  }

  addVersionAlias(protocol, version) {
    if (!version) {
      return;
    }

    const aliases = this.versionAliases.get(protocol) || [];
    aliases.push(version);
    aliases.sort(compareMinecraftVersions);
    this.versionAliases.set(protocol, aliases);
  }

  getVersionLabel(protocol) {
    if (!Number.isInteger(protocol)) {
      return "unknown";
    }

    return versionLabelFromAliases(this.versionAliases.get(protocol)) ||
      fallbackProtocolVersionLabel(protocol);
  }

  resolve(protocol, state, direction, packetId) {
    const mapping = this.byProtocol.get(protocol);
    if (!mapping) {
      return null;
    }
    return mapping.states?.[state]?.[direction]?.get(packetId) || null;
  }

  findPacketId(protocol, state, direction, candidates) {
    const mapping = this.byProtocol.get(protocol);
    const packetMap = mapping?.states?.[state]?.[direction];
    if (!packetMap) {
      return null;
    }

    const wanted = new Set(candidates);
    for (const [id, name] of packetMap.entries()) {
      if (wanted.has(name)) {
        return id;
      }
    }
    return null;
  }

  summary() {
    const versions = [...this.byProtocol.values()]
      .sort((a, b) => a.protocol - b.protocol)
      .map((mapping) => `${mapping.version} (${mapping.protocol})`);

    return {
      count: versions.length,
      versions,
      files: this.files.slice()
    };
  }
}

function normalizePacketMap(raw) {
  const map = new Map();
  if (!raw || typeof raw !== "object") {
    return map;
  }

  for (const [rawId, rawName] of Object.entries(raw)) {
    const id = parsePacketId(rawId);
    if (Number.isInteger(id)) {
      map.set(id, String(rawName));
    }
  }
  return map;
}

function parsePacketId(rawId) {
  if (/^0x[0-9a-f]+$/i.test(rawId)) {
    return Number.parseInt(rawId, 16);
  }
  const id = Number(rawId);
  return Number.isInteger(id) ? id : null;
}

module.exports = { MappingStore };
