// Boot the MCP server and check the tools list + a couple of descriptions. Deletes itself.
import { spawn } from "node:child_process";

const child = spawn(process.execPath, ["cli/mcp.mjs"], { stdio: ["pipe", "pipe", "pipe"] });
let buf = "";
const replies = new Map();
child.stdout.on("data", (d) => {
  buf += d.toString();
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.id !== undefined) replies.set(msg.id, msg);
    } catch {
      /* not json */
    }
  }
});
const send = (msg) => child.stdin.write(JSON.stringify(msg) + "\n");
const wait = (id, ms = 8000) =>
  new Promise((resolve, reject) => {
    const t = setInterval(() => {
      if (replies.has(id)) {
        clearInterval(t);
        resolve(replies.get(id));
      }
    }, 50);
    setTimeout(() => {
      clearInterval(t);
      reject(new Error(`timeout ${id}`));
    }, ms);
  });

send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
const init = await wait(1);
console.log("server:", init.result?.serverInfo?.name, init.result?.serverInfo?.version);
console.log("instructions mention gallery:", /GALLERY/.test(init.result?.instructions || ""));

send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
const list = await wait(2);
const tools = list.result.tools;
console.log("tools:", tools.length);
const preview = tools.find((t) => t.name === "preview_scenes");
console.log("preview description has 'attached as images':", /attached as images/.test(preview.description));
console.log("preview description has gallery:", /GALLERY/.test(preview.description));
const script = tools.find((t) => t.name === "script");
console.log("script description mentions table:", /markdown TABLE/.test(script.description));
child.kill();
