import { canMount } from "./disk.js";
import { ASEPRITE_BIN, hasRealEditor } from "./editor.js";

export default function setup(): void {
  if (hasRealEditor) {
    if (!canMount) throw new Error("The disk tests need to mount a small tmpfs: run as root or with passwordless sudo.");
    process.stdout.write(`Real editor tests: running against ${ASEPRITE_BIN}\n`);
    return;
  }
  const reason = process.platform !== "linux"
    ? `the real editor suite needs Linux with Xvfb (this is ${process.platform})`
    : "ASEPRITE_BIN does not point to an Aseprite executable";
  if (process.env.ASEPRITE_REAL_REQUIRED === "1") throw new Error(`Real editor tests are required but ${reason}.`);
  process.stdout.write(`Real editor tests: NOT RUN, ${reason}.\n`);
}
