-- Runs Lua received through a file, outside the MCP bridge. The tests use it to
-- read the real editor state and to imitate edits made by the person drawing.
function init(plugin)
  if not app.isUIAvailable then return end
  local dir = "@PROBE_DIR@"
  local last = nil
  local timer
  timer = Timer{ interval = 0.02, ontick = function()
    local input = io.open(dir .. "/cmd.lua", "r")
    if not input then return end
    local source = input:read("*all")
    input:close()
    if source == "" or source == last then return end
    last = source
    local fn, compileError = load(source, "@" .. debug.getinfo(1, "S").source:sub(2))
    local ok, result = false, compileError
    if fn then ok, result = pcall(fn) end
    local output = io.open(dir .. "/out.tmp", "wb")
    output:write((ok and "OK\n" or "ERR\n") .. tostring(result))
    output:close()
    os.rename(dir .. "/out.tmp", dir .. "/out.txt")
  end }
  timer:start()
end
