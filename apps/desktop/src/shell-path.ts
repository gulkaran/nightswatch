import { execFile } from "node:child_process";
import { userInfo } from "node:os";
import { promisify } from "node:util";

export function extractPath(output: string) {
  const [, value] = output.split("\x1eNIGHTSWATCH_PATH=");
  if (!value) return undefined;
  const end = value.indexOf("\x1e");
  return end > 0 ? value.slice(0, end) : undefined;
}

export async function shellPath(shell = userInfo().shell ?? "/bin/zsh") {
  try {
    const { stdout } = await promisify(execFile)(
      shell,
      ["-ilc", String.raw`printf '\036NIGHTSWATCH_PATH=%s\036' "$PATH"`],
      { timeout: 5000, killSignal: "SIGKILL" },
    );
    return extractPath(stdout) ?? process.env.PATH;
  } catch {
    return process.env.PATH;
  }
}
