"use strict";

const net = require("node:net");
const { MappingStore } = require("./protocol/mappings");
const { ScriptManager } = require("./scripts/sandbox");
const { ProxySession } = require("./session");

class MinecraftProxy {
  constructor({
    bindHost,
    fakePort,
    targetHost,
    targetPort,
    targetResolvedAddress,
    rewriteHost,
    mappingsDir,
    scriptsDir,
    logger
  }) {
    this.bindHost = bindHost;
    this.fakePort = fakePort;
    this.targetHost = targetHost;
    this.targetPort = targetPort;
    this.targetResolvedAddress = targetResolvedAddress;
    this.rewriteHost = rewriteHost;
    this.mappingsDir = mappingsDir;
    this.scriptsDir = scriptsDir;
    this.logger = logger;

    this.server = null;
    this.sessions = new Map();
    this.bannedIps = new Set();
    this.mappings = new MappingStore();
    this.scripts = new ScriptManager({ scriptsDir, logger });
  }

  async start() {
    this.mappings.loadDirectory(this.mappingsDir);
    this.scripts.loadAll();

    const mappingSummary = this.mappings.summary();
    this.logger.debug(
      `Loaded ${mappingSummary.count} mapping version(s) from ${this.mappingsDir}`
    );

    this.server = net.createServer((clientSocket) => this.accept(clientSocket));
    await new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(this.fakePort, this.bindHost, resolve);
    });

    const address = this.server.address();
    const actualPort = typeof address === "object" && address ? address.port : this.fakePort;
    this.fakePort = actualPort;

    this.logger.plain(`Fake server running on port ${actualPort}`);
    this.logger.info("Fake server ready to accept connections!");
    this.logger.info("Type help for console commands.");
  }

  accept(clientSocket) {
    const remoteAddress = String(clientSocket.remoteAddress || "").replace(/^::ffff:/, "");
    if (this.bannedIps.has(remoteAddress)) {
      this.logger.debug(`Rejected banned IP ${remoteAddress}`);
      clientSocket.destroy();
      return;
    }

    const session = new ProxySession({ proxy: this, clientSocket });
    this.sessions.set(session.id, session);
    session.start();
  }

  removeSession(session) {
    this.sessions.delete(session.id);
  }

  banIp(ip) {
    this.bannedIps.add(ip);
    for (const session of this.sessions.values()) {
      if (session.remoteAddress === ip) {
        session.kick("IP banned");
      }
    }
  }

  findSessions(selector) {
    const normalized = String(selector || "").toLowerCase();
    if (normalized === "all") {
      return [...this.sessions.values()];
    }

    return [...this.sessions.values()].filter((session) => (
      String(session.id) === normalized ||
      (session.username && session.username.toLowerCase() === normalized) ||
      session.remoteAddress.toLowerCase() === normalized
    ));
  }

  listSessions() {
    return [...this.sessions.values()].map((session) => session.summary());
  }

  async stop() {
    for (const session of [...this.sessions.values()]) {
      session.close("proxy stopped");
    }

    if (this.server) {
      await new Promise((resolve) => this.server.close(resolve));
      this.server = null;
    }

    this.logger.closeFile();
  }
}

module.exports = { MinecraftProxy };
