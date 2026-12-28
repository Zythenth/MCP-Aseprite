#!/usr/bin/env node
import { bridgeTokenPath, ensureBridgeToken, rotateBridgeToken } from "./token.js";
try {
    if (process.argv.includes("--rotate"))
        rotateBridgeToken();
    else
        ensureBridgeToken();
    process.stdout.write(process.env.ASEPRITE_BRIDGE_TOKEN?.trim()
        ? "ASEPRITE_BRIDGE_TOKEN is set, so it is used instead of the token file.\n"
        : `Access token ready: ${bridgeTokenPath()}\n`);
}
catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
}
//# sourceMappingURL=setupToken.js.map