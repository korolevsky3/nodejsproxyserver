"use strict";

const readline = require("node:readline");

class CommandConsole {
  constructor({ proxy, logger }) {
    this.proxy = proxy;
    this.logger = logger;
    this.readline = null;
    this.commands = new Map([
      ["help", this.help.bind(this)],
      ["banip", this.banip.bind(this)],
      ["deaf", this.deaf.bind(this)],
      ["kick", this.kick.bind(this)],
      ["list", this.list.bind(this)],
      ["logfile", this.logfile.bind(this)],
      ["mute", this.mute.bind(this)],
      ["stop", this.stop.bind(this)]
    ]);
  }

  start() {
    this.readline = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      prompt: "> "
    });

    this.readline.on("line", async (line) => {
      await this.run(line);
      if (this.readline) {
        this.readline.prompt();
      }
    });

    this.readline.prompt();
  }

  async run(line) {
    const tokens = splitArgs(line.trim());
    if (tokens.length === 0) {
      return;
    }

    const [name, ...args] = tokens;
    const command = name.toLowerCase();
    const hook = this.proxy.scripts.emitCancelable("command", {
      input: line,
      command,
      args
    });
    if (hook.cancelled) {
      this.logger.plain(`Command cancelled by script: ${hook.reasons.join("; ")}`);
      return;
    }

    const handler = this.commands.get(command);
    if (!handler) {
      this.logger.plain(`Unknown command: ${command}. Type help.`);
      return;
    }

    try {
      await handler(args);
    } catch (error) {
      this.logger.plain(`Command failed: ${error.message}`);
    }
  }

  help() {
    this.logger.plain("Commands:");
    this.logger.plain("  help                         Show commands");
    this.logger.plain("  banip <ip>                   Ban an IP and kick matching sessions");
    this.logger.plain("  deaf <player|id|all> [on|off] Cancel server chat/messages to player");
    this.logger.plain("  kick <player|id|all> [reason] Close matching session(s)");
    this.logger.plain("  list                         Show connected sessions");
    this.logger.plain("  logfile <path|off>           Enable or disable file logging");
    this.logger.plain("  mute <player|id|all> [on|off] Cancel player chat/command packets");
    this.logger.plain("  stop                         Stop proxy");
  }

  banip(args) {
    const [ip] = args;
    requireArg(ip, "banip <ip>");
    this.proxy.banIp(ip);
    this.logger.plain(`Banned IP ${ip}`);
  }

  deaf(args) {
    this.toggleFlag(args, "deaf", (session, value) => session.setDeaf(value));
  }

  kick(args) {
    const [selector, ...reasonParts] = args;
    requireArg(selector, "kick <player|id|all> [reason]");
    const reason = reasonParts.join(" ") || "Kicked by proxy";
    const sessions = this.requireSessions(selector);
    for (const session of sessions) {
      session.kick(reason);
    }
  }

  list() {
    const sessions = this.proxy.listSessions();
    if (sessions.length === 0) {
      this.logger.plain("No players connected.");
      return;
    }
    for (const session of sessions) {
      this.logger.plain(
        `#${session.id} ${session.username} ${session.remoteAddress} state=${session.state} version=${session.minecraftVersion} protocol=${session.protocolVersion} encrypted=${session.encrypted} muted=${session.muted} deaf=${session.deaf}`
      );
    }
  }

  logfile(args) {
    const [target] = args;
    requireArg(target, "logfile <path|off>");
    if (target.toLowerCase() === "off") {
      this.proxy.logger.closeFile();
      this.logger.plain("Log file disabled.");
      return;
    }
    this.proxy.logger.setFile(target);
  }

  mute(args) {
    this.toggleFlag(args, "mute", (session, value) => session.setMute(value));
  }

  async stop() {
    this.logger.plain("Stopping proxy...");
    if (this.readline) {
      this.readline.close();
      this.readline = null;
    }
    await this.proxy.stop();
    process.exit(0);
  }

  toggleFlag(args, label, setter) {
    const [selector, valueText] = args;
    requireArg(selector, `${label} <player|id|all> [on|off]`);
    const sessions = this.requireSessions(selector);
    for (const session of sessions) {
      const current = label === "mute" ? session.muted : session.deaf;
      const value = parseToggle(valueText, !current);
      setter(session, value);
      this.logger.plain(`#${session.id} ${label}=${value ? "on" : "off"}`);
    }
  }

  requireSessions(selector) {
    const sessions = this.proxy.findSessions(selector);
    if (sessions.length === 0) {
      throw new Error(`No matching sessions for ${selector}`);
    }
    return sessions;
  }
}

function requireArg(value, usage) {
  if (!value) {
    throw new Error(`Usage: ${usage}`);
  }
}

function parseToggle(value, defaultValue) {
  if (!value) {
    return defaultValue;
  }
  const normalized = value.toLowerCase();
  if (["on", "true", "yes", "1"].includes(normalized)) {
    return true;
  }
  if (["off", "false", "no", "0"].includes(normalized)) {
    return false;
  }
  throw new Error(`Expected on/off, got ${value}`);
}

function splitArgs(line) {
  const args = [];
  let current = "";
  let quote = null;
  let escaping = false;

  for (const char of line) {
    if (escaping) {
      current += char;
      escaping = false;
      continue;
    }
    if (char === "\\") {
      escaping = true;
      continue;
    }
    if (quote) {
      if (char === quote) {
        quote = null;
      } else {
        current += char;
      }
      continue;
    }
    if (char === "\"" || char === "'") {
      quote = char;
      continue;
    }
    if (/\s/.test(char)) {
      if (current) {
        args.push(current);
        current = "";
      }
      continue;
    }
    current += char;
  }

  if (current) {
    args.push(current);
  }
  return args;
}

module.exports = { CommandConsole, splitArgs };
