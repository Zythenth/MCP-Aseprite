import { canMount } from "./disk.js";
import { ASEPRITE_BIN, hasRealEditor, hasScreen } from "./editor.js";

export default function setup(): void {
  if (hasRealEditor) {
    if (!hasScreen) process.stdout.write("Real editor tests: cases with mouse, keyboard, screen or a full disk NOT RUN on this system.\n");
    else if (!canMount) {
      const need = "the disk tests need to mount a small tmpfs, as root or with passwordless sudo";
      if (process.env.ASEPRITE_REAL_REQUIRED === "1") throw new Error(`Real editor tests are required but ${need}.`);
      process.stdout.write(`Real editor tests: disk cases NOT RUN, ${need}.\n`);
    }
    process.stdout.write(`Real editor tests: running against ${ASEPRITE_BIN}\n`);
    return;
  }
  const reason = "ASEPRITE_BIN does not point to an Aseprite executable";
  if (process.env.ASEPRITE_REAL_REQUIRED === "1") throw new Error(`Real editor tests are required but ${reason}.`);
  process.stdout.write(`Real editor tests: NOT RUN, ${reason}.\n`);
}
