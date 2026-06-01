#!/usr/bin/env node
"use strict";

const path = require("node:path");
const dns = require("node:dns/promises");
const readline = require("node:readline/promises");
const { stdin: input, stdout: output } = require("node:process");
const { MinecraftProxy } = require("./proxy");
const { CommandConsole } = require("./commands");
const { AppLogger } = require("./logger");

function parseArgs(argv) {
  const options = {
    bindHost: "0.0.0.0",
    fakePort: undefined,
    targetHost: undefined,
    targetPort: 25565,
    targetResolvedAddress: undefined,
    verbose: false,
    rewriteHost: true,
    mappingsDir: path.resolve(process.cwd(), "mappings"),
    scriptsDir: path.resolve(process.cwd(), "scripts")
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for ${arg}`);
      }
      i += 1;
      return argv[i];
    };

    if (arg === "--listen" || arg === "-l") {
      options.fakePort = parsePort(next(), "listen port");
    } else if (arg === "--bind") {
      options.bindHost = next();
    } else if (arg === "--target" || arg === "-t") {
      const target = parseTarget(next());
      options.targetHost = target.host;
      options.targetPort = target.port;
    } else if (arg === "--target-port") {
      options.targetPort = parsePort(next(), "target port");
    } else if (arg === "--mappings") {
      options.mappingsDir = path.resolve(process.cwd(), next());
    } else if (arg === "--scripts") {
      options.scriptsDir = path.resolve(process.cwd(), next());
    } else if (arg === "--verbose" || arg === "-v") {
      options.verbose = true;
    } else if (arg === "--no-rewrite-host") {
      options.rewriteHost = false;
    } else if (arg === "--help" || arg === "-h") {
      printUsage();
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

function parseTarget(value) {
  const match = /^(?<host>\[[^\]]+\]|[^:]+)(?::(?<port>\d+))?$/.exec(value);
  if (!match) {
    throw new Error(`Invalid target: ${value}`);
  }
  const host = match.groups.host.replace(/^\[(.*)\]$/, "$1");
  const port = match.groups.port ? parsePort(match.groups.port, "target port") : 25565;
  return { host, port };
}

function parsePort(value, label) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid ${label}: ${value}`);
  }
  return port;
}

async function fillMissingOptions(options, logger) {
  if (options.fakePort && options.targetHost) {
    await resolveTarget(options, logger);
    return options;
  }

  const rl = readline.createInterface({ input, output });
  try {
    printStartupMenu();
    if (!options.fakePort) {
      options.fakePort = parsePort(
        await rl.question("Enter local port (on which the fake server will run): "),
        "listen port"
      );
    }
    if (!options.targetHost) {
      const target = parseTarget(await rl.question("Enter target host: "));
      options.targetHost = target.host;
      options.targetPort = target.port;
    }
  } finally {
    rl.close();
  }

  await resolveTarget(options, logger);
  return options;
}

function printStartupMenu() {
  console.log("");
  console.log("Minecraft Fake Server Proxy");
  console.log("===========================");
  console.log("");
}

async function resolveTarget(options, logger) {
  if (!options.targetHost || options.targetResolvedAddress) {
    return;
  }

  const resolved = await dns.lookup(options.targetHost);
  options.targetResolvedAddress = resolved.address;
  logger.plain(`Target server address resolved: ${options.targetHost}:${options.targetPort} -> ${resolved.address}`);
}

function printUsage() {
  console.log(`Usage:
  node src/index.js --listen <local-port> --target <host[:port]>

Options:
  --bind <host>          Bind address for the fake server. Default: 0.0.0.0
  --target-port <port>   Target port when --target omits one. Default: 25565
  --mappings <dir>       Version mappings directory. Default: ./mappings
  --scripts <dir>        Script directory. Default: ./scripts
  --verbose, -v          Show handshake/connect/packet lifecycle logs.
  --no-rewrite-host      Preserve the original handshake host/port.

Console commands:
  help, banip, deaf, kick, list, logfile, mute, stop`);
}

async function main() {
  const logger = new AppLogger();
  const options = await fillMissingOptions(parseArgs(process.argv.slice(2)), logger);
  logger.setVerbose(options.verbose);
  const proxy = new MinecraftProxy({ ...options, logger });
  const commandConsole = new CommandConsole({ proxy, logger });

  process.on("SIGINT", async () => {
    logger.log("Stopping proxy...");
    await proxy.stop();
    process.exit(0);
  });

  await proxy.start();
  commandConsole.start();
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
