// Child-process helper. Never spawns .cmd/.bat files (Node >= 20.12 refuses that
// on Windows without a shell) - only real executables like node or ffmpeg.
import { spawn } from "node:child_process";

export function run(cmd, args, { capture = false, allowFail = false, cwd, env, onLine } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: capture || onLine ? ["ignore", "pipe", "pipe"] : "inherit",
      windowsHide: true,
    });
    let out = "";
    let err = "";
    let buf = "";
    child.stdout?.on("data", (d) => {
      out += d;
      if (onLine) {
        buf += d;
        const lines = buf.split(/\r?\n/);
        buf = lines.pop();
        for (const l of lines) onLine(l);
      }
    });
    child.stderr?.on("data", (d) => (err += d));
    child.on("error", (e) => (allowFail ? resolve({ code: 1, out, err: err + e.message }) : reject(e)));
    child.on("close", (code) => {
      if (onLine && buf) onLine(buf);
      if (code === 0 || allowFail) resolve({ code, out, err });
      else reject(new Error(`${cmd} ${args.slice(0, 3).join(" ")} ... exited ${code}${err ? `\n${err.trim().slice(-2000)}` : ""}`));
    });
  });
}
