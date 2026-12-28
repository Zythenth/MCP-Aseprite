/**
 * Loaded into the MCP server of one test, before it starts. Adds a byte to a file for each
 * description of the animation that arrives from the editor, so that the test knows how far the
 * reading went without guessing a time. It changes nothing that the server does.
 */
import fs from "node:fs";

const parse = JSON.parse;
const seen = new Set();
JSON.parse = function (text, ...rest) {
  const value = parse.call(this, text, ...rest);
  // Only the description of an animation counts the cels. The server parses each message twice.
  if (typeof text === "string" && text.includes('"totalCels"') && value?.id && !seen.has(value.id)) {
    seen.add(value.id);
    fs.appendFileSync(process.env.TEST_MARKS_FILE, ".");
  }
  return value;
};
