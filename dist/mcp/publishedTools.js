import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { toolClass } from "./toolClasses.js";
/**
 * The standard list is read by the model in every conversation, so it goes without the limits of each argument:
 * the server checks them anyway, and says what is wrong.
 */
const LIMITS = new Set(["minLength", "maxLength", "pattern", "minItems", "maxItems", "exclusiveMinimum"]);
/** Other ways to say the same, which every tool takes and only the complete list shows. */
const OTHER_WAYS = /^(layerIndex|\w+LayerIndex)$/;
/** Thresholds that work as they are. Every tool takes them and only the complete list shows them. */
const FINE_TUNING = new Set([
    "pixelDiffThreshold", "maxAdjacentChangeRatio", "maxCenterShift", "maxAreaChangeRatio", "maxCelPositionJump", "rigidTolerance", "maxContactPointDisplacement",
]);
/** The picture that comes along matters for what paints. After the others, get_canvas shows it. */
const paints = (name) => ["paint", "fill"].includes(toolClass(name));
/** In a rectangle or a point, the names say it all. */
const PLAIN = new Set(["x", "y", "width", "height"]);
/** The same in every tool. */
const BRIEF_TEXT = {
    layerName: "Name or layerId. Default: active", frameNumber: "Default: active", documentId: "Default: last seen", expectedRevision: "Default: last seen",
    returnPreview: "Also the picture", authorization: "From observe_painting", overwrite: "Replace the file", confirm: "true",
};
/** A tool where leaving the frame out does not mean the active one. */
const OTHER_DEFAULT = /Default: (?!(?:the )?active)/;
/** What the library adds to every whole number, to every record and beside a format, and says nothing new. */
function saysNothing(key, value, schema) {
    return key === "$schema" || (key === "default" && value === false) || (key === "pattern" && schema.format !== undefined)
        || ((key === "maximum" || key === "minimum") && Math.abs(value) === Number.MAX_SAFE_INTEGER)
        || (key === "propertyNames" && value?.type === "string" && Object.keys(value).length === 1);
}
function compact(schema, brief, inside = false) {
    if (Array.isArray(schema))
        return schema.map((item) => compact(item, brief, inside));
    if (!schema || typeof schema !== "object")
        return schema;
    const output = {};
    for (const [key, value] of Object.entries(schema)) {
        if (saysNothing(key, value, schema))
            continue;
        if (brief && (LIMITS.has(key) || (key === "minimum" && (value === 0 || value === 1)) || (key === "additionalProperties" && value === false && inside)))
            continue;
        // Not every client knows 'oneOf', and a list of values says more in one line.
        if (key === "oneOf") {
            output.anyOf = compact(value, brief, true);
            continue;
        }
        if (key === "anyOf" && value.every((item) => item.const !== undefined && item.type === value[0].type)) {
            Object.assign(output, { type: value[0].type, enum: value.map((item) => item.const) });
            continue;
        }
        if (key !== "properties") {
            output[key] = compact(value, brief, true);
            continue;
        }
        output[key] = Object.fromEntries(Object.entries(value).filter(([name]) => !brief || !(OTHER_WAYS.test(name) || FINE_TUNING.has(name))).map(([name, field]) => {
            const { description, ...rest } = compact(field, brief, true);
            if (brief && inside && PLAIN.has(name))
                return [name, rest];
            return [name, { ...rest, description: (brief && !inside && !(schema.required?.includes(name) || (name === "frameNumber" && OTHER_DEFAULT.test(description))) && BRIEF_TEXT[name]) || description }];
        }));
    }
    return output;
}
/** Replaces the list that the library gives with a shorter one of the same tools. */
export function publishBriefly(server, brief) {
    const list = server.server._requestHandlers?.get("tools/list");
    // Another version of the library may keep it elsewhere: its own list works too.
    if (!list)
        return;
    server.server.setRequestHandler(ListToolsRequestSchema, async (request, extra) => {
        const { tools, ...rest } = await list(request, extra);
        return { ...rest, tools: tools.map(({ execution: _execution, inputSchema, ...tool }) => {
                const schema = compact(inputSchema, brief);
                if (brief && !paints(tool.name))
                    delete schema.properties?.returnPreview;
                return { ...tool, inputSchema: schema };
            }) };
    });
}
/** Whoever asks for a tool that exists and is off hears how the user turns it on, and not that it does not exist. */
export function explainWhatIsOff(server, off) {
    const call = server.server._requestHandlers?.get("tools/call");
    if (!call || off.size === 0)
        return;
    server.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
        const { name } = request.params, why = off.get(name);
        if (why === undefined)
            return call(request, extra);
        const error = typeof why === "object" ? `'${name}' is off: ${why.reason}` : `'${name}' is off in this client. The user turns it on in the configuration of the client, with ASEPRITE_TOOLSETS=standard,${why} or all.`;
        return { content: [{ type: "text", text: JSON.stringify({ success: false, code: "TOOL_OFF", error: `Nothing was done: ${error}` }) }], isError: true };
    });
}
//# sourceMappingURL=publishedTools.js.map