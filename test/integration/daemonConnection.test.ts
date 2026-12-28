/** Each reason for having no connection says its own name, and what goes wrong is put right alone. */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ownBuild } from "../../src/bridge/build.js";
import { DaemonConnection } from "../../src/bridge/connection.js";
import { CommandDispatcher } from "../../src/bridge/dispatcher.js";
import { BridgeState } from "../../src/bridge/state.js";
import { BridgeWebSocketServer } from "../../src/bridge/wsServer.js";

const TOKEN = "connection-test-token-0123456789";
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

describe("connection to the daemon", () => {
  const cleanups: Array<() => unknown> = [];
  let port = 0;
  beforeEach(async () => {
    const probe = net.createServer().listen(0, "127.0.0.1");
    await new Promise((resolve) => probe.once("listening", resolve));
    ({ port } = probe.address() as net.AddressInfo);
    await new Promise((resolve) => probe.close(resolve));
  });
  afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

  const listen = async (server: net.Server): Promise<void> => {
    const sockets = new Set<net.Socket>();
    server.on("connection", (socket) => { sockets.add(socket); socket.on("error", () => undefined); });
    server.listen(port, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    cleanups.push(() => { for (const socket of sockets) socket.destroy(); return new Promise((resolve) => server.close(resolve)); });
  };
  const daemon = async (options: object = {}): Promise<BridgeWebSocketServer> => {
    const server = new BridgeWebSocketServer(new CommandDispatcher(), new BridgeState(), { host: "127.0.0.1", port, token: TOKEN, ...options });
    await server.start();
    cleanups.push(() => server.close());
    return server;
  };
  const join = async (launch: (onEnd: (problem: any) => void) => void = () => undefined, host = "127.0.0.1") => {
    const state = new BridgeState();
    const connection = new DaemonConnection(new CommandDispatcher(), state, { host, port, token: TOKEN, launch });
    cleanups.push(() => connection.close());
    await connection.start();
    return { state, connection, issue: () => state.getConnectionIssue() };
  };

  it("names another program on the port, whatever it does", async () => {
    const web = http.createServer((_request, response) => response.end("hello"));
    await listen(web);
    expect((await join()).issue()).toMatchObject({ code: "PORT_IN_USE", message: expect.stringContaining("ASEPRITE_PORT") });
  });

  it("names a program that hangs up", async () => {
    await listen(net.createServer((socket) => socket.end()));
    expect((await join()).issue()?.code).toBe("PORT_IN_USE");
  });

  it("names another token, a daemon that is full and one that cannot read the token", async () => {
    const other = await daemon({ token: "another-token-of-the-user-0123456789" });
    expect((await join()).issue()?.code).toBe("TOKEN_DIFFERS");
    await other.close();
    let readable = true;
    const server = await daemon();
    (server as any).resolveToken = () => { if (readable) return TOKEN; throw new Error("unreadable"); };
    readable = false;
    expect((await join()).issue()?.code).toBe("TOKEN_UNAVAILABLE");
    readable = true;
    Object.defineProperty((server as any).peerSockets, "size", { get: () => 10_000 });
    expect((await join()).issue()?.code).toBe("TOO_MANY_CLIENTS");
  });

  it("starts a daemon when there is none, and tells when it ends right away", async () => {
    let end: (problem: any) => void = () => undefined;
    const launch = vi.fn((onEnd: (problem: any) => void) => { end = onEnd; });
    const { issue, state } = await join(launch);
    expect(issue()?.code).toBe("DAEMON_STARTING");
    end({ code: "DAEMON_NOT_STARTED", message: "why" });
    await vi.waitFor(() => expect(issue()?.code).toBe("DAEMON_NOT_STARTED"), { timeout: 4_000 });
    expect(launch).toHaveBeenCalledTimes(1);
    await daemon();
    await vi.waitFor(() => expect(state.getDaemon()).toEqual(ownBuild()), { timeout: 4_000 });
    expect(issue()).toBeNull();
  });

  it("takes the place of a daemon with other code once, and never of a newer version", async () => {
    const answering = (build: object) => {
      const onRetire = vi.fn();
      return daemon({ onRetire }).then((server) => {
        (server as any).describeSelf = () => build;
        return { server, onRetire };
      });
    };
    const newer = await answering({ version: "99.0.0", build: "other" });
    const first = await join();
    expect(first.state.getDaemon()).toEqual({ version: "99.0.0", build: "other" });
    expect(newer.onRetire).not.toHaveBeenCalled();
    await first.connection.close();
    await newer.server.close();

    const old = await answering({ version: "0.0.1", build: "other" });
    const second = await join();
    await vi.waitFor(() => expect(old.onRetire).toHaveBeenCalledTimes(1));
    expect(second.issue()?.code).toBe("DAEMON_REPLACED");
    // It did not leave: the server goes on with it instead of asking for ever.
    await vi.waitFor(() => expect(second.state.getDaemon()?.build).toBe("other"), { timeout: 4_000 });
    expect(old.onRetire).toHaveBeenCalledTimes(1);
  });

  it.skipIf(!Object.values(os.networkInterfaces()).flat().some((entry) => entry?.address === "::1"))("reaches a daemon at an IPv6 address", async () => {
    await daemon({ host: "::1" });
    expect((await join(undefined, "::1")).issue()).toBeNull();
  });
});

describe("processes", () => {
  const running: ChildProcess[] = [];
  const homes: string[] = [];
  afterEach(async () => {
    for (const child of running.splice(0)) child.kill("SIGKILL");
    // The server leaves a daemon that works in this folder, and Windows keeps the folder until it ends, a second after the last client.
    for (const home of homes.splice(0)) await vi.waitFor(() => fs.rmSync(home, { recursive: true, force: true }), { timeout: 15_000, interval: 200 });
  }, 20_000);
  const start = (file: string, env: Record<string, string>, stdio: any): ChildProcess => {
    const child = spawn(process.execPath, [path.join(REPO, file)], { env: { ...process.env, ...env }, stdio });
    running.push(child);
    return child;
  };
  const home = (): Record<string, string> => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-home-"));
    homes.push(folder);
    return { HOME: folder, USERPROFILE: folder, ASEPRITE_MCP_DAEMON_IDLE_MS: "1000", ASEPRITE_PORT: String(20_000 + Math.floor(Math.random() * 20_000)) };
  };

  it("the server ends when its client closes the input, after answering what was asked", async () => {
    const child = start("dist/index.js", home(), ["pipe", "pipe", "ignore"]);
    let output = "";
    child.stdout!.on("data", (data) => { output += data; });
    const ended = new Promise<number | null>((resolve) => child.once("exit", resolve));
    const messages = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "aseprite_status", arguments: {} } },
    ];
    child.stdin!.write(messages.map((message) => `${JSON.stringify(message)}\n`).join(""));
    await vi.waitFor(() => expect(output).toContain('"id":1'), { timeout: 10_000 });
    const closedAt = Date.now();
    child.stdin!.end();
    expect(await ended).toBe(0);
    expect(Date.now() - closedAt).toBeLessThan(2_000);
    expect(output).toContain('"id":2');
  });

  it("the daemon starts no simulated editor, whatever the environment says", async () => {
    const env = home();
    const child = start("dist/bridge/daemon.js", { ...env, ASEPRITE_MCP_MOCK: "1" }, ["ignore", "ignore", "pipe"]);
    let log = "";
    child.stderr!.on("data", (data) => { log += data; });
    await vi.waitFor(() => expect(log).toContain("listening"), { timeout: 10_000 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(log).not.toMatch(/Bridge client authenticated/);
    expect(fs.existsSync(path.join(REPO, "dist/mock/index.js"))).toBe(false);
  });
});
