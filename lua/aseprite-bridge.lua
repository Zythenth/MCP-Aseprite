-- ==============================================================================
-- Aseprite MCP Bridge Script (lua/aseprite-bridge.lua)
-- Compatible with Aseprite v1.2.30+ and v1.3+
-- Full-duplex JSON-RPC command bridge over a loopback or explicitly allowlisted private WebSocket target
-- ==============================================================================

local DEFAULT_PORT = 32123
local BRIDGE_PROTOCOL_VERSION = "2.0.0"

local function parseEnvPort()
  local function getTrimmed(varName)
    local val = os.getenv(varName)
    if not val then return nil end
    local trimmed = val:match("^%s*(.-)%s*$")
    if #trimmed == 0 then return nil end
    return trimmed
  end

  local raw = getTrimmed("ASEPRITE_PORT") or getTrimmed("ASEPRITE_WS_PORT")
  if raw then
    local p = tonumber(raw)
    if p and math.floor(p) == p and p >= 1024 and p <= 65535 then
      return p, false
    else
      return DEFAULT_PORT, true
    end
  end
  return DEFAULT_PORT, false
end

local PORT, PORT_FALLBACK = parseEnvPort()

-- ------------------------------------------------------------------------------
-- Access token and handshake. The token never leaves this file: each side proves
-- that it knows it with an HMAC over the role, the port and both nonces.
-- src/bridge/token.ts and src/bridge/handshake.ts build the same path and proof.
-- ------------------------------------------------------------------------------
local access = { nonceCount = 0 }

-- The folders where the user's own may be, in the order to try. On Windows the environment gives the name in the code
-- page of the user, and files are opened in UTF-8: "Jo\u{e3}o" would not be found, and a name in another alphabet
-- comes with other letters. The folder of the preferences comes in UTF-8.
function access.homes(plain, config, windows)
  local homes = {}
  local function add(home)
    for _, known in ipairs(homes) do if known == home then return end end
    if home and home ~= "" then homes[#homes + 1] = home end
  end
  add(plain)
  if windows then
    -- Western code pages have the first 256 characters in the same places.
    if plain and not utf8.len(plain) then add((plain:gsub("[\128-\255]", function(byte) return utf8.char(byte:byte()) end))) end
    -- The last "AppData": the folder of the user may itself be inside another one.
    add(config:match("^(.*)[/\\]AppData[/\\]Roaming[/\\]"))
  end
  return homes
end

local function parseToken(raw)
  local trimmed = raw:match("^%s*(.-)%s*$")
  if not trimmed or #trimmed < 16 or #trimmed > 128 then
    return nil
  end
  if trimmed:match("[^A-Za-z0-9%._%~%-]") then
    return nil
  end
  return trimmed
end

-- Read again on every connection, so that a token created later is found without a restart.
function access.readToken()
  local configured = os.getenv("ASEPRITE_BRIDGE_TOKEN")
  if configured and configured:match("%S") then
    return parseToken(configured), "ASEPRITE_BRIDGE_TOKEN is not valid"
  end
  local separator = package.config:sub(1, 1)
  local windows = separator == "\\"
  local homes = access.homes(os.getenv(windows and "USERPROFILE" or "HOME"), app.fs.userConfigPath, windows)
  if #homes == 0 then return nil, "User folder not found" end
  -- Called from a Lua function on purpose: the editor asks for permission in the name of the caller,
  -- and pcall(io.open, ...) would ask again every time, even with full trust in this script.
  local opened, file = pcall(function()
    for _, home in ipairs(homes) do
      local found = io.open(home .. separator .. ".aseprite-mcp" .. separator .. "bridge-token", "rb")
      if found then return found end
    end
  end)
  if not opened then return nil, "Allow this script to read the access token" end
  if not file then return nil, "No access token yet. Is Node.js installed? (retrying...)" end
  local content = file:read(256) or ""
  file:close()
  return parseToken(content), "The access token file is not valid"
end

local SHA256_CONSTANTS = {}
local SHA256_INITIAL = {}
do
  -- First 32 bits of the fractional parts of the roots of the first primes.
  local function fraction(value) return math.floor((value - math.floor(value)) * 4294967296) end
  local candidate = 2
  while #SHA256_CONSTANTS < 64 do
    local prime = true
    for divisor = 2, math.floor(math.sqrt(candidate)) do
      if candidate % divisor == 0 then prime = false break end
    end
    if prime then
      if #SHA256_INITIAL < 8 then SHA256_INITIAL[#SHA256_INITIAL + 1] = fraction(math.sqrt(candidate)) end
      SHA256_CONSTANTS[#SHA256_CONSTANTS + 1] = fraction(candidate ^ (1 / 3))
    end
    candidate = candidate + 1
  end
end

function access.sha256(message)
  local function rotate(value, bits) return ((value >> bits) | (value << (32 - bits))) & 0xffffffff end
  local hash = { table.unpack(SHA256_INITIAL) }
  local padded = message .. "\128" .. string.rep("\0", (55 - #message) % 64) .. string.pack(">I8", #message * 8)
  for block = 1, #padded, 64 do
    local words = { string.unpack(">" .. string.rep("I4", 16), padded, block) }
    for index = 17, 64 do
      local near, far = words[index - 15], words[index - 2]
      local s0 = rotate(near, 7) ~ rotate(near, 18) ~ (near >> 3)
      local s1 = rotate(far, 17) ~ rotate(far, 19) ~ (far >> 10)
      words[index] = (words[index - 16] + s0 + words[index - 7] + s1) & 0xffffffff
    end
    local a, b, c, d, e, f, g, h = table.unpack(hash)
    for index = 1, 64 do
      local s1 = rotate(e, 6) ~ rotate(e, 11) ~ rotate(e, 25)
      local first = h + s1 + ((e & f) ~ (~e & g)) + SHA256_CONSTANTS[index] + words[index]
      local s0 = rotate(a, 2) ~ rotate(a, 13) ~ rotate(a, 22)
      local second = s0 + ((a & b) ~ (a & c) ~ (b & c))
      h, g, f, e, d, c, b, a = g, f, e, (d + first) & 0xffffffff, c, b, a, (first + second) & 0xffffffff
    end
    for index, value in ipairs({ a, b, c, d, e, f, g, h }) do
      hash[index] = (hash[index] + value) & 0xffffffff
    end
  end
  return string.pack(">I4I4I4I4I4I4I4I4", table.unpack(hash))
end

function access.hmac(key, message)
  if #key > 64 then key = access.sha256(key) end
  key = key .. string.rep("\0", 64 - #key)
  local function mask(byte) return (key:gsub(".", function(char) return string.char(char:byte() ~ byte) end)) end
  local digest = access.sha256(mask(0x5c) .. access.sha256(mask(0x36) .. message))
  return (digest:gsub(".", function(char) return string.format("%02x", char:byte()) end))
end

-- Lua has no secure random source. What the nonce needs is to be new and impossible to guess,
-- and an HMAC of ever-changing values with the token as its key is both.
function access.createNonce(token)
  access.nonceCount = access.nonceCount + 1
  return access.hmac(token, table.concat({
    "nonce", os.time(), os.clock(), access.nonceCount, tostring({}), math.random()
  }, "\n"))
end

function access.proof(token, sender, port, connectionNonce, daemonNonce)
  return access.hmac(token, table.concat({
    "aseprite-mcp handshake 2", sender, "bridge", port, connectionNonce, daemonNonce
  }, "\n"))
end

local function isPrivateIpv4(value)
  local a, b, c, d = value:match("^(%d+)%.(%d+)%.(%d+)%.(%d+)$")
  if not a then return false end
  a, b, c, d = tonumber(a), tonumber(b), tonumber(c), tonumber(d)
  if not a or not b or not c or not d or a > 255 or b > 255 or c > 255 or d > 255 then return false end
  return a == 10 or (a == 172 and b >= 16 and b <= 31) or (a == 192 and b == 168)
end

local function parseBridgeHost()
  local raw = os.getenv("ASEPRITE_HOST")
  if not raw then return "127.0.0.1", false end
  local host = raw:match("^%s*(.-)%s*$")
  -- "localhost" can be two addresses, and another program could hold the other one.
  if host == "localhost" then return "127.0.0.1", false end
  if host == "127.0.0.1" or host == "::1" then return host, false end
  local remoteMode = os.getenv("ASEPRITE_REMOTE_MODE")
  local enabled = remoteMode and (remoteMode:lower() == "1" or remoteMode:lower() == "true" or remoteMode:lower() == "yes" or remoteMode:lower() == "on")
  local token = enabled and access.readToken()
  if token and #token >= 32 and isPrivateIpv4(host) then return host, true end
  return "127.0.0.1", false
end

local BRIDGE_HOST, REMOTE_MODE = parseBridgeHost()
local WS_BASE_URL = "ws://" .. (BRIDGE_HOST:find(":") and "[" .. BRIDGE_HOST .. "]" or BRIDGE_HOST) .. ":" .. PORT
local WS_URL = WS_BASE_URL

local MAX_PIXELS_BATCH = 100000
-- What the server takes in one message, and the picture that fits in it as text.
local MAX_MESSAGE_BYTES = 15 * 1024 * 1024
local MAX_PICTURE_BYTES = 11 * 1024 * 1024
local MAX_GRID_PIXELS = 512 * 512
local MAX_SHAPE_COORDINATE = 1000000
local MAX_TILESET_PIXELS = 16777216
local MAX_CHANGE_JOURNAL_ENTRIES = 128
local RECONNECT_FALLBACK_DELAY_SECONDS = 6
-- A daemon that fell is usually back within two seconds, and asking a port of this computer costs nothing.
local QUICK_RECONNECTS, QUICK_RECONNECT_DELAY_SECONDS = 10, 1
local JSON_NULL = {}

-- An empty Lua table is both an empty list and an empty object; this mark says which one it is.
local JSON_LIST = {}
local function listOf(items) return setmetatable(items or {}, JSON_LIST) end

-- The longest that a frame can last: the editor keeps the time in 16 bits, and cuts more than this without a word.
local MAX_DURATION_MS = 65535
-- The editor cuts fractions of a millisecond, so 1001 / 1000 would be stored as 1000.
local function durationSeconds(milliseconds)
  if milliseconds < 1 or milliseconds > MAX_DURATION_MS then error("A frame lasts between 1 and " .. MAX_DURATION_MS .. " milliseconds.", 0) end
  return (milliseconds + 0.25) / 1000
end

local function frameDurationMs(frame)
  return math.floor((frame.duration or 0.1) * 1000 + 0.5)
end

-- ------------------------------------------------------------------------------
-- Dedicated, Sandboxed, Pure-Data JSON Codec (bridgeJson)
-- Safe recursive cursor parser without eval/load/require/dofile primitives.
-- Strict RFC 8259 conformance: depth limits (<= 64), unescaped control character
-- rejection, surrogate pair handling, and deterministic key sorting.
-- ------------------------------------------------------------------------------
local bridgeJson = {
  null = JSON_NULL
}

local function codepointToUtf8(cp)
  if cp < 0 or cp > 0x10FFFF or (cp >= 0xD800 and cp <= 0xDFFF) then
    error("Invalid Unicode code point: " .. tostring(cp))
  end
  if cp <= 0x7F then
    return string.char(cp)
  elseif cp <= 0x7FF then
    local b1 = 0xC0 + math.floor(cp / 64)
    local b2 = 0x80 + (cp % 64)
    return string.char(b1, b2)
  elseif cp <= 0xFFFF then
    local b1 = 0xE0 + math.floor(cp / 4096)
    local b2 = 0x80 + (math.floor(cp / 64) % 64)
    local b3 = 0x80 + (cp % 64)
    return string.char(b1, b2, b3)
  else
    local b1 = 0xF0 + math.floor(cp / 262144)
    local b2 = 0x80 + (math.floor(cp / 4096) % 64)
    local b3 = 0x80 + (math.floor(cp / 64) % 64)
    local b4 = 0x80 + (cp % 64)
    return string.char(b1, b2, b3, b4)
  end
end

local function isValidJsonNumber(s)
  local rest = s
  if rest:sub(1, 1) == "-" then
    rest = rest:sub(2)
  end
  if #rest == 0 then return false end

  if rest:sub(1, 1) == "0" then
    rest = rest:sub(2)
  else
    local digits = rest:match("^%d+")
    if not digits or digits:sub(1, 1) == "0" then
      return false
    end
    rest = rest:sub(#digits + 1)
  end

  if rest:sub(1, 1) == "." then
    rest = rest:sub(2)
    local fracDigits = rest:match("^%d+")
    if not fracDigits then return false end
    rest = rest:sub(#fracDigits + 1)
  end

  local expChar = rest:sub(1, 1)
  if expChar == "e" or expChar == "E" then
    rest = rest:sub(2)
    if rest:sub(1, 1) == "+" or rest:sub(1, 1) == "-" then
      rest = rest:sub(2)
    end
    local expDigits = rest:match("^%d+")
    if not expDigits then return false end
    rest = rest:sub(#expDigits + 1)
  end

  return #rest == 0
end

function bridgeJson.decode(text)
  if type(text) ~= "string" then
    error("JSON decode expected string, got " .. type(text))
  end

  local pos = 1
  local len = #text

  local function skipWhitespace()
    while pos <= len do
      local b = text:byte(pos)
      if b == 32 or b == 9 or b == 10 or b == 13 then
        pos = pos + 1
      else
        break
      end
    end
  end

  local parseValue

  local function parseString()
    pos = pos + 1 -- skip opening quote
    local startChunk = pos
    local parts = {}

    while pos <= len do
      local b = text:byte(pos)
      if b < 32 then
        error("Unescaped control character in string at position " .. pos)
      elseif b == 34 then -- '"'
        if pos > startChunk then
          table.insert(parts, text:sub(startChunk, pos - 1))
        end
        pos = pos + 1
        return table.concat(parts)
      elseif b == 92 then -- '\'
        if pos > startChunk then
          table.insert(parts, text:sub(startChunk, pos - 1))
        end
        pos = pos + 1
        if pos > len then
          error("Unterminated escape sequence at position " .. pos)
        end
        local esc = text:sub(pos, pos)
        if esc == '"' or esc == '\\' or esc == '/' then
          table.insert(parts, esc)
          pos = pos + 1
        elseif esc == 'b' then
          table.insert(parts, "\b")
          pos = pos + 1
        elseif esc == 'f' then
          table.insert(parts, "\f")
          pos = pos + 1
        elseif esc == 'n' then
          table.insert(parts, "\n")
          pos = pos + 1
        elseif esc == 'r' then
          table.insert(parts, "\r")
          pos = pos + 1
        elseif esc == 't' then
          table.insert(parts, "\t")
          pos = pos + 1
        elseif esc == 'u' then
          if pos + 4 > len then
            error("Incomplete unicode escape at position " .. pos)
          end
          local hex = text:sub(pos + 1, pos + 4)
          if not hex:match("^[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]$") then
            error("Invalid unicode escape: \\u" .. hex .. " at position " .. pos)
          end
          local cp = tonumber(hex, 16)
          if cp >= 0xD800 and cp <= 0xDBFF then
            -- High surrogate, must be followed by \uXXXX low surrogate
            if pos + 10 <= len and text:sub(pos + 5, pos + 6) == "\\u" then
              local hex2 = text:sub(pos + 7, pos + 10)
              if hex2:match("^[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]$") then
                local cp2 = tonumber(hex2, 16)
                if cp2 >= 0xDC00 and cp2 <= 0xDFFF then
                  local fullCp = 0x10000 + (cp - 0xD800) * 1024 + (cp2 - 0xDC00)
                  table.insert(parts, codepointToUtf8(fullCp))
                  pos = pos + 11
                else
                  error("Invalid low surrogate \\u" .. hex2 .. " at position " .. (pos + 5))
                end
              else
                error("Invalid low surrogate escape at position " .. (pos + 5))
              end
            else
              error("Isolated high surrogate \\u" .. hex .. " at position " .. pos)
            end
          elseif cp >= 0xDC00 and cp <= 0xDFFF then
            error("Isolated low surrogate \\u" .. hex .. " at position " .. pos)
          else
            table.insert(parts, codepointToUtf8(cp))
            pos = pos + 5
          end
        else
          error("Invalid escape sequence: \\" .. esc .. " at position " .. pos)
        end
        startChunk = pos
      else
        pos = pos + 1
      end
    end

    error("Unterminated string starting at position " .. (startChunk - 1))
  end

  local function parseArray(depth)
    pos = pos + 1 -- skip '['
    skipWhitespace()
    local arr = listOf()
    if pos <= len and text:byte(pos) == 93 then -- ']'
      pos = pos + 1
      return arr
    end

    while true do
      if pos > len then
        error("Unterminated array at position " .. pos)
      end
      local val = parseValue(depth + 1)
      table.insert(arr, val)
      skipWhitespace()
      if pos > len then
        error("Unterminated array at position " .. pos)
      end
      local b = text:byte(pos)
      if b == 93 then -- ']'
        pos = pos + 1
        return arr
      elseif b == 44 then -- ','
        pos = pos + 1
        skipWhitespace()
        if pos <= len and text:byte(pos) == 93 then
          error("Trailing comma in array at position " .. pos)
        end
      else
        error("Expected ',' or ']' in array at position " .. pos)
      end
    end
  end

  local function parseObject(depth)
    pos = pos + 1 -- skip '{'
    skipWhitespace()
    local obj = {}
    if pos <= len and text:byte(pos) == 125 then -- '}'
      pos = pos + 1
      return obj
    end

    while true do
      if pos > len then
        error("Unterminated object at position " .. pos)
      end
      if text:byte(pos) ~= 34 then -- '"'
        error("Expected string key in object at position " .. pos)
      end
      local key = parseString()
      skipWhitespace()
      if pos > len or text:byte(pos) ~= 58 then -- ':'
        error("Expected ':' after object key at position " .. pos)
      end
      pos = pos + 1
      skipWhitespace()
      local val = parseValue(depth + 1)
      obj[key] = val
      skipWhitespace()
      if pos > len then
        error("Unterminated object at position " .. pos)
      end
      local b = text:byte(pos)
      if b == 125 then -- '}'
        pos = pos + 1
        return obj
      elseif b == 44 then -- ','
        pos = pos + 1
        skipWhitespace()
        if pos <= len and text:byte(pos) == 125 then
          error("Trailing comma in object at position " .. pos)
        end
      else
        error("Expected ',' or '}' in object at position " .. pos)
      end
    end
  end

  parseValue = function(depth)
    if depth > 64 then
      error("JSON maximum depth exceeded (>64)")
    end

    skipWhitespace()
    if pos > len then
      error("Unexpected end of JSON input")
    end

    local b = text:byte(pos)
    if b == 34 then -- '"'
      return parseString()
    elseif b == 123 then -- '{'
      return parseObject(depth)
    elseif b == 91 then -- '['
      return parseArray(depth)
    elseif b == 116 then -- 't' (true)
      if text:sub(pos, pos + 3) == "true" then
        local nextByte = text:byte(pos + 4)
        if not nextByte or nextByte == 32 or nextByte == 9 or nextByte == 10 or nextByte == 13 or nextByte == 44 or nextByte == 93 or nextByte == 125 then
          pos = pos + 4
          return true
        end
      end
      error("Unexpected token at position " .. pos)
    elseif b == 102 then -- 'f' (false)
      if text:sub(pos, pos + 4) == "false" then
        local nextByte = text:byte(pos + 5)
        if not nextByte or nextByte == 32 or nextByte == 9 or nextByte == 10 or nextByte == 13 or nextByte == 44 or nextByte == 93 or nextByte == 125 then
          pos = pos + 5
          return false
        end
      end
      error("Unexpected token at position " .. pos)
    elseif b == 110 then -- 'n' (null)
      if text:sub(pos, pos + 3) == "null" then
        local nextByte = text:byte(pos + 4)
        if not nextByte or nextByte == 32 or nextByte == 9 or nextByte == 10 or nextByte == 13 or nextByte == 44 or nextByte == 93 or nextByte == 125 then
          pos = pos + 4
          return JSON_NULL
        end
      end
      error("Unexpected token at position " .. pos)
    elseif b == 45 or (b >= 48 and b <= 57) then -- '-' or '0'-'9'
      local rawToken = text:match("^[^%s,%]}]+", pos)
      if not rawToken or not isValidJsonNumber(rawToken) then
        error("Invalid JSON number at position " .. pos .. ": " .. tostring(rawToken))
      end
      local num = tonumber(rawToken)
      if num == nil or num ~= num or num == math.huge or num == -math.huge then
        error("Cannot represent number at position " .. pos .. ": " .. rawToken)
      end
      pos = pos + #rawToken
      return num
    else
      error("Unexpected character at position " .. pos .. ": '" .. string.char(b) .. "'")
    end
  end

  skipWhitespace()
  if pos > len then
    error("Empty JSON input")
  end

  local result = parseValue(1)
  skipWhitespace()
  if pos <= len then
    error("Trailing garbage after JSON value at position " .. pos)
  end

  return result
end

-- A name written by another program may not be UTF-8, and the other side drops a connection that
-- sends such a text. What cannot be read becomes the usual mark for it.
local function validUtf8(s)
  local length, wrong = utf8.len(s)
  if length then return s end
  local parts, from = {}, 1
  while not length do
    table.insert(parts, s:sub(from, wrong - 1) .. "\u{FFFD}")
    from = wrong + 1
    length, wrong = utf8.len(s, from)
  end
  return table.concat(parts) .. s:sub(from)
end

local function escapeString(s)
  s = validUtf8(s)
  return '"' .. s:gsub('["\\%z%c]', function(c)
    local b = string.byte(c)
    if b == 34 then return '\\"'
    elseif b == 92 then return '\\\\'
    elseif b == 8 then return '\\b'
    elseif b == 12 then return '\\f'
    elseif b == 10 then return '\\n'
    elseif b == 13 then return '\\r'
    elseif b == 9 then return '\\t'
    else
      return string.format("\\u%04x", b)
    end
  end) .. '"'
end

local function isSequentialArray(tbl)
  local count = 0
  for _ in pairs(tbl) do
    count = count + 1
  end
  if count == 0 then
    return getmetatable(tbl) == JSON_LIST, 0
  end
  for i = 1, count do
    if tbl[i] == nil then
      return false, 0
    end
  end
  return true, count
end

local function encodeValue(val, depth, seen)
  if depth > 64 then
    error("JSON encode maximum depth exceeded (>64)")
  end

  if val == nil or val == JSON_NULL then
    return "null"
  end

  local t = type(val)
  if t == "boolean" then
    return val and "true" or "false"
  elseif t == "number" then
    if val ~= val or val == math.huge or val == -math.huge then
      error("Cannot encode NaN or Infinity in JSON")
    end
    return tostring(val)
  elseif t == "string" then
    return escapeString(val)
  elseif t == "table" then
    if seen[val] then
      error("Circular reference detected in table")
    end
    seen[val] = true

    local isArr, count = isSequentialArray(val)
    local result
    if isArr then
      local parts = {}
      for i = 1, count do
        table.insert(parts, encodeValue(val[i], depth + 1, seen))
      end
      result = "[" .. table.concat(parts, ",") .. "]"
    else
      local keys = {}
      for k in pairs(val) do
        if type(k) ~= "string" then
          error("JSON object keys must be strings, got " .. type(k))
        end
        table.insert(keys, k)
      end
      table.sort(keys)
      local parts = {}
      for _, k in ipairs(keys) do
        table.insert(parts, escapeString(k) .. ":" .. encodeValue(val[k], depth + 1, seen))
      end
      result = "{" .. table.concat(parts, ",") .. "}"
    end

    seen[val] = nil
    return result
  else
    error("Cannot encode unsupported type in JSON: " .. t)
  end
end

function bridgeJson.encode(val)
  local seen = {}
  return encodeValue(val, 1, seen)
end

if rawget(_G, "__ASEPRITE_MCP_JSON_TEST_MODE") then return bridgeJson, JSON_NULL end

-- Global bridge state (anchored to survive lua_gc)
if _G.__ASEPRITE_MCP_BRIDGE then
  local oldState = _G.__ASEPRITE_MCP_BRIDGE
  oldState.reconnectEnabled = false
  oldState.connectionGeneration = (oldState.connectionGeneration or 0) + 1
  if oldState.reconnectTimer then
    pcall(function() oldState.reconnectTimer:stop() end)
    oldState.reconnectTimer = nil
  end
  if oldState.socketStopTimer then
    pcall(function() oldState.socketStopTimer:stop() end)
    oldState.socketStopTimer = nil
  end
  if oldState.healthTimer then
    pcall(function() oldState.healthTimer:stop() end)
    oldState.healthTimer = nil
  end
  if oldState.sitechangeListenerId then
    pcall(function() app.events:off(oldState.sitechangeListenerId) end)
    oldState.sitechangeListenerId = nil
  end
  if oldState.commandListenerId then
    pcall(function() app.events:off(oldState.commandListenerId) end)
    oldState.commandListenerId = nil
  end
  if oldState.spriteListeners then
    for _, l in pairs(oldState.spriteListeners) do
      pcall(function() l.spr.events:off(l.code) end)
    end
    oldState.spriteListeners = {}
  end
  if oldState.ws then
    pcall(function() oldState.ws:close() end)
    oldState.ws = nil
  end
  if oldState.dialog then
    pcall(function() oldState.dialog:close() end)
    oldState.dialog = nil
  end
  _G.__ASEPRITE_MCP_BRIDGE = nil
end

_G.__ASEPRITE_MCP_BRIDGE = {}
local state = _G.__ASEPRITE_MCP_BRIDGE

state.isExecutingMcp = false
state.runningCommands = 0
state.spriteListeners = {}
state.sitechangeListenerId = nil
state.sessionId = tostring(os.time()) .. "-" .. tostring(math.random(10000000, 99999999)) .. "-" .. tostring({}):gsub("table: ", "")
state.authenticated = false
-- What the server already knows about the active sprite.
state.reported = {}
state.connectionGeneration = 0
state.installedAs = "script"
state.reconnectEnabled = true
state.reconnectTimer = nil
state.socketStopTimer = nil
state.wsOpen = false
state.healthTimer = nil
state.healthCheckCount = 0

-- ------------------------------------------------------------------------------
-- Helper: Errors with a stable code
-- ------------------------------------------------------------------------------
-- Raises an error that reaches the MCP client with a machine-readable code.
local function fail(code, message, details)
  error({ code = code, message = message, details = details }, 0)
end

-- Lua prefixes string errors with the script path. That path is noise for the
-- caller and reveals where the extension is installed, so it is removed here.
local function describeError(raw)
  if type(raw) == "table" and raw.message then
    return { code = raw.code or "EXECUTION_ERROR", message = tostring(raw.message), details = raw.details }
  end
  -- Errors born inside the editor carry the whole stack, with the paths of this machine.
  local message = tostring(raw):gsub("%s*stack traceback:.*$", "")
  message = message:gsub("^[^\n]-%.lua:%d+: ", ""):gsub('^%[string "[^\n]-"%]:%d+: ', "")
  return { code = "EXECUTION_ERROR", message = message }
end

-- ------------------------------------------------------------------------------
-- Helper: Color & Hex Conversions (Mode-Aware Native and Protocol RGBA)
-- ------------------------------------------------------------------------------
local function parseHexRgba(hex)
  if type(hex) == "table" and hex.r and hex.g and hex.b then
    return { r = hex.r, g = hex.g, b = hex.b, a = hex.a or 255 }
  end
  local digits = type(hex) == "string" and hex:match("^#(%x+)$") or ""
  if #digits == 3 or #digits == 4 then digits = digits:gsub("%x", "%0%0") end
  if #digits ~= 6 and #digits ~= 8 then
    fail("INVALID_COLOR", "Invalid color '" .. tostring(hex) .. "'. Use #RGB, #RGBA, #RRGGBB or #RRGGBBAA.")
  end
  local function channel(position) return tonumber(digits:sub(position, position + 1), 16) end
  return { r = channel(1), g = channel(3), b = channel(5), a = #digits == 8 and channel(7) or 255 }
end

local function rgbaToHex(rgba)
  return string.format("#%02X%02X%02X%02X", rgba.r, rgba.g, rgba.b, rgba.a)
end

local function getTransparentPixel(spr)
  if not spr then return 0 end
  if spr.colorMode == ColorMode.INDEXED then
    return spr.transparentColor or 0
  elseif spr.colorMode == ColorMode.GRAYSCALE then
    return app.pixelColor.graya(0, 0)
  else
    return app.pixelColor.rgba(0, 0, 0, 0)
  end
end

local function decodePixelToRgba(spr, nativePixel)
  if not spr then
    return { r = 0, g = 0, b = 0, a = 0 }
  end
  if spr.colorMode == ColorMode.RGB then
    return {
      r = app.pixelColor.rgbaR(nativePixel),
      g = app.pixelColor.rgbaG(nativePixel),
      b = app.pixelColor.rgbaB(nativePixel),
      a = app.pixelColor.rgbaA(nativePixel)
    }
  elseif spr.colorMode == ColorMode.GRAYSCALE then
    local v = app.pixelColor.grayaV(nativePixel)
    local a = app.pixelColor.grayaA(nativePixel)
    return { r = v, g = v, b = v, a = a }
  elseif spr.colorMode == ColorMode.INDEXED then
    local isTransparent = (spr.transparentColor ~= nil and nativePixel == spr.transparentColor)
    local pal = spr.palettes and spr.palettes[1]
    if pal and nativePixel >= 0 and nativePixel < #pal then
      local c = pal:getColor(nativePixel)
      if c then
        local a = isTransparent and 0 or c.alpha
        return {
          r = isTransparent and 0 or c.red,
          g = isTransparent and 0 or c.green,
          b = isTransparent and 0 or c.blue,
          a = a
        }
      end
    end
    return { r = 0, g = 0, b = 0, a = 0 }
  else
    return {
      r = app.pixelColor.rgbaR(nativePixel),
      g = app.pixelColor.rgbaG(nativePixel),
      b = app.pixelColor.rgbaB(nativePixel),
      a = app.pixelColor.rgbaA(nativePixel)
    }
  end
end

-- Colors that the current command could not write as asked, reported with its result.
local MAX_REPORTED_APPROXIMATIONS = 32
local approximations = { reported = {}, seen = {}, count = 0 }

local function noteApproximation(spr, rgba, native)
  local used = decodePixelToRgba(spr, native)
  if used.r == rgba.r and used.g == rgba.g and used.b == rgba.b and used.a == rgba.a then return native end
  if used.a == 0 and rgba.a == 0 then return native end
  local requested = rgbaToHex(rgba)
  if approximations.seen[requested] then return native end
  approximations.seen[requested] = true
  approximations.count = approximations.count + 1
  if approximations.count <= MAX_REPORTED_APPROXIMATIONS then
    table.insert(approximations.reported, {
      requested = requested, used = rgbaToHex(used), index = spr.colorMode == ColorMode.INDEXED and native or nil
    })
  end
  return native
end

-- The palette entry closest to a visible color. The transparent entry would erase it.
local function closestPaletteIndex(spr, rgba)
  local palette, best, bestDistance = spr.palettes[1], nil, math.huge
  for index = 0, #palette - 1 do
    if index ~= spr.transparentColor then
      local color = palette:getColor(index)
      local dr, dg, db, da = color.red - rgba.r, color.green - rgba.g, color.blue - rgba.b, color.alpha - rgba.a
      local distance = dr * dr + dg * dg + db * db + da * da
      if distance < bestDistance then best, bestDistance = index, distance end
      if distance == 0 then break end
    end
  end
  if not best then fail("NO_PALETTE_COLOR", "The palette has no visible color. Add one with set_palette_color.") end
  return best
end

local function encodeColorToPixel(spr, colorInput)
  local rgba = parseHexRgba(colorInput)
  if spr.colorMode == ColorMode.INDEXED then
    if rgba.a == 0 then return spr.transparentColor or 0 end
    return noteApproximation(spr, rgba, closestPaletteIndex(spr, rgba))
  elseif spr.colorMode == ColorMode.GRAYSCALE then
    return noteApproximation(spr, rgba, Color{ r = rgba.r, g = rgba.g, b = rgba.b, a = rgba.a }.grayPixel)
  end
  return app.pixelColor.rgba(rgba.r, rgba.g, rgba.b, rgba.a)
end

local function colorToHex(spr, nativePixel)
  local rgba = decodePixelToRgba(spr, nativePixel)
  return rgbaToHex(rgba)
end

local function getColorModeString(mode)
  if mode == ColorMode.RGB then return "rgb"
  elseif mode == ColorMode.GRAYSCALE then return "grayscale"
  elseif mode == ColorMode.INDEXED then return "indexed"
  else return tostring(mode) end
end

-- ------------------------------------------------------------------------------
-- Helper: Base64 Encoding
-- ------------------------------------------------------------------------------
local base64Pairs = {}
do
  local digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
  for index = 0, 4095 do
    base64Pairs[index] = digits:sub(index // 64 + 1, index // 64 + 1) .. digits:sub(index % 64 + 1, index % 64 + 1)
  end
end

local function base64Encode(data)
  if type(data) ~= "string" or #data == 0 then return "" end
  local encoded, count, whole = {}, 0, #data - #data % 3
  for index = 1, whole, 3 do
    local first, second, third = data:byte(index, index + 2)
    local group = first << 16 | second << 8 | third
    encoded[count + 1], encoded[count + 2] = base64Pairs[group >> 12], base64Pairs[group & 4095]
    count = count + 2
  end
  if whole < #data then
    local first, second = data:byte(whole + 1, whole + 2)
    local group = first << 16 | (second or 0) << 8
    encoded[count + 1] = base64Pairs[group >> 12]
    encoded[count + 2] = second and base64Pairs[group & 4095]:sub(1, 1) .. "=" or "=="
  end
  return table.concat(encoded)
end

-- ------------------------------------------------------------------------------
-- Helper: Render Composite Frame in Memory
-- ------------------------------------------------------------------------------
-- Draws a tilemap cel as pixels, in the color mode of its tiles.
local function tilemapCelImage(sprite, layer, cel)
  local tileset, map = layer.tileset, cel.image
  local size = tileset.grid.tileSize
  local spec = ImageSpec(sprite.spec)
  spec.width, spec.height = map.width * size.width, map.height * size.height
  local drawn = Image(spec)
  drawn:clear(getTransparentPixel(sprite))
  for row = 0, map.height - 1 do
    for column = 0, map.width - 1 do
      local reference = map:getPixel(column, row)
      local index, flags = app.pixelColor.tileI(reference), app.pixelColor.tileF(reference)
      local tile = index > 0 and tileset:getTile(index)
      if tile then
        for y = 0, size.height - 1 do
          for x = 0, size.width - 1 do
            local sx, sy = x, y
            if flags & 0x80000000 ~= 0 then sx = size.width - 1 - sx end
            if flags & 0x40000000 ~= 0 then sy = size.height - 1 - sy end
            if flags & 0x20000000 ~= 0 then sx, sy = sy, sx end
            if sx < size.width and sy < size.height then
              drawn:drawPixel(column * size.width + x, row * size.height + y, tile:getPixel(sx, sy))
            end
          end
        end
      end
    end
  end
  return drawn
end

-- Always RGB, so that the colors are the ones that the user sees.
local function renderFrameImage(sprite, frameNumber, targetLayer)
  frameNumber = frameNumber or (app.frame and app.frame.frameNumber) or 1
  local drawn = Image(sprite.width, sprite.height, ColorMode.RGB)
  if not targetLayer then
    drawn:drawSprite(sprite, frameNumber, Point(0, 0))
    return drawn
  end
  local cel = targetLayer:cel(frameNumber)
  if not cel or not cel.image then return drawn end
  local image = targetLayer.isTilemap and tilemapCelImage(sprite, targetLayer, cel) or cel.image
  if image.colorMode ~= ColorMode.RGB then
    local own, known = image, {}
    image = Image(own.width, own.height, ColorMode.RGB)
    for y = 0, own.height - 1 do
      for x = 0, own.width - 1 do
        local native = own:getPixel(x, y)
        local color = known[native]
        if not color then
          local rgba = decodePixelToRgba(sprite, native)
          color = app.pixelColor.rgba(rgba.r, rgba.g, rgba.b, rgba.a)
          known[native] = color
        end
        image:drawPixel(x, y, color)
      end
    end
  end
  local opacity = math.floor(((cel.opacity or 255) * (targetLayer.opacity or 255) + 127) / 255)
  drawn:drawImage(image, cel.position, opacity, targetLayer.blendMode or BlendMode.NORMAL)
  return drawn
end

local function pngBase64Of(save)
  local path = app.fs.joinPath(app.fs.tempPath, string.format("ase_mcp_image_%d_%d.png", os.time(), math.random(1000, 9999)))
  save(path)
  local file = io.open(path, "rb")
  if not file then error("The temporary picture could not be read.") end
  local size = file:seek("end")
  file:seek("set", 0)
  local bytes = size <= MAX_PICTURE_BYTES and file:read("*all") or nil
  file:close()
  os.remove(path)
  if not bytes then
    fail("IMAGE_TOO_LARGE", "The picture has " .. size // 1048576 .. " MB even when compressed, and does not fit in an answer. Ask for a part of it, with region.")
  end
  return base64Encode(bytes)
end

-- The pixels of an RGB image, for an answer. The large ones go compressed.
local function addPicture(result, image)
  result.width, result.height = image.width, image.height
  if image.width * image.height <= 16384 then
    result.rgbaBase64 = base64Encode(image.bytes)
  else
    result.pngBase64 = pngBase64Of(function(path) image:saveAs(path) end)
  end
  return result
end

local function attachFramePreview(result, sprite, frameNumber, targetLayer)
  result.preview = addPicture({}, renderFrameImage(sprite, frameNumber, targetLayer))
  return result
end

local function exportImagePngBase64(image, sprite)
  return pngBase64Of(function(path)
    if sprite and sprite.colorMode == ColorMode.INDEXED and sprite.palettes and sprite.palettes[1] then
      image:saveAs{ filename = path, palette = sprite.palettes[1] }
    else
      image:saveAs(path)
    end
  end)
end

-- GIF counts time in hundredths of a second, and players slow down anything under two of
-- them. Rounding the elapsed time keeps the whole animation in step with the sprite.
local function nextGifDuration(clock, durationMs)
  clock.source = clock.source + durationMs
  local rounded = math.max(20, math.floor((clock.source - clock.gif) / 10 + 0.5) * 10)
  clock.gif = clock.gif + rounded
  return rounded
end

local function renderAnimationGif(params)
  local sourceSprite = app.sprite
  if not sourceSprite then error("No active sprite.") end
  if type(params.frameNumbers) ~= "table" or #params.frameNumbers < 1 or #params.frameNumbers > 64 then
    error("frameNumbers must contain between 1 and 64 entries.")
  end
  local scale = params.scale or 1
  if type(scale) ~= "number" or math.floor(scale) ~= scale or scale < 1 or scale > 8 then
    error("scale must be an integer between 1 and 8.")
  end
  local outputWidth = sourceSprite.width * scale
  local outputHeight = sourceSprite.height * scale
  if outputWidth > 4096 or outputHeight > 4096 or outputWidth * outputHeight * #params.frameNumbers > 67108864 then
    error("Animation GIF exceeds the dimension or aggregate pixel safety limit.")
  end

  local outputPath = params.outputPath
  local temporary = outputPath == nil
  if temporary then
    outputPath = app.fs.joinPath(app.fs.tempPath,
      string.format("ase_mcp_animation_%d_%d.gif", os.time(), math.random(1000, 9999)))
  elseif params.overwrite ~= true and app.fs.isFile(outputPath) then
    fail("FILE_EXISTS", "File already exists and overwrite is false: " .. outputPath)
  end

  -- The editor asks every GIF that a script saves to repeat for ever, whatever its preference says. Without the block
  -- that asks for it, right after the header, a GIF plays once.
  local function playOnce(path)
    local file = io.open(path, "rb")
    if not file then error("The GIF could not be read back.") end
    local data = file:read("a")
    file:close()
    local first, last = data:find("\x21\xFF\x0BNETSCAPE2.0\x03\x01..\x00")
    if not first then return end
    file = io.open(path, "wb")
    if not file then error("The GIF could not be written again.") end
    file:write(data:sub(1, first - 1), data:sub(last + 1))
    file:close()
  end

  local originalFrameNumber = app.frame and app.frame.frameNumber or 1
  local originalLayer = app.layer
  local previewSprite = nil
  local previousExecutingState = state.isExecutingMcp
  -- Aseprite makes the temporary preview document active while it is built.
  -- Keep its Sprite.change notifications out of the source-document revision
  -- journal; the source is read-only for the entire GIF render operation.
  state.isExecutingMcp = true
  local function closePreviewAndRestoreSource()
    if previewSprite then
      local closed = pcall(function() previewSprite:close() end)
      if closed then previewSprite = nil end
    end
    if sourceSprite then
      pcall(function()
        app.sprite = sourceSprite
        app.frame = sourceSprite.frames[math.min(originalFrameNumber, #sourceSprite.frames)]
        if originalLayer then app.layer = originalLayer end
      end)
    end
  end
  local ok, resultOrError = pcall(function()
    previewSprite = Sprite(outputWidth, outputHeight, ColorMode.RGB)
    local previewLayer = previewSprite.layers[1]
    previewLayer.name = "Animation Preview"
    local durationsMs = {}
    local gifDurationsMs = {}
    local clock = { source = 0, gif = 0 }

    for sequenceIndex, rawFrameNumber in ipairs(params.frameNumbers) do
      if type(rawFrameNumber) ~= "number" or math.floor(rawFrameNumber) ~= rawFrameNumber
        or rawFrameNumber < 1 or rawFrameNumber > #sourceSprite.frames then
        error("Invalid source frame in frameNumbers: " .. tostring(rawFrameNumber))
      end
      local sourceFrame = sourceSprite.frames[rawFrameNumber]
      local targetFrame = sequenceIndex == 1 and previewSprite.frames[1]
        or previewSprite:newEmptyFrame(sequenceIndex)
      local frameImage = Image(ImageSpec{
        width = sourceSprite.width,
        height = sourceSprite.height,
        colorMode = ColorMode.RGB,
        transparentColor = 0
      })
      frameImage:clear(app.pixelColor.rgba(0, 0, 0, 0))
      frameImage:drawSprite(sourceSprite, rawFrameNumber, Point(0, 0))
      if scale > 1 then frameImage:resize{ width = outputWidth, height = outputHeight } end
      local existingCel = previewLayer:cel(targetFrame)
      if existingCel then
        existingCel.image = frameImage
        existingCel.position = Point(0, 0)
      else
        previewSprite:newCel(previewLayer, targetFrame, frameImage, Point(0, 0))
      end
      -- A duration that GIF cannot hold would open a warning and leave this document active.
      local durationMs = frameDurationMs(sourceFrame)
      local gifDurationMs = nextGifDuration(clock, durationMs)
      targetFrame.duration = gifDurationMs / 1000
      table.insert(durationsMs, durationMs)
      table.insert(gifDurationsMs, gifDurationMs)
    end

    -- Sprite:saveAs() always enters the GIF format-options path in GUI builds,
    -- even though the script API requests useUI=false. Suppress that dialog
    -- only for this save and restore the user's preferences immediately.
    -- A temporary tag is intentionally not created because GIF cannot store
    -- tags and Aseprite would otherwise show a separate compatibility alert.
    local gifPreferences = app.preferences.gif
    local originalGifShowAlert = gifPreferences.show_alert
    gifPreferences.show_alert = false
    local saved, saveError = pcall(function() previewSprite:saveAs(outputPath) end)
    pcall(function() gifPreferences.show_alert = originalGifShowAlert end)
    if not saved then error(saveError) end
    if not app.fs.isFile(outputPath) then error("Aseprite did not create the GIF output.") end
    if params.loop ~= true then playOnce(outputPath) end

    local result = {
      success = true,
      frameNumbers = params.frameNumbers,
      durationsMs = durationsMs,
      totalDurationMs = clock.source,
      gifDurationsMs = gifDurationsMs,
      gifTotalDurationMs = clock.gif,
      width = outputWidth,
      height = outputHeight,
      scale = scale,
      loop = params.loop == true
    }
    if not temporary then result.outputPath = outputPath end
    -- Restore the editor before reading the temporary file. Aseprite can pause
    -- file reads behind its script-security dialog; the source sprite must
    -- remain active even while that dialog is awaiting a user decision.
    closePreviewAndRestoreSource()
    if temporary then
      local file = io.open(outputPath, "rb")
      if not file then error("Failed to read temporary animation GIF.") end
      local sizeBytes = file:seek("end")
      if not sizeBytes or sizeBytes > 10485760 then
        file:close()
        error("Animation preview GIF exceeds the 10 MiB response limit.")
      end
      file:seek("set", 0)
      local bytes = file:read("*all")
      file:close()
      result.gifBase64 = base64Encode(bytes)
      result.sizeBytes = sizeBytes
    end
    return result
  end)

  closePreviewAndRestoreSource()
  state.isExecutingMcp = previousExecutingState
  if temporary then pcall(function() os.remove(outputPath) end) end
  if not ok then error(resultOrError, 0) end
  return resultOrError
end

-- ------------------------------------------------------------------------------
-- Helper: Pixel Edits
-- ------------------------------------------------------------------------------
local function celBounds(cel)
  return {
    x = cel.position.x,
    y = cel.position.y,
    width = cel.image.width,
    height = cel.image.height
  }
end

-- Reads a cel in canvas coordinates. Outside its image a cel is transparent.
local function celPixelReader(spr, cel)
  local transparent = getTransparentPixel(spr)
  if not cel then return function() return transparent end end
  local image, left, top = cel.image, cel.position.x, cel.position.y
  if cel.layer.isTilemap then image = tilemapCelImage(spr, cel.layer, cel) end
  local width, height = image.width, image.height
  return function(x, y)
    local cx, cy = x - left, y - top
    if cx < 0 or cy < 0 or cx >= width or cy >= height then return transparent end
    return image:getPixel(cx, cy)
  end
end

-- The pixels that would really change: the last color asked for each point of the canvas,
-- without the ones the cel already has. Nothing is touched here.
local function planPixelEdit(spr, cel, pixels)
  local read = celPixelReader(spr, cel)
  local width, height = spr.width, spr.height
  local wanted, order = {}, {}
  for _, pixel in ipairs(pixels) do
    if pixel.x >= 0 and pixel.x < width and pixel.y >= 0 and pixel.y < height then
      local key = pixel.y * width + pixel.x
      if wanted[key] == nil then order[#order + 1] = key end
      wanted[key] = pixel.native
    end
  end
  local edit = { changes = {}, count = 0 }
  for _, key in ipairs(order) do
    local x, y = key % width, key // width
    if read(x, y) ~= wanted[key] then
      edit.count = edit.count + 1
      edit.changes[edit.count] = { x = x, y = y, native = wanted[key] }
      edit.minX, edit.minY = math.min(edit.minX or x, x), math.min(edit.minY or y, y)
      edit.maxX, edit.maxY = math.max(edit.maxX or x, x), math.max(edit.maxY or y, y)
    end
  end
  return edit
end

-- The same for an area of one color, given as an image where its points are 1.
local function planAreaEdit(spr, cel, area, box, native, selection)
  local read = celPixelReader(spr, cel)
  local edit = { changes = {}, runs = {}, count = 0, native = native }
  for y = box.y, box.y + box.height - 1 do
    local from = nil
    for x = box.x, box.x + box.width do
      local wanted = x < box.x + box.width and area:getPixel(x, y) == 1 and read(x, y) ~= native and (not selection or selection:contains(x, y))
      if wanted and not from then from = x
      elseif from and not wanted then
        edit.runs[#edit.runs + 1] = { x = from, y = y, width = x - from }
        edit.count = edit.count + x - from
        edit.minX, edit.minY = math.min(edit.minX or from, from), math.min(edit.minY or y, y)
        edit.maxX, edit.maxY = math.max(edit.maxX or x - 1, x - 1), y
        from = nil
      end
    end
  end
  return edit
end

local function editBounds(edit)
  if edit.count == 0 then return { x = 0, y = 0, width = 0, height = 0 } end
  return { x = edit.minX, y = edit.minY, width = edit.maxX - edit.minX + 1, height = edit.maxY - edit.minY + 1 }
end

-- Applies a planned edit inside a transaction. The cel grows to hold the new pixels and
-- never shrinks, so what it has outside the canvas stays where it was.
local function applyPixelEdit(spr, layer, frame, cel, edit)
  local left, top, right, bottom = edit.minX, edit.minY, edit.maxX, edit.maxY
  local image
  if cel then
    local x, y = cel.position.x, cel.position.y
    left, top = math.min(left, x), math.min(top, y)
    right, bottom = math.max(right, x + cel.image.width - 1), math.max(bottom, y + cel.image.height - 1)
  end
  local width, height = right - left + 1, bottom - top + 1
  if cel and width == cel.image.width and height == cel.image.height then
    image = cel.image:clone()
  else
    image = Image(ImageSpec{
      width = width, height = height, colorMode = spr.colorMode, transparentColor = spr.transparentColor
    })
    image:clear(getTransparentPixel(spr))
    if cel then image:drawImage(cel.image, Point(cel.position.x - left, cel.position.y - top), 255, BlendMode.SRC) end
  end
  for _, change in ipairs(edit.changes) do image:drawPixel(change.x - left, change.y - top, change.native) end
  for _, run in ipairs(edit.runs or {}) do image:clear(Rectangle(run.x - left, run.y - top, run.width, 1), edit.native) end
  if not cel then return spr:newCel(layer, frame, image, Point(left, top)) end
  cel.image = image
  if cel.position.x ~= left or cel.position.y ~= top then cel.position = Point(left, top) end
  return cel
end

-- What the eraser leaves behind: nothing on a layer, the background color on the background.
local function erasedPixel(spr, layer)
  if not layer.isBackground then return getTransparentPixel(spr) end
  local color = app.bgColor
  if spr.colorMode == ColorMode.INDEXED then return color.index
  elseif spr.colorMode == ColorMode.GRAYSCALE then return app.pixelColor.graya(color.gray, 255) end
  return app.pixelColor.rgba(color.red, color.green, color.blue, 255)
end

-- Turns the colors of a request into native pixels, reading each distinct color only once.
local function nativePixels(spr, layer, pixels)
  local known, converted = {}, {}
  for index, pixel in ipairs(pixels) do
    local native = pixel.native
    if not native then
      native = known[pixel.color]
      if not native then
        native = layer.isBackground and parseHexRgba(pixel.color).a == 0 and erasedPixel(spr, layer)
          or encodeColorToPixel(spr, pixel.color)
        known[pixel.color] = native
      end
    end
    converted[index] = { x = pixel.x, y = pixel.y, native = native }
  end
  return converted
end

-- ------------------------------------------------------------------------------
-- Helper: Identity and Revision of Each Sprite
-- ------------------------------------------------------------------------------
-- Every open sprite has an identifier that no other one ever gets, not even the same file
-- opened again, and a revision that only grows. Commands say which sprite and which revision
-- they were written for, and do nothing when it is another.
local documents = { open = {} }

function documents.of(spr)
  if not spr then return nil end
  local document = documents.open[spr.id]
  if not document then
    document = { id = tostring(Uuid()), revision = 1, journal = {}, sprite = spr, shownLayers = documents.shownLayers(spr) }
    documents.open[spr.id] = document
    documents.forgetSteps(document)
    documents.watch(document)
  end
  return document
end

function documents.active()
  return documents.of(app.sprite)
end

function documents.find(id)
  for _, spr in ipairs(app.sprites) do
    local document = documents.of(spr)
    if document.id == id then return document end
  end
end

-- Who made each step of the undo history, so that nobody undoes the work of somebody else by
-- accident. Steps of the user, and those from before the bridge knew the sprite, have no client.
function documents.forgetSteps(document)
  local history, serial = document.sprite.undoHistory, document.history and document.history.serial or 0
  local steps = {}
  for index = 1, history.undoSteps + history.redoSteps do steps[index] = { serial = serial + index, below = index > 1 and serial + index - 1 or serial > 0 and -1 or 0 } end
  document.history = { steps = steps, position = history.undoSteps, serial = serial + #steps }
end

function documents.madeBy(step, mine)
  return step.client == nil and "user" or mine[step.client] and "you" or "another conversation"
end

function documents.recordStep(document, fromUndo)
  local history, position = document.history, document.sprite.undoHistory.undoSteps
  local steps, client = history.steps, state.isExecutingMcp and documents.client or nil
  if fromUndo then
    for index = position + 1, history.position do
      if steps[index] then steps[index].undoneBy = client or "user" end
    end
    if not client and documents.painting and documents.painting.sprite == document.sprite then
      documents.painting.stop, documents.painting.paused = "The user undid something during the painting.", false
    end
    history.position = position
    return
  end
  local expected = (app.preferences.undo.allow_nonlinear_history and #steps or history.position) + 1
  local below = history.position > 0 and steps[history.position].serial or steps[1] and steps[1].below or 0
  -- With a size limit, the editor drops the oldest steps, some of them after this event.
  for _ = position + 1, expected do table.remove(steps, 1) end
  for index = #steps, position, -1 do steps[index] = nil end
  history.serial = history.serial + 1
  if position > 1 then below = steps[position - 1].serial end
  steps[position] = { serial = history.serial, below = below, client = client, command = client and state.runningCommand }
  history.position = position
end

function documents.steps(document)
  local known, history = document.history, document.sprite.undoHistory
  local dropped = known.position - history.undoSteps
  if dropped > 0 and #known.steps - dropped == history.undoSteps + history.redoSteps then
    for _ = 1, dropped do table.remove(known.steps, 1) end
    known.position = history.undoSteps
  elseif dropped ~= 0 or #known.steps ~= history.undoSteps + history.redoSteps then
    documents.forgetSteps(document)
  end
  return document.history.steps, document.history.position
end

-- The place where the history is now, to come back to it. The client goes along because the
-- same conversation may have another one after it connects again.
function documents.mark(document)
  local steps, position = documents.steps(document)
  return (position > 0 and steps[position].serial or 0) .. "@" .. documents.client
end

-- How many steps were made after a mark, and by whom.
function documents.since(document, mark)
  local steps, position = documents.steps(document)
  local serial, client = mark:match("^(%d+)@(.+)$")
  serial = tonumber(serial)
  -- The step of the mark may have been dropped, but none after it.
  local start = (#steps == 0 and serial == 0 or #steps > 0 and steps[1].below == serial) and 0 or nil
  for index, step in ipairs(steps) do if step.serial == serial then start = index end end
  if not start then
    fail("STEP_FORGOTTEN", "Nothing was done: that point is not in the undo history of the sprite any more.")
  end
  return math.max(0, position - start), client
end

function documents.advance(document, scope, count, bounds, fullRefreshRequired, reason, layer, frame)
  document.revision = document.revision + 1
  table.insert(document.journal, {
    revision = document.revision,
    scope = scope,
    pixelsChanged = count or 0,
    bounds = bounds or JSON_NULL,
    fullRefreshRequired = fullRefreshRequired or false,
    reason = reason,
    layerId = layer and tostring(layer.uuid),
    frameNumber = frame and frame.frameNumber
  })
  if #document.journal > MAX_CHANGE_JOURNAL_ENTRIES then table.remove(document.journal, 1) end
end

local function rectToTable(rect)
  if not rect then return { x = 0, y = 0, width = 0, height = 0 } end
  return { x = rect.x, y = rect.y, width = rect.width, height = rect.height }
end

-- The change is already made, so a preview that fails is not a command that failed.
local function addPreview(result, spr, frameNumber)
  local ok, problem = pcall(attachFramePreview, result, spr, frameNumber)
  if not ok then result.previewError = "The change was made, but its preview failed: " .. tostring(problem) end
end

local function finishMutation(params, result, scope, bounds, frameNumber, fullRefreshRequired)
  local spr = app.sprite
  result = result or {}
  result.success = true
  if result.changed == nil then result.changed = true end
  result.bounds = bounds or (spr and rectToTable(spr.bounds)) or { x = 0, y = 0, width = 0, height = 0 }
  if spr then documents.advance(documents.of(spr), scope or "structure", 0, result.bounds, fullRefreshRequired == true, "mcp_mutation") end
  if params and params.returnPreview and spr then addPreview(result, spr, frameNumber) end
  return result
end

-- ------------------------------------------------------------------------------
-- Helper: Safe MCP Mutation Wrapper
-- ------------------------------------------------------------------------------
-- Everything a command changes is one undo step, and a command that fails changes nothing.
-- The editor adds a step even when nothing changed: check that before calling this.
local function executeMcpMutation(fn, label)
  local nested = state.isExecutingMcp
  state.isExecutingMcp = true
  local done, result = false, nil
  local shown = { sprite = app.sprite, layer = app.layer, frame = app.frame and app.frame.frameNumber }
  local committed, commitError = pcall(app.transaction, "MCP: " .. (label or state.runningCommand), function()
    done, result = pcall(fn)
    if not done then error("undo what was done so far") end
  end)
  state.isExecutingMcp = nested
  -- What was undone leaves the user on another layer or frame.
  if not committed and shown.sprite and app.sprite == shown.sprite then
    pcall(function() if app.layer ~= shown.layer then app.layer = shown.layer end end)
    pcall(function() if app.frame.frameNumber ~= shown.frame then app.frame = shown.sprite.frames[shown.frame] end end)
  end
  if not committed and result == nil then error(commitError, 0) end
  if not done then error(result, 0) end
  if not committed then error(commitError, 0) end
  return result
end

-- What a command answers when the sprite already was as asked.
local function nothingChanged(params, result, bounds, frameNumber)
  result.success, result.changed, result.bounds = true, false, bounds
  if params.returnPreview then addPreview(result, app.sprite, frameNumber) end
  return result
end

-- ------------------------------------------------------------------------------
-- Helpers: Target Layer and Frame Resolution & Color Difference
-- ------------------------------------------------------------------------------
local function collectLayersRecursive(container, collected)
  if not container or not container.layers then return end
  for _, layer in ipairs(container.layers) do
    table.insert(collected, layer)
    if layer.isGroup then collectLayersRecursive(layer, collected) end
  end
end

-- Two layers may have the same name, but never the same identifier, which also survives undo.
local function layerId(layer)
  return tostring(layer.uuid)
end

-- Position from the bottom, groups included, from 1.
local function layerIndexOf(spr, wanted)
  local layers = {}
  collectLayersRecursive(spr, layers)
  for index, layer in ipairs(layers) do
    if layer == wanted then return index end
  end
end

local function layersNamed(spr, name)
  local layers, named = {}, {}
  collectLayersRecursive(spr, layers)
  for index, layer in ipairs(layers) do
    if layer.name == name then table.insert(named, { layer = layer, index = index }) end
  end
  return named, layers
end

-- By name, or by the identifier that every reading gives.
local function findLayer(spr, reference)
  local named, layers = layersNamed(spr, reference)
  for _, layer in ipairs(layers) do
    if layerId(layer) == reference then return layer end
  end
  if #named == 0 then error("Layer '" .. tostring(reference) .. "' not found.") end
  if #named > 1 then
    local choices = {}
    for _, item in ipairs(named) do table.insert(choices, layerId(item.layer) .. " (layerIndex " .. item.index .. ")") end
    fail("AMBIGUOUS_LAYER", "Ambiguous layer name '" .. tostring(reference) .. "'. Use the layerId of one of them in its place: " .. table.concat(choices, ", ") .. ".")
  end
  return named[1].layer
end

local function findGroup(spr, reference)
  local group = findLayer(spr, reference)
  if not group.isGroup then error("Layer '" .. group.name .. "' is not a group.") end
  return group
end

-- What the answer of a command says about the layer that it made or renamed.
local function describeNewLayer(spr, layer, result)
  result.layerId = layerId(layer)
  if #layersNamed(spr, layer.name) > 1 then
    result.warnings = listOf()
    table.insert(result.warnings, "Another layer is also named '" .. layer.name .. "'. Refer to each one by its layerId.")
  end
  return result
end

-- Frames that show the same linked cel, so that they changed too.
local function alsoChangedFrames(layer, frame)
  local cel = layer:cel(frame)
  local frames = listOf()
  if cel and cel.image then
    for _, other in ipairs(layer.cels) do
      if other.frameNumber ~= cel.frameNumber and other.image and other.image.id == cel.image.id then table.insert(frames, other.frameNumber) end
    end
    table.sort(frames)
  end
  return #frames > 0 and frames or nil
end

-- Where a command wrote. The name of the layer is enough, unless another one has it too.
local function wroteTo(spr, layer, frame, result)
  result.layer = layer.name
  result.frameNumber = frame.frameNumber
  if #layersNamed(spr, layer.name) > 1 then result.layerId = layerId(layer) end
  if result.changed ~= false and result.pixelsChanged ~= 0 then result.alsoChangedFrames = alsoChangedFrames(layer, frame) end
  return result
end

-- app.layer may still name a layer that left the sprite, and touching that one crashes the editor.
local function activeLayerOf(spr)
  if not spr or #spr.layers == 0 then return nil end
  local layer = app.layer
  if layer and layer.sprite == spr then return layer end
  return nil
end

local function activeLayerId()
  local layer = activeLayerOf(app.sprite)
  return layer and layerId(layer) or ""
end

local function activeLayerName(spr)
  local layer = activeLayerOf(spr)
  return layer and layer.name or ""
end

-- The editor cannot work on a sprite without image layers: the next stroke would crash it.
local function requireImageLayerWithout(spr, removed)
  local function hasImageLayer(container)
    for _, layer in ipairs(container.layers) do
      if layer ~= removed and (not layer.isGroup or hasImageLayer(layer)) then return true end
    end
    return false
  end
  if not hasImageLayer(spr) then
    fail("CANNOT_DELETE_LAST_LAYER", "Cannot delete '" .. removed.name .. "': the sprite would be left without any image layer.")
  end
end

-- Layer and frame of a command that does not name them: the ones that the server was told were
-- active, and not where the user clicked meanwhile.
function documents.impliedLayer(spr)
  local wanted = documents.wanted
  if wanted and wanted.layer and documents.of(spr).id == wanted.id then
    local layers = {}
    collectLayersRecursive(spr, layers)
    for _, layer in ipairs(layers) do
      if layerId(layer) == wanted.layer then return layer end
    end
  end
  return activeLayerOf(spr) or spr.layers[1]
end

function documents.impliedFrame(spr)
  local wanted = documents.wanted
  if wanted and wanted.frame and spr.frames[wanted.frame] and documents.of(spr).id == wanted.id then return wanted.frame end
  return app.frame and app.frame.frameNumber or 1
end

-- Showing or hiding a layer sends no event, and changes what the canvas shows.
function documents.shownLayers(spr)
  local layers, shown = {}, {}
  collectLayersRecursive(spr, layers)
  for index, layer in ipairs(layers) do shown[index] = layer.isVisible and "1" or "0" end
  return table.concat(shown)
end

local function resolveAnyLayer(spr, params, nameKey, indexKey)
  nameKey = nameKey or "layerName"
  indexKey = indexKey or "layerIndex"
  local name = params[nameKey]
  local index = params[indexKey]
  local byName = nil
  local byIndex = nil

  if name ~= nil then byName = findLayer(spr, name) end

  if index ~= nil then
    local flattened = {}
    collectLayersRecursive(spr, flattened)
    byIndex = flattened[index]
    if not byIndex then
      error("Invalid " .. indexKey .. ": " .. tostring(index) .. ". The sprite has layers 1 to " .. #flattened .. ", from the bottom.")
    end
  end

  if byName and byIndex and byName ~= byIndex then
    error("Conflicting layer selectors.")
  end
  return byName or byIndex or documents.impliedLayer(spr)
end

-- A lock protects everything below it, so a locked group protects its layers too.
local function requireUnlocked(spr, layer)
  local cursor = layer
  while cursor and cursor ~= spr do
    if cursor.isEditable == false then
      fail("LAYER_LOCKED", cursor == layer and "Layer '" .. layer.name .. "' is locked."
        or "Layer '" .. layer.name .. "' is inside the locked group '" .. cursor.name .. "'.")
    end
    cursor = cursor.parent
  end
end

-- For commands that consume a group or the whole sprite, with everything inside.
local function requireNothingLocked(container)
  for _, layer in ipairs(container.layers or {}) do
    if layer.isEditable == false then
      fail("LAYER_LOCKED", "This would erase the locked layer '" .. layer.name .. "'. Nothing was changed.")
    end
    if layer.isGroup then requireNothingLocked(layer) end
  end
end

-- The image of a tilemap holds tile references: written as colors, they would erase the map.
local function requirePixelLayer(layer)
  if layer.isTilemap then
    fail("TILEMAP_LAYER", "Layer '" .. layer.name .. "' is a tilemap. Use set_tiles to place tiles or set_tile_pixels to paint a tile.")
  end
end

local function resolveTargetLayer(spr, params, forWriting)
  if not spr then error("No active sprite open in Aseprite.") end
  local targetLayer = resolveAnyLayer(spr, params)

  if not targetLayer then
    fail("NO_LAYER", "The sprite has no layer to work on. Create one with create_layer.")
  end

  if targetLayer.isGroup then
    error("Cannot paint on or read from a group layer.")
  end

  if forWriting then
    requireUnlocked(spr, targetLayer)
  end

  return targetLayer
end

local function resolvePixelLayer(spr, params)
  local layer = resolveTargetLayer(spr, params, true)
  requirePixelLayer(layer)
  return layer
end

local function resolveTargetFrame(spr, rawFrame)
  if not spr then error("No active sprite open in Aseprite.") end
  if rawFrame ~= nil then
    if type(rawFrame) ~= "number" or math.floor(rawFrame) ~= rawFrame or rawFrame < 1 or rawFrame > #spr.frames then
      error("Invalid frame: " .. tostring(rawFrame))
    end
    return spr.frames[rawFrame]
  end
  return spr.frames[documents.impliedFrame(spr)]
end

-- ------------------------------------------------------------------------------
-- Command Contract
-- ------------------------------------------------------------------------------
-- BEGIN GENERATED CONTRACT (npm run generate:contract; do not edit by hand)
local BRIDGE_VERSION, BRIDGE_BUILD = "0.1.0", "b20772ce4dde"
local COMMAND_CONTRACT = {
  aseprite_status = { access = "read", readOnly = true, params = { } },
  get_sprite_info = { access = "read", readOnly = true, params = { } },
  get_changes_since = { access = "read", readOnly = true, params = { documentId = "string", sinceRevision = "any", sessionId = "string" } },
  new_sprite = { access = "document", params = { width = "int", height = "int", colorMode = "enum:rgb,grayscale,indexed", returnPreview = "bool" } },
  open_sprite = { access = "document", readOnly = true, params = { filePath = "path:read!", asAnimation = "bool" } },
  select_document = { access = "document", readOnly = true, params = { documentId = "string!" } },
  resize_canvas = { access = "document", needsDocument = true, params = { width = "int!", height = "int!", anchor = "enum:top_left,center,top_right,bottom_left,bottom_right", returnPreview = "bool" } },
  get_canvas = { access = "read", readOnly = true, params = { frameNumber = "int", layerName = "string", region = "rect" } },
  get_pixel_grid = { access = "read", readOnly = true, params = { layerName = "string", layerIndex = "int", frameNumber = "int", format = "enum:hex,rgba,indexed,compact", region = "rect" } },
  inspect_sprite = { access = "read", readOnly = true, params = { layerName = "string", layerIndex = "int", frameNumber = "int", format = "enum:hex,rgba,indexed,compact", region = "rect", includePixels = "bool" } },
  set_pixels = { access = "paint", needsDocument = true, params = { pixels = "array!", layerName = "string", layerIndex = "int", frameNumber = "int", returnPreview = "bool", authorization = "string", intention = "string", pass = "string", intervalMs = "int" } },
  set_pixel = { access = "paint", needsDocument = true, params = { x = "int!", y = "int!", color = "color!", layerName = "string", layerIndex = "int", frameNumber = "int", returnPreview = "bool", authorization = "string", intention = "string", pass = "string", intervalMs = "int" } },
  erase_pixels = { access = "paint", needsDocument = true, params = { points = "array!", layerName = "string", layerIndex = "int", frameNumber = "int", returnPreview = "bool", authorization = "string", intention = "string", pass = "string", intervalMs = "int" } },
  draw_line = { access = "paint", needsDocument = true, params = { x1 = "int!", y1 = "int!", x2 = "int!", y2 = "int!", color = "color!", thickness = "int", withinSelection = "bool", layerName = "string", layerIndex = "int", frameNumber = "int", returnPreview = "bool", authorization = "string", intention = "string", pass = "string", intervalMs = "int" } },
  draw_rectangle = { access = "paint", needsDocument = true, params = { x = "int!", y = "int!", width = "int!", height = "int!", color = "color!", filled = "bool", withinSelection = "bool", layerName = "string", layerIndex = "int", frameNumber = "int", returnPreview = "bool", authorization = "string", intention = "string", pass = "string", intervalMs = "int" } },
  draw_ellipse = { access = "paint", needsDocument = true, params = { x = "int!", y = "int!", width = "int!", height = "int!", color = "color!", filled = "bool", withinSelection = "bool", layerName = "string", layerIndex = "int", frameNumber = "int", returnPreview = "bool", authorization = "string", intention = "string", pass = "string", intervalMs = "int" } },
  flood_fill = { access = "fill", needsDocument = true, params = { x = "int!", y = "int!", color = "color!", tolerance = "int", contiguous = "bool", withinSelection = "bool", layerName = "string", layerIndex = "int", frameNumber = "int", returnPreview = "bool", authorization = "string", intention = "string", pass = "string", intervalMs = "int" } },
  replace_color = { access = "fill", needsDocument = true, params = { fromColor = "color!", toColor = "color!", tolerance = "int", withinSelection = "bool", layerName = "string", layerIndex = "int", frameNumber = "int", returnPreview = "bool", authorization = "string", intention = "string", pass = "string", intervalMs = "int" } },
  paint_intervention = { access = "paint", needsDocument = true, params = { strokes = "array!", layerName = "string", layerIndex = "int", frameNumber = "int", returnPreview = "bool", authorization = "string", intention = "string", pass = "string", intervalMs = "int" } },
  observe_painting = { access = "read", readOnly = true, params = { layerName = "string", layerIndex = "int", frameNumber = "int", resultId = "string", evaluation = "string", decision = "enum:continue,correct" } },
  undo_intervention = { access = "history", needsDocument = true, params = { resultId = "string", evaluation = "string" } },
  get_painting_log = { access = "read", readOnly = true, params = { limit = "int" } },
  batch_animation_edits = { access = "composite", needsDocument = true, params = { operations = "array!", returnPreview = "bool" } },
  undo = { access = "history", needsDocument = true, params = { steps = "int", mark = "string", includeOthers = "bool", returnPreview = "bool" } },
  redo = { access = "history", needsDocument = true, params = { steps = "int", includeOthers = "bool", returnPreview = "bool" } },
  get_history = { access = "read", readOnly = true, params = { mark = "string", limit = "int" } },
  get_palette = { access = "read", readOnly = true, params = { } },
  set_palette_color = { access = "structure", needsDocument = true, params = { index = "int!", color = "color!", returnPreview = "bool" } },
  find_palette_color = { access = "read", readOnly = true, params = { color = "color!", findNearest = "bool" } },
  list_layers = { access = "read", readOnly = true, params = { } },
  list_layer_tree = { access = "read", readOnly = true, params = { } },
  create_layer = { access = "structure", needsDocument = true, params = { name = "string", parentGroup = "string", returnPreview = "bool" } },
  create_group = { access = "structure", needsDocument = true, params = { name = "string", parentGroup = "string", returnPreview = "bool" } },
  rename_layer = { access = "structure", needsDocument = true, params = { oldName = "string!", newName = "string!", returnPreview = "bool" } },
  delete_layer = { access = "structure", needsDocument = true, params = { name = "string!", confirm = "bool", intention = "string", returnPreview = "bool" } },
  select_layer = { access = "context", readOnly = true, needsDocument = true, params = { name = "string!" } },
  set_layer_visibility = { access = "structure", needsDocument = true, params = { name = "string!", visible = "bool!", returnPreview = "bool" } },
  set_layer_opacity = { access = "structure", needsDocument = true, params = { name = "string!", opacity = "int!", returnPreview = "bool" } },
  move_layer = { access = "structure", needsDocument = true, params = { name = "string!", targetIndex = "int!", returnPreview = "bool" } },
  move_layer_to_group = { access = "structure", needsDocument = true, params = { name = "string!", parentGroup = "string", targetIndex = "int", returnPreview = "bool" } },
  ungroup_layer = { access = "structure", needsDocument = true, params = { name = "string!", returnPreview = "bool" } },
  set_layer_blend_mode = { access = "structure", needsDocument = true, params = { layerName = "string", layerIndex = "int", blendMode = "string!", returnPreview = "bool" } },
  merge_down_layer = { access = "structure", needsDocument = true, params = { layerName = "string", layerIndex = "int", confirm = "bool!", intention = "string", returnPreview = "bool" } },
  flatten_layers = { access = "structure", needsDocument = true, params = { confirm = "bool!", intention = "string", returnPreview = "bool" } },
  get_cel = { access = "read", readOnly = true, params = { layerName = "string", layerIndex = "int", frameNumber = "int" } },
  create_cel = { access = "structure", needsDocument = true, params = { layerName = "string", layerIndex = "int", frameNumber = "int", returnPreview = "bool", authorization = "string", intention = "string", pass = "string", x = "int", y = "int", width = "int", height = "int", color = "color" } },
  delete_cel = { access = "structure", needsDocument = true, params = { layerName = "string", layerIndex = "int", frameNumber = "int", returnPreview = "bool", intention = "string", confirm = "bool!" } },
  set_cel_position = { access = "structure", needsDocument = true, params = { layerName = "string", layerIndex = "int", frameNumber = "int", returnPreview = "bool", x = "int", y = "int", dx = "int", dy = "int" } },
  set_cel_opacity = { access = "structure", needsDocument = true, params = { layerName = "string", layerIndex = "int", frameNumber = "int", returnPreview = "bool", opacity = "int!" } },
  link_cel = { access = "structure", needsDocument = true, params = { sourceLayerName = "string", sourceLayerIndex = "int", sourceFrame = "int!", targetLayerName = "string", targetLayerIndex = "int", targetFrame = "int!", replaceExisting = "bool", returnPreview = "bool" } },
  unlink_cel = { access = "structure", needsDocument = true, params = { layerName = "string", layerIndex = "int", frameNumber = "int", returnPreview = "bool" } },
  copy_cel = { access = "structure", needsDocument = true, params = { sourceLayerName = "string", sourceLayerIndex = "int", sourceFrame = "int!", targetLayerName = "string", targetLayerIndex = "int", targetFrame = "int!", replaceExisting = "bool", returnPreview = "bool", authorization = "string", intention = "string", pass = "string" } },
  move_cel = { access = "structure", needsDocument = true, params = { sourceLayerName = "string", sourceLayerIndex = "int", sourceFrame = "int!", targetLayerName = "string", targetLayerIndex = "int", targetFrame = "int!", replaceExisting = "bool", returnPreview = "bool", intention = "string" } },
  list_slices = { access = "read", readOnly = true, params = { withKeys = "bool" } },
  get_slice = { access = "read", readOnly = true, params = { name = "string!" } },
  create_slice = { access = "structure", needsDocument = true, params = { name = "string!", bounds = "rect!", center = "rect|null", pivot = "point|null", color = "color", data = "string", returnPreview = "bool" } },
  update_slice = { access = "structure", needsDocument = true, params = { name = "string!", newName = "string", bounds = "rect", center = "rect|null", pivot = "point|null", color = "color", data = "string", returnPreview = "bool" } },
  delete_slice = { access = "structure", needsDocument = true, params = { name = "string!", confirm = "bool!", returnPreview = "bool" } },
  get_selection = { access = "read", readOnly = true, params = { } },
  set_selection = { access = "context", needsDocument = true, params = { x = "int!", y = "int!", width = "int!", height = "int!", operation = "enum:replace,add,subtract,intersect", returnPreview = "bool" } },
  clear_selection = { access = "context", needsDocument = true, params = { returnPreview = "bool" } },
  invert_selection = { access = "context", needsDocument = true, params = { returnPreview = "bool" } },
  list_tilesets = { access = "read", readOnly = true, params = { } },
  create_tileset = { access = "structure", needsDocument = true, params = { name = "string!", tileWidth = "int!", tileHeight = "int!", tileCount = "int", baseIndex = "int", returnPreview = "bool" } },
  delete_tileset = { access = "structure", needsDocument = true, params = { tilesetIndex = "int!", confirm = "bool!", returnPreview = "bool" } },
  get_tile = { access = "read", readOnly = true, params = { tilesetIndex = "int!", tileIndex = "int!" } },
  set_tile_pixels = { access = "paint", needsDocument = true, params = { tilesetIndex = "int!", tileIndex = "int!", pixels = "array!", returnPreview = "bool", authorization = "string", intention = "string", pass = "string" } },
  create_tilemap_layer = { access = "structure", needsDocument = true, params = { name = "string!", tilesetIndex = "int!", frameNumber = "int", parentGroup = "string", returnPreview = "bool" } },
  get_tilemap = { access = "read", readOnly = true, params = { layerName = "string", layerIndex = "int", frameNumber = "int" } },
  set_tiles = { access = "paint", needsDocument = true, params = { layerName = "string", layerIndex = "int", frameNumber = "int", returnPreview = "bool", authorization = "string", intention = "string", pass = "string", tiles = "array!" } },
  inspect_animation = { access = "read", readOnly = true, params = { } },
  list_frames = { access = "read", readOnly = true, params = { } },
  select_frame = { access = "context", readOnly = true, needsDocument = true, params = { frameNumber = "int!" } },
  create_frame = { access = "structure", needsDocument = true, params = { afterFrame = "int", duration = "int", copyFrom = "int", mirror = "bool", keepTags = "bool", returnPreview = "bool" } },
  duplicate_frame = { access = "structure", needsDocument = true, params = { frameNumber = "int!", returnPreview = "bool" } },
  delete_frame = { access = "structure", needsDocument = true, params = { frameNumber = "int!", confirm = "bool", intention = "string", returnPreview = "bool" } },
  set_frame_duration = { access = "structure", needsDocument = true, params = { frameNumber = "int!", durationMs = "int!", returnPreview = "bool" } },
  set_frame_durations = { access = "structure", needsDocument = true, params = { durations = "array", fromFrame = "int", toFrame = "int", durationMs = "int", returnPreview = "bool" } },
  move_frame = { access = "structure", needsDocument = true, params = { fromFrame = "int!", toFrame = "int!", returnPreview = "bool" } },
  list_tags = { access = "read", readOnly = true, params = { } },
  create_tag = { access = "structure", needsDocument = true, params = { name = "string", fromFrame = "int!", toFrame = "int!", color = "color", direction = "enum:forward,reverse,pingpong,pingpong_reverse", repeats = "int", events = "array", returnPreview = "bool" } },
  update_tag = { access = "structure", needsDocument = true, params = { name = "string!", newName = "string", fromFrame = "int", toFrame = "int", color = "color", direction = "enum:forward,reverse,pingpong,pingpong_reverse", repeats = "int", events = "array", returnPreview = "bool" } },
  delete_tag = { access = "structure", needsDocument = true, params = { name = "string!", confirm = "bool!", returnPreview = "bool" } },
  run_together = { access = "composite", needsDocument = true, params = { label = "string!", steps = "array!", intention = "string" } },
  reserve_document = { access = "context", needsDocument = true, params = { seconds = "int!", reason = "string!" } },
  release_document = { access = "context", needsDocument = true, params = { } },
  get_operation = { access = "read", readOnly = true, params = { operation = "string!" } },
  control_painting = { access = "read", readOnly = true, params = { action = "enum:status,pause,continue,cancel" } },
  cancel_operation = { access = "read", readOnly = true, params = { operation = "string!" } },
  save_sprite_copy = { access = "file", needsDocument = true, params = { filePath = "path:write!", expectedFilePath = "string" } },
  mark_sprite_saved = { access = "file", params = { filePath = "path:read!", documentId = "string!", expectedRevision = "int!" } },
  export_png = { access = "file", needsDocument = true, params = { outputPath = "path:write!", frameNumber = "int", scale = "int", overwrite = "bool" } },
  inspect_file = { access = "read", readOnly = true, params = { filePath = "path:read!" } },
  export_file = { access = "file", params = { filePath = "path:read!", outputPath = "path:write!", format = "enum:png,spritesheet!", frameNumbers = "array", columns = "int", spacing = "int", scale = "int", overwrite = "bool" } },
  export_sprite_sheet = { access = "file", needsDocument = true, params = { outputPath = "path:write!", frameNumbers = "array", tagName = "string", fromFrame = "int", toFrame = "int", layerNames = "array", layout = "enum:horizontal,vertical,grid", columns = "int", spacing = "int", scale = "int", overwrite = "bool" } },
  render_animation_gif = { access = "file", needsDocument = true, params = { frameNumbers = "array!", tagName = "string", scale = "int", loop = "bool", outputPath = "path:write", overwrite = "bool" } },
  load_reference_image = { access = "read", readOnly = true, params = { filePath = "path:read!" } },
  show_human_approval = { access = "read", readOnly = true, params = { approvalId = "string!", contentHash = "string", review = "object" } },
}
COMMAND_CONTRACT.export_sprite_sheet.limits = { frames = 1024, columns = 256, side = 16384, pixels = 67108864 }
-- END GENERATED CONTRACT

-- Integers past 2^53 lose precision in the JSON of the server.
local function isWholeNumber(value)
  return type(value) == "number" and math.abs(value) <= 9007199254740991 and math.floor(value) == value
end

local function matchesContractType(expected, value)
  if expected:sub(1, 5) == "enum:" then
    return type(value) == "string" and ("," .. expected:sub(6) .. ","):find("," .. value .. ",", 1, true) ~= nil
  end
  if expected == "any" then return true end
  if expected == "int" then return isWholeNumber(value) end
  if expected == "number" then return type(value) == "number" and value == value and math.abs(value) < math.huge end
  if expected == "string" or expected == "color" or expected:sub(1, 5) == "path:" then return type(value) == "string" end
  if expected == "bool" then return type(value) == "boolean" end
  if type(value) ~= "table" or value == JSON_NULL then return false end
  if expected == "array" or getmetatable(value) == JSON_LIST then return expected == "array" and getmetatable(value) == JSON_LIST end
  if expected == "rect" or expected == "point" then
    local fields = expected == "rect" and { "x", "y", "width", "height" } or { "x", "y" }
    for _, name in ipairs(fields) do
      if not isWholeNumber(value[name]) then return false end
    end
  end
  return true
end

-- The server already checks requests, but the bridge cannot assume who is asking.
local function checkCommandParams(command, params)
  local fields = COMMAND_CONTRACT[command].params
  for name, value in pairs(params) do
    local declared = fields[name]
    if not declared then
      fail("INVALID_PARAMS", "Unknown parameter '" .. tostring(name) .. "' for '" .. command .. "'.")
    end
    local expected = declared:gsub("!$", "")
    local nullable = expected:sub(-5) == "|null"
    if nullable then expected = expected:sub(1, -6) end
    if not (value == JSON_NULL and nullable) and not matchesContractType(expected, value) then
      fail("INVALID_PARAMS", "Parameter '" .. name .. "' of '" .. command .. "' must be " .. expected .. ".")
    end
  end
  for name, declared in pairs(fields) do
    if declared:sub(-1) == "!" and params[name] == nil then
      fail("INVALID_PARAMS", "Missing parameter '" .. name .. "' for '" .. command .. "'.")
    end
  end
end

-- Who else is working on the sprite, or nil.
function documents.reservedBy(document, client)
  local reservation = document and document.reservation
  if reservation and os.time() >= reservation.untilTime then
    document.reservation = nil
    return nil
  end
  return reservation and reservation.client ~= client and reservation or nil
end

function documents.clientLeft(client)
  for _, document in pairs(documents.open) do
    if document.reservation and document.reservation.client == client then document.reservation = nil end
  end
end

-- Whether the user is in the middle of a stroke or of moving pixels. The editor does not say it, but
-- a transaction that fails is not taken back inside the one of a stroke, and does not even start
-- while pixels are being moved. Otherwise it leaves nothing, not even a step to undo.
function documents.userIsDrawing(spr)
  local started, data = false, spr.data
  pcall(app.transaction, "MCP", function()
    started = true
    spr.data = data .. "."
    error("take it back")
  end)
  if spr.data == data then return not started end
  spr.data = data
  return true
end

-- Whether a command may run now. The active sprite may have changed since it was written.
function documents.check(command, params, wanted)
  local active = documents.active()
  if active and documents.shownLayers(active.sprite) ~= active.shownLayers then
    documents.advance(active, "external", 0, JSON_NULL, true, "external_edit")
  end
  local needed = COMMAND_CONTRACT[command].needsDocument and not (command == "render_animation_gif" and params.outputPath == nil)
  if type(wanted) ~= "table" or type(wanted.id) ~= "string" then
    if needed then
      fail("DOCUMENT_REQUIRED", "'" .. command .. "' must say which sprite it is for. Read the active sprite first.")
    end
    return
  end
  if not active or active.id ~= wanted.id then
    local other = documents.find(wanted.id)
    local details = { documentId = wanted.id, activeDocumentId = active and active.id or JSON_NULL }
    if other then
      fail("DOCUMENT_NOT_ACTIVE", "Nothing was done: '" .. app.fs.fileName(other.sprite.filename) .. "' is not the active sprite"
        .. (active and ", '" .. app.fs.fileName(active.sprite.filename) .. "' is" or "") .. ". Use select_document to go back, or read the active sprite to work on it.", details)
    end
    fail("DOCUMENT_CLOSED", "Nothing was done: the sprite that this was for is not open any more."
      .. (active and " Read the active sprite to work on it." or " Open or create a sprite first."), details)
  end
  local other = needed and documents.reservedBy(active, documents.client)
  if other then
    local left = other.untilTime - os.time()
    fail("DOCUMENT_RESERVED", "Nothing was done: another conversation is working on this sprite (" .. other.reason .. "). Wait for it, and try again in up to "
      .. left .. " seconds. Reading still works.", { documentId = active.id, reason = other.reason, secondsLeft = left })
  end
  if wanted.revision ~= nil and wanted.revision ~= active.revision then
    fail("REVISION_CHANGED", "Nothing was done: the sprite is at revision " .. active.revision .. ", and this was for revision "
      .. tostring(wanted.revision) .. ". Someone changed it. Read it again and decide with what it shows now.",
      { documentId = active.id, expectedRevision = wanted.revision, revision = active.revision })
  end
end

-- A change in the middle of a stroke would join it, and undoing one would take the other.
function documents.waitForUser(command, access)
  if access ~= "read" and access ~= "file" and command ~= "reserve_document" and command ~= "release_document"
    and app.sprite and documents.userIsDrawing(app.sprite) then
    fail("USER_DRAWING", "Nothing was done: the user is in the middle of a stroke or of moving pixels in Aseprite. Wait for them to finish, and read the sprite again.")
  end
end

-- The daemon already refused what the rules of the connection forbid. Checked again here because
-- this is the last place before the disk.
local function requireAccess(command, params, access)
  local contract = COMMAND_CONTRACT[command]
  local rules = type(access) == "table" and access or { readOnly = true, folders = {} }
  local readsOnly = contract.readOnly or (command == "render_animation_gif" and params.outputPath == nil)
  if rules.readOnly ~= false and not readsOnly then
    fail("READ_ONLY", "'" .. command .. "' was refused: this connection is read-only.")
  end
  local windows = app.fs.pathSeparator == "\\"
  local function plain(value)
    value = app.fs.normalizePath(value)
    return windows and value:gsub("/", "\\"):lower() or value
  end
  for name, declared in pairs(contract.params) do
    if declared:sub(1, 10) == "path:write" and params[name] ~= nil then
      local target, inside = plain(params[name]), false
      for _, folder in ipairs(type(rules.folders) == "table" and rules.folders or {}) do
        local prefix = plain(folder)
        if prefix:sub(-1) ~= app.fs.pathSeparator then prefix = prefix .. app.fs.pathSeparator end
        if target:sub(1, #prefix) == prefix then inside = true end
      end
      if not inside then
        fail("PATH_NOT_ALLOWED", "'" .. command .. "' was refused for the path '" .. params[name] .. "': it is outside the allowed folders.")
      end
    end
  end
end

-- ------------------------------------------------------------------------------
-- Command Handlers
-- ------------------------------------------------------------------------------
local handlers = {}

local BLEND_MODES = {
  normal = BlendMode.NORMAL, src = BlendMode.SRC, multiply = BlendMode.MULTIPLY,
  screen = BlendMode.SCREEN, overlay = BlendMode.OVERLAY, darken = BlendMode.DARKEN,
  lighten = BlendMode.LIGHTEN, color_dodge = BlendMode.COLOR_DODGE, color_burn = BlendMode.COLOR_BURN,
  hard_light = BlendMode.HARD_LIGHT, soft_light = BlendMode.SOFT_LIGHT, difference = BlendMode.DIFFERENCE,
  exclusion = BlendMode.EXCLUSION, hsl_hue = BlendMode.HSL_HUE,
  hsl_saturation = BlendMode.HSL_SATURATION, hsl_color = BlendMode.HSL_COLOR,
  hsl_luminosity = BlendMode.HSL_LUMINOSITY, addition = BlendMode.ADDITION,
  subtract = BlendMode.SUBTRACT, divide = BlendMode.DIVIDE
}

local function blendModeName(mode)
  for name, value in pairs(BLEND_MODES) do
    if value == mode then return name end
  end
  return JSON_NULL
end

-- Painting in steps: look, paint a little, look again. Each intervention needs the authorization that
-- came with a picture of the sprite as it is now, and uses it up. This makes whoever paints ask for the
-- picture in between. It cannot tell whether the picture was understood. Only the user turns it off, or
-- changes the limits.
local cycle = {
  on = true,
  -- Pixels changed by one intervention; by one fill, which covers a shape in a single decision; and the
  -- size of the box around loose pixels, because a few pixels all over the drawing are many decisions.
  limits = { pixels = 64, fill = 4096, area = 576 },
  given = {}, current = nil
}
local MAX_INTERVENTIONS = 500

-- "off", or the three limits: "64,4096,576".
function cycle.configure(text)
  text = (text or ""):lower():gsub("%s", "")
  if text == "off" then cycle.on = false return end
  local pixels, fill, area = text:match("^(%d+),(%d+),(%d+)$")
  if pixels then
    cycle.on = true
    cycle.limits = { pixels = math.max(1, tonumber(pixels)), fill = math.max(1, tonumber(fill)), area = math.max(1, tonumber(area)) }
  end
end
cycle.configure(os.getenv("ASEPRITE_PAINTING_STEPS"))

function cycle.settings()
  return cycle.on and table.concat({ cycle.limits.pixels, cycle.limits.fill, cycle.limits.area }, ",") or "off"
end

-- Refuses an area of one color made of many loose pieces, as a selection can be: each piece is a decision.
function cycle.checkPieces(runs, rows)
  local limit = rows + cycle.limits.pixels
  if cycle.current and runs > limit then
    fail("INTERVENTION_TOO_LARGE", "Nothing was done: what is selected there is in " .. runs .. " separate pieces of a row, and one fill of these " .. rows .. " rows may have up to "
      .. limit .. ". Select one part of the drawing, without holes. The authorization still counts.", { pieces = runs, limit = limit })
  end
end

-- Refuses what is too much for one intervention. `area` is the box around the pixels, when they are loose.
function cycle.check(count, large, area, what)
  if not cycle.current then return end
  what = what or "pixels"
  local limit = large and cycle.limits.fill or cycle.limits.pixels
  if count > limit then
    fail("INTERVENTION_TOO_LARGE", "Nothing was done: this changes " .. count .. " " .. what .. ", and one " .. (large and "fill" or "intervention") .. " may change up to "
      .. limit .. ". Paint a part of it, look at the result, and decide the next one from there. The authorization still counts.", { [what] = count, limit = limit })
  elseif area and area > cycle.limits.area then
    fail("INTERVENTION_TOO_LARGE", "Nothing was done: these " .. what .. " are spread over a box of " .. area .. " " .. what .. ", and the box of one intervention may have up to "
      .. cycle.limits.area .. ". Work on one part of the drawing at a time. The authorization still counts.", { area = area, limit = cycle.limits.area })
  end
end

handlers.aseprite_status = function(params)
  local result = documents.describe(app.sprite)
  result.connected = true
  result.hasActiveSprite = app.sprite ~= nil
  result.bridgeTarget = WS_BASE_URL
  result.remoteMode = REMOTE_MODE
  result.healthCheckCount = state.healthCheckCount
  result.painting = { steps = cycle.on, limits = cycle.on and cycle.limits or nil }
  result.openDocuments = listOf()
  for _, spr in ipairs(app.sprites) do
    table.insert(result.openDocuments, { documentId = documents.of(spr).id, filename = spr.filename, isModified = spr.isModified, isActive = spr == app.sprite })
  end
  return result
end

handlers.get_sprite_info = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite open in Aseprite.") end

  local layers, allLayers, positions = {}, {}, {}
  collectLayersRecursive(spr, allLayers)
  for index, layer in ipairs(allLayers) do positions[layerId(layer)] = index end
  for _, l in ipairs(spr.layers) do
    table.insert(layers, {
      layerId = layerId(l),
      layerIndex = positions[layerId(l)],
      name = l.name,
      isVisible = l.isVisible,
      isEditable = l.isEditable,
      opacity = l.opacity or 255,
      blendMode = blendModeName(l.blendMode),
      isGroup = l.isGroup,
      isBackground = l.isBackground
    })
  end

  local frames = {}
  for i, f in ipairs(spr.frames) do
    table.insert(frames, {
      frameNumber = f.frameNumber,
      duration = frameDurationMs(f)
    })
  end

  return {
    width = spr.width,
    height = spr.height,
    colorMode = getColorModeString(spr.colorMode),
    layers = layers,
    frames = frames,
    activeLayer = activeLayerName(app.sprite),
    activeLayerId = activeLayerId(),
    activeFrame = app.frame and app.frame.frameNumber or 1,
  }
end

handlers.get_canvas = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite open in Aseprite.") end
  local targetFrame = resolveTargetFrame(spr, params.frameNumber)
  local frameNum = targetFrame.frameNumber

  local targetLayer = nil
  if params.layerName ~= nil then
    targetLayer = findLayer(spr, params.layerName)
    if targetLayer.isGroup then
      error("Cannot render group layer.")
    end
  end

  local composed, region = renderFrameImage(spr, frameNum, targetLayer), nil
  if params.region then
    region = Rectangle(params.region.x, params.region.y, params.region.width, params.region.height):intersect(composed.bounds)
    if region.isEmpty then error("The region is outside the canvas.") end
    composed = Image(composed, region)
  end
  return addPicture({
    frameNumber = frameNum,
    region = region and rectToTable(region) or nil,
    layer = targetLayer and { layerId = layerId(targetLayer), name = targetLayer.name, layerIndex = layerIndexOf(spr, targetLayer) } or nil,
  }, composed)
end

handlers.get_pixel_grid = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite open in Aseprite.") end
  local targetLayer = resolveTargetLayer(spr, params, false)
  local targetFrame = resolveTargetFrame(spr, params.frameNumber)
  local cel = targetLayer:cel(targetFrame)
  local format = params.format or "hex"
  local isIndexed = (spr.colorMode == ColorMode.INDEXED)

  local rx = 0
  local ry = 0
  local rw = spr.width
  local rh = spr.height

  if params.region ~= nil then
    local reg = params.region
    local x = reg.x
    local y = reg.y
    local width = reg.width
    local height = reg.height

    if type(x) ~= "number" or math.floor(x) ~= x or x < 0 or
       type(y) ~= "number" or math.floor(y) ~= y or y < 0 then
      error("Region coordinates (x, y) must be non-negative integers.")
    end
    if type(width) ~= "number" or math.floor(width) ~= width or width <= 0 or
       type(height) ~= "number" or math.floor(height) ~= height or height <= 0 then
      error("Region dimensions (width, height) must be positive integers.")
    end
    if x >= spr.width or y >= spr.height then
      error("Region origin outside canvas bounds.")
    end

    rx = x
    ry = y
    rw = math.min(width, spr.width - x)
    rh = math.min(height, spr.height - y)
  end

  if rw * rh > MAX_GRID_PIXELS then
    fail("RESPONSE_TOO_LARGE", "This would list " .. rw * rh .. " pixels one by one, and the limit is " .. MAX_GRID_PIXELS .. ". Ask for a region, or look at the picture with get_canvas.")
  end

  local grid = {}
  local paletteMap = {}
  local paletteList = {}

  local readPixel = celPixelReader(spr, cel)

  for y = ry, ry + rh - 1 do
    local row = {}
    for x = rx, rx + rw - 1 do
      local colorInt = readPixel(x, y)

      if format == "hex" then
        table.insert(row, colorToHex(spr, colorInt))
      elseif format == "rgba" then
        table.insert(row, decodePixelToRgba(spr, colorInt))
      elseif format == "indexed" then
        table.insert(row, colorInt)
      elseif format == "compact" then
        local hex = colorToHex(spr, colorInt)
        if not paletteMap[hex] then
          table.insert(paletteList, hex)
          paletteMap[hex] = #paletteList - 1
        end
        table.insert(row, paletteMap[hex])
      end
    end
    table.insert(grid, row)
  end

  local result = {
    width = rw,
    height = rh,
    format = format,
    grid = grid,
    indexedSource = isIndexed,
  }
  if params.region ~= nil then
    result.origin = { x = rx, y = ry }
    result.region = { x = rx, y = ry, width = rw, height = rh }
  end
  if format == "compact" then result.palette = paletteList end
  return result
end

handlers.inspect_sprite = function(params)
  local canvasRes = handlers.get_canvas(params)
  params.format = params.format or "compact"
  local listed = params.region or canvasRes
  local gridRes = params.includePixels ~= false and listed.width * listed.height <= MAX_GRID_PIXELS and handlers.get_pixel_grid(params) or nil
  return {
    width = canvasRes.width,
    height = canvasRes.height,
    rgbaBase64 = canvasRes.rgbaBase64,
    pngBase64 = canvasRes.pngBase64,
    activeLayer = activeLayerName(app.sprite),
    activeFrame = app.frame and app.frame.frameNumber or 1,
    pixelGrid = gridRes,
  }
end

-- Paints a planned edit and answers with what changed.
local LOOSE_PIXELS = { set_pixels = true, erase_pixels = true, paint_intervention = true }

local function paintEdit(params, spr, layer, frame, cel, edit)
  local bounds = editBounds(edit)
  if cycle.current then
    local entry = cycle.current
    cycle.check(edit.count, entry.access == "fill" or params.filled == true, LOOSE_PIXELS[entry.command] and bounds.width * bounds.height or nil)
    if params.withinSelection then cycle.checkPieces(#edit.runs, bounds.height) end
  end
  -- In a history of several branches, the steps that are joined in the end would stay in it.
  if edit.count > 1 and (params.intervalMs or 0) > 0 and documents.request and not state.isExecutingMcp and not app.preferences.undo.allow_nonlinear_history then
    return documents.startPainting(params, spr, layer, frame, cel, edit)
  end
  if edit.count > 0 then
    executeMcpMutation(function()
      applyPixelEdit(spr, layer, frame, cel, edit)
      app.refresh()
    end)
    documents.advance(documents.of(spr), "pixels", edit.count, bounds, false, "mcp_mutation", layer, frame)
  end
  local result = wroteTo(spr, layer, frame, { pixelsModified = edit.count, pixelsChanged = edit.count, bounds = bounds })
  if params.returnPreview then addPreview(result, spr, frame.frameNumber) end
  return result
end

-- Paints with one color the points that `draw` marks. It gets a function that marks a rectangle,
-- clipped to the canvas, and the image with the marks.
local function paintArea(params, color, draw)
  local spr = app.sprite
  if not spr then error("No active sprite open in Aseprite.") end
  local layer = resolvePixelLayer(spr, params)
  local frame = resolveTargetFrame(spr, params.frameNumber)
  local cel = layer:cel(frame)
  local selection = params.withinSelection and spr.selection or nil
  if selection and selection.isEmpty then fail("NO_SELECTION", "Nothing was done: nothing is selected. Use set_selection first, or leave withinSelection out.") end
  local area, box = Image(spr.width, spr.height, ColorMode.INDEXED), Rectangle()
  draw(function(x, y, width, height)
    local rect = Rectangle(x, y, width, height):intersect(spr.bounds)
    if rect.isEmpty then return end
    area:clear(rect, 1)
    box = box:union(rect)
  end, spr, area, cel)
  -- A color that paints nothing is not one that the sprite could not show.
  local native = box.isEmpty and 0 or nativePixels(spr, layer, { { x = 0, y = 0, color = color } })[1].native
  return paintEdit(params, spr, layer, frame, cel, planAreaEdit(spr, cel, area, box, native, selection))
end

handlers.set_pixels = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite open in Aseprite.") end
  local targetLayer = resolvePixelLayer(spr, params)
  local targetFrame = resolveTargetFrame(spr, params.frameNumber)

  local pixels = params.pixels
  if not pixels or #pixels == 0 then error("No pixels provided.") end
  if #pixels > MAX_PIXELS_BATCH then
    error("Batch size exceeds MAX_PIXELS_BATCH (" .. tostring(MAX_PIXELS_BATCH) .. ")")
  end

  local cel = targetLayer:cel(targetFrame)
  return paintEdit(params, spr, targetLayer, targetFrame, cel, planPixelEdit(spr, cel, nativePixels(spr, targetLayer, pixels)))
end

handlers.set_pixel = function(params)
  params.pixels = { { x = params.x, y = params.y, color = params.color } }
  return handlers.set_pixels(params)
end

handlers.erase_pixels = function(params)
  if params.points and #params.points > MAX_PIXELS_BATCH then
    error("Batch size exceeds MAX_PIXELS_BATCH (" .. tostring(MAX_PIXELS_BATCH) .. ")")
  end
  local spr = app.sprite
  if not spr then error("No active sprite open in Aseprite.") end
  local erased = erasedPixel(spr, resolvePixelLayer(spr, params))
  local pixels = {}
  for _, pt in ipairs(params.points or {}) do
    table.insert(pixels, { x = pt.x, y = pt.y, native = erased })
  end
  params.pixels = pixels
  return handlers.set_pixels(params)
end

handlers.batch_animation_edits = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite open in Aseprite.") end
  if type(params) ~= "table" then error("params must be a table.") end

  local encodedPayload = bridgeJson.encode(params)
  if #encodedPayload > 4 * 1024 * 1024 then
    error("Batch payload size exceeds 4 MiB limit.")
  end

  local function isDenseArray(t)
    if type(t) ~= "table" then return false end
    local n = #t
    local count = 0
    for k, _ in pairs(t) do
      if type(k) ~= "number" or math.floor(k) ~= k or k < 1 or k > n then
        return false
      end
      count = count + 1
    end
    return count == n
  end

  local operations = params.operations
  if not isDenseArray(operations) then
    error("operations must be a dense array table.")
  end
  local opCount = #operations
  if opCount < 1 or opCount > 64 then
    error("operations array must contain between 1 and 64 items.")
  end

  local ALLOWED_OPS = {
    set_pixels = true,
    erase_pixels = true,
    set_cel_position = true,
    set_cel_opacity = true,
    set_frame_duration = true
  }

  local totalPixelsAndPoints = 0
  local resolvedFramesSet = {}
  local resolvedFramesList = {}
  local plans = {}
  local layerOpFlags = {} -- layer -> frameNumber -> { hasPixel = bool, hasPosition = bool }

  -- Phase 1: Authoritative Pre-validation and Plan Construction
  for idx = 1, opCount do
    local op = operations[idx]
    if type(op) ~= "table" then
      error("Operation at index " .. idx .. " must be a table.")
    end
    local opName = op.op
    if type(opName) ~= "string" or not ALLOWED_OPS[opName] then
      error("Disallowed or unsupported operation '" .. tostring(opName) .. "' at index " .. idx .. ".")
    end

    if opName == "set_pixels" or opName == "erase_pixels" then
      local layer = resolvePixelLayer(spr, op)
      local frame = resolveTargetFrame(spr, op.frameNumber)
      local fn = frame.frameNumber
      if not resolvedFramesSet[fn] then
        resolvedFramesSet[fn] = true
        table.insert(resolvedFramesList, fn)
      end

      layerOpFlags[layer] = layerOpFlags[layer] or {}
      layerOpFlags[layer][fn] = layerOpFlags[layer][fn] or { hasPixel = false, hasPosition = false }
      if layerOpFlags[layer][fn].hasPosition then
        error("Cannot combine pixel edits and set_cel_position on the same cel at layer '" .. layer.name .. "', frame " .. fn .. " (ambiguous semantics).")
      end
      layerOpFlags[layer][fn].hasPixel = true

      if opName == "set_pixels" then
        local pxList = op.pixels
        if not isDenseArray(pxList) or #pxList < 1 or #pxList > MAX_PIXELS_BATCH then
          error("set_pixels at index " .. idx .. " requires dense pixels array between 1 and " .. tostring(MAX_PIXELS_BATCH) .. ".")
        end
        totalPixelsAndPoints = totalPixelsAndPoints + #pxList
        local validatedPixels = {}
        for pIdx = 1, #pxList do
          local p = pxList[pIdx]
          if type(p) ~= "table" or type(p.x) ~= "number" or type(p.y) ~= "number"
             or math.floor(p.x) ~= p.x or math.floor(p.y) ~= p.y then
            error("Invalid pixel coordinates at op " .. idx .. ", pixel " .. pIdx .. ".")
          end
          if p.x < 0 or p.x >= spr.width or p.y < 0 or p.y >= spr.height then
            error("Pixel coordinate (" .. p.x .. ", " .. p.y .. ") out of canvas bounds at op " .. idx .. ".")
          end
          if type(p.color) ~= "string" then
            error("Pixel color must be a hex string at op " .. idx .. ", pixel " .. pIdx .. ".")
          end
          table.insert(validatedPixels, { x = p.x, y = p.y, color = p.color })
        end
        table.insert(plans, {
          op = "set_pixels",
          layer = layer,
          frame = frame,
          pixels = nativePixels(spr, layer, validatedPixels)
        })
      else
        local ptList = op.points
        if not isDenseArray(ptList) or #ptList < 1 or #ptList > MAX_PIXELS_BATCH then
          error("erase_pixels at index " .. idx .. " requires dense points array between 1 and " .. tostring(MAX_PIXELS_BATCH) .. ".")
        end
        totalPixelsAndPoints = totalPixelsAndPoints + #ptList
        local erased = erasedPixel(spr, layer)
        local validatedPoints = {}
        for ptIdx = 1, #ptList do
          local pt = ptList[ptIdx]
          if type(pt) ~= "table" or type(pt.x) ~= "number" or type(pt.y) ~= "number"
             or math.floor(pt.x) ~= pt.x or math.floor(pt.y) ~= pt.y then
            error("Invalid point coordinates at op " .. idx .. ", point " .. ptIdx .. ".")
          end
          if pt.x < 0 or pt.x >= spr.width or pt.y < 0 or pt.y >= spr.height then
            error("Point coordinate (" .. pt.x .. ", " .. pt.y .. ") out of canvas bounds at op " .. idx .. ".")
          end
          table.insert(validatedPoints, { x = pt.x, y = pt.y, native = erased })
        end
        table.insert(plans, {
          op = "erase_pixels",
          layer = layer,
          frame = frame,
          pixels = validatedPoints
        })
      end

    elseif opName == "set_cel_position" then
      local layer = resolveTargetLayer(spr, op, true)
      local frame = resolveTargetFrame(spr, op.frameNumber)
      local fn = frame.frameNumber
      if not resolvedFramesSet[fn] then
        resolvedFramesSet[fn] = true
        table.insert(resolvedFramesList, fn)
      end

      layerOpFlags[layer] = layerOpFlags[layer] or {}
      layerOpFlags[layer][fn] = layerOpFlags[layer][fn] or { hasPixel = false, hasPosition = false }
      if layerOpFlags[layer][fn].hasPixel then
        error("Cannot combine pixel edits and set_cel_position on the same cel at layer '" .. layer.name .. "', frame " .. fn .. " (ambiguous semantics).")
      end
      layerOpFlags[layer][fn].hasPosition = true

      local cel = layer:cel(frame)
      if not cel then
        error("set_cel_position requires an existing cel at target layer and frame.")
      end
      if type(op.x) ~= "number" or type(op.y) ~= "number"
         or math.floor(op.x) ~= op.x or math.floor(op.y) ~= op.y then
        error("set_cel_position requires integer x and y at op " .. idx .. ".")
      end
      table.insert(plans, {
        op = "set_cel_position",
        layer = layer,
        frame = frame,
        cel = cel,
        x = op.x,
        y = op.y
      })

    elseif opName == "set_cel_opacity" then
      local layer = resolveTargetLayer(spr, op, true)
      local frame = resolveTargetFrame(spr, op.frameNumber)
      local fn = frame.frameNumber
      if not resolvedFramesSet[fn] then
        resolvedFramesSet[fn] = true
        table.insert(resolvedFramesList, fn)
      end

      local cel = layer:cel(frame)
      if not cel then
        error("set_cel_opacity requires an existing cel at target layer and frame.")
      end
      if type(op.opacity) ~= "number" or math.floor(op.opacity) ~= op.opacity
         or op.opacity < 0 or op.opacity > 255 then
        error("set_cel_opacity requires integer opacity 0..255 at op " .. idx .. ".")
      end
      table.insert(plans, {
        op = "set_cel_opacity",
        layer = layer,
        frame = frame,
        cel = cel,
        opacity = op.opacity
      })

    elseif opName == "set_frame_duration" then
      if type(op.frameNumber) ~= "number" or math.floor(op.frameNumber) ~= op.frameNumber
         or op.frameNumber < 1 or op.frameNumber > #spr.frames then
        error("Invalid frameNumber at op " .. idx .. ".")
      end
      if type(op.durationMs) ~= "number" or math.floor(op.durationMs) ~= op.durationMs
         or op.durationMs < 1 or op.durationMs > MAX_DURATION_MS then
        error("durationMs must be an integer between 1 and " .. MAX_DURATION_MS .. " at op " .. idx .. ".")
      end
      local frame = spr.frames[op.frameNumber]
      local fn = frame.frameNumber
      if not resolvedFramesSet[fn] then
        resolvedFramesSet[fn] = true
        table.insert(resolvedFramesList, fn)
      end
      table.insert(plans, {
        op = "set_frame_duration",
        frame = frame,
        durationMs = op.durationMs
      })
    end
  end

  if totalPixelsAndPoints > 100000 then
    error("Total pixels and points across batch operations exceeds 100,000 limit.")
  end
  if #resolvedFramesList > 64 then
    error("Total resolved frames exceeds limit of 64 frames.")
  end

  -- Phase 2: Plan and Simulation Cache
  -- Cache indexed strictly by [layer][frameNumber] and kept in cacheList
  local celCache = {}
  local celCacheList = {}

  local function getOrCreateCelCache(layer, frame)
    local fn = frame.frameNumber
    celCache[layer] = celCache[layer] or {}
    if not celCache[layer][fn] then
      local existingCel = layer:cel(frame)
      local entry = {
        layer = layer,
        frame = frame,
        cel = existingCel,
        pixels = {},
        origPosition = existingCel and { x = existingCel.position.x, y = existingCel.position.y } or nil,
        finalPosition = nil,
        origOpacity = existingCel and existingCel.opacity or nil,
        finalOpacity = nil,
        imageChanged = false,
        positionChanged = false,
        opacityChanged = false
      }
      celCache[layer][fn] = entry
      table.insert(celCacheList, entry)
    end
    return celCache[layer][fn]
  end

  local frameDurationMap = {}
  local frameDurationList = {}

  -- Simulate changes to record final state
  for _, plan in ipairs(plans) do
    if plan.op == "set_pixels" or plan.op == "erase_pixels" then
      local cacheEntry = getOrCreateCelCache(plan.layer, plan.frame)
      for _, pixel in ipairs(plan.pixels) do table.insert(cacheEntry.pixels, pixel) end

    elseif plan.op == "set_cel_position" then
      local cacheEntry = getOrCreateCelCache(plan.layer, plan.frame)
      cacheEntry.finalPosition = { x = plan.x, y = plan.y }

    elseif plan.op == "set_cel_opacity" then
      local cacheEntry = getOrCreateCelCache(plan.layer, plan.frame)
      cacheEntry.finalOpacity = plan.opacity

    elseif plan.op == "set_frame_duration" then
      if not frameDurationMap[plan.frame] then
        local origMs = math.floor(plan.frame.duration * 1000 + 0.5)
        frameDurationMap[plan.frame] = {
          frame = plan.frame,
          origDurationMs = origMs,
          finalDurationMs = plan.durationMs,
          changed = false
        }
        table.insert(frameDurationList, frameDurationMap[plan.frame])
      else
        frameDurationMap[plan.frame].finalDurationMs = plan.durationMs
      end
    end
  end

  -- Evaluate differences strictly against original state
  local minX, minY = spr.width, spr.height
  local maxX, maxY = -1, -1

  local function updateBounds(x, y, w, h)
    if w and h then
      if x < minX then minX = x end
      if y < minY then minY = y end
      if (x + w - 1) > maxX then maxX = x + w - 1 end
      if (y + h - 1) > maxY then maxY = y + h - 1 end
    else
      if x < minX then minX = x end
      if y < minY then minY = y end
      if x > maxX then maxX = x end
      if y > maxY then maxY = y end
    end
  end

  local totalPixelsChanged = 0
  local framesTouchedSet = {}
  local hasRealChange = false

  -- Evaluate cel cache entries deterministically with ipairs
  for _, entry in ipairs(celCacheList) do
    entry.edit = planPixelEdit(spr, entry.cel, entry.pixels)
    if entry.edit.count > 0 then
      entry.imageChanged = true
      totalPixelsChanged = totalPixelsChanged + entry.edit.count
      framesTouchedSet[entry.frame.frameNumber] = true
      hasRealChange = true
      local eb = editBounds(entry.edit)
      updateBounds(eb.x, eb.y, eb.width, eb.height)
    end

    if entry.finalPosition and entry.origPosition then
      if entry.finalPosition.x ~= entry.origPosition.x or entry.finalPosition.y ~= entry.origPosition.y then
        entry.positionChanged = true
        framesTouchedSet[entry.frame.frameNumber] = true
        hasRealChange = true
        local ob = celBounds(entry.cel)
        updateBounds(ob.x, ob.y, ob.width, ob.height)
        updateBounds(entry.finalPosition.x, entry.finalPosition.y, ob.width, ob.height)
      end
    end

    if entry.finalOpacity ~= nil and entry.origOpacity ~= nil then
      if entry.finalOpacity ~= entry.origOpacity then
        entry.opacityChanged = true
        framesTouchedSet[entry.frame.frameNumber] = true
        hasRealChange = true
        local ob = celBounds(entry.cel)
        updateBounds(ob.x, ob.y, ob.width, ob.height)
      end
    end
  end

  -- Evaluate duration entries deterministically with ipairs
  for _, fd in ipairs(frameDurationList) do
    if fd.finalDurationMs ~= fd.origDurationMs then
      fd.changed = true
      framesTouchedSet[fd.frame.frameNumber] = true
      hasRealChange = true
    end
  end

  local framesTouchedCount = 0
  for _ in pairs(framesTouchedSet) do
    framesTouchedCount = framesTouchedCount + 1
  end

  local bounds
  if minX <= maxX and minY <= maxY then
    bounds = {
      x = minX,
      y = minY,
      width = maxX - minX + 1,
      height = maxY - minY + 1
    }
  else
    bounds = { x = 0, y = 0, width = 0, height = 0 }
  end

  -- If nothing changed in the final state, return without creating undo/revision
  if not hasRealChange then
    local noChangeResult = {
      success = true,
      changed = false,
      operationsApplied = 0,
      framesTouched = 0,
      pixelsChanged = 0,
      bounds = bounds
    }
    if params and params.returnPreview and spr then
      local previewFrame = documents.impliedFrame(spr)
      addPreview(noChangeResult, spr, previewFrame)
    end
    return noChangeResult
  end

  -- Phase 3: Execute inside single atomic transaction in deterministic order
  executeMcpMutation(function()
    -- 1. Apply cel image mutations and/or creations via ipairs
    for _, entry in ipairs(celCacheList) do
      if entry.imageChanged then
        entry.cel = applyPixelEdit(spr, entry.layer, entry.frame, entry.cel, entry.edit)
      end
      if entry.cel then
        if entry.positionChanged then
          entry.cel.position = Point(entry.finalPosition.x, entry.finalPosition.y)
        end
        if entry.opacityChanged then
          entry.cel.opacity = entry.finalOpacity
        end
      end
    end

    -- 2. Apply frame duration changes via ipairs
    for _, fd in ipairs(frameDurationList) do
      if fd.changed then
        fd.frame.duration = durationSeconds(fd.finalDurationMs)
      end
    end

    app.refresh()
  end)

  local linkedFrames, others = {}, listOf()
  for _, entry in ipairs(celCacheList) do
    if entry.imageChanged or entry.positionChanged or entry.opacityChanged then
      for _, frameNumber in ipairs(alsoChangedFrames(entry.layer, entry.frame) or {}) do
        if not framesTouchedSet[frameNumber] and not linkedFrames[frameNumber] then
          linkedFrames[frameNumber] = true
          table.insert(others, frameNumber)
        end
      end
    end
  end
  table.sort(others)

  local primaryFrame = resolvedFramesList[1] or documents.impliedFrame(spr)
  return finishMutation(params, {
    alsoChangedFrames = #others > 0 and others or nil,
    changed = true,
    operationsApplied = opCount,
    framesTouched = framesTouchedCount,
    pixelsChanged = totalPixelsChanged
  }, "animation", bounds, primaryFrame, false)
end

-- Undoes or redoes steps, all of them or none. `mine` is who the steps must be of.
local function travel(params, name, count, mine)
  local document = documents.active()
  if not document then error("No active sprite.") end
  local spr, back = document.sprite, name == "undo"
  local steps, position = documents.steps(document)
  local available = back and position or #steps - position
  if available == 0 then fail(back and "NOTHING_TO_UNDO" or "NOTHING_TO_REDO", "Nothing was done: the sprite has nothing to " .. name .. ".") end
  if count > available then fail("INVALID_PARAMS", "Nothing was done: the sprite has only " .. available .. " steps to " .. name .. ".") end

  local done, others = listOf(), 0
  for offset = 1, count do
    local step = steps[back and position - offset + 1 or position + offset]
    -- Whoever undid a step may do it again, whoever made it.
    if not mine[back and step.client or not back and step.undoneBy or "user"] then others = others + 1 end
    table.insert(done, { command = step.command, by = documents.madeBy(step, mine) })
  end
  if others > 0 and params.includeOthers ~= true then
    fail("STEP_OF_OTHERS", "Nothing was done: " .. (count == 1 and "this step was" or others .. " of these " .. count .. " steps were")
      .. (back and " not made by you" or " not undone by you") .. ". Use includeOthers: true only when the user asks to " .. name .. " it.", { steps = done })
  end

  local layer, frame = app.layer, documents.activeFrame()
  local nested = state.isExecutingMcp
  state.isExecutingMcp = true
  local ok, problem = pcall(function()
    for _ = 1, count do if back then app.undo() else app.redo() end end
  end)
  state.isExecutingMcp = nested
  if not ok then error(problem, 0) end
  -- The editor may go to where the change was. The user stays where they are.
  pcall(function() app.layer = layer end)
  app.frame = math.min(frame, #spr.frames)
  app.refresh()
  local _, now = documents.steps(document)
  return finishMutation(params, {
    steps = done, undoLeft = now, redoLeft = #document.history.steps - now
  }, name, rectToTable(spr.bounds), nil, true)
end

handlers.undo = function(params)
  local mine, count = { [documents.client] = true }, params.steps or 1
  if params.mark then
    local document = documents.active()
    if not document then error("No active sprite.") end
    local since, client = documents.since(document, params.mark)
    if since == 0 then return nothingChanged(params, { steps = listOf(), undoLeft = document.history.position, redoLeft = #document.history.steps - document.history.position }, rectToTable(app.sprite.bounds)) end
    mine[client], count = true, since
  end
  if count < 1 then error("steps must be 1 or more.") end
  return travel(params, "undo", count, mine)
end

handlers.redo = function(params)
  if (params.steps or 1) < 1 then error("steps must be 1 or more.") end
  return travel(params, "redo", params.steps or 1, { [documents.client] = true })
end

handlers.get_history = function(params)
  local document = documents.active()
  if not document then error("No active sprite.") end
  local steps, position = documents.steps(document)
  local since, client = nil, nil
  if params.mark then since, client = documents.since(document, params.mark) end
  local mine = { [documents.client] = true, [client or documents.client] = true }
  local list, others = listOf(), 0
  for index = position, math.max(1, position - (since or params.limit or 20) + 1), -1 do
    local step = steps[index]
    local by = documents.madeBy(step, mine)
    if by ~= "you" then others = others + 1 end
    table.insert(list, { command = step.command, by = by })
  end
  return { success = true, steps = list, others = others, undoLeft = position, redoLeft = #steps - position, mark = documents.mark(document) }
end

-- Shape tools
-- Only the part inside the canvas is drawn, however large the shape is.
local function paintShape(params, names, draw)
  for _, name in ipairs(names) do
    if math.abs(params[name]) > MAX_SHAPE_COORDINATE then
      fail("INVALID_PARAMS", "'" .. name .. "' must be between -" .. MAX_SHAPE_COORDINATE .. " and " .. MAX_SHAPE_COORDINATE .. ".")
    end
  end
  return paintArea(params, params.color, draw)
end

-- Each one gives the rectangles of a shape to `add`.
local shapes = {}

function shapes.line(params, add, spr)
  local width, height = spr.width, spr.height
  local thickness = params.thickness or 1
  local steep = math.abs(params.y2 - params.y1) > math.abs(params.x2 - params.x1)
  local from, to, base, target, limit = params.x1, params.x2, params.y1, params.y2, width
  if steep then from, to, base, target, limit = params.y1, params.y2, params.x1, params.x2, height end
  local length, rise = math.abs(to - from), math.abs(target - base)
  local step, climb = from < to and 1 or -1, base < target and 1 or -1

  -- Only the steps whose main coordinate, plus the thickness, touches the canvas.
  local first, last = -(thickness - 1) - from, limit - 1 - from
  if step < 0 then first, last = -last, -first end
  for offset = math.max(0, first), math.min(length, last) do
    local main = from + step * offset
    local cross = base
    if length > 0 then cross = base + climb * ((2 * offset * rise + length - 1) // (2 * length)) end
    add(steep and cross or main, steep and main or cross, thickness, thickness)
  end
end

handlers.draw_line = function(params)
  return paintShape(params, { "x1", "y1", "x2", "y2" }, function(add, spr) shapes.line(params, add, spr) end)
end

function shapes.rectangle(params, add)
  local left, top, width, height = params.x, params.y, params.width, params.height
  if params.filled then return add(left, top, width, height) end
  add(left, top, width, 1)
  add(left, top + height - 1, width, 1)
  add(left, top, 1, height)
  add(left + width - 1, top, 1, height)
end

handlers.draw_rectangle = function(params)
  return paintShape(params, { "x", "y", "width", "height" }, function(add) shapes.rectangle(params, add) end)
end

-- Where each row of an ellipse starts, counting from the box around it, which it fills. This is the
-- algorithm of Alois Zingl for an ellipse in a rectangle, also when it is flat or has an even side.
-- A shape may be far larger than the canvas, so only the rows from first to final are kept.
local function ellipseStarts(width, height, first, final)
  local starts = {}
  local across, down = width - 1.0, height - 1.0
  local odd = (height - 1) % 2
  local x, last = 0, width - 1
  local lower = height // 2
  local upper = lower - odd
  local dx, dy = 4 * (1.0 - across) * down * down, 4 * (odd + 1) * across * across
  local miss = dx + dy + odd * across * across
  local stepX, stepY = 8 * down * down, 8 * across * across
  local reached = nil
  local function reach(start)
    if lower == reached then return end
    reached = lower
    if lower >= first and lower <= final then starts[lower] = start end
    if upper >= first and upper <= final then starts[upper] = start end
  end
  repeat
    reach(x)
    local double = 2 * miss
    if double <= dy then
      lower, upper = lower + 1, upper - 1
      dy = dy + stepY
      miss = miss + dy
    end
    if double >= dx or 2 * miss > dy then
      x, last = x + 1, last - 1
      dx = dx + stepX
      miss = miss + dx
    end
  until x > last
  while lower - upper <= height - 1 do
    reach(x - 1)
    lower, upper = lower + 1, upper - 1
  end
  return starts
end

function shapes.ellipse(params, add)
  local width, first, final = params.width, math.max(0, -params.y), math.min(params.height - 1, app.sprite.height - 1 - params.y)
  local starts = ellipseStarts(params.width, params.height, first - 1, final + 1)
  for row = first, final do
    local from = starts[row]
    local to, above, below = width - 1 - from, starts[row - 1], starts[row + 1]
    -- The outline is what has no pixel of the shape on one of its sides, so it is one pixel wide and has no gap.
    local left = (above and below) and math.max(from, above - 1, below - 1) or to
    if params.filled or left >= to - (left - from) - 1 then
      add(params.x + from, params.y + row, to - from + 1, 1)
    else
      add(params.x + from, params.y + row, left - from + 1, 1)
      add(params.x + to - (left - from), params.y + row, left - from + 1, 1)
    end
  end
end

handlers.draw_ellipse = function(params)
  return paintShape(params, { "x", "y", "width", "height" }, function(add) shapes.ellipse(params, add) end)
end

-- Several strokes with one intention, which are one step of the undo history.
handlers.paint_intervention = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite open in Aseprite.") end
  local layer = resolvePixelLayer(spr, params)
  local frame = resolveTargetFrame(spr, params.frameNumber)
  local cel, pixels = layer:cel(frame), {}
  if #params.strokes < 1 or #params.strokes > 256 then error("Give between 1 and 256 strokes.") end
  for index, stroke in ipairs(params.strokes) do
    local function wrong(what) fail("INVALID_PARAMS", "Stroke " .. index .. " " .. what .. ".") end
    local function numbers(list, count)
      if type(list) ~= "table" or #list ~= count then wrong("needs lists of " .. count .. " whole numbers") end
      for _, value in ipairs(list) do
        if math.type(value) ~= "integer" and (type(value) ~= "number" or value ~= math.floor(value)) or math.abs(value) > MAX_SHAPE_COORDINATE then wrong("needs lists of " .. count .. " whole numbers") end
      end
      return table.unpack(list)
    end
    local kind = nil
    for _, name in ipairs({ "pixels", "erase", "line", "rectangle", "ellipse" }) do
      if stroke[name] ~= nil then
        if kind then wrong("has more than one kind") end
        kind = name
      end
    end
    if not kind then wrong("needs pixels, erase, line, rectangle or ellipse") end
    if kind ~= "erase" and type(stroke.color) ~= "string" then wrong("needs a color") end
    local native = kind == "erase" and erasedPixel(spr, layer) or nativePixels(spr, layer, { { x = 0, y = 0, color = stroke.color } })[1].native
    local function add(x, y, width, height)
      local rect = Rectangle(x, y, width, height):intersect(spr.bounds)
      if #pixels + rect.width * rect.height > MAX_PIXELS_BATCH then wrong("covers too much") end
      for top = rect.y, rect.y + rect.height - 1 do
        for left = rect.x, rect.x + rect.width - 1 do pixels[#pixels + 1] = { x = left, y = top, native = native } end
      end
    end
    if kind == "pixels" or kind == "erase" then
      for _, point in ipairs(stroke[kind]) do
        local x, y = numbers(point, 2)
        add(x, y, 1, 1)
      end
    elseif kind == "line" then
      local x1, y1, x2, y2 = numbers(stroke.line, 4)
      shapes.line({ x1 = x1, y1 = y1, x2 = x2, y2 = y2, thickness = stroke.thickness }, add, spr)
    else
      local x, y, width, height = numbers(stroke[kind], 4)
      if width < 1 or height < 1 then wrong("needs a width and a height of 1 or more") end
      shapes[kind]({ x = x, y = y, width = width, height = height }, add)
    end
  end
  return paintEdit(params, spr, layer, frame, cel, planPixelEdit(spr, cel, pixels))
end

-- Whether a color is close enough to another one. Each color is only compared once.
-- Close is when no channel is farther than the tolerance. What is transparent is close only to what is transparent.
local function closeTo(spr, wanted, tolerance)
  local known, most = {}, tolerance or 0
  local function isClose(color)
    if (color.a == 0) ~= (wanted.a == 0) then return false end
    return color.a == 0 or (math.abs(color.r - wanted.r) <= most and math.abs(color.g - wanted.g) <= most
      and math.abs(color.b - wanted.b) <= most and math.abs(color.a - wanted.a) <= most)
  end
  return function(native)
    local close = known[native]
    if close == nil then
      close = isClose(decodePixelToRgba(spr, native))
      known[native] = close
    end
    return close
  end
end

local function markEverywhere(add, spr, read, matches)
  for y = 0, spr.height - 1 do
    local from = nil
    for x = 0, spr.width do
      local match = x < spr.width and matches(read(x, y))
      if match and not from then from = x
      elseif from and not match then
        add(from, y, x - from, 1)
        from = nil
      end
    end
  end
end

handlers.flood_fill = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local seedX, seedY = params.x, params.y
  if type(seedX) ~= "number" or type(seedY) ~= "number" or seedX < 0 or seedX >= spr.width or seedY < 0 or seedY >= spr.height then
    error("Seed coordinate (" .. tostring(seedX) .. ", " .. tostring(seedY) .. ") out of bounds")
  end
  return paintArea(params, params.color, function(add, _, area, cel)
    local read = celPixelReader(spr, cel)
    local matches = closeTo(spr, decodePixelToRgba(spr, read(seedX, seedY)), params.tolerance)
    if params.contiguous == false then return markEverywhere(add, spr, read, matches) end

    local width, height = spr.width, spr.height
    local function open(x, y) return area:getPixel(x, y) == 0 and matches(read(x, y)) end
    local pending = { { seedX, seedY } }
    while #pending > 0 do
      local point = table.remove(pending)
      local left, y = point[1], point[2]
      if open(left, y) then
        local right = left
        while left > 0 and open(left - 1, y) do left = left - 1 end
        while right < width - 1 and open(right + 1, y) do right = right + 1 end
        add(left, y, right - left + 1, 1)
        for next = y - 1, y + 1, 2 do
          if next >= 0 and next < height then
            local inside = false
            for x = left, right do
              local now = open(x, next)
              if now and not inside then pending[#pending + 1] = { x, next } end
              inside = now
            end
          end
        end
      end
    end
  end)
end

handlers.replace_color = function(params)
  return paintArea(params, params.toColor, function(add, spr, _, cel)
    markEverywhere(add, spr, celPixelReader(spr, cel), closeTo(spr, parseHexRgba(params.fromColor), params.tolerance))
  end)
end

handlers.get_changes_since = function(params)
  local since = params.sinceRevision
  local document = documents.active()
  local revision = document and document.revision or 0
  local function refreshRequired(reason)
    return {
      changed = true,
      sinceRevision = since,
      currentRevision = revision,
      sessionId = state.sessionId,
      resyncRequired = true,
      gap = true,
      fullRefreshRequired = true,
      reason = reason
    }
  end

  if params.sessionId ~= nil and params.sessionId ~= state.sessionId then
    return refreshRequired("session_changed")
  end
  -- A revision means nothing without the sprite it belongs to.
  if not document or params.documentId ~= document.id then
    return refreshRequired(params.documentId == nil and "document_unknown" or "document_changed")
  end
  if type(since) ~= "number" or since < 1 or math.floor(since) ~= since then
    return refreshRequired("invalid_revision")
  end

  if since == revision then
    return {
      changed = false,
      sinceRevision = since,
      currentRevision = revision,
      sessionId = state.sessionId,
      resyncRequired = false,
      gap = false,
      pixelsChanged = 0,
      bounds = JSON_NULL,
      changes = listOf()
    }
  end

  if since > revision or (revision - since) > MAX_CHANGE_JOURNAL_ENTRIES then
    return refreshRequired("revision_out_of_range")
  end

  local journalMap = {}
  for _, entry in ipairs(document.journal) do
    journalMap[entry.revision] = entry
  end

  local totalPixels = 0
  local minX, minY = 1e9, 1e9
  local maxX, maxY = -1e9, -1e9
  local changes = listOf()
  local fullRefreshRequired = false

  for r = since + 1, revision do
    local entry = journalMap[r]
    if not entry then
      return refreshRequired("journal_gap")
    end
    table.insert(changes, entry)
    totalPixels = totalPixels + entry.pixelsChanged
    if entry.fullRefreshRequired then fullRefreshRequired = true end
    if entry.bounds ~= JSON_NULL and entry.bounds.width and entry.bounds.width > 0 and entry.bounds.height and entry.bounds.height > 0 then
      if entry.bounds.x < minX then minX = entry.bounds.x end
      if entry.bounds.y < minY then minY = entry.bounds.y end
      local right = entry.bounds.x + entry.bounds.width - 1
      local bottom = entry.bounds.y + entry.bounds.height - 1
      if right > maxX then maxX = right end
      if bottom > maxY then maxY = bottom end
    end
  end

  local aggregateBounds = JSON_NULL
  if maxX >= minX and maxY >= minY then
    aggregateBounds = {
      x = minX,
      y = minY,
      width = maxX - minX + 1,
      height = maxY - minY + 1
    }
  end

  return {
    changed = true,
    sinceRevision = since,
    currentRevision = revision,
    sessionId = state.sessionId,
    resyncRequired = false,
    gap = false,
    fullRefreshRequired = fullRefreshRequired,
    pixelsChanged = totalPixels,
    bounds = aggregateBounds,
    changes = changes
  }
end

-- Palette tools
handlers.get_palette = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local pal = spr.palettes[1]
  local colors = listOf()
  if pal then
    for i = 0, #pal - 1 do
      local c = pal:getColor(i)
      table.insert(colors, {
        index = i,
        hex = string.format("#%02X%02X%02X%02X", c.red, c.green, c.blue, c.alpha),
        rgba = { r = c.red, g = c.green, b = c.blue, a = c.alpha }
      })
    end
  end
  return { count = #colors, colors = colors }
end

handlers.set_palette_color = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local pal = spr.palettes[1]
  if not pal then error("No palette in sprite.") end
  if params.index >= #pal then error("Palette index " .. params.index .. " does not exist: the palette has " .. #pal .. " colors.") end
  local rgba = parseHexRgba(params.color)
  local now = pal:getColor(params.index)
  if now.red == rgba.r and now.green == rgba.g and now.blue == rgba.b and now.alpha == rgba.a then
    return nothingChanged(params, { index = params.index, color = params.color }, rectToTable(spr.bounds))
  end
  executeMcpMutation(function()
    pal:setColor(params.index, Color{ r = rgba.r, g = rgba.g, b = rgba.b, a = rgba.a })
    app.refresh()
  end)
  return finishMutation(params, { index = params.index, color = params.color }, "palette", rectToTable(spr.bounds), nil, true)
end

handlers.find_palette_color = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local pal = spr.palettes[1]
  if not pal then error("No palette.") end
  local rgba = parseHexRgba(params.color)
  local tr, tg, tb, ta = rgba.r, rgba.g, rgba.b, rgba.a

  local findNearest = true
  if params.findNearest == false then
    findNearest = false
  end

  local bestIdx = 0
  local minDiff = 1e9
  for i = 0, #pal - 1 do
    local c = pal:getColor(i)
    local diff = math.sqrt((c.red - tr)^2 + (c.green - tg)^2 + (c.blue - tb)^2 + (c.alpha - ta)^2)
    if diff < minDiff then
      minDiff = diff
      bestIdx = i
    end
    if diff == 0 then
      break
    end
  end

  local isExact = (minDiff == 0)
  if not isExact and not findNearest then
    return {
      success = true,
      found = false,
      exact = false
    }
  end

  local bestC = pal:getColor(bestIdx)
  return {
    success = true,
    found = true,
    index = bestIdx,
    hex = string.format("#%02X%02X%02X%02X", bestC.red, bestC.green, bestC.blue, bestC.alpha),
    exact = isExact,
    distance = isExact and 0 or minDiff
  }
end

-- Layer tools
handlers.list_layers = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local layers = listOf()
  local allLayers = {}
  collectLayersRecursive(spr, allLayers)
  for i, l in ipairs(allLayers) do
    table.insert(layers, {
      layerId = layerId(l),
      layerIndex = i,
      name = l.name,
      isVisible = l.isVisible,
      isEditable = l.isEditable,
      opacity = l.opacity or 255,
      isGroup = l.isGroup,
      isBackground = l.isBackground,
      parent = (l.parent and l.parent ~= spr) and l.parent.name or JSON_NULL,
      stackIndex = l.stackIndex
    })
  end
  return { layers = layers }
end

handlers.create_layer = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end

  local targetGroup = params.parentGroup ~= nil and findGroup(spr, params.parentGroup) or nil
  local layer = executeMcpMutation(function()
    local l = spr:newLayer()
    if params.name then l.name = params.name end
    if targetGroup then l.parent = targetGroup end
    app.refresh()
    return l
  end)

  return finishMutation(params, describeNewLayer(spr, layer, { name = layer.name, parentGroup = targetGroup and targetGroup.name or JSON_NULL }), "layers", rectToTable(spr.bounds), nil, true)
end

handlers.load_reference_image = function(params)
  if not params.filePath or type(params.filePath) ~= "string" or #params.filePath == 0 then
    error("filePath is required.")
  end
  local image = Image{ fromFile = params.filePath }
  if not image then error("Failed to load reference image: " .. tostring(params.filePath)) end
  local pngBase64 = exportImagePngBase64(image, nil)
  if pngBase64 == "" then error("Failed to encode reference image as PNG.") end
  return {
    success = true,
    width = image.width,
    height = image.height,
    colorMode = getColorModeString(image.colorMode),
    pngBase64 = pngBase64
  }
end

handlers.rename_layer = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local layer = resolveAnyLayer(spr, { layerName = params.oldName })
  local oldName = layer.name
  if oldName == params.newName then
    return nothingChanged(params, describeNewLayer(spr, layer, { oldName = oldName, newName = oldName }), rectToTable(spr.bounds))
  end
  executeMcpMutation(function() layer.name = params.newName; app.refresh() end)
  return finishMutation(params, describeNewLayer(spr, layer, { oldName = oldName, newName = layer.name }), "layers", rectToTable(spr.bounds), nil, true)
end

handlers.delete_layer = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local layer = resolveAnyLayer(spr, { layerName = params.name })
  requireUnlocked(spr, layer)
  if layer.isGroup then requireNothingLocked(layer) end
  requireImageLayerWithout(spr, layer)
  local deleted = layer.name
  executeMcpMutation(function() spr:deleteLayer(layer); app.refresh() end)
  return finishMutation(params, { deleted = deleted }, "layers", rectToTable(spr.bounds), nil, true)
end

handlers.select_layer = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local layer = resolveAnyLayer(spr, { layerName = params.name })
  app.layer = layer
  return { success = true, activeLayer = layer.name }
end

handlers.set_layer_visibility = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local layer = resolveAnyLayer(spr, { layerName = params.name })
  if layer.isVisible == params.visible then
    return nothingChanged(params, { name = layer.name, visible = layer.isVisible }, rectToTable(spr.bounds))
  end
  executeMcpMutation(function() layer.isVisible = params.visible; app.refresh() end)
  return finishMutation(params, { name = layer.name, visible = layer.isVisible }, "layers", rectToTable(spr.bounds), nil, true)
end

handlers.set_layer_opacity = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local layer = resolveAnyLayer(spr, { layerName = params.name })
  if layer.opacity == params.opacity then
    return nothingChanged(params, { name = layer.name, opacity = layer.opacity }, rectToTable(spr.bounds))
  end
  executeMcpMutation(function() layer.opacity = params.opacity; app.refresh() end)
  return finishMutation(params, { name = layer.name, opacity = layer.opacity }, "layers", rectToTable(spr.bounds), nil, true)
end

handlers.create_group = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local parentGroup = params.parentGroup and findGroup(spr, params.parentGroup) or nil
  local grp = executeMcpMutation(function()
    local created = spr:newGroup()
    if params.name then created.name = params.name end
    if parentGroup then created.parent = parentGroup end
    app.refresh()
    return created
  end)
  return finishMutation(params, describeNewLayer(spr, grp, { group = grp.name, parentGroup = parentGroup and parentGroup.name or JSON_NULL }), "layers", rectToTable(spr.bounds), nil, true)
end

handlers.move_layer = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local targetLayer = findLayer(spr, params.name)
  local fromIndex = targetLayer.stackIndex
  local clampedTarget = math.max(1, math.min(#targetLayer.parent.layers, params.targetIndex))
  if clampedTarget == fromIndex then
    return nothingChanged(params, { name = targetLayer.name, fromIndex = fromIndex, targetIndex = fromIndex }, rectToTable(spr.bounds))
  end

  executeMcpMutation(function()
    targetLayer.stackIndex = clampedTarget
    app.refresh()
  end)

  return finishMutation(params, {
    name = targetLayer.name,
    fromIndex = fromIndex,
    targetIndex = clampedTarget
  }, "layers", rectToTable(spr.bounds), nil, true)
end

-- Explicit cel tools
local function linkedCelsForCel(spr, cel)
  local linked = listOf()
  local imageId = cel.image and cel.image.id or nil
  for _, other in ipairs(spr.cels or {}) do
    local otherId = other.image and other.image.id or nil
    if other ~= cel and ((imageId and otherId == imageId) or other.image == cel.image) then
      table.insert(linked, { layer = other.layer.name, frameNumber = other.frame.frameNumber })
    end
  end
  table.sort(linked, function(a, b)
    if a.layer == b.layer then return a.frameNumber < b.frameNumber end
    return a.layer < b.layer
  end)
  return linked
end

handlers.get_cel = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local layer = resolveTargetLayer(spr, params, false)
  local frame = resolveTargetFrame(spr, params.frameNumber)
  local cel = layer:cel(frame)
  if not cel then
    return { success = true, hasCel = false, layer = layer.name, frameNumber = frame.frameNumber }
  end
  local linkedCels = linkedCelsForCel(spr, cel)
  return {
    success = true,
    hasCel = true,
    layer = layer.name,
    frameNumber = frame.frameNumber,
    cel = {
      bounds = celBounds(cel),
      position = { x = cel.position.x, y = cel.position.y },
      opacity = cel.opacity or 255,
      zIndex = cel.zIndex or 0,
      isLinked = #linkedCels > 0,
      linkedFrames = alsoChangedFrames(layer, frame) or listOf(),
      linkedCels = linkedCels
    },
  }
end

handlers.create_cel = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local layer = resolvePixelLayer(spr, params)
  local frame = resolveTargetFrame(spr, params.frameNumber)
  if layer:cel(frame) then error("Cel already exists at target layer and frame.") end
  local width = params.width or spr.width
  local height = params.height or spr.height
  if type(width) ~= "number" or width < 1 or width > 4096 or math.floor(width) ~= width then error("Invalid cel width.") end
  if type(height) ~= "number" or height < 1 or height > 4096 or math.floor(height) ~= height then error("Invalid cel height.") end
  local x = params.x or 0
  local y = params.y or 0
  local painted = nil
  if cycle.accessOf("create_cel", params) == "fill" then
    local shown = Rectangle(x, y, width, height):intersect(spr.bounds)
    painted = shown.width * shown.height
    cycle.check(painted, true)
  end
  local cel = executeMcpMutation(function()
    local created = nil
    local image = Image(width, height, spr.colorMode)
    image:clear(encodeColorToPixel(spr, params.color or "#00000000"))
    created = spr:newCel(layer, frame, image, Point(x, y))
    app.refresh()
    return created
  end)
  return finishMutation(params, {
    layer = layer.name,
    frameNumber = frame.frameNumber,
    position = { x = x, y = y },
    pixelsChanged = painted
  }, "cel", celBounds(cel), frame.frameNumber, false)
end

handlers.delete_cel = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  if params.confirm ~= true then error("delete_cel requires confirm: true") end
  local layer = resolveTargetLayer(spr, params, true)
  local frame = resolveTargetFrame(spr, params.frameNumber)
  local cel = layer:cel(frame)
  if not cel then error("Cel not found at target layer and frame.") end
  local bounds = celBounds(cel)
  executeMcpMutation(function()
    documents.removeCel(spr, layer, frame.frameNumber)
    app.refresh()
  end)
  return finishMutation(params, wroteTo(spr, layer, frame, {}), "cel", bounds, frame.frameNumber, false)
end

handlers.set_cel_position = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local layer = resolveTargetLayer(spr, params, true)
  local frame = resolveTargetFrame(spr, params.frameNumber)
  local cel = layer:cel(frame)
  if not cel then error("Cel not found at target layer and frame.") end
  local hasAbsolute = params.x ~= nil or params.y ~= nil
  local hasRelative = params.dx ~= nil or params.dy ~= nil
  if hasAbsolute == hasRelative then error("Provide either x/y or dx/dy, but not both.") end
  local oldBounds = celBounds(cel)
  local newX = hasAbsolute and (params.x or cel.position.x) or (cel.position.x + (params.dx or 0))
  local newY = hasAbsolute and (params.y or cel.position.y) or (cel.position.y + (params.dy or 0))
  if newX == cel.position.x and newY == cel.position.y then
    return wroteTo(spr, layer, frame, { success = true, changed = false, position = { x = newX, y = newY }, bounds = oldBounds })
  end
  executeMcpMutation(function()
    cel.position = Point(newX, newY)
    app.refresh()
  end)
  local newBounds = celBounds(cel)
  local oldRect = Rectangle(oldBounds.x, oldBounds.y, oldBounds.width, oldBounds.height)
  local newRect = Rectangle(newBounds.x, newBounds.y, newBounds.width, newBounds.height)
  return finishMutation(params, wroteTo(spr, layer, frame, {
    changed = true,
    position = { x = newX, y = newY }
  }), "cel", rectToTable(oldRect:union(newRect)), frame.frameNumber, false)
end

handlers.set_cel_opacity = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local layer = resolveTargetLayer(spr, params, true)
  local frame = resolveTargetFrame(spr, params.frameNumber)
  local cel = layer:cel(frame)
  if not cel then error("Cel not found at target layer and frame.") end
  if type(params.opacity) ~= "number" or math.floor(params.opacity) ~= params.opacity or params.opacity < 0 or params.opacity > 255 then
    error("opacity must be an integer from 0 through 255.")
  end
  if cel.opacity == params.opacity then
    return wroteTo(spr, layer, frame, { success = true, changed = false, opacity = cel.opacity, bounds = celBounds(cel) })
  end
  executeMcpMutation(function()
    cel.opacity = params.opacity
    app.refresh()
  end)
  return finishMutation(params, wroteTo(spr, layer, frame, { changed = true, opacity = cel.opacity }), "cel", celBounds(cel), frame.frameNumber, false)
end

handlers.link_cel = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local sourceLayer = resolveAnyLayer(spr, params, "sourceLayerName", "sourceLayerIndex")
  local targetLayer = resolveAnyLayer(spr, params, "targetLayerName", "targetLayerIndex")
  if not sourceLayer or sourceLayer.isGroup or not targetLayer or targetLayer.isGroup then error("Source and target must be image layers.") end
  requireUnlocked(spr, targetLayer)
  local sourceFrame = resolveTargetFrame(spr, params.sourceFrame)
  local targetFrame = resolveTargetFrame(spr, params.targetFrame)
  if sourceLayer == targetLayer and sourceFrame == targetFrame then
    error("Source and target cel must be different.")
  end
  if sourceLayer ~= targetLayer then
    error("Linked cels must belong to the same image layer.")
  end
  local sourceCel = sourceLayer:cel(sourceFrame)
  if not sourceCel then error("Source cel not found.") end
  local existing = targetLayer:cel(targetFrame)
  if existing and params.replaceExisting ~= true then error("Target cel already exists; set replaceExisting: true to replace it.") end
  local oldLayer, oldFrame = app.layer, app.frame
  local linked = executeMcpMutation(function()
    -- The command links everything to the first of the frames, which may not be the source.
    local from, to = sourceFrame.frameNumber, targetFrame.frameNumber
    local frames = { from, to }
    for _, link in ipairs(linkedCelsForCel(spr, sourceCel)) do table.insert(frames, link.frameNumber) end
    documents.copyCels(spr, from, to, sourceLayer)
    app.layer = sourceLayer
    app.frame = spr.frames[from]
    documents.withTimeline(function()
      app.range:clear()
      app.range.layers = { sourceLayer }
      app.range.frames = frames
      app.command.LinkCels()
    end)
    local created = targetLayer:cel(to)
    if not created or created.image.id ~= sourceLayer:cel(from).image.id then
      error("Aseprite did not create a linked cel.")
    end
    app.layer = oldLayer
    app.frame = oldFrame
    app.refresh()
    return created
  end)
  return finishMutation(params, {
    sourceLayer = sourceLayer.name,
    sourceFrame = sourceFrame.frameNumber,
    targetLayer = targetLayer.name,
    targetFrame = targetFrame.frameNumber,
    linked = true
  }, "cel", celBounds(linked), targetFrame.frameNumber, false)
end

handlers.unlink_cel = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local layer = resolveTargetLayer(spr, params, true)
  local frame = resolveTargetFrame(spr, params.frameNumber)
  local cel = layer:cel(frame)
  if not cel then error("Cel not found at target layer and frame.") end
  if #linkedCelsForCel(spr, cel) == 0 then
    return wroteTo(spr, layer, frame, { success = true, changed = false, linked = false, bounds = celBounds(cel) })
  end
  local number, oldLayer, oldFrame = frame.frameNumber, app.layer, app.frame.frameNumber
  executeMcpMutation(function()
    documents.copyCels(spr, number, number, layer)
    app.layer = oldLayer
    app.frame = spr.frames[oldFrame]
    app.refresh()
  end)
  frame = spr.frames[number]
  cel = layer:cel(frame)
  if #linkedCelsForCel(spr, cel) > 0 then error("Aseprite did not unlink the cel.") end
  return finishMutation(params, wroteTo(spr, layer, frame, { changed = true, linked = false }), "cel", celBounds(cel), frame.frameNumber, false)
end

handlers.copy_cel = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local sourceLayer = resolveAnyLayer(spr, params, "sourceLayerName", "sourceLayerIndex")
  local targetLayer = resolveAnyLayer(spr, params, "targetLayerName", "targetLayerIndex")
  if not sourceLayer or sourceLayer.isGroup or not targetLayer or targetLayer.isGroup then
    error("Source and target must be image layers.")
  end
  requireUnlocked(spr, targetLayer)
  if sourceLayer.isTilemap ~= targetLayer.isTilemap or (sourceLayer.isTilemap and sourceLayer.tileset ~= targetLayer.tileset) then
    fail("TILEMAP_LAYER", "A cel can only be copied between two image layers or two tilemaps of the same tileset.")
  end
  local sourceFrame = resolveTargetFrame(spr, params.sourceFrame)
  local targetFrame = resolveTargetFrame(spr, params.targetFrame)
  if sourceLayer == targetLayer and sourceFrame == targetFrame then
    error("Source and target cel must be different.")
  end
  local sourceCel = sourceLayer:cel(sourceFrame)
  if not sourceCel then error("Source cel not found.") end
  local existing = targetLayer:cel(targetFrame)
  if existing and params.replaceExisting ~= true then
    error("Target cel already exists; set replaceExisting: true to replace it.")
  end

  local created = executeMcpMutation(function()
    if targetLayer.isBackground then
      -- It has no transparency, and covers the canvas.
      local number = targetFrame.frameNumber
      documents.removeCel(spr, targetLayer, number)
      local image = targetLayer:cel(number).image:clone()
      image:drawImage(sourceCel.image, sourceCel.position, sourceCel.opacity)
      documents.paintBackground(spr, targetLayer, number, image, sourceCel)
      app.refresh()
      return targetLayer:cel(number)
    end
    if existing then spr:deleteCel(existing) end
    local c = spr:newCel(targetLayer, targetFrame, sourceCel.image:clone(), sourceCel.position)
    c.opacity = sourceCel.opacity
    c.zIndex = sourceCel.zIndex
    documents.copyNotes(sourceCel, c)
    app.refresh()
    return c
  end)

  return finishMutation(params, {
    sourceLayer = sourceLayer.name,
    sourceFrame = sourceFrame.frameNumber,
    targetLayer = targetLayer.name,
    targetFrame = targetFrame.frameNumber,
    copied = true
  }, "cel", celBounds(created), targetFrame.frameNumber, false)
end

handlers.move_cel = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local sourceLayer = resolveAnyLayer(spr, params, "sourceLayerName", "sourceLayerIndex")
  local targetLayer = resolveAnyLayer(spr, params, "targetLayerName", "targetLayerIndex")
  if not sourceLayer or sourceLayer.isGroup or not targetLayer or targetLayer.isGroup then
    error("Source and target must be image layers.")
  end
  if sourceLayer ~= targetLayer then
    error("Cross-layer move is not supported.")
  end
  requireUnlocked(spr, targetLayer)
  requireUnlocked(spr, sourceLayer)
  local sourceFrame = resolveTargetFrame(spr, params.sourceFrame)
  local targetFrame = resolveTargetFrame(spr, params.targetFrame)
  if sourceFrame == targetFrame then
    error("Source and target cel must be different.")
  end
  local sourceCel = sourceLayer:cel(sourceFrame)
  if not sourceCel then error("Source cel not found.") end
  local existing = targetLayer:cel(targetFrame)
  if existing and params.replaceExisting ~= true then
    error("Target cel already exists; set replaceExisting: true to replace it.")
  end

  local moved = executeMcpMutation(function()
    if targetLayer.isBackground then
      documents.paintBackground(spr, targetLayer, targetFrame.frameNumber, sourceCel.image:clone(), sourceCel)
      documents.removeCel(spr, sourceLayer, sourceFrame.frameNumber)
      app.refresh()
      return targetLayer:cel(targetFrame)
    end
    if existing then spr:deleteCel(existing) end
    sourceCel.frame = targetFrame
    app.refresh()
    return sourceCel
  end)

  return finishMutation(params, {
    sourceLayer = sourceLayer.name,
    sourceFrame = sourceFrame.frameNumber,
    targetLayer = targetLayer.name,
    targetFrame = targetFrame.frameNumber,
    moved = true
  }, "cel", celBounds(moved), targetFrame.frameNumber, false)
end

-- Recursive layer/group and composition tools
handlers.list_layer_tree = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local layerIndex = 0
  local function visit(container)
    local nodes = listOf()
    for _, layer in ipairs(container.layers or {}) do
      layerIndex = layerIndex + 1
      local node = {
        layerId = layerId(layer),
        layerIndex = layerIndex,
        name = layer.name,
        stackIndex = layer.stackIndex,
        isVisible = layer.isVisible,
        isEditable = layer.isEditable,
        isLocked = layer.isEditable == false,
        opacity = layer.opacity or 255,
        blendMode = blendModeName(layer.blendMode),
        isGroup = layer.isGroup,
        isImage = layer.isImage,
        isTilemap = layer.isTilemap,
        isBackground = layer.isBackground
      }
      if layer.isGroup then node.children = visit(layer) end
      table.insert(nodes, node)
    end
    return nodes
  end
  return { success = true, layers = visit(spr) }
end

handlers.move_layer_to_group = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local layer = resolveAnyLayer(spr, { layerName = params.name }, "layerName", "layerIndex")
  local parent = spr
  if params.parentGroup then
    parent = findGroup(spr, params.parentGroup)
    local cursor = parent
    while cursor and cursor ~= spr do
      if cursor == layer then error("Cannot move a group into itself or one of its descendants.") end
      cursor = cursor.parent
    end
  end
  local previousParent = layer.parent
  if previousParent == parent and (params.targetIndex == nil or layer.stackIndex == params.targetIndex) then
    return { success = true, changed = false, name = layer.name, parentGroup = parent ~= spr and parent.name or JSON_NULL, bounds = rectToTable(spr.bounds) }
  end
  executeMcpMutation(function()
    layer.parent = parent
    if params.targetIndex ~= nil then
      local maxIndex = #(parent.layers or spr.layers)
      layer.stackIndex = math.max(1, math.min(maxIndex, params.targetIndex))
    end
    app.refresh()
  end)
  return finishMutation(params, { changed = true, name = layer.name, parentGroup = parent ~= spr and parent.name or JSON_NULL, stackIndex = layer.stackIndex }, "layers", rectToTable(spr.bounds), nil, true)
end

handlers.ungroup_layer = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local group = resolveAnyLayer(spr, { layerName = params.name }, "layerName", "layerIndex")
  if not group.isGroup then error("Layer is not a group: " .. group.name) end
  if #group.layers == 0 then requireImageLayerWithout(spr, group) end
  local parent = group.parent or spr
  local groupIndex, groupName = group.stackIndex, group.name
  local children = listOf()
  for _, child in ipairs(group.layers or {}) do table.insert(children, child) end
  executeMcpMutation(function()
    for i, child in ipairs(children) do
      child.parent = parent
      child.stackIndex = math.min(#parent.layers, groupIndex + i - 1)
    end
    spr:deleteLayer(group)
    app.refresh()
  end)
  local names = listOf()
  for _, child in ipairs(children) do table.insert(names, child.name) end
  return finishMutation(params, { group = groupName, children = names }, "layers", rectToTable(spr.bounds), nil, true)
end

handlers.set_layer_blend_mode = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local layer = resolveTargetLayer(spr, params, true)
  local mode = BLEND_MODES[params.blendMode]
  if not mode then error("Unsupported blend mode: " .. tostring(params.blendMode)) end
  if layer.blendMode == mode then
    return { success = true, changed = false, name = layer.name, blendMode = params.blendMode, bounds = rectToTable(spr.bounds) }
  end
  executeMcpMutation(function()
    layer.blendMode = mode
    app.refresh()
  end)
  return finishMutation(params, { changed = true, name = layer.name, blendMode = params.blendMode }, "layers", rectToTable(spr.bounds), nil, false)
end

handlers.merge_down_layer = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  if params.confirm ~= true then error("merge_down_layer requires confirm: true") end
  local layer = resolveTargetLayer(spr, params, true)
  if layer.stackIndex <= 1 then error("Cannot merge the bottom layer down.") end
  local below = (layer.parent or spr).layers[layer.stackIndex - 1]
  if below.isGroup then error("Cannot merge an image layer into a group layer.") end
  requireUnlocked(spr, below)
  requirePixelLayer(below)
  requirePixelLayer(layer)
  local oldActive = app.layer
  local mergedName = layer.name
  executeMcpMutation(function()
    app.layer = layer
    app.command.MergeDownLayer()
    app.refresh()
  end)
  local resultLayer = app.layer
  if oldActive and oldActive ~= layer and oldActive.sprite then pcall(function() app.layer = oldActive end) end
  return finishMutation(params, { mergedLayer = mergedName, resultLayer = resultLayer and resultLayer.name or "" }, "layers", rectToTable(spr.bounds), nil, true)
end

handlers.flatten_layers = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  if params.confirm ~= true then error("flatten_layers requires confirm: true") end
  if #spr.layers <= 1 then
    return { success = true, changed = false, layerCount = #spr.layers, bounds = rectToTable(spr.bounds) }
  end
  requireNothingLocked(spr)
  executeMcpMutation(function()
    spr:flatten()
    app.refresh()
  end)
  return finishMutation(params, { changed = true, layerCount = #spr.layers, layer = spr.layers[1] and spr.layers[1].name or "" }, "layers", rectToTable(spr.bounds), nil, true)
end

-- Slice tools
local function findSliceByName(spr, name)
  local found = nil
  for _, slice in ipairs(spr.slices or {}) do
    if slice.name == name then
      if found then error("Ambiguous slice name: " .. tostring(name)) end
      found = slice
    end
  end
  if not found then error("Slice not found: " .. tostring(name)) end
  return found
end

local function validateSliceGeometry(bounds, center, pivot)
  if not bounds or bounds.width < 1 or bounds.height < 1 then error("Slice bounds must be non-empty.") end
  if center and center ~= JSON_NULL then
    if center.width < 1 or center.height < 1 or center.x < 0 or center.y < 0 or
       center.x + center.width > bounds.width or center.y + center.height > bounds.height then
      error("Slice center must be a non-empty rectangle inside the slice in local coordinates.")
    end
  end
  if pivot and pivot ~= JSON_NULL then
    if pivot.x < 0 or pivot.y < 0 or pivot.x >= bounds.width or pivot.y >= bounds.height then
      error("Slice pivot must be inside the slice in local coordinates.")
    end
  end
end

local function sliceToTable(slice)
  return {
    name = slice.name,
    bounds = rectToTable(slice.bounds),
    center = slice.center and rectToTable(slice.center) or JSON_NULL,
    pivot = slice.pivot and { x = slice.pivot.x, y = slice.pivot.y } or JSON_NULL,
    color = slice.color and rgbaToHex({ r = slice.color.red, g = slice.color.green, b = slice.color.blue, a = slice.color.alpha }) or JSON_NULL,
    data = slice.data or ""
  }
end

handlers.list_slices = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local slices = listOf()
  for _, slice in ipairs(spr.slices or {}) do table.insert(slices, sliceToTable(slice)) end
  if params.withKeys and #slices > 0 then
    -- Scripts only see the first position of a slice. The data of a sheet has all of them. In one row, because
    -- the editor takes minutes to pack a thousand frames, and nothing of the sheet itself is used.
    local path = app.fs.joinPath(app.fs.tempPath, string.format("ase_mcp_slices_%d_%d.json", os.time(), math.random(100000, 999999)))
    -- It only reads, so it is no step of the history.
    local before = state.isExecutingMcp
    state.isExecutingMcp = true
    local ok, problem = pcall(function()
      app.command.ExportSpriteSheet{
        ui = false, askOverwrite = false, openGenerated = false, type = SpriteSheetType.HORIZONTAL,
        dataFilename = path, dataFormat = SpriteSheetDataFormat.JSON_ARRAY, listSlices = true, listTags = false, listLayers = false
      }
    end)
    state.isExecutingMcp = before
    local file = ok and io.open(path, "r")
    local text = file and file:read("a")
    if file then file:close() end
    os.remove(path)
    if not text then fail("SLICES_UNREADABLE", "The editor did not tell where the slices are in each frame. " .. tostring(problem or "")) end
    for _, listed in ipairs(json.decode(text).meta.slices) do
      for _, slice in ipairs(slices) do
        if slice.name == listed.name and not slice.keys then
          slice.keys = listOf()
          for _, key in ipairs(listed.keys) do
            table.insert(slice.keys, {
              frameNumber = key.frame + 1, bounds = { x = key.bounds.x, y = key.bounds.y, width = key.bounds.w, height = key.bounds.h },
              pivot = key.pivot and { x = key.pivot.x, y = key.pivot.y } or JSON_NULL,
              center = key.center and { x = key.center.x, y = key.center.y, width = key.center.w, height = key.center.h } or JSON_NULL
            })
          end
          break
        end
      end
    end
  end
  return { success = true, slices = slices }
end

handlers.get_slice = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  return { success = true, slice = sliceToTable(findSliceByName(spr, params.name)) }
end

handlers.create_slice = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  for _, slice in ipairs(spr.slices or {}) do if slice.name == params.name then error("Slice already exists: " .. params.name) end end
  validateSliceGeometry(params.bounds, params.center, params.pivot)
  local slice = executeMcpMutation(function()
    local created = nil
    created = spr:newSlice(Rectangle(params.bounds.x, params.bounds.y, params.bounds.width, params.bounds.height))
    created.name = params.name
    if params.center then created.center = Rectangle(params.center.x, params.center.y, params.center.width, params.center.height) end
    if params.pivot then created.pivot = Point(params.pivot.x, params.pivot.y) end
    if params.color then local c = parseHexRgba(params.color); created.color = Color{ r = c.r, g = c.g, b = c.b, a = c.a } end
    if params.data then created.data = params.data end
    app.refresh()
    return created
  end)
  return finishMutation(params, { slice = sliceToTable(slice) }, "slices", rectToTable(slice.bounds), nil, false)
end

handlers.update_slice = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local slice = findSliceByName(spr, params.name)
  if params.newName and params.newName ~= params.name then
    for _, other in ipairs(spr.slices or {}) do if other.name == params.newName then error("Slice already exists: " .. params.newName) end end
  end
  local nextBounds = params.bounds or rectToTable(slice.bounds)
  local nextCenter = params.center == nil and (slice.center and rectToTable(slice.center) or nil) or params.center
  local nextPivot = params.pivot == nil and (slice.pivot and { x = slice.pivot.x, y = slice.pivot.y } or nil) or params.pivot
  validateSliceGeometry(nextBounds, nextCenter, nextPivot)
  local oldBounds = slice.bounds
  local now = sliceToTable(slice)
  local wanted = {
    name = params.newName or now.name, bounds = nextBounds, center = nextCenter or JSON_NULL, pivot = nextPivot or JSON_NULL,
    color = params.color and rgbaToHex(parseHexRgba(params.color)) or now.color, data = params.data or now.data
  }
  local same = true
  for field, value in pairs(wanted) do
    if type(value) == "table" and type(now[field]) == "table" and value ~= JSON_NULL and now[field] ~= JSON_NULL then
      for key, number in pairs(now[field]) do same = same and value[key] == number end
    else
      same = same and value == now[field]
    end
  end
  if same then return nothingChanged(params, { slice = now }, now.bounds) end
  executeMcpMutation(function()
    if params.bounds then slice.bounds = Rectangle(params.bounds.x, params.bounds.y, params.bounds.width, params.bounds.height) end
    if params.center ~= nil then
      -- `a and nil or b` is always b.
      if params.center == JSON_NULL then slice.center = nil
      else slice.center = Rectangle(params.center.x, params.center.y, params.center.width, params.center.height) end
    end
    -- What the editor keeps for no pivot. It takes nil as (0, 0).
    if params.pivot == JSON_NULL then slice.pivot = Point(-2147483648, -2147483648)
    elseif params.pivot ~= nil then slice.pivot = Point(params.pivot.x, params.pivot.y) end
    if params.newName then slice.name = params.newName end
    if params.color then local c = parseHexRgba(params.color); slice.color = Color{ r = c.r, g = c.g, b = c.b, a = c.a } end
    if params.data ~= nil then slice.data = params.data end
    app.refresh()
  end)
  return finishMutation(params, { slice = sliceToTable(slice) }, "slices", rectToTable(oldBounds:union(slice.bounds)), nil, false)
end

handlers.delete_slice = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  if params.confirm ~= true then error("delete_slice requires confirm: true") end
  local slice = findSliceByName(spr, params.name)
  local bounds = rectToTable(slice.bounds)
  executeMcpMutation(function()
    spr:deleteSlice(slice)
    app.refresh()
  end)
  return finishMutation(params, { deleted = params.name }, "slices", bounds, nil, false)
end

-- Persistent selection tools
local function selectionResult(spr)
  local selection = spr.selection
  return {
    isEmpty = selection.isEmpty,
    bounds = selection.isEmpty and JSON_NULL or rectToTable(selection.bounds),
    origin = { x = selection.origin.x, y = selection.origin.y }
  }
end

handlers.get_selection = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local result = selectionResult(spr)
  result.success = true
  return result
end

handlers.set_selection = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local rect = Rectangle(params.x, params.y, params.width, params.height):intersect(spr.bounds)
  if rect.isEmpty then error("Selection rectangle does not intersect the sprite canvas.") end
  local operation = params.operation or "replace"
  local selected = Selection()
  selected:add(spr.selection)
  if operation == "replace" then selected:select(rect)
  elseif operation == "add" then selected:add(rect)
  elseif operation == "subtract" then selected:subtract(rect)
  elseif operation == "intersect" then selected:intersect(rect)
  else error("Unsupported selection operation: " .. tostring(operation)) end
  if selected == spr.selection then return nothingChanged(params, selectionResult(spr), rectToTable(rect)) end
  executeMcpMutation(function()
    spr.selection = selected
    app.refresh()
  end)
  local result = selectionResult(spr)
  return finishMutation(params, result, "selection", rectToTable(rect), nil, false)
end

handlers.clear_selection = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  if spr.selection.isEmpty then
    local result = selectionResult(spr); result.success = true; result.changed = false; return result
  end
  local oldBounds = rectToTable(spr.selection.bounds)
  executeMcpMutation(function()
    spr.selection:deselect()
    app.refresh()
  end)
  local result = selectionResult(spr); result.changed = true
  return finishMutation(params, result, "selection", oldBounds, nil, false)
end

handlers.invert_selection = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  executeMcpMutation(function()
    local inverted = Selection(spr.bounds)
    inverted:subtract(spr.selection)
    spr.selection = inverted
    app.refresh()
  end)
  local result = selectionResult(spr); result.changed = true
  return finishMutation(params, result, "selection", rectToTable(spr.bounds), nil, false)
end

-- Tileset and tilemap tools (Aseprite 1.3+)
local function requireTilemapApi()
  if not ColorMode.TILEMAP or not app.pixelColor.tile or not app.pixelColor.tileI or not app.pixelColor.tileF then
    error("Tilemap tools require Aseprite 1.3 or newer.")
  end
end

local function resolveTileset(spr, zeroBasedIndex)
  requireTilemapApi()
  if type(zeroBasedIndex) ~= "number" or math.floor(zeroBasedIndex) ~= zeroBasedIndex or zeroBasedIndex < 0 then
    error("Invalid tilesetIndex: " .. tostring(zeroBasedIndex))
  end
  local tileset = spr.tilesets[zeroBasedIndex + 1]
  if not tileset then error("Tileset not found at index " .. tostring(zeroBasedIndex)) end
  return tileset
end

local function tilesetToTable(tileset, index)
  local grid = tileset.grid
  return {
    index = index,
    name = tileset.name,
    baseIndex = tileset.baseIndex,
    tileCount = #tileset,
    grid = {
      x = grid.origin.x,
      y = grid.origin.y,
      tileWidth = grid.tileSize.width,
      tileHeight = grid.tileSize.height
    },
    data = tileset.data or ""
  }
end

handlers.list_tilesets = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  requireTilemapApi()
  local result = listOf()
  for index, tileset in ipairs(spr.tilesets or {}) do table.insert(result, tilesetToTable(tileset, index - 1)) end
  return { success = true, tilesets = result }
end

handlers.create_tileset = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  requireTilemapApi()
  local width = params.tileWidth
  local height = params.tileHeight
  local count = params.tileCount or 1
  if type(width) ~= "number" or width < 1 or width > 1024 or math.floor(width) ~= width then error("Invalid tileWidth.") end
  if type(height) ~= "number" or height < 1 or height > 1024 or math.floor(height) ~= height then error("Invalid tileHeight.") end
  if type(count) ~= "number" or count < 1 or count > 4096 or math.floor(count) ~= count then error("Invalid tileCount.") end
  if width * height * count > MAX_TILESET_PIXELS then
    error("Tileset exceeds the 16,777,216 pixel safety limit.")
  end
  local tileset = executeMcpMutation(function()
    local created = nil
    created = spr:newTileset(Rectangle(0, 0, width, height), count)
    created.name = params.name
    created.baseIndex = params.baseIndex or 1
    app.refresh()
    return created
  end)
  return finishMutation(params, { tileset = tilesetToTable(tileset, #spr.tilesets - 1) }, "tilesets", rectToTable(spr.bounds), nil, true)
end

handlers.delete_tileset = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  if params.confirm ~= true then error("delete_tileset requires confirm: true") end
  local tileset = resolveTileset(spr, params.tilesetIndex)
  local allLayers = {}
  collectLayersRecursive(spr, allLayers)
  for _, layer in ipairs(allLayers) do
    if layer.isTilemap and layer.tileset == tileset then error("Cannot delete a tileset while a tilemap layer references it.") end
  end
  executeMcpMutation(function()
    spr:deleteTileset(tileset)
    app.refresh()
  end)
  return finishMutation(params, { deletedTilesetIndex = params.tilesetIndex }, "tilesets", rectToTable(spr.bounds), nil, true)
end

handlers.get_tile = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local tileset = resolveTileset(spr, params.tilesetIndex)
  local tile = tileset:tile(params.tileIndex)
  if not tile then error("Tile not found at index " .. tostring(params.tileIndex)) end
  return {
    success = true,
    tilesetIndex = params.tilesetIndex,
    tileIndex = tile.index,
    width = tile.image.width,
    height = tile.image.height,
    color = tile.color and string.format("#%02X%02X%02X%02X", tile.color.red, tile.color.green, tile.color.blue, tile.color.alpha) or JSON_NULL,
    data = tile.data or "",
    pngBase64 = exportImagePngBase64(tile.image, spr),
  }
end

handlers.set_tile_pixels = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local tileset = resolveTileset(spr, params.tilesetIndex)
  if params.tileIndex == 0 then error("Tile 0 is reserved as the empty tile.") end
  local tile = tileset:tile(params.tileIndex)
  if not tile then error("Tile not found at index " .. tostring(params.tileIndex)) end
  if type(params.pixels) ~= "table" or #params.pixels < 1 or #params.pixels > MAX_PIXELS_BATCH then error("Invalid tile pixel batch.") end
  local image = tile.image:clone()
  local minX, minY = image.width, image.height
  local maxX, maxY = -1, -1
  local changed = 0
  for _, pixel in ipairs(params.pixels) do
    if pixel.x < 0 or pixel.y < 0 or pixel.x >= image.width or pixel.y >= image.height then error("Tile pixel outside tile bounds.") end
    local native = encodeColorToPixel(spr, pixel.color)
    if image:getPixel(pixel.x, pixel.y) ~= native then
      image:putPixel(pixel.x, pixel.y, native)
      changed = changed + 1
      minX = math.min(minX, pixel.x); minY = math.min(minY, pixel.y)
      maxX = math.max(maxX, pixel.x); maxY = math.max(maxY, pixel.y)
    end
  end
  cycle.check(changed)
  if changed == 0 then return { success = true, changed = false, pixelsChanged = 0, bounds = { x = 0, y = 0, width = 0, height = 0 } } end
  executeMcpMutation(function()
    tile.image = image
    app.refresh()
  end)
  local result = finishMutation({}, {
    changed = true, pixelsChanged = changed, tilesetIndex = params.tilesetIndex, tileIndex = params.tileIndex
  }, "tilesets", { x = minX, y = minY, width = maxX - minX + 1, height = maxY - minY + 1 }, nil, true)
  if params.returnPreview then result.pngBase64 = exportImagePngBase64(image, spr) end
  return result
end

handlers.create_tilemap_layer = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local tileset = resolveTileset(spr, params.tilesetIndex)
  local frame = resolveTargetFrame(spr, params.frameNumber)
  local parentGroup = nil
  if params.parentGroup then parentGroup = findGroup(spr, params.parentGroup) end
  local oldLayer = app.layer
  local oldFrame = app.frame
  local layer = executeMcpMutation(function()
    local created = nil
    local ok, mutationError = pcall(function()
      app.frame = frame
      app.command.NewLayer{
        name = params.name,
        tilemap = true,
        gridBounds = Rectangle(0, 0, tileset.grid.tileSize.width, tileset.grid.tileSize.height),
        ask = false,
        top = true
      }
      created = app.layer
      local generatedTileset = created.tileset
      created.tileset = tileset
      if generatedTileset and generatedTileset ~= tileset then pcall(function() spr:deleteTileset(generatedTileset) end) end
      if parentGroup then created.parent = parentGroup end
      if not created:cel(frame) then
        local gridWidth = math.ceil(spr.width / tileset.grid.tileSize.width)
        local gridHeight = math.ceil(spr.height / tileset.grid.tileSize.height)
        spr:newCel(created, frame, Image(gridWidth, gridHeight, ColorMode.TILEMAP), Point(0, 0))
      end
    end)
    if oldLayer then pcall(function() app.layer = oldLayer end) end
    if oldFrame then pcall(function() app.frame = oldFrame end) end
    if not ok then error(mutationError, 0) end
    app.refresh()
    return created
  end)
  return finishMutation(params, describeNewLayer(spr, layer, { name = layer.name, tilesetIndex = params.tilesetIndex, frameNumber = frame.frameNumber }), "tilemaps", rectToTable(spr.bounds), frame.frameNumber, true)
end

handlers.get_tilemap = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  requireTilemapApi()
  local layer = resolveAnyLayer(spr, params)
  if not layer.isTilemap then error("Target layer is not a tilemap.") end
  local frame = resolveTargetFrame(spr, params.frameNumber)
  local cel = layer:cel(frame)
  if not cel then return { success = true, hasCel = false, layer = layer.name, frameNumber = frame.frameNumber } end
  local rows = listOf()
  for y = 0, cel.image.height - 1 do
    local row = {}
    for x = 0, cel.image.width - 1 do
      local value = cel.image:getPixel(x, y)
      local flags = app.pixelColor.tileF(value)
      table.insert(row, {
        tileIndex = app.pixelColor.tileI(value),
        xFlip = (flags & 0x80000000) ~= 0,
        yFlip = (flags & 0x40000000) ~= 0,
        diagonalFlip = (flags & 0x20000000) ~= 0
      })
    end
    table.insert(rows, row)
  end
  return {
    success = true, hasCel = true, layer = layer.name, frameNumber = frame.frameNumber,
    width = cel.image.width, height = cel.image.height,
    tileWidth = layer.tileset.grid.tileSize.width, tileHeight = layer.tileset.grid.tileSize.height,
    origin = { x = cel.position.x, y = cel.position.y }, tiles = rows
  }
end

handlers.set_tiles = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  requireTilemapApi()
  local layer = resolveAnyLayer(spr, params)
  requireUnlocked(spr, layer)
  if not layer.isTilemap then error("Target layer is not a tilemap.") end
  local frame = resolveTargetFrame(spr, params.frameNumber)
  if type(params.tiles) ~= "table" or #params.tiles < 1 or #params.tiles > MAX_PIXELS_BATCH then error("Invalid tile batch.") end
  local cel = layer:cel(frame)
  local gridWidth = math.ceil(spr.width / layer.tileset.grid.tileSize.width)
  local gridHeight = math.ceil(spr.height / layer.tileset.grid.tileSize.height)
  local image = cel and cel.image:clone() or Image(gridWidth, gridHeight, ColorMode.TILEMAP)
  if not cel then image:clear(app.pixelColor.tile(0, 0)) end
  local celPosition = cel and cel.position or Point(0, 0)
  local minX, minY = image.width, image.height
  local maxX, maxY = -1, -1
  local changed = 0
  for _, item in ipairs(params.tiles) do
    if item.x < 0 or item.y < 0 or item.x >= image.width or item.y >= image.height then error("Tile cell outside tilemap bounds.") end
    if item.tileIndex < 0 or item.tileIndex >= #layer.tileset then error("tileIndex outside tileset bounds.") end
    local flags = (item.xFlip and 0x80000000 or 0) | (item.yFlip and 0x40000000 or 0) | (item.diagonalFlip and 0x20000000 or 0)
    local value = app.pixelColor.tile(item.tileIndex, flags)
    if image:getPixel(item.x, item.y) ~= value then
      image:putPixel(item.x, item.y, value)
      changed = changed + 1
      minX = math.min(minX, item.x); minY = math.min(minY, item.y)
      maxX = math.max(maxX, item.x); maxY = math.max(maxY, item.y)
    end
  end
  local tileSize = layer.tileset.grid.tileSize
  cycle.check(changed * tileSize.width * tileSize.height, true)
  -- A tile is placed by one decision, however small it is.
  if changed > 0 then cycle.check(changed, false, (maxX - minX + 1) * (maxY - minY + 1), "tiles") end
  if changed == 0 then return wroteTo(spr, layer, frame, { success = true, changed = false, tilesChanged = 0, bounds = { x = 0, y = 0, width = 0, height = 0 } }) end
  executeMcpMutation(function()
    if cel then
      cel.image = image
    else
      cel = spr:newCel(layer, frame, image, celPosition)
    end
    app.refresh()
  end)
  local tileWidth = layer.tileset.grid.tileSize.width
  local tileHeight = layer.tileset.grid.tileSize.height
  local bounds = {
    x = celPosition.x + minX * tileWidth, y = celPosition.y + minY * tileHeight,
    width = (maxX - minX + 1) * tileWidth, height = (maxY - minY + 1) * tileHeight
  }
  return finishMutation(params, wroteTo(spr, layer, frame, { changed = true, tilesChanged = changed }), "tilemaps", bounds, frame.frameNumber, false)
end

-- Frame tools
handlers.inspect_animation = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  if #spr.frames > 1024 then error("Animation inspection is limited to 1,024 frames.") end

  local frameCelCounts = {}
  for frameNumber = 1, #spr.frames do frameCelCounts[frameNumber] = 0 end
  local totalLayers = 0
  local totalCels = 0
  local function visit(container, parentPath)
    local nodes = listOf()
    for _, layer in ipairs(container.layers or {}) do
      totalLayers = totalLayers + 1
      if totalLayers > 512 then error("Animation inspection is limited to 512 layers.") end
      local layerPath = parentPath == "" and layer.name or (parentPath .. "/" .. layer.name)
      local node = {
        layerId = layerId(layer),
        name = layer.name,
        path = layerPath,
        isVisible = layer.isVisible,
        opacity = layer.opacity or 255,
        blendMode = blendModeName(layer.blendMode),
        isGroup = layer.isGroup,
        isImage = layer.isImage,
        isTilemap = layer.isTilemap,
        celCount = 0,
        celFrames = listOf()
      }
      if layer.isGroup then
        node.children = visit(layer, layerPath)
      else
        node.cels = listOf()
        for _, cel in ipairs(layer.cels or {}) do
          totalCels = totalCels + 1
          if totalCels > 100000 then error("Animation inspection is limited to 100,000 cels.") end
          node.celCount = node.celCount + 1
          table.insert(node.celFrames, cel.frame.frameNumber)
          frameCelCounts[cel.frame.frameNumber] = (frameCelCounts[cel.frame.frameNumber] or 0) + 1
          local b = celBounds(cel)
          table.insert(node.cels, {
            frameNumber = cel.frame.frameNumber,
            x = cel.position.x,
            y = cel.position.y,
            bounds = b,
            position = { x = cel.position.x, y = cel.position.y }
          })
        end
      end
      table.insert(nodes, node)
    end
    return nodes
  end
  local layers = visit(spr, "")

  local frames = listOf()
  local totalDurationMs = 0
  for _, frame in ipairs(spr.frames) do
    local durationMs = frameDurationMs(frame)
    totalDurationMs = totalDurationMs + durationMs
    table.insert(frames, {
      frameNumber = frame.frameNumber,
      durationMs = durationMs,
      celCount = frameCelCounts[frame.frameNumber] or 0
    })
  end
  return {
    success = true,
    width = spr.width,
    height = spr.height,
    colorMode = getColorModeString(spr.colorMode),
    frames = frames,
    tags = documents.listTags(spr),
    layers = layers,
    totalLayers = totalLayers,
    totalCels = totalCels,
    totalDurationMs = totalDurationMs,
  }
end

handlers.list_frames = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local frames = listOf()
  for i, f in ipairs(spr.frames) do
    table.insert(frames, {
      frameNumber = f.frameNumber,
      durationMs = frameDurationMs(f)
    })
  end
  return { frames = frames }
end

handlers.select_frame = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local f = spr.frames[params.frameNumber]
  if not f then error("Frame not found.") end
  app.frame = f
  return { success = true, activeFrame = f.frameNumber }
end

-- Some commands of the editor only work on what is selected in an open timeline.
function documents.withTimeline(run)
  local shown = app.preferences.general.visible_timeline
  if not shown then app.command.Timeline{ open = true } end
  local ok, result = pcall(run)
  app.range:clear()
  if not shown then app.command.Timeline{ close = true } end
  if not ok then error(result, 0) end
end

-- What a cel has besides its art.
function documents.copyNotes(from, to)
  to.color = from.color
  to.data = from.data
  local own = {}
  for key, value in pairs(from.properties) do own[key] = value end
  to.properties = own
end

-- A frame that exists only for a moment must not be linked to the others: with a cel that is linked to one
-- that was deleted, the editor crashes when that is undone. Continuous layers would link it.
function documents.withExtraFrame(spr, run)
  local layers, continuous = {}, {}
  collectLayersRecursive(spr, layers)
  for _, layer in ipairs(layers) do
    if not layer.isGroup and layer.isContinuous then
      table.insert(continuous, layer)
      layer.isContinuous = false
    end
  end
  run()
  for _, layer in ipairs(continuous) do layer.isContinuous = true end
end

-- The Background has a cel in every frame, always, and there the editor never removes or moves one: it
-- paints over the image, which linked frames share. These frames get an image of their own first.
function documents.separateBackground(spr, layer, frames)
  if not layer.isBackground then return end
  local linked = {}
  for _, number in ipairs(frames) do
    if #linkedCelsForCel(spr, layer:cel(number)) > 0 then table.insert(linked, number) end
  end
  if #linked == 0 then return end
  local shown = app.frame.frameNumber
  documents.withExtraFrame(spr, function()
    local spare = #spr.frames + 1
    spr:newEmptyFrame(spare)
    for _, number in ipairs(linked) do
      -- What arrives from another frame is painted over a copy that keeps all that the cel had.
      layer:cel(spare).image = layer:cel(number).image:clone()
      layer:cel(spare).frame = spr.frames[number]
    end
    spr:deleteFrame(spare)
  end)
  app.frame = spr.frames[shown]
end

-- Puts art and notes in one frame of the Background, and in no other.
function documents.paintBackground(spr, layer, number, image, notes)
  documents.separateBackground(spr, layer, { number })
  local cel = layer:cel(number)
  cel.image = image
  documents.copyNotes(notes, cel)
end

-- Removes a cel. On the Background, only the art and the notes of that frame go away.
function documents.removeCel(spr, layer, number)
  documents.separateBackground(spr, layer, { number })
  spr:deleteCel(layer:cel(number))
  if layer.isBackground then documents.copyNotes({ color = Color(0, 0, 0, 0), data = "", properties = {} }, layer:cel(number)) end
end

-- Copies the cels of a frame to another, of all the layers or only of one, over what is there. With
-- the same frame twice, a cel stops being linked. Only the editor can copy all that a cel has, the
-- properties that other extensions gave to it included. LinkCels and UnlinkCel would do it too, but
-- Aseprite closes by itself when a chain of such copies is undone and done again.
function documents.copyCels(spr, source, target, only)
  local layers, copied, locked, background = {}, {}, {}, {}
  collectLayersRecursive(spr, layers)
  for _, layer in ipairs(layers) do
    if not layer.isGroup and layer:cel(source) and (not only or layer == only) then table.insert(layer.isBackground and background or copied, layer) end
  end
  for _, layer in ipairs(background) do
    if source == target then documents.separateBackground(spr, layer, { source })
    else documents.paintBackground(spr, layer, target, layer:cel(source).image:clone(), layer:cel(source)) end
  end
  if #copied == 0 then return background end
  -- A locked layer would refuse the copy.
  for _, layer in ipairs(copied) do
    if not layer.isEditable then
      table.insert(locked, layer)
      layer.isEditable = true
    end
  end
  documents.withExtraFrame(spr, function()
    -- The copy of the frame comes right after it, and what newFrame answers is the original.
    spr:newFrame(source)
    local copy = source + 1
    local place = target >= copy and target + 1 or target
    for _, layer in ipairs(copied) do
      local existing, cel = layer:cel(place), layer:cel(copy)
      if not cel or cel.image.id == layer:cel(source).image.id then error("Aseprite did not copy the cel of layer '" .. layer.name .. "'.") end
      if existing then spr:deleteCel(existing) end
      cel.frame = spr.frames[place]
    end
    spr:deleteFrame(copy)
  end)
  for _, layer in ipairs(locked) do layer.isEditable = false end
  for _, layer in ipairs(background) do table.insert(copied, layer) end
  return copied
end

function documents.mirrorCel(spr, layer, frame)
  requireUnlocked(spr, layer)
  local cel = layer:cel(frame)
  local image, width = cel.image:clone(), cel.image.width
  if layer.isTilemap then
    for row = 0, image.height - 1 do
      for column = 0, width - 1 do
        local tile = cel.image:getPixel(width - 1 - column, row)
        image:drawPixel(column, row, app.pixelColor.tileI(tile) == 0 and tile or tile ~ 0x80000000)
      end
    end
    width = width * layer.tileset.grid.tileSize.width
  else
    image:flip(FlipType.HORIZONTAL)
  end
  local position = Point(spr.width - cel.position.x - width, cel.position.y)
  cel.image = image
  if not layer.isBackground then cel.position = position end
end

-- What is told about frames by their number, and has to follow them when others come and go: the events of a tag,
-- counted from its first frame, and the positions of an anchor in the data of its slice, counted from the first one.
function documents.tagEvents(tag)
  local events, hidden, first, last = listOf(), {}, tag.fromFrame.frameNumber, tag.toFrame.frameNumber
  local kept = tag.properties("aseprite-mcp").events
  for _, event in ipairs(type(kept) == "table" and kept or {}) do
    -- The file may come from anybody: what is not an event does not count.
    if type(event) == "table" and math.type(event.frame) == "integer" and event.frame >= 1 and type(event.name) == "string" and event.name ~= "" then
      local number, payload = first + event.frame - 1, type(event.payload) == "string" and event.payload or nil
      table.insert(number <= last and events or hidden, { frameNumber = number, name = event.name, payload = payload })
    end
  end
  return events, hidden
end

-- Answers a warning for each event whose frame is not in the tag. `hidden` are the ones that a person left after its
-- end by making it shorter: they follow their frames too, and come back when the tag reaches them again.
function documents.setTagEvents(tag, events, warnings, hidden)
  local kept, first, last = {}, tag.fromFrame.frameNumber, tag.toFrame.frameNumber
  local function keep(event, limit)
    if event.frameNumber and event.frameNumber >= first and event.frameNumber <= limit then
      table.insert(kept, { frame = event.frameNumber - first + 1, name = event.name, payload = event.payload })
    else
      table.insert(warnings, "The event '" .. event.name .. "' was taken out of the tag '" .. tag.name .. "', because its frame is not there anymore.")
    end
  end
  for _, event in ipairs(events) do keep(event, last) end
  for _, event in ipairs(hidden or {}) do keep(event, math.huge) end
  table.sort(kept, function(left, right) if left.frame ~= right.frame then return left.frame < right.frame end return left.name < right.name end)
  local now = tag.properties("aseprite-mcp").events
  if #kept > 0 or now then tag.properties("aseprite-mcp").events = #kept > 0 and kept or nil end
end

function documents.requireTagEvents(events, first, last)
  for _, event in ipairs(events) do
    if type(event) ~= "table" or type(event.name) ~= "string" or event.name == "" or (event.payload ~= nil and type(event.payload) ~= "string") or math.type(event.frameNumber) ~= "integer" then
      error("Each event needs a frameNumber and a name, and may have a payload.")
    end
    if event.frameNumber < first or event.frameNumber > last then
      error("The event '" .. event.name .. "' is on frame " .. event.frameNumber .. ", and the tag has the frames " .. first .. " to " .. last .. ".")
    end
  end
end

function documents.sameEvents(left, right)
  if #left ~= #right then return false end
  local count = {}
  local function key(event) return event.frameNumber .. "\0" .. event.name .. "\0" .. (event.payload and "=" .. event.payload or "") end
  for _, event in ipairs(left) do count[key(event)] = (count[key(event)] or 0) + 1 end
  for _, event in ipairs(right) do
    if (count[key(event)] or 0) == 0 then return false end
    count[key(event)] = count[key(event)] - 1
  end
  return true
end

function documents.frameNotes(spr)
  local notes = { tags = {}, slices = {} }
  for _, tag in ipairs(spr.tags) do
    local events, hidden = documents.tagEvents(tag)
    if #events + #hidden > 0 then table.insert(notes.tags, { tag = tag, events = events, hidden = hidden }) end
  end
  for _, slice in ipairs(spr.slices) do
    local text, marks, last = slice.data or "", {}, 0
    if text:match("%d") and text:gsub("%d+:%-?%d+,%-?%d+", ""):gsub("%d+:none", ""):match("^%s*$") then
      for number, at in text:gmatch("(%d+):(%S+)") do
        local x, y = at:match("^(%-?%d+),(%-?%d+)$")
        -- False where the point is not in the art.
        marks[tonumber(number)] = x and { x = tonumber(x), y = tonumber(y) } or false
        last = math.max(last, tonumber(number))
      end
      -- One that names a frame that does not exist is for the user to put right.
      if last <= #spr.frames and marks[0] == nil then
        for number = 1, #spr.frames do if marks[number] == nil then marks[number] = marks[number - 1] or false end end
        table.insert(notes.slices, { slice = slice, at = marks })
      end
    end
  end
  return notes
end

-- `came(number)` answers which frame that one was, or nil for a new one, and the frame that a new one was copied from.
function documents.keepFrameNotes(spr, notes, came, mirrored)
  local warnings, now = {}, {}
  if #notes.tags == 0 and #notes.slices == 0 then return nil end
  for number = 1, #spr.frames do
    local was = came(number)
    if was then now[was] = number end
  end
  for _, noted in ipairs(notes.tags) do
    for _, list in ipairs({ noted.events, noted.hidden }) do
      for _, event in ipairs(list) do event.frameNumber = now[event.frameNumber] end
    end
    documents.setTagEvents(noted.tag, noted.events, warnings, noted.hidden)
  end
  for _, noted in ipairs(notes.slices) do
    local written, before = {}, false
    for number = 1, #spr.frames do
      local was, source = came(number)
      local at = before
      if was or source then at = noted.at[was or source] end
      if at and not was and mirrored then at = { x = spr.width - 1 - at.x, y = at.y } end
      if at and (not before or at.x ~= before.x or at.y ~= before.y) then table.insert(written, number .. ":" .. at.x .. "," .. at.y)
      elseif before and not at then table.insert(written, number .. ":none") end
      before = at
    end
    -- With no data at all, an anchor that has a pivot would be on it in every frame.
    local text = #written > 0 and table.concat(written, " ") or "1:none"
    if text ~= noted.slice.data then noted.slice.data = text end
  end
  return #warnings > 0 and warnings or nil
end

handlers.create_frame = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end

  if params.durationMs ~= nil then
    error("create_frame accepts 'duration' (in milliseconds), not 'durationMs'")
  end

  if params.afterFrame ~= nil then
    local af = params.afterFrame
    if type(af) ~= "number" or math.floor(af) ~= af or af < 1 or af > #spr.frames then
      error("Invalid afterFrame: " .. tostring(af))
    end
  end

  local pos = params.afterFrame and (params.afterFrame + 1) or (#spr.frames + 1)
  local durMs = params.duration or 100

  local source = params.copyFrom ~= nil and resolveTargetFrame(spr, params.copyFrom).frameNumber or nil
  if source and source >= pos then source = source + 1 end
  local endedBefore = {}
  if params.keepTags then
    for _, tag in ipairs(spr.tags) do
      if tag.toFrame.frameNumber == pos - 1 then table.insert(endedBefore, tag) end
    end
  end

  local notes, warnings = documents.frameNotes(spr), nil
  local f = executeMcpMutation(function()
    local newF = nil
    newF = spr:newEmptyFrame(pos)
    newF.duration = durationSeconds(durMs)
    if source then
      for _, layer in ipairs(documents.copyCels(spr, source, pos)) do
        if params.mirror then documents.mirrorCel(spr, layer, pos) end
      end
      app.frame = newF
    end
    for _, tag in ipairs(endedBefore) do tag.toFrame = spr.frames[pos - 1] end
    warnings = documents.keepFrameNotes(spr, notes, function(number)
      if number == pos then return nil, params.copyFrom end
      return number < pos and number or number - 1
    end, params.mirror)
    app.refresh()
    return newF
  end)

  return finishMutation(params, {
    frameNumber = f.frameNumber,
    createdFrameNumber = f.frameNumber,
    totalFrames = #spr.frames,
    durationMs = frameDurationMs(f),
    warnings = warnings
  }, "frames", rectToTable(spr.bounds), f.frameNumber, true)
end

handlers.duplicate_frame = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local frameNumber = params.frameNumber
  if not frameNumber or type(frameNumber) ~= "number" or frameNumber < 1 or frameNumber > #spr.frames then
    error("Invalid frameNumber: " .. tostring(frameNumber))
  end

  local notes, warnings = documents.frameNotes(spr), nil
  local newFrame = executeMcpMutation(function()
    -- The copy comes right after the frame, and what newFrame answers is the original.
    spr:newFrame(frameNumber)
    local f = spr.frames[frameNumber + 1]
    -- The copy that the editor makes of the Background has the art only.
    for _, layer in ipairs(spr.layers) do
      if layer.isBackground then documents.copyNotes(layer:cel(frameNumber), layer:cel(f)) end
    end
    warnings = documents.keepFrameNotes(spr, notes, function(number)
      if number == frameNumber + 1 then return nil, frameNumber end
      return number <= frameNumber and number or number - 1
    end)
    app.frame = f
    app.refresh()
    return f
  end)

  return finishMutation(params, {
    copiedFrom = frameNumber,
    newFrameNumber = newFrame.frameNumber,
    totalFrames = #spr.frames,
    warnings = warnings
  }, "frames", rectToTable(spr.bounds), newFrame.frameNumber, true)
end

handlers.delete_frame = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  if #spr.frames <= 1 then
    fail("CANNOT_DELETE_LAST_FRAME", "Cannot delete the only remaining frame in the sprite.")
  end
  if not spr.frames[params.frameNumber] then error("Frame not found.") end
  -- The editor goes to another frame, also when the one that the user looks at stays.
  local shown = app.frame.frameNumber
  if shown > params.frameNumber or shown == #spr.frames then shown = shown - 1 end
  local notes, warnings, gone = documents.frameNotes(spr), nil, {}
  -- The editor deletes a tag with its only frame.
  for _, tag in ipairs(spr.tags) do
    if tag.frames == 1 and tag.fromFrame.frameNumber == params.frameNumber then
      local events, hidden = documents.tagEvents(tag)
      local count = #events + #hidden
      table.insert(gone, "The tag '" .. tag.name .. "' went away with its only frame" .. (count > 0 and ", and " .. count .. (count > 1 and " events" or " event") .. " with it." or "."))
    end
  end
  for index = #notes.tags, 1, -1 do
    local tag = notes.tags[index].tag
    if tag.frames == 1 and tag.fromFrame.frameNumber == params.frameNumber then table.remove(notes.tags, index) end
  end
  executeMcpMutation(function()
    for _, layer in ipairs(spr.layers) do documents.separateBackground(spr, layer, { params.frameNumber }) end
    spr:deleteFrame(spr.frames[params.frameNumber])
    warnings = documents.keepFrameNotes(spr, notes, function(number) return number < params.frameNumber and number or number + 1 end)
    app.frame = spr.frames[shown]
    app.refresh()
  end)
  for _, warning in ipairs(warnings or {}) do table.insert(gone, warning) end
  return finishMutation(params, { deletedFrame = params.frameNumber, warnings = #gone > 0 and gone or nil }, "frames", rectToTable(spr.bounds), nil, true)
end

handlers.set_frame_duration = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local f = spr.frames[params.frameNumber]
  if not f then error("Frame not found.") end
  if frameDurationMs(f) == params.durationMs then
    return nothingChanged(params, { frameNumber = f.frameNumber, durationMs = params.durationMs }, rectToTable(spr.bounds), f.frameNumber)
  end
  executeMcpMutation(function() f.duration = durationSeconds(params.durationMs) end)
  return finishMutation(params, { frameNumber = f.frameNumber, durationMs = frameDurationMs(f) }, "frames", rectToTable(spr.bounds), f.frameNumber, false)
end

-- There the art changes frames, and the cels stay.
function documents.moveBackground(spr, layer, from, to)
  local step, before, numbers = from < to and 1 or -1, {}, {}
  for number = from, to, step do
    table.insert(numbers, number)
    local cel = layer:cel(number)
    before[number] = { image = cel.image:clone(), color = cel.color, data = cel.data, properties = {} }
    for key, value in pairs(cel.properties) do before[number].properties[key] = value end
  end
  documents.separateBackground(spr, layer, numbers)
  for _, number in ipairs(numbers) do
    local arrives = before[number == to and from or number + step]
    documents.paintBackground(spr, layer, number, arrives.image, arrives)
  end
end

handlers.move_frame = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  local fromFrame = params.fromFrame
  local toFrame = params.toFrame
  if type(fromFrame) ~= "number" or math.floor(fromFrame) ~= fromFrame or fromFrame < 1 or fromFrame > #spr.frames then
    error("Invalid fromFrame: " .. tostring(fromFrame))
  end
  if type(toFrame) ~= "number" or math.floor(toFrame) ~= toFrame or toFrame < 1 or toFrame > #spr.frames then
    error("Invalid toFrame: " .. tostring(toFrame))
  end

  if fromFrame == toFrame then
    return {
      success = true,
      fromFrame = fromFrame,
      toFrame = toFrame,
      changed = false,
      moved = false,
    }
  end

  -- The user goes on looking at the same art, wherever it goes.
  local shown = app.frame.frameNumber
  if shown == fromFrame then shown = toFrame
  elseif shown > fromFrame and shown <= toFrame then shown = shown - 1
  elseif shown < fromFrame and shown >= toFrame then shown = shown + 1 end

  local notes, leftBehind = documents.frameNotes(spr), nil
  executeMcpMutation(function()
    local totalFrames = #spr.frames
    local originalDurations = {}
    for i = 1, totalFrames do
      originalDurations[i] = spr.frames[i].duration
    end

    local imageLayers = {}
    local function collectImageLayers(container)
      for _, l in ipairs(container.layers or {}) do
        if l.isImage then
          table.insert(imageLayers, l)
        elseif l.isGroup then
          collectImageLayers(l)
        end
      end
    end
    collectImageLayers(spr)

    for index = #imageLayers, 1, -1 do
      if imageLayers[index].isBackground then documents.moveBackground(spr, table.remove(imageLayers, index), fromFrame, toFrame) end
    end

    documents.withExtraFrame(spr, function()
      local tempFrame = spr:newEmptyFrame(totalFrames + 1)
      for _, layer in ipairs(imageLayers) do
        local fromCel = layer:cel(spr.frames[fromFrame])
        if fromCel then
          fromCel.frame = tempFrame
        end

        if fromFrame < toFrame then
          for f = fromFrame + 1, toFrame do
            local c = layer:cel(spr.frames[f])
            if c then
              c.frame = spr.frames[f - 1]
            end
          end
        else
          for f = fromFrame - 1, toFrame, -1 do
            local c = layer:cel(spr.frames[f])
            if c then
              c.frame = spr.frames[f + 1]
            end
          end
        end

        local tempCel = layer:cel(tempFrame)
        if tempCel then
          tempCel.frame = spr.frames[toFrame]
        end
      end
      spr:deleteFrame(tempFrame)
    end)

    if fromFrame < toFrame then
      for i = fromFrame, toFrame - 1 do
        spr.frames[i].duration = originalDurations[i + 1]
      end
      spr.frames[toFrame].duration = originalDurations[fromFrame]
    else
      for i = toFrame + 1, fromFrame do
        spr.frames[i].duration = originalDurations[i - 1]
      end
      spr.frames[toFrame].duration = originalDurations[fromFrame]
    end

    leftBehind = documents.keepFrameNotes(spr, notes, function(number)
      if number == toFrame then return fromFrame end
      if number >= fromFrame and number < toFrame then return number + 1 end
      return number > toFrame and number <= fromFrame and number - 1 or number
    end)
    app.frame = spr.frames[shown]
    app.refresh()
  end)

  -- As in the editor, a tag stays where it is, and the frames pass through it.
  local changedTags, warnings = listOf(), listOf()
  local step = fromFrame < toFrame and 1 or -1
  for _, tag in ipairs(spr.tags) do
    local first, last = tag.fromFrame.frameNumber, tag.toFrame.frameNumber
    local function inside(number) return number >= first and number <= last end
    if inside(fromFrame) ~= inside(toFrame) or (not inside(fromFrame) and math.min(fromFrame, toFrame) < first and math.max(fromFrame, toFrame) > last) then
      -- The one that went through the edge that the move crossed.
      local entered = inside(toFrame) and toFrame or (step == 1 and last or first)
      local left = inside(fromFrame) and toFrame or (step == 1 and first - 1 or last + 1)
      table.insert(changedTags, { name = tag.name, fromFrame = first, toFrame = last, entered = entered, left = left })
      table.insert(warnings, "Tag '" .. tag.name .. "' is still on frames " .. first .. " to " .. last .. ", and has other art now: frame " .. entered .. " came in, and frame " .. left
        .. " went out. Use update_tag if the tag should follow the art.")
    end
  end
  for _, warning in ipairs(leftBehind or {}) do table.insert(warnings, warning) end
  return finishMutation(params, {
    fromFrame = fromFrame,
    toFrame = toFrame,
    moved = true,
    changedTags = changedTags,
    warnings = #warnings > 0 and warnings or nil,
    totalFrames = #spr.frames
  }, "frames", rectToTable(spr.bounds), toFrame, true)
end

handlers.set_frame_durations = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end

  local hasDurations = params.durations ~= nil
  local hasRangePart = params.fromFrame ~= nil or params.toFrame ~= nil or params.durationMs ~= nil

  if hasDurations and hasRangePart then
    error("Cannot mix durations and range parameters (fromFrame, toFrame, durationMs).")
  end
  if not hasDurations and not hasRangePart then
    error("Must provide either durations or fromFrame, toFrame, and durationMs.")
  end

  local normalizedDurations = {}

  if hasRangePart then
    local fromFrame = params.fromFrame
    local toFrame = params.toFrame
    local durationMs = params.durationMs

    if fromFrame == nil or toFrame == nil or durationMs == nil then
      error("Range mode requires fromFrame, toFrame, and durationMs.")
    end
    if type(fromFrame) ~= "number" or math.floor(fromFrame) ~= fromFrame or fromFrame < 1 or fromFrame > #spr.frames then
      error("Invalid fromFrame: " .. tostring(fromFrame))
    end
    if type(toFrame) ~= "number" or math.floor(toFrame) ~= toFrame or toFrame < 1 or toFrame > #spr.frames then
      error("Invalid toFrame: " .. tostring(toFrame))
    end
    if fromFrame > toFrame then
      error("fromFrame must be <= toFrame")
    end
    if (toFrame - fromFrame + 1) > 256 then
      error("Range exceeds maximum of 256 frames.")
    end
    if type(durationMs) ~= "number" or math.floor(durationMs) ~= durationMs or durationMs < 1 or durationMs > MAX_DURATION_MS then
      error("durationMs must be an integer between 1 and " .. MAX_DURATION_MS .. ".")
    end

    for fn = fromFrame, toFrame do
      table.insert(normalizedDurations, { frameNumber = fn, durationMs = durationMs })
    end
  else
    if type(params.durations) ~= "table" or #params.durations < 1 or #params.durations > 256 then
      error("durations must be a list with 1 to 256 items.")
    end
    normalizedDurations = params.durations
  end

  local seenFrames = {}
  for _, item in ipairs(normalizedDurations) do
    local fn = item.frameNumber
    local dur = item.durationMs
    if type(fn) ~= "number" or math.floor(fn) ~= fn or fn < 1 or fn > #spr.frames then
      error("Invalid frameNumber: " .. tostring(fn))
    end
    if seenFrames[fn] then
      error('Duplicate frameNumber: '..tostring(fn))
    end
    seenFrames[fn] = true
    if type(dur) ~= "number" or math.floor(dur) ~= dur or dur < 1 or dur > MAX_DURATION_MS then
      error("durationMs must be an integer between 1 and " .. MAX_DURATION_MS .. ".")
    end
  end

  local different = {}
  for _, item in ipairs(normalizedDurations) do
    if frameDurationMs(spr.frames[item.frameNumber]) ~= item.durationMs then table.insert(different, item) end
  end
  if #different == 0 then
    return nothingChanged(params, { updatedFrames = 0, durations = normalizedDurations }, rectToTable(spr.bounds))
  end
  executeMcpMutation(function()
    for _, item in ipairs(different) do spr.frames[item.frameNumber].duration = durationSeconds(item.durationMs) end
    app.refresh()
  end)

  return finishMutation(params, {
    updatedFrames = #different,
    durations = normalizedDurations
  }, "frames", rectToTable(spr.bounds), nil, false)
end

handlers.create_tag = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end

  local fromFrame = params.fromFrame
  local toFrame = params.toFrame
  if not fromFrame or type(fromFrame) ~= "number" or math.floor(fromFrame) ~= fromFrame or fromFrame < 1 or fromFrame > #spr.frames then
    error("Invalid fromFrame: " .. tostring(fromFrame))
  end
  if not toFrame or type(toFrame) ~= "number" or math.floor(toFrame) ~= toFrame or toFrame < 1 or toFrame > #spr.frames then
    error("Invalid toFrame: " .. tostring(toFrame))
  end
  if fromFrame > toFrame then
    error("fromFrame must be <= toFrame")
  end

  if params.events then documents.requireTagEvents(params.events, fromFrame, toFrame) end
  local tag = executeMcpMutation(function()
    local t = spr:newTag(fromFrame, toFrame)
    if params.name then t.name = params.name end
    local directions = {
      forward = AniDir.FORWARD,
      reverse = AniDir.REVERSE,
      pingpong = AniDir.PING_PONG,
      pingpong_reverse = AniDir.PING_PONG_REVERSE
    }
    local direction = params.direction or "forward"
    if not directions[direction] then error("Invalid tag direction: " .. tostring(direction)) end
    t.aniDir = directions[direction]
    local repeats = params.repeats or 0
    if type(repeats) ~= "number" or math.floor(repeats) ~= repeats or repeats < 0 or repeats > 65535 then
      error("repeats must be an integer between 0 and 65535.")
    end
    t.repeats = repeats
    if params.color then
      local rgba = parseHexRgba(params.color)
      t.color = Color{ r = rgba.r, g = rgba.g, b = rgba.b, a = rgba.a }
    end
    if params.events then documents.setTagEvents(t, params.events, {}) end
    return t
  end)

  return finishMutation(params, { tag = tag.name, repeats = tag.repeats or 0 }, "tags", rectToTable(spr.bounds), nil, false)
end

function documents.listTags(spr)
  local tags = listOf()
  for _, tag in ipairs(spr.tags) do
    local direction = "forward"
    if tag.aniDir == AniDir.REVERSE then direction = "reverse"
    elseif tag.aniDir == AniDir.PING_PONG then direction = "pingpong"
    elseif tag.aniDir == AniDir.PING_PONG_REVERSE then direction = "pingpong_reverse" end
    local events = documents.tagEvents(tag)
    table.insert(tags, {
      name = tag.name,
      from = tag.fromFrame.frameNumber,
      to = tag.toFrame.frameNumber,
      direction = direction,
      repeats = tag.repeats or 0,
      color = tag.color and string.format("#%02X%02X%02X%02X", tag.color.red, tag.color.green, tag.color.blue, tag.color.alpha) or nil,
      events = #events > 0 and events or nil
    })
  end
  return tags
end

handlers.list_tags = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  return { tags = documents.listTags(spr) }
end

handlers.update_tag = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  if not params.name or type(params.name) ~= "string" then error("Tag name is required.") end
  local targetTag = nil
  for _, t in ipairs(spr.tags) do
    if t.name == params.name then
      targetTag = t
      break
    end
  end
  if not targetTag then error("Tag not found: " .. tostring(params.name)) end

  if params.newName and params.newName ~= targetTag.name then
    for _, t in ipairs(spr.tags) do
      if t ~= targetTag and t.name == params.newName then
        error("Tag already exists: " .. tostring(params.newName))
      end
    end
  end

  local fromFrame = params.fromFrame or targetTag.fromFrame.frameNumber
  local toFrame = params.toFrame or targetTag.toFrame.frameNumber
  if type(fromFrame) ~= "number" or math.floor(fromFrame) ~= fromFrame or fromFrame < 1 or fromFrame > #spr.frames then
    error("Invalid fromFrame: " .. tostring(fromFrame))
  end
  if type(toFrame) ~= "number" or math.floor(toFrame) ~= toFrame or toFrame < 1 or toFrame > #spr.frames then
    error("Invalid toFrame: " .. tostring(toFrame))
  end
  if fromFrame > toFrame then
    error("fromFrame must be <= toFrame")
  end

  local directions = {
    forward = AniDir.FORWARD,
    reverse = AniDir.REVERSE,
    pingpong = AniDir.PING_PONG,
    pingpong_reverse = AniDir.PING_PONG_REVERSE
  }
  local newDir = params.direction and directions[params.direction]
  if params.direction and not newDir then
    error("Invalid tag direction: " .. tostring(params.direction))
  end

  if params.repeats ~= nil then
    if type(params.repeats) ~= "number" or math.floor(params.repeats) ~= params.repeats or params.repeats < 0 or params.repeats > 65535 then
      error("repeats must be an integer between 0 and 65535.")
    end
  end

  local finalName = params.newName or targetTag.name
  local finalFrom = fromFrame
  local finalTo = toFrame
  local finalDir = newDir or targetTag.aniDir
  local finalRepeats = params.repeats ~= nil and params.repeats or (targetTag.repeats or 0)

  local colorChanged = false
  local targetRgba = nil
  if params.color then
    targetRgba = parseHexRgba(params.color)
    if not targetTag.color then
      colorChanged = true
    else
      local tr = targetTag.color.red or targetTag.color.r
      local tg = targetTag.color.green or targetTag.color.g
      local tb = targetTag.color.blue or targetTag.color.b
      local ta = targetTag.color.alpha or targetTag.color.a
      if tr ~= targetRgba.r or tg ~= targetRgba.g or tb ~= targetRgba.b or ta ~= targetRgba.a then
        colorChanged = true
      end
    end
  end

  local eventsBefore, hiddenBefore = documents.tagEvents(targetTag)
  if params.events then documents.requireTagEvents(params.events, finalFrom, finalTo) end
  local eventsChanged = params.events ~= nil and (#hiddenBefore > 0 or not documents.sameEvents(params.events, eventsBefore))
  local nameChanged = (finalName ~= targetTag.name)
  local rangeChanged = (finalFrom ~= targetTag.fromFrame.frameNumber or finalTo ~= targetTag.toFrame.frameNumber)
  local dirChanged = (finalDir ~= targetTag.aniDir)
  local repeatsChanged = (finalRepeats ~= (targetTag.repeats or 0))

  if not nameChanged and not rangeChanged and not dirChanged and not repeatsChanged and not colorChanged and not eventsChanged then
    return {
      success = true,
      changed = false,
      tag = targetTag.name,
      fromFrame = targetTag.fromFrame.frameNumber,
      toFrame = targetTag.toFrame.frameNumber,
      repeats = targetTag.repeats or 0,
    }
  end

  local warnings = {}
  local updatedTag = executeMcpMutation(function()
    local finalTag = targetTag
    local name = finalName
    local dir = finalDir
    local rep = finalRepeats
    local col = targetTag.color
    if targetRgba then
      col = Color{ r = targetRgba.r, g = targetRgba.g, b = targetRgba.b, a = targetRgba.a }
    end

    if rangeChanged then
      local tagData = nil
      pcall(function() tagData = targetTag.data end)
      spr:deleteTag(targetTag)
      finalTag = spr:newTag(finalFrom, finalTo)
      finalTag.name = name
      finalTag.aniDir = dir
      finalTag.repeats = rep
      if col then finalTag.color = col end
      if tagData ~= nil then
        pcall(function() finalTag.data = tagData end)
      end
      documents.setTagEvents(finalTag, params.events or eventsBefore, warnings, params.events == nil and hiddenBefore or nil)
    else
      finalTag.name = name
      finalTag.aniDir = dir
      finalTag.repeats = rep
      if col then finalTag.color = col end
      if eventsChanged then documents.setTagEvents(finalTag, params.events, warnings) end
    end
    app.refresh()
    return finalTag
  end)

  return finishMutation(params, {
    changed = true,
    tag = updatedTag.name,
    fromFrame = updatedTag.fromFrame.frameNumber,
    toFrame = updatedTag.toFrame.frameNumber,
    repeats = updatedTag.repeats or 0,
    warnings = #warnings > 0 and warnings or nil
  }, "tags", rectToTable(spr.bounds), nil, false)
end

handlers.delete_tag = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  if params.confirm ~= true then error("delete_tag requires confirm: true") end
  if not params.name or type(params.name) ~= "string" then error("Tag name is required.") end
  local targetTag = nil
  for _, t in ipairs(spr.tags) do
    if t.name == params.name then
      targetTag = t
      break
    end
  end
  if not targetTag then error("Tag not found: " .. tostring(params.name)) end

  local meta = {
    name = targetTag.name,
    fromFrame = targetTag.fromFrame.frameNumber,
    toFrame = targetTag.toFrame.frameNumber,
    repeats = targetTag.repeats or 0
  }

  executeMcpMutation(function()
    spr:deleteTag(targetTag)
    app.refresh()
  end)

  return finishMutation(params, { tag = meta.name, deleted = true, metadata = meta }, "tags", rectToTable(spr.bounds), nil, false)
end

handlers.render_animation_gif = function(params)
  return renderAnimationGif(params or {})
end

-- File / Canvas tools
-- A new indexed sprite would start with 256 black entries, where no color can be told apart.
-- The first entry is the transparent one, so black gets an entry of its own.
local STARTING_COLORS = "000000 222034 45283C 663931 8F563B DF7126 D9A066 EEC39A FBF236 99E550 6ABE30 37946E 4B692F 524B24 323C39 3F3F74 306082 5B6EE1 639BFF 5FCDE4 CBDBFC FFFFFF 9BADB7 847E87 696A6A 595652 76428A AC3232 D95763 D77BBA 8F974A 8A6F30"
local function startingPalette()
  local colors = { Color{ r = 0, g = 0, b = 0, a = 0 } }
  for hex in STARTING_COLORS:gmatch("%x+") do
    local rgba = parseHexRgba("#" .. hex)
    table.insert(colors, Color{ r = rgba.r, g = rgba.g, b = rgba.b, a = 255 })
  end
  local palette = Palette(#colors)
  for index, color in ipairs(colors) do palette:setColor(index - 1, color) end
  return palette
end

handlers.new_sprite = function(params)
  local w = params.width or 32
  local h = params.height or 32
  local mode = ColorMode.RGB
  if params.colorMode == "grayscale" then mode = ColorMode.GRAYSCALE
  elseif params.colorMode == "indexed" then mode = ColorMode.INDEXED end
  local spr = Sprite(w, h, mode)
  if mode == ColorMode.INDEXED then spr:setPalette(startingPalette()) end
  app.sprite = spr
  app.refresh()
  local result = { success = true, width = w, height = h, colorMode = params.colorMode or "rgb" }
  if params.returnPreview then addPreview(result, spr, 1) end
  return result
end

local function openDocument(spr)
  return { success = true, filename = spr.filename, width = spr.width, height = spr.height, frames = #spr.frames, isModified = spr.isModified }
end

handlers.open_sprite = function(params)
  local alreadyOpen = {}
  local isImage = not params.filePath:lower():match("%.ase%a*$")
  for _, open in ipairs(app.sprites) do
    alreadyOpen[open.id] = true
    -- The editor would open a second copy, and saving one of them would undo the other. An
    -- image open alone is not the sequence that starts with it.
    local sameContent = not isImage or (#open.frames > 1) == (params.asAnimation == true)
    if sameContent and app.fs.isFile(open.filename) and documents.samePath(open.filename, params.filePath) then
      app.sprite = open
      app.refresh()
      local result = openDocument(open)
      result.alreadyOpen = true
      return result
    end
  end
  -- Without an answer here, a numbered image opens a window that asks for the whole sequence.
  app.command.OpenFile{ ui = false, filename = params.filePath, sequence = params.asAnimation and "yes" or "no" }
  local spr = app.sprite
  if not spr or alreadyOpen[spr.id] then fail("OPEN_FAILED", "The editor could not open '" .. params.filePath .. "'. The file may be damaged or of an unsupported version.") end
  local result = openDocument(spr)
  result.alreadyOpen = false
  return result
end

handlers.select_document = function(params)
  local document = documents.find(params.documentId)
  if not document then fail("DOCUMENT_CLOSED", "No open sprite has this documentId. aseprite_status lists the open ones.") end
  app.sprite = document.sprite
  app.refresh()
  return openDocument(document.sprite)
end

local function refuseExistingFile(path, overwrite)
  if type(path) ~= "string" or #path == 0 then fail("INVALID_PARAMS", "The path of the file is required.") end
  if overwrite ~= true and app.fs.isFile(path) then
    fail("FILE_EXISTS", "File already exists and overwrite is false: " .. path)
  end
end

-- The editor ignores write errors, so it only writes a copy here. The server reads the copy
-- back, puts it in place and then calls mark_sprite_saved.
handlers.save_sprite_copy = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  refuseExistingFile(params.filePath, false)
  if params.expectedFilePath and params.expectedFilePath:gsub("\\", "/") ~= (spr.filename or ""):gsub("\\", "/") then
    fail("SPRITE_CHANGED", "Sprite filename mismatch: expected '" .. params.expectedFilePath .. "', but active sprite is '" .. tostring(spr.filename) .. "'.")
  end
  if params.filePath:lower():match("%.png$") then
    local imageLayers, allLayers = 0, {}
    collectLayersRecursive(spr, allLayers)
    for _, layer in ipairs(allLayers) do if not layer.isGroup then imageLayers = imageLayers + 1 end end
    local lost = {}
    if imageLayers > 1 then table.insert(lost, imageLayers .. " layers") end
    if #spr.frames > 1 then table.insert(lost, #spr.frames .. " frames") end
    if #spr.tags > 0 then table.insert(lost, #spr.tags .. " tags") end
    -- The editor would open a window to warn about it, and wait for a click.
    if #lost > 0 then
      fail("FORMAT_LOSES_DATA", "A PNG cannot hold the " .. table.concat(lost, ", ") .. " of this sprite. Save it as .aseprite with save_project, and use export_png for the image.")
    end
  end
  spr:saveCopyAs(params.filePath)
  return {
    success = true, filePath = params.filePath,
    width = spr.width, height = spr.height, frames = #spr.frames
  }
end

handlers.mark_sprite_saved = function(params)
  local document = documents.find(params.documentId)
  if not document then fail("DOCUMENT_CLOSED", "The sprite was closed before it could be marked as saved.") end
  local spr = document.sprite
  -- An edit made after the copy is not in the file, so the sprite stays unsaved.
  local upToDate = params.expectedRevision == document.revision
  if upToDate then
    -- Only Sprite:saveAs clears the unsaved mark. The file it writes here is discarded.
    local scratch = app.fs.joinPath(app.fs.tempPath, string.format("ase_mcp_saved_%d_%d.aseprite", os.time(), math.random(1000, 9999)))
    spr:saveAs(scratch)
    os.remove(scratch)
  end
  spr.filename = params.filePath
  return { success = true, filename = spr.filename, isModified = spr.isModified, documentId = document.id, revision = document.revision }
end

handlers.export_png = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end

  refuseExistingFile(params.outputPath, params.overwrite)

  local targetFrame = resolveTargetFrame(spr, params.frameNumber)
  local frameNum = targetFrame.frameNumber

  local scale = params.scale or 1
  if type(scale) ~= "number" or math.floor(scale) ~= scale or scale < 1 or scale > 32 then
    error("Invalid scale: " .. tostring(scale) .. ". Must be an integer between 1 and 32.")
  end

  local compImg = Image(spr.spec)
  compImg:drawSprite(spr, frameNum)

  if scale > 1 then
    compImg:resize{ width = spr.width * scale, height = spr.height * scale }
  end

  if spr.colorMode == ColorMode.INDEXED then
    local pal = (spr.palettes and spr.palettes[1])
    if pal then
      compImg:saveAs{ filename = params.outputPath, palette = pal }
    else
      compImg:saveAs(params.outputPath)
    end
  else
    compImg:saveAs(params.outputPath)
  end

  return {
    success = true,
    outputPath = params.outputPath,
    frameNumber = frameNum,
    scale = scale,
    width = compImg.width,
    height = compImg.height
  }
end

handlers.export_sprite_sheet = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end
  refuseExistingFile(params.outputPath, params.overwrite)

  local scale = params.scale or 1
  local spacing = params.spacing or 0
  if type(scale) ~= "number" or math.floor(scale) ~= scale or scale < 1 or scale > 32 then
    error("scale must be an integer between 1 and 32.")
  end
  if type(spacing) ~= "number" or math.floor(spacing) ~= spacing or spacing < 0 or spacing > 64 then
    error("spacing must be an integer between 0 and 64.")
  end

  local frameNumbers = {}
  local selectedTag = nil
  if params.frameNumbers then
    if params.tagName or params.fromFrame or params.toFrame then
      error("frameNumbers is mutually exclusive with tagName/fromFrame/toFrame.")
    end
    if type(params.frameNumbers) ~= "table" then error("frameNumbers must be an array.") end
    for _, frameNumber in ipairs(params.frameNumbers) do
      if type(frameNumber) ~= "number" or math.floor(frameNumber) ~= frameNumber
        or frameNumber < 1 or frameNumber > #spr.frames then
        error("Invalid frame in frameNumbers: " .. tostring(frameNumber))
      end
      table.insert(frameNumbers, frameNumber)
    end
  elseif params.tagName then
    if params.fromFrame or params.toFrame then error("tagName is mutually exclusive with fromFrame/toFrame.") end
    for _, tag in ipairs(spr.tags) do if tag.name == params.tagName then selectedTag = tag; break end end
    if not selectedTag then error("Tag not found: " .. tostring(params.tagName)) end
    local fromFrame = selectedTag.fromFrame.frameNumber
    local toFrame = selectedTag.toFrame.frameNumber
    if selectedTag.aniDir == AniDir.REVERSE or selectedTag.aniDir == AniDir.PING_PONG_REVERSE then
      for frame = toFrame, fromFrame, -1 do table.insert(frameNumbers, frame) end
      if selectedTag.aniDir == AniDir.PING_PONG_REVERSE then
        for frame = fromFrame + 1, toFrame - 1 do table.insert(frameNumbers, frame) end
      end
    else
      for frame = fromFrame, toFrame do table.insert(frameNumbers, frame) end
      if selectedTag.aniDir == AniDir.PING_PONG then
        for frame = toFrame - 1, fromFrame + 1, -1 do table.insert(frameNumbers, frame) end
      end
    end
  else
    if (params.fromFrame == nil) ~= (params.toFrame == nil) then error("fromFrame and toFrame must be provided together.") end
    local fromFrame = params.fromFrame or documents.impliedFrame(spr)
    local toFrame = params.toFrame or fromFrame
    if fromFrame < 1 or toFrame > #spr.frames or fromFrame > toFrame then
      error("Invalid frame range.")
    end
    for frame = fromFrame, toFrame do table.insert(frameNumbers, frame) end
  end
  local limits = COMMAND_CONTRACT.export_sprite_sheet.limits
  if #frameNumbers < 1 or #frameNumbers > limits.frames then error("A sheet holds between 1 and " .. limits.frames .. " frames.") end

  local selectedLayers = nil
  if params.layerNames then
    if type(params.layerNames) ~= "table" or #params.layerNames < 1 or #params.layerNames > 64 then
      error("layerNames must contain between 1 and 64 layer names.")
    end
    selectedLayers = {}
    local selectedSet = {}
    for _, name in ipairs(params.layerNames) do
      local layer = resolveAnyLayer(spr, { layerName = name })
      if layer.isGroup then error("Group layers cannot be exported directly: " .. tostring(name)) end
      selectedSet[layer] = true
    end
    local allLayers = {}
    collectLayersRecursive(spr, allLayers)
    for _, layer in ipairs(allLayers) do if selectedSet[layer] then table.insert(selectedLayers, layer) end end
  end

  local layout = params.layout or "horizontal"
  local columns
  if layout == "horizontal" then columns = #frameNumbers
  elseif layout == "vertical" then columns = 1
  elseif layout == "grid" then
    columns = params.columns or math.ceil(math.sqrt(#frameNumbers))
    if type(columns) ~= "number" or math.floor(columns) ~= columns or columns < 1 or columns > limits.columns then
      error("columns must be an integer between 1 and " .. limits.columns .. ".")
    end
  else error("Invalid layout: " .. tostring(layout)) end
  columns = math.min(columns, #frameNumbers)
  local rows = math.ceil(#frameNumbers / columns)
  local frameWidth = spr.width * scale
  local frameHeight = spr.height * scale
  local outputWidth = columns * frameWidth + (columns - 1) * spacing
  local outputHeight = rows * frameHeight + (rows - 1) * spacing
  if outputWidth > limits.side or outputHeight > limits.side or outputWidth * outputHeight > limits.pixels then
    error(string.format("The sheet would have %dx%d pixels, and it goes up to %d on each side and %d in all. %s", outputWidth, outputHeight, limits.side, limits.pixels,
      layout == "grid" and "Use a smaller scale." or "Use the layout 'grid'."))
  end

  local sheet = Image(ImageSpec{
    width = outputWidth,
    height = outputHeight,
    colorMode = spr.colorMode,
    transparentColor = spr.transparentColor
  })
  sheet:clear(getTransparentPixel(spr))
  for index, frameNumber in ipairs(frameNumbers) do
    local frameImage = Image(spr.spec)
    frameImage:clear(getTransparentPixel(spr))
    if selectedLayers then
      for _, layer in ipairs(selectedLayers) do
        if layer.isVisible then
          local cel = layer:cel(frameNumber)
          if cel and cel.image then
            local opacity = math.floor(((cel.opacity or 255) * (layer.opacity or 255) + 127) / 255)
            frameImage:drawImage(cel.image, cel.position, opacity, layer.blendMode or BlendMode.NORMAL)
          end
        end
      end
    else
      frameImage:drawSprite(spr, frameNumber, Point(0, 0))
    end
    if scale > 1 then frameImage:resize{ width = frameWidth, height = frameHeight } end
    local x = ((index - 1) % columns) * (frameWidth + spacing)
    local y = math.floor((index - 1) / columns) * (frameHeight + spacing)
    sheet:drawImage(frameImage, Point(x, y))
  end

  if spr.colorMode == ColorMode.INDEXED and spr.palettes and spr.palettes[1] then
    sheet:saveAs{ filename = params.outputPath, palette = spr.palettes[1] }
  else
    sheet:saveAs(params.outputPath)
  end
  return {
    success = true,
    outputPath = params.outputPath,
    frameNumbers = frameNumbers,
    tagName = selectedTag and selectedTag.name or nil,
    layerNames = params.layerNames,
    layout = layout,
    columns = columns,
    rows = rows,
    scale = scale,
    spacing = spacing,
    width = outputWidth,
    height = outputHeight
  }
end

-- Runs with the sprite of a file as the active one, and then leaves the user where they were.
function documents.withFile(filePath, run)
  local shown, layer, frame = app.sprite, app.layer, app.frame
  local opened, spr = pcall(function() return Sprite{ fromFile = filePath } end)
  if not opened or not spr or spr == shown then
    fail("OPEN_FAILED", "The editor could not open '" .. filePath .. "'. The file may be damaged or of an unsupported version.")
  end
  local ok, result = pcall(function()
    app.sprite = spr
    return run(spr)
  end)
  spr:close()
  if shown then
    app.sprite = shown
    if layer then app.layer = layer end
    if frame then app.frame = frame end
  end
  if not ok then error(result, 0) end
  return result
end

handlers.inspect_file = function(params)
  return documents.withFile(params.filePath, function()
    return { success = true, inspection = handlers.inspect_animation({}), slices = handlers.list_slices({ withKeys = true }).slices }
  end)
end

handlers.export_file = function(params)
  local unsaved = false
  for _, open in ipairs(app.sprites) do
    if open.isModified and documents.samePath(open.filename, params.filePath) then unsaved = true end
  end
  local frames = params.frameNumbers or {}
  local result = documents.withFile(params.filePath, function(spr)
    if not params.frameNumbers then for number = 1, #spr.frames do frames[number] = number end end
    if params.format == "png" then
      return handlers.export_png({ outputPath = params.outputPath, frameNumber = 1, scale = params.scale, overwrite = params.overwrite })
    end
    local columns = params.columns
    if not columns and #frames <= 64 and #frames * (spr.width * (params.scale or 1) + (params.spacing or 0)) <= COMMAND_CONTRACT.export_sprite_sheet.limits.side then columns = #frames end
    return handlers.export_sprite_sheet({
      outputPath = params.outputPath, frameNumbers = frames, layout = "grid", columns = columns,
      spacing = params.spacing, scale = params.scale, overwrite = params.overwrite
    })
  end)
  return {
    success = true, outputPath = result.outputPath, width = result.width, height = result.height,
    scale = result.scale, columns = result.columns, frames = #frames, unsavedInEditor = unsaved
  }
end

handlers.resize_canvas = function(params)
  local spr = app.sprite
  if not spr then error("No active sprite.") end

  local newW = params.width
  local newH = params.height
  if type(newW) ~= "number" or math.floor(newW) ~= newW or newW < 1 or newW > 4096 then
    error("Invalid width: " .. tostring(newW) .. ". Must be an integer between 1 and 4096.")
  end
  if type(newH) ~= "number" or math.floor(newH) ~= newH or newH < 1 or newH > 4096 then
    error("Invalid height: " .. tostring(newH) .. ". Must be an integer between 1 and 4096.")
  end

  local validAnchors = {
    top_left = true,
    center = true,
    top_right = true,
    bottom_left = true,
    bottom_right = true
  }
  local anchor = params.anchor or "top_left"
  if not validAnchors[anchor] then
    error("Invalid anchor: " .. tostring(anchor))
  end

  local oldW = spr.width
  local oldH = spr.height

  local x, y = 0, 0
  if anchor == "top_left" then
    x = 0
    y = 0
  elseif anchor == "center" then
    x = math.floor((oldW - newW) / 2)
    y = math.floor((oldH - newH) / 2)
  elseif anchor == "top_right" then
    x = oldW - newW
    y = 0
  elseif anchor == "bottom_left" then
    x = 0
    y = oldH - newH
  elseif anchor == "bottom_right" then
    x = oldW - newW
    y = oldH - newH
  end

  if newW == oldW and newH == oldH then
    return nothingChanged(params, {
      previousWidth = oldW, previousHeight = oldH, width = newW, height = newH,
      oldDimensions = { width = oldW, height = oldH }, newDimensions = { width = newW, height = newH },
      anchor = anchor, contentOffset = { x = 0, y = 0 }
    }, { x = 0, y = 0, width = newW, height = newH })
  end

  executeMcpMutation(function()
    app.command.CanvasSize{
      ui = false,
      bounds = Rectangle{ x = x, y = y, width = newW, height = newH }
    }
    app.refresh()
  end)

  local ox = -x
  if ox == 0 then ox = 0 end
  local oy = -y
  if oy == 0 then oy = 0 end

  return finishMutation(params, {
    previousWidth = oldW,
    previousHeight = oldH,
    width = newW,
    height = newH,
    oldDimensions = { width = oldW, height = oldH },
    newDimensions = { width = newW, height = newH },
    anchor = anchor,
    contentOffset = { x = ox, y = oy }
  }, "canvas", { x = 0, y = 0, width = newW, height = newH }, nil, true)
end

-- ------------------------------------------------------------------------------
-- What the server is told about the active sprite, and how commands run
-- ------------------------------------------------------------------------------
-- One transaction for several commands: all of them, or none.
handlers.run_together = function(params)
  local document = documents.active()
  if not document then error("No active sprite.") end
  if #params.steps < 1 or #params.steps > 4096 then error("Give between 1 and 4096 steps.") end
  local steps = { paint = true, fill = true, composite = true, structure = true }
  for index, step in ipairs(params.steps) do
    local contract = type(step) == "table" and type(step.command) == "string" and COMMAND_CONTRACT[step.command]
    if not contract or not steps[contract.access] or step.command == "run_together" then
      fail("INVALID_PARAMS", "Step " .. index .. " is not a command that can be done together with others.")
    end
    checkCommandParams(step.command, step.params or {})
  end

  local revision, results, failure = document.revision, listOf(), nil
  local spr, layer, frame = app.sprite, app.layer, documents.activeFrame()
  local unchanged = false
  local ok, transactionError = pcall(executeMcpMutation, function()
    for index, step in ipairs(params.steps) do
      local done, result = pcall(handlers[step.command], step.params or {})
      if not done then
        failure = result
        error("Step " .. index .. " failed.")
      end
      table.insert(results, result)
      local created = result.createdFrameNumber or result.newFrameNumber
      if created and created <= frame then frame = frame + 1 end
    end
    unchanged = document.revision == revision
    if unchanged then error("no step for the undo history") end
  end, params.label)
  -- The user goes on seeing the same drawing, whatever number it has now.
  pcall(function() app.layer = layer end)
  app.frame = math.min(frame, #spr.frames)
  -- The steps counted one by one, and nobody saw the sprite between them.
  document.revision = revision
  while #document.journal > 0 and document.journal[#document.journal].revision > revision do table.remove(document.journal) end
  if unchanged then return nothingChanged(params, { results = results }, rectToTable(spr.bounds)) end
  if not ok then error(failure or transactionError, 0) end
  return finishMutation(params, { results = results }, "animation", nil, nil, true)
end

handlers.reserve_document = function(params)
  if params.seconds < 1 or params.seconds > 600 then error("seconds must be between 1 and 600.") end
  documents.active().reservation = { client = documents.client, reason = params.reason, seconds = params.seconds, untilTime = os.time() + params.seconds }
  return { success = true, reason = params.reason, seconds = params.seconds, mark = documents.mark(documents.active()) }
end

handlers.release_document = function()
  local document = documents.active()
  local released = document.reservation ~= nil
  document.reservation = nil
  return { success = true, released = released }
end

function documents.activeFrame()
  return (app.sprite and app.frame) and app.frame.frameNumber or 1
end

function documents.describe(spr)
  return {
    filename = spr and spr.filename or "",
    width = spr and spr.width or 0,
    height = spr and spr.height or 0,
    colorMode = spr and getColorModeString(spr.colorMode) or "",
    layersCount = spr and #spr.layers or 0,
    framesCount = spr and #spr.frames or 0,
    activeLayer = activeLayerName(spr),
    activeLayerId = spr == app.sprite and activeLayerId() or "",
    activeFrame = documents.activeFrame()
  }
end

function documents.samePath(left, right)
  local function plain(value)
    value = app.fs.normalizePath(value)
    return app.fs.pathSeparator == "\\" and value:gsub("/", "\\"):lower() or value
  end
  return plain(left) == plain(right)
end

-- Tells every server when the active sprite, its revision, its frame, its layer or the list of
-- open sprites is not the one it knows. Nothing is sent when nothing changed.
function documents.report(fromUndo)
  local open, identifiers = {}, listOf()
  for _, spr in ipairs(app.sprites) do
    open[spr.id] = true
    table.insert(identifiers, documents.of(spr).id)
  end
  for id in pairs(documents.open) do
    if not open[id] then
      documents.open[id] = nil
      state.spriteListeners[id] = nil
    end
  end

  local spr, document = app.sprite, documents.active()
  local now = {
    documentId = document and document.id or JSON_NULL,
    revision = document and document.revision or 0,
    frame = documents.activeFrame(),
    layer = activeLayerId(),
    others = (spr and spr.filename or "") .. table.concat(identifiers, " ")
  }
  local known = state.reported
  if not state.ws or not state.authenticated then return end
  local event
  if known.documentId ~= now.documentId then event = "sprite_switched"
  elseif known.revision ~= now.revision then event = "revision_changed"
  elseif known.frame ~= now.frame then event = "frame_changed"
  elseif known.layer ~= now.layer then event = "layer_changed"
  elseif known.others ~= now.others then event = "documents_changed"
  else return end
  state.reported = now
  pcall(function()
    state.ws:sendText(bridgeJson.encode({
      event = event,
      data = {
        documentId = now.documentId,
        revision = now.revision,
        sessionId = state.sessionId,
        fromUndo = fromUndo or false,
        activeSprite = spr and documents.describe(spr) or JSON_NULL,
        openDocuments = identifiers
      }
    }))
  end)
end

function documents.watch(document)
  local spr = document.sprite
  local code = spr.events:on('change', function(ev)
    local fromUndo = ev and ev.fromUndo or false
    documents.recordStep(document, fromUndo)
    if state.isExecutingMcp then return end
    documents.advance(document, "external", 0, JSON_NULL, true, fromUndo and "external_undo" or "external_edit")
    if state.runningCommands == 0 then documents.report(fromUndo) end
  end)
  state.spriteListeners[spr.id] = { spr = spr, code = code }
  -- The user may save with another name and close the editor right after it.
  pcall(function() spr.events:on('filenamechange', function() documents.report() end) end)
end

-- Painting that the user sees being done: a few pixels at each tick of a timer, so that the editor
-- goes on answering. Each tick is a small step of the undo history, so the sprite is always whole,
-- also when it is saved, closed or changed by the user in the middle. In the end all the steps
-- become one. One painting at a time.
local LATER = {}
local MAX_PAINTING_MS = 6000
-- Undoing takes some time for each step. Joined at every few ticks, the end does not hold the editor.
local TICKS_TO_JOIN = 16

local function asPainter(painting, run)
  local command, client = state.runningCommand, documents.client
  local nested = state.isExecutingMcp
  state.runningCommand, documents.client, state.isExecutingMcp = painting.command, painting.client, true
  local ok, result = pcall(run)
  state.runningCommand, documents.client, state.isExecutingMcp = command, client, nested
  if not ok then error(result, 0) end
  return result
end

function documents.startPainting(params, spr, layer, frame, cel, edit)
  local steps = {}
  for _, change in ipairs(edit.changes) do steps[#steps + 1] = { x = change.x, y = change.y, width = 1, native = change.native } end
  for _, run in ipairs(edit.runs or {}) do steps[#steps + 1] = { x = run.x, y = run.y, width = run.width, native = edit.native } end
  local ticks = math.min(edit.count, math.max(1, MAX_PAINTING_MS // params.intervalMs))
  local painting = {
    params = params, sprite = spr, layer = layer, frame = frame, cel = cel, edit = edit, steps = steps,
    command = state.runningCommand, client = documents.client, request = documents.request,
    width = spr.width, height = spr.height, colorMode = spr.colorMode, recent = {}, tail = {}, ticks = 0,
    painted = 0, perTick = math.ceil(edit.count / ticks), index = 1, offset = 0, planned = ticks * params.intervalMs, since = os.time(),
    mark = documents.mark(documents.of(spr)), approximations = approximations
  }
  -- The cel gets its final size first. The pixels come after it.
  painting.canvas = asPainter(painting, function()
    return executeMcpMutation(function()
      return applyPixelEdit(spr, layer, frame, cel, { changes = {}, count = edit.count, minX = edit.minX, minY = edit.minY, maxX = edit.maxX, maxY = edit.maxY })
    end)
  end)
  documents.painting = painting
  painting.joined = documents.mark(documents.of(spr))
  painting.timer = Timer{ interval = params.intervalMs / 1000, ontick = function() documents.paintTick() end }
  painting.timer:start()
  return LATER
end

function documents.endPainting(ok, result)
  local painting = documents.painting
  documents.painting = nil
  pcall(function() painting.timer:stop() end)
  if ok then
    local done, problem = pcall(function()
      if painting.params.returnPreview then addPreview(result, painting.sprite, painting.frame.frameNumber) end
      return asPainter(painting, function() return documents.complete(result, painting.approximations, documents.of(painting.sprite), painting.layerId, painting.frameNumber) end)
    end)
    if not done then ok, result = false, problem end
  end
  cycle.finish(painting.entry, ok, result)
  documents.report()
  pcall(app.refresh)
  if documents.tellPainting then documents.tellPainting() end
  documents.deliver(painting.request, ok, ok and result or describeError(result))
end

-- Draws on the image of the cel, which keeps only the changed part in the history.
local function paintRuns(painting, runs)
  local cel = painting.canvas
  local origin, width, height = cel.position, cel.image.width, cel.image.height
  local part, left, top, right, bottom, count = {}, nil, nil, nil, nil, 0
  local function draw()
    if #part == 0 then return end
    if left < origin.x or top < origin.y or right >= origin.x + width or bottom >= origin.y + height then
      -- The user made the cel smaller.
      local edit = { changes = {}, minX = left, minY = top, maxX = right, maxY = bottom }
      for _, run in ipairs(part) do
        for x = run.x, run.x + run.width - 1 do edit.changes[#edit.changes + 1] = { x = x, y = run.y, native = run.native } end
      end
      applyPixelEdit(painting.sprite, painting.layer, painting.frame, cel, edit)
      origin, width, height = cel.position, cel.image.width, cel.image.height
    else
      local patch = Image(cel.image, Rectangle(left - origin.x, top - origin.y, right - left + 1, bottom - top + 1))
      for _, run in ipairs(part) do patch:clear(Rectangle(run.x - left, run.y - top, run.width, 1), run.native) end
      cel.image:drawImage(patch, Point(left - origin.x, top - origin.y), 255, BlendMode.SRC)
    end
    part, left, top, right, bottom, count = {}, nil, nil, nil, nil, 0
  end
  for _, run in ipairs(runs) do
    local last = run.x + run.width - 1
    if left and (math.max(right, last) - math.min(left, run.x) + 1) * (math.max(bottom, run.y) - math.min(top, run.y) + 1) > 256 + 8 * (count + run.width) then draw() end
    part[#part + 1] = run
    left, top = math.min(left or run.x, run.x), math.min(top or run.y, run.y)
    right, bottom, count = math.max(right or last, last), math.max(bottom or run.y, run.y), count + run.width
  end
  draw()
end

-- Paints the next `count` pixels.
local function paintNext(painting, count)
  local taken = {}
  while count > 0 and painting.index <= #painting.steps do
    local step = painting.steps[painting.index]
    local width = math.min(count, step.width - painting.offset)
    local x = step.x + painting.offset
    taken[#taken + 1] = { x = x, y = step.y, width = width, native = step.native }
    painting.recent[#painting.recent + 1] = taken[#taken]
    painting.offset, painting.painted, count = painting.offset + width, painting.painted + width, count - width
    if painting.offset == step.width then painting.index, painting.offset = painting.index + 1, 0 end
  end
  paintRuns(painting, taken)
end

-- Runs with the sprite of the painting active, as undoing needs, and goes back to the one of the user.
local function withSprite(spr, run)
  local shown = app.sprite
  local layer, frame = app.layer, app.frame and app.frame.frameNumber
  if shown ~= spr then app.sprite = spr end
  local ok, result = pcall(run)
  if app.sprite ~= shown then app.sprite = shown end
  pcall(function() app.layer = layer end)
  pcall(function() app.frame = math.min(frame, #shown.frames) end)
  if not ok then error(result, 0) end
  return result
end

-- Undoing leaves "Undid" in the status bar, which is about how it is painted and not about what was
-- done. This says it over that.
local function sayPainted(painting, ended)
  local all = painting.edit.count
  pcall(app.tip, ended or "MCP: painting, " .. painting.painted .. " of " .. all .. " pixels", 1)
end

-- Undoing would show a message each time, and take the user to the frame of the step. Without that
-- it is also three times faster.
local function quietly(run)
  local undo = app.preferences.undo
  local message, moves = undo.show_tooltip, undo.goto_modified
  undo.show_tooltip, undo.goto_modified = false, false
  local ok, result = pcall(run)
  undo.show_tooltip, undo.goto_modified = message, moves
  if not ok then error(result, 0) end
  return result
end

-- How many steps there are after a mark. None is known when some were dropped by a limit in the size of the history.
local function stepsAfter(painting, mark)
  local known, count = pcall(documents.since, documents.of(painting.sprite), mark)
  return known and count or nil
end

-- Takes back the steps of the painting that are still on top of the history. Answers whether that was all.
local function takeBack(painting, mark)
  return withSprite(painting.sprite, function() return quietly(function()
    local document = documents.of(painting.sprite)
    local count = stepsAfter(painting, mark or painting.mark)
    if not count then return false end
    while count > 0 do
      local steps, position = documents.steps(document)
      if steps[position].client ~= painting.client or steps[position].command ~= painting.command then return false end
      asPainter(painting, function() app.undo() end)
      count = count - 1
    end
    return true
  end) end)
end

local function redoOwn(painting)
  quietly(function()
    while true do
      local steps, position = documents.steps(documents.of(painting.sprite))
      local step = steps[position + 1]
      if not step or step.undoneBy ~= painting.client or step.command ~= painting.command then return end
      app.redo()
    end
  end)
end

-- Makes one step of the ones of the last ticks.
local function joinRecent(painting)
  local document = documents.of(painting.sprite)
  local meanwhile = false
  if stepsAfter(painting, painting.joined) ~= 0 then
    if takeBack(painting, painting.joined) then
      executeMcpMutation(function() paintRuns(painting, painting.recent) end, painting.command)
    else
      redoOwn(painting)
      -- Somebody else changed the sprite, or the history is full. What comes from here on still can be one step.
      meanwhile = true
      painting.others = painting.others or stepsAfter(painting, painting.joined) ~= nil
    end
  end
  if meanwhile then painting.base, painting.tail = documents.mark(document), {} else table.move(painting.recent, 1, #painting.recent, #painting.tail + 1, painting.tail) end
  painting.joined, painting.recent = documents.mark(document), {}
end

-- Paints what is left at once, and makes one step of everything.
function documents.finishPainting()
  local painting = documents.painting
  local spr, edit = painting.sprite, painting.edit
  withSprite(spr, function()
    asPainter(painting, function()
      joinRecent(painting)
      paintNext(painting, edit.count)
      if painting.base then
        joinRecent(painting)
        if (stepsAfter(painting, painting.base) or 0) > 1 and takeBack(painting, painting.base) then
          executeMcpMutation(function() paintRuns(painting, painting.tail) end, painting.command)
        end
      end
    end)
  end)
  local alone = not painting.base and takeBack(painting)
  if alone then
    withSprite(spr, function()
      asPainter(painting, function()
        executeMcpMutation(function() applyPixelEdit(spr, painting.layer, painting.frame, painting.cel, edit) end, painting.command)
      end)
    end)
  end
  sayPainted(painting, "MCP: painted " .. edit.count .. " pixels")
  local bounds = editBounds(edit)
  documents.advance(documents.of(spr), "pixels", edit.count, bounds, false, "mcp_mutation", painting.layer, painting.frame)
  local result = wroteTo(spr, painting.layer, painting.frame, { pixelsModified = edit.count, pixelsChanged = edit.count, bounds = bounds })
  if not alone then
    result.undoSteps = stepsAfter(painting, painting.mark)
    if painting.others then result.warnings = { "The user changed the sprite while it was being painted. Look at it before going on." } end
  end
  documents.endPainting(true, result)
end

function documents.cancelPainting(reason)
  local painting = documents.painting
  local painted, alone = painting.painted, takeBack(painting)
  sayPainted(painting, "MCP: the painting was stopped")
  if not alone then documents.advance(documents.of(painting.sprite), "pixels", painted, editBounds(painting.edit), true, "mcp_mutation") end
  documents.endPainting(false, {
    code = "PAINTING_STOPPED",
    message = reason .. " " .. (alone and "What was painted was taken back." or "Part of what was painted stays: look at the sprite."),
    details = { painted = painted, total = painting.edit.count, takenBack = alone }
  })
end

function documents.paintTick()
  local painting = documents.painting
  if not painting or painting.busy then return end
  if painting.paused then painting.waiting = painting.waiting or os.time() return end
  painting.busy = true
  local ok, problem = pcall(function()
    local open = false
    for _, spr in ipairs(app.sprites) do open = open or spr == painting.sprite end
    if not open then
      return documents.endPainting(false, { code = "DOCUMENT_CLOSED", message = "The sprite was closed while it was being painted." })
    end
    -- A stroke of the user would take in what is painted during it.
    if app.sprite and documents.userIsDrawing(app.sprite) then painting.waiting = painting.waiting or os.time() return end
    if painting.waiting then painting.since, painting.waiting = painting.since + os.time() - painting.waiting, nil end
    local spr = painting.sprite
    if spr.width ~= painting.width or spr.height ~= painting.height or spr.colorMode ~= painting.colorMode then
      painting.stop = "The size or the color mode of the sprite changed in the middle of the painting."
    end
    if painting.stop then return documents.cancelPainting(painting.stop) end
    -- In a tab that is not shown there is nobody to see it.
    if painting.painted >= painting.edit.count or app.sprite ~= spr then return documents.finishPainting() end
    -- On a busy computer the ticks come late. More than a second behind, it paints more in each one.
    local due = painting.edit.count * (os.time() - painting.since - 1) * 1000 // painting.planned
    asPainter(painting, function()
      paintNext(painting, math.max(painting.perTick, due - painting.painted))
      painting.ticks = painting.ticks + 1
      if painting.ticks % TICKS_TO_JOIN == 0 then
        joinRecent(painting)
        sayPainted(painting)
      end
    end)
    if documents.tellPainting then documents.tellPainting() end
    app.refresh()
  end)
  painting.busy = false
  if not ok and documents.painting == painting then
    local tried, alone = pcall(takeBack, painting)
    if not (tried and alone) then
      pcall(function() documents.advance(documents.of(painting.sprite), "pixels", painting.painted, editBounds(painting.edit), true, "mcp_mutation") end)
    end
    documents.endPainting(false, problem)
  end
end

handlers.control_painting = function(params)
  local painting = documents.painting
  if not painting then return { success = true, active = false } end
  if params.action ~= "status" then
    if painting.client ~= documents.client then error("This painting is of another conversation.") end
    if params.action == "cancel" then painting.stop, painting.paused = "The painting was cancelled.", false
    else painting.paused = params.action == "pause" end
    if documents.tellPainting then documents.tellPainting() end
  end
  return {
    success = true, active = true, painted = painting.painted, total = painting.edit.count, paused = painting.paused == true,
    documentId = documents.of(painting.sprite).id
  }
end

documents.finishBefore = {
  Exit = true, SpriteSize = true, CanvasSize = true, CropSprite = true, AutocropSprite = true, ChangePixelFormat = true, Rotate = true, Flip = true
}

-- What the user does in the editor meanwhile. Undoing stops the painting instead of taking pieces of
-- it, and what goes to a file is finished first.
function documents.beforeUserCommand(event)
  local painting = documents.painting
  if not painting or state.isExecutingMcp or painting.busy or app.sprite ~= painting.sprite then return end
  if event.name == "Undo" then
    painting.stop, painting.paused = "The user stopped the painting.", false
    event.stopPropagation()
  elseif documents.finishBefore[event.name] or event.name:find("^Save") or event.name:find("^Close") or event.name:find("^Export") then
    painting.busy = true
    pcall(documents.finishPainting)
    painting.busy = false
  end
end

-- A number for what a picture shows. What is under a pixel that is not seen does not count. Of a large
-- one, the file is what is compared, because going over its pixels would hold the editor.
local function hashOf(image)
  local seen = image.width * image.height <= 1048576
  local text = seen and image.bytes or pngBase64Of(function(path) image:saveAs(path) end)
  local hash = -3750763034362895579
  local whole = #text // 8 * 8
  for at = 1, whole, 8 do
    local two = string.unpack("<i8", text, at)
    if seen then
      if two & 0xff000000 == 0 then two = two & ~0xffffffff end
      if two >> 56 == 0 then two = two & 0xffffffff end
    end
    hash = (hash ~ two) * 1099511628211
  end
  for at = whole + 1, #text, 4 do
    local one = seen and string.unpack("<I4", text, at) or text:byte(at)
    hash = (hash ~ (seen and one >> 24 == 0 and 0 or one)) * 1099511628211
  end
  return string.format("%016x", hash)
end

-- The commands that join, erase or copy art have to say why.
cycle.needsIntention = {
  merge_down_layer = true, flatten_layers = true, delete_layer = true, delete_frame = true, delete_cel = true, copy_cel = true, move_cel = true
}

local function said(text, least)
  return type(text) == "string" and #text:gsub("%s", "") >= least
end

-- A new cel full of a color is a painting like any other. So is a copy to another layer: a stamp on many
-- layers would draw anything without a look. To another frame of its layer, it is animation.
function cycle.accessOf(command, params)
  if command == "create_cel" and params.color and parseHexRgba(params.color).a > 0 then return "fill" end
  if command == "copy_cel" and app.sprite
    and resolveAnyLayer(app.sprite, params, "sourceLayerName", "sourceLayerIndex") ~= resolveAnyLayer(app.sprite, params, "targetLayerName", "targetLayerIndex") then return "fill" end
  return COMMAND_CONTRACT[command].access
end

-- Before a command that paints. Answers with what to note when it ends.
function cycle.begin(command, params, access)
  if not cycle.on or state.isExecutingMcp then return nil end
  if command == "run_together" then
    access = nil
    for index, step in ipairs(params.steps) do
      if type(step) == "table" and COMMAND_CONTRACT[step.command] then
        local own = step.params or {}
        local kind = cycle.accessOf(step.command, own)
        if kind == "paint" or kind == "fill" or kind == "composite" then access = "mixed" end
        if cycle.needsIntention[step.command] and not said(own.intention, 3) and not said(params.intention, 3) then
          fail("INTENTION_REQUIRED", "Nothing was done: step " .. index .. ", " .. step.command .. ", needs to say in 'intention' why it changes the art that is there.")
        end
      end
    end
    if not access then return nil end
  end
  if access == "composite" or access == "mixed" then
    fail("NOT_IN_STEPS", "Nothing was done: this paints whole frames in one go, and this sprite is painted in steps. Paint it with observe_painting and paint_intervention, a part at a time. "
      .. "Only the user can turn that off, in the window of the extension in Aseprite.")
  end
  if cycle.needsIntention[command] and not said(params.intention, 3) then
    fail("INTENTION_REQUIRED", "Nothing was done: say in 'intention' why this changes the art that is there.")
  end
  if access ~= "paint" and access ~= "fill" then return nil end

  local document, given = documents.active(), cycle.given[documents.client]
  local function again(why)
    fail("OBSERVE_FIRST", "Nothing was done: " .. why .. " Look at the sprite with observe_painting, and decide from that picture. Its answer has the authorization for one intervention.",
      { limits = cycle.limits })
  end
  if not params.authorization then again("this sprite is painted in steps, and '" .. command .. "' came without an authorization.") end
  if not given or given.authorization ~= params.authorization then again("this authorization does not count any more: each one is for a single intervention, and only the last one given counts.") end
  if not document or given.document ~= document.id then again("the authorization is for another sprite.") end
  if given.revision ~= document.revision then again("the sprite changed after that picture.") end
  if not said(params.intention, 3) then fail("INTENTION_REQUIRED", "Nothing was done: say in 'intention' what this intervention is for. The authorization still counts.") end

  if command ~= "set_tile_pixels" then
    local name, index, number = "layerName", "layerIndex", "frameNumber"
    if command == "copy_cel" then name, index, number = "targetLayerName", "targetLayerIndex", "targetFrame" end
    if params[name] == nil and params[index] == nil then params[name] = given.layer end
    if params[number] == nil then params[number] = given.frame end
    if layerId(resolveAnyLayer(document.sprite, params, name, index)) ~= given.layer or params[number] ~= given.frame then
      again("the authorization is for layer '" .. given.layerName .. "' and frame " .. given.frame .. ".")
    end
  end
  cycle.given[documents.client] = nil
  -- What is undone leaves the history with the next change.
  cycle.settle(document)
  return {
    command = command, access = access, client = documents.client, document = document, given = given, mark = documents.mark(document),
    intention = params.intention, pass = params.pass
  }
end

-- After it. What changed nothing gives the authorization back, unless the user stopped it.
function cycle.finish(entry, ok, result)
  if not entry then return end
  local document = entry.document
  if ok and result.changed ~= false and (result.pixelsChanged or result.tilesChanged) ~= 0 then
    local list = document.interventions or {}
    document.interventions = list
    document.interventionCount = (document.interventionCount or 0) + 1
    local note = {
      number = document.interventionCount, tool = entry.command, intention = entry.intention, pass = entry.pass,
      observed = { revision = entry.given.revision, hash = entry.given.hash }, revision = document.revision,
      layer = entry.given.layerName, frameNumber = entry.given.frame, pixelsChanged = result.pixelsChanged, tilesChanged = result.tilesChanged,
      bounds = result.bounds, at = os.time()
    }
    local steps, position = documents.steps(document)
    while position > 1 and steps[position].client ~= entry.client do position = position - 1 end
    list[#list + 1] = { note = note, client = entry.client, mark = entry.mark, serial = steps[position] and steps[position].serial }
    if #list > MAX_INTERVENTIONS then table.remove(list, 1) end
    -- Only who got this answer can say something about its picture.
    note.resultId = string.format("%05d", math.random(0, 99999))
    result.intervention = { number = note.number, resultId = note.resultId,
      next = "Look at the picture. Then call observe_painting with the resultId, which is the number written under it, what you see there and your decision, or undo_intervention." }
    if not result.preview then addPreview(result, document.sprite, math.min(entry.given.frame, #document.sprite.frames)) end
    if hashOf(renderFrameImage(document.sprite, math.min(entry.given.frame, #document.sprite.frames))) == entry.given.hash then
      result.intervention.hidden = true
      result.warnings = result.warnings or listOf()
      table.insert(result.warnings, "Nothing of this shows in the picture: something covers it, or it is transparent. Decide with what the picture shows, or take it back.")
    end
  elseif document.revision == entry.given.revision and (ok or result.code ~= "PAINTING_STOPPED") and not cycle.given[entry.client] then
    cycle.given[entry.client] = entry.given
  end
end

-- Finds out which interventions are in the sprite now, by the undo history. Those that left the history
-- stay as they were. What was taken back and came back by redoing is a result that nobody evaluated.
function cycle.settle(document)
  local steps, position = documents.steps(document)
  local there = {}
  for index, step in ipairs(steps) do there[step.serial] = index <= position end
  for _, record in ipairs(document.interventions or {}) do
    if there[record.serial] ~= nil then record.away = not there[record.serial] end
    if record.note.decision == "undo" and not record.away then record.note.decision, record.note.evaluation = nil, nil end
  end
end

-- The last intervention of this conversation, or the last one that still has to be evaluated.
function cycle.lastOf(document, client, owed)
  for index = #(document.interventions or {}), 1, -1 do
    local record = document.interventions[index]
    if record.client == client and (not owed or not record.note.decision) then return record end
  end
end

-- The picture that a decision is made from, and the authorization for one intervention.
handlers.observe_painting = function(params)
  local document = documents.active()
  if not document then error("No active sprite open in Aseprite.") end
  if documents.painting then fail("PAINTING", "A painting is going on. Wait for it to end, and look at the result.") end
  cycle.settle(document)
  local spr, owed = document.sprite, cycle.lastOf(document, documents.client, true)
  local layer, frame = resolveTargetLayer(spr, params), resolveTargetFrame(spr, params.frameNumber)
  local shown = layer
  while cycle.on and shown ~= spr do
    if not shown.isVisible then
      fail("LAYER_HIDDEN", "Nothing was done: '" .. shown.name .. "' is hidden, so no picture would show what is painted on '" .. layer.name .. "'. Show it with set_layer_visibility, or choose another layer.")
    end
    shown = shown.parent
  end
  local function again(why)
    local note = owed.note
    fail("EVALUATION_REQUIRED", why .. " Here is the picture of intervention " .. note.number .. " again. Send its 'resultId', which is the number written under it, what the picture shows, in 'evaluation', "
      .. "and what you decided, in 'decision': continue, or correct. To take it back, use undo_intervention.",
      { intervention = note.number, resultId = note.resultId, bounds = note.bounds, frameNumber = math.min(note.frameNumber, #spr.frames) })
  end
  if owed then
    if not params.resultId or not said(params.evaluation, 10) or not params.decision then again("Say first what you see in your last result.") end
    if params.resultId ~= owed.note.resultId then again("'" .. params.resultId .. "' is not the number of this result.") end
    for _, other in ipairs(document.interventions) do
      if other.note.evaluation == params.evaluation then again("That is word for word what was said of intervention " .. other.note.number .. ". Say what this one shows.") end
    end
    owed.note.evaluation, owed.note.decision = params.evaluation, params.decision
    owed = cycle.lastOf(document, documents.client, true)
    if owed then again("There is one more that nobody evaluated.") end
  end
  local picture = renderFrameImage(spr, frame.frameNumber)
  local result, hash = addPicture({}, picture), hashOf(picture)
  local authorization = string.format("%08x%08x", math.random(0, 0xffffffff), math.random(0, 0xffffffff))
  local given = { authorization = authorization, document = document.id, revision = document.revision, layer = layerId(layer), layerName = layer.name, frame = frame.frameNumber, hash = hash }
  cycle.given[documents.client] = given
  result.authorization = cycle.on and authorization or nil
  result.layer, result.layerId, result.frameNumber, result.hash = layer.name, given.layer, given.frame, hash
  result.steps, result.limits = cycle.on, cycle.on and cycle.limits or nil
  local recent = document.interventions and document.interventions[#document.interventions]
  recent = recent and recent.note
  if recent and recent.frameNumber == given.frame and recent.bounds then result.lastChange = { number = recent.number, bounds = recent.bounds } end
  return result
end

-- Takes back the last intervention of this conversation, and shows the sprite without it.
handlers.undo_intervention = function(params)
  local document = documents.active()
  if document then cycle.settle(document) end
  local last = document and cycle.lastOf(document, documents.client)
  if not last or last.note.decision == "undo" then error("There is no intervention of yours to undo in this sprite.") end
  if params.evaluation and params.resultId ~= last.note.resultId then
    fail("EVALUATION_REQUIRED", "Nothing was undone: an evaluation needs the 'resultId', the number written under the picture of intervention " .. last.note.number .. ". Send both, or none.")
  end
  local result = handlers.undo({ mark = last.mark })
  last.note.decision, last.note.evaluation, last.away = "undo", params.evaluation, true
  result.intervention = { number = last.note.number, next = "Look at the sprite with observe_painting before the next one." }
  addPreview(result, document.sprite, math.min(last.note.frameNumber, #document.sprite.frames))
  return result
end

handlers.get_painting_log = function(params)
  local document = documents.active()
  if not document then error("No active sprite open in Aseprite.") end
  cycle.settle(document)
  local all, list = document.interventions or {}, listOf()
  for index = math.max(1, #all - (params.limit or 50) + 1), #all do
    local entry = {}
    for name, value in pairs(all[index].note) do if name ~= "resultId" then entry[name] = value end end
    if all[index].away then entry.undone = true end
    table.insert(list, entry)
  end
  return { success = true, steps = cycle.on, limits = cycle.limits, total = document.interventionCount or 0, interventions = list }
end

local runCommand

-- The editor only gives a turn to another command while the first one waits in a window. Until
-- the user answers it, the sprites can be looked at and nothing else.
local function runWhileWaiting(command, params, access, wanted, client)
  if COMMAND_CONTRACT[command].access ~= "read" then
    fail("EDITOR_WAITING", "Nothing was done: Aseprite has a window open by '" .. state.runningCommand .. "' that waits for the user. Ask them to look at Aseprite, and try again after it.")
  end
  local running = { state.runningCommand, documents.client, documents.wanted, approximations }
  local ok, result = pcall(runCommand, command, params, access, wanted, client, true)
  state.runningCommand, documents.client, documents.wanted, approximations = table.unpack(running, 1, 4)
  if not ok then error(result, 0) end
  if command == "aseprite_status" then result.waitingFor = state.runningCommand end
  return result
end

runCommand = function(command, params, access, wanted, client, whileWaiting)
  if state.runningCommands > 0 and not whileWaiting then return runWhileWaiting(command, params, access, wanted, client) end
  documents.client = client or "daemon"
  state.runningCommand = command
  checkCommandParams(command, params)
  requireAccess(command, params, access)
  documents.check(command, params, wanted)
  if not whileWaiting then documents.waitForUser(command, COMMAND_CONTRACT[command].access) end
  local painting = documents.painting
  if painting and COMMAND_CONTRACT[command].access ~= "read" and command ~= "reserve_document" and command ~= "release_document" then
    fail("PAINTING", "Nothing was done: a painting is going on (" .. painting.painted .. " of " .. painting.edit.count .. " pixels). Wait for it to end.",
      { painted = painting.painted, total = painting.edit.count, paused = painting.paused == true })
  end
  local entry = cycle.begin(command, params, cycle.accessOf(command, params))
  local working = documents.active()
  local given, revision = cycle.given[documents.client], working and working.revision
  approximations = { reported = {}, seen = {}, count = 0 }
  state.runningCommands = state.runningCommands + 1
  documents.wanted = type(wanted) == "table" and wanted or nil
  local layer, frame = activeLayerId(), documents.activeFrame()
  cycle.current = entry
  local ok, result = pcall(handlers[command], params)
  cycle.current = nil
  documents.wanted = nil
  if ok and result == LATER then
    state.runningCommands = state.runningCommands - 1
    documents.painting.layerId, documents.painting.frameNumber, documents.painting.entry = layer, frame, entry
    return LATER
  end
  cycle.finish(entry, ok, result)
  -- Selecting changes no art: what was seen is still what is there.
  if given and working and COMMAND_CONTRACT[command].access == "context" and given.document == working.id and given.revision == revision then given.revision = working.revision end
  state.runningCommands = state.runningCommands - 1
  local document = documents.active()
  if document and document.reservation and document.reservation.client == documents.client then
    document.reservation.untilTime = math.max(document.reservation.untilTime, os.time() + document.reservation.seconds)
  end
  if document then document.shownLayers = documents.shownLayers(document.sprite) end
  -- Before the answer, so that the server already knows the sprite when it gets it.
  documents.report()
  if not ok then error(result, 0) end
  return documents.complete(result, approximations, document, layer, frame, whileWaiting)
end

-- What every answer has: the sprite, its revision and where the user is.
function documents.complete(result, approximated, document, layer, frame, whileWaiting)
  if approximated.count > 0 then
    result.approximatedColors = approximated.reported
    result.approximatedColorCount = approximated.count
  end
  if result.documentId == nil then
    result.documentId = document and document.id or JSON_NULL
    result.revision = document and document.revision or 0
  end
  if document and document == documents.active() then
    result.active = {
      layer = activeLayerId(), layerName = activeLayerName(document.sprite), frame = documents.activeFrame(),
      moved = activeLayerId() ~= layer or documents.activeFrame() ~= frame,
      userDrawing = not whileWaiting and documents.userIsDrawing(document.sprite) or nil
    }
  end
  return result
end

-- What became of the last changes that were asked for. No answer reaches the server when the time or
-- the connection ends in the middle, so it asks again, and gets this instead of a second change.
documents.operations = { known = {}, order = {}, startedAt = os.time() }

function documents.rememberOperation(id, operation)
  local operations = documents.operations
  if not operations.known[id] then
    table.insert(operations.order, id)
    if #operations.order > 256 then operations.known[table.remove(operations.order, 1)] = nil end
  end
  operations.known[id] = operation
end

-- Runs a request, and answers with `success` and the result or the error.
function documents.answer(req)
  local id = type(req.operation) == "string" and req.operation or nil
  local known = id and documents.operations.known[id]
  if known and known.status == "cancelled" then
    return false, { code = "CANCELLED", message = "Nothing was done: the request was cancelled." }
  elseif known and known.status == "running" then
    return false, { code = "EDITOR_WAITING", message = "This is already being done." }
  elseif known and known.status ~= "waiting" then
    return known.status == "done", known.result or known.error
  end
  if id then documents.rememberOperation(id, { status = "running", client = req.client }) end
  documents.request = req
  local ok, result = pcall(runCommand, req.command, req.params or {}, req.access, req.document, req.client)
  documents.request = nil
  if result == LATER then return nil, LATER end
  if not ok then result = describeError(result) end
  documents.keepResult(id, req, ok, result)
  return ok, result
end

function documents.keepResult(id, req, ok, result)
  if not id then return end
  if ok then
    -- Pictures are large, and may be asked for again.
    local kept = {}
    for name, value in pairs(result) do kept[name] = value end
    if kept.preview or kept.pngBase64 then
      kept.preview, kept.pngBase64, kept.previewError = nil, nil, "The change was made. Its preview was lost: read the sprite."
    end
    documents.rememberOperation(id, { status = "done", client = req.client, result = kept })
  elseif result.code == "USER_DRAWING" or result.code == "PAINTING" then
    -- The daemon asks again with the same one.
    documents.operations.known[id].status = "waiting"
  else
    documents.rememberOperation(id, { status = "failed", client = req.client, error = result })
  end
end

function documents.send(req, success, result)
  local text = bridgeJson.encode({ id = req.id, success = success, [success and "result" or "error"] = result })
  if #text > MAX_MESSAGE_BYTES then
    -- The server closes the connection of everybody when a message is too large.
    local problem = "The answer has " .. #text // 1048576 .. " MB, and does not fit in a message. Ask for a smaller part."
    local response = { id = req.id, success = false, error = { code = "RESPONSE_TOO_LARGE", message = problem } }
    if req.operation and success then
      response = { id = req.id, success = true, result = { success = true, changed = result.changed, bounds = result.bounds, previewError = problem,
        documentId = result.documentId, revision = result.revision, active = result.active } }
    end
    text = bridgeJson.encode(response)
  end
  pcall(function() state.ws:sendText(text) end)
end

-- The answer of a painting, when it ends.
function documents.deliver(req, success, result)
  documents.keepResult(req.operation, req, success, result)
  documents.send(req, success, result)
end

handlers.get_operation = function(params)
  local operation = documents.operations.known[params.operation]
  if not operation or operation.client ~= documents.client then
    return { success = true, status = "unknown", startedAt = documents.operations.startedAt }
  end
  local painting = documents.painting
  return {
    success = true, status = operation.status == "waiting" and "unknown" or operation.status,
    painting = painting and painting.request.operation == params.operation and handlers.control_painting({ action = "status" }) or nil,
    result = operation.result, error = operation.error, startedAt = documents.operations.startedAt
  }
end

handlers.cancel_operation = function(params)
  local operation = documents.operations.known[params.operation]
  if operation and operation.client ~= documents.client then error("This operation is not yours.") end
  local painting = documents.painting
  if painting and painting.request.operation == params.operation then
    painting.stop, painting.paused = "The painting was cancelled.", false
  end
  if operation and operation.status ~= "waiting" then return { success = true, status = operation.status } end
  documents.rememberOperation(params.operation, { status = "cancelled", client = documents.client })
  return { success = true, status = "cancelled" }
end

-- ------------------------------------------------------------------------------
-- UI Status Indicator & WebSocket Client Initializer
-- ------------------------------------------------------------------------------
local initWebSocket

-- The window only shows the connection. Closing it does not end anything.
local window = {}

function window.tell(text)
  state.statusText = text
  if state.dialog then state.dialog:modify{ id = "status_lbl", text = text } end
end

local function stopReconnectFallback()
  if state.reconnectTimer then
    pcall(function() state.reconnectTimer:stop() end)
    state.reconnectTimer = nil
  end
end

local function stopDeferredSocketClose()
  if state.socketStopTimer then
    pcall(function() state.socketStopTimer:stop() end)
    state.socketStopTimer = nil
  end
end

local function stopBridgeHealthCheck()
  if state.healthTimer then
    pcall(function() state.healthTimer:stop() end)
    state.healthTimer = nil
  end
end

-- Windows where a person decides about art. What they show comes ready from the server, which also keeps the
-- receipt, so nothing that happens in the editor meanwhile changes what is being judged.
local approvals = { open = nil, answers = {}, order = {} }

-- The sheet comes as PNG, which only a file can bring into the editor.
function approvals.readSheet(encoded)
  local alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
  local values = {}
  for index = 1, #alphabet do values[alphabet:byte(index)] = index - 1 end
  local parts, clean = {}, encoded:gsub("=+$", "")
  for index = 1, #clean, 4 do
    local a, b, c, d = clean:byte(index, index + 3)
    local group = (values[a] << 18) | (values[b or 65] << 12) | (values[c or 65] << 6) | values[d or 65]
    parts[#parts + 1] = string.char(group >> 16, (group >> 8) & 255, group & 255):sub(1, d and 3 or (c and 2 or 1))
  end
  local path = app.fs.joinPath(app.fs.tempPath, string.format("ase_mcp_review_%d_%d.png", os.time(), math.random(100000, 999999)))
  local file = io.open(path, "wb")
  if not file then error("The art could not be prepared for the window.") end
  file:write(table.concat(parts))
  file:close()
  local image = Image{ fromFile = path }
  os.remove(path)
  if not image then error("The art could not be prepared for the window.") end
  return image
end

function approvals.remember(id, answer)
  if not approvals.answers[id] then
    table.insert(approvals.order, id)
    if #approvals.order > 200 then approvals.answers[table.remove(approvals.order, 1)] = nil end
  end
  approvals.answers[id] = answer
end

-- What the window needs to show a line of text. Letters join and stack in some languages, so only a whole line tells
-- its size, and a window that was never shown can tell it.
function approvals.sizeOfLine(text)
  local ok, size = pcall(function()
    local dlg = Dialog("")
    dlg:label{ text = text }
    return dlg.sizeHint
  end)
  if ok and size then return size.width, size.height end
  return 14 * utf8.len(text) + 14, 27
end

-- Text in lines that fit in the window. A longer line would make the window wider than the screen, and push the
-- buttons out of it.
function approvals.wrap(text, width, most)
  local letters, lines, first = {}, {}, 1
  for _, code in utf8.codes(text) do letters[#letters + 1] = utf8.char(code) end
  -- The space around the text is the same for every line.
  local full = width + approvals.sizeOfLine(string.rep("x", 200)) - (approvals.sizeOfLine(string.rep("x", 400)) - approvals.sizeOfLine(string.rep("x", 200)))
  local function line(last) return table.concat(letters, "", first, last) end
  while first <= #letters and #lines ~= most do
    local last, tooLong = first, #letters + 1
    while tooLong - last > 1 do
      local middle = (last + tooLong) // 2
      if approvals.sizeOfLine(line(middle)) <= full then last = middle else tooLong = middle end
    end
    if last < #letters and letters[last + 1] ~= " " then
      for place = last, first + 1, -1 do
        if letters[place] == " " then last = place - 1 break end
      end
    end
    lines[#lines + 1] = line(last)
    first = last + 1
    while letters[first] == " " do first = first + 1 end
  end
  if first <= #letters then
    for _, rest in ipairs(approvals.wrap("(o texto continua; peça ao agente para ler o resto)", width)) do lines[#lines + 1] = rest end
  end
  return lines
end

function approvals.show(id, contentHash, review)
  local art = review.art
  local sheet = art and approvals.readSheet(art.sheetPng)
  local cells = art and art.animations or {}
  local width, height = 480, 300
  local facts, notes = {}, {}
  local tall, _, short = 0, approvals.sizeOfLine("x")
  local function fill(lines, text, most)
    for _, line in ipairs(approvals.wrap(text, width, most)) do
      local _, high = approvals.sizeOfLine(line)
      lines[#lines + 1], tall = line, tall + 13 + high - short
    end
  end
  pcall(function() width = math.max(240, math.min(640, math.floor(app.window.width / math.max(1, app.uiScale or 1)) - 60)) end)
  for _, fact in ipairs(review.facts) do fill(facts, fact) end
  for _, note in ipairs(review.notes) do fill(notes, note.text, note.most) end
  pcall(function()
    local scale = math.max(1, app.uiScale or 1)
    -- What is left after the texts and the buttons, so that nothing falls off a small screen.
    local taken = 125 + tall + (#notes > 0 and 13 or 0) + (review.reasons and 18 or 0)
    height = math.max(90, math.min(420, math.floor(app.window.height / scale) - taken))
  end)
  -- The grid that shows the art larger.
  local columns, cellWidth, cellHeight, caption, fit = 1, width, height, 12, 0
  for count = 1, #cells do
    local wide, high = math.floor(width / count), math.floor(height / math.ceil(#cells / count))
    local scale = math.min((wide - 4) / art.frameWidth, (high - caption - 4) / art.frameHeight)
    if scale > fit then columns, cellWidth, cellHeight, fit = count, wide, high, scale end
  end
  if fit >= 1 then fit = math.floor(fit) end
  local view = { zoom = fit, x = 0, y = 0, playing = true, background = 1, from = nil }
  local clocks = {}
  for index = 1, #cells do clocks[index] = { position = 1, left = cells[index].durationsMs[1] } end
  local dlg, timer
  local answer = { state = "later", contentHash = contentHash }

  local function step(amount)
    for index, clock in ipairs(clocks) do
      clock.position = (clock.position - 1 + amount) % #cells[index].frames + 1
      clock.left = cells[index].durationsMs[clock.position]
    end
  end

  local function paint(ev)
    local gc = ev.context
    for index, cell in ipairs(cells) do
      local left = ((index - 1) % columns) * cellWidth
      local top = math.floor((index - 1) / columns) * cellHeight
      local area = Rectangle(left + 1, top + 1, cellWidth - 2, cellHeight - caption - 2)
      local frame = cell.frames[clocks[index].position] - 1
      local drawnWidth, drawnHeight = math.floor(art.frameWidth * view.zoom), math.floor(art.frameHeight * view.zoom)
      gc:save()
      gc:beginPath()
      gc:rect(area)
      gc:clip()
      if view.background == 1 then
        gc.color = Color{ r = 150, g = 150, b = 150 }
        gc:fillRect(area)
        gc.color = Color{ r = 180, g = 180, b = 180 }
        for row = 0, cellHeight // 8 do
          for column = row % 2, cellWidth // 8, 2 do gc:fillRect(Rectangle(left + column * 8, top + row * 8, 8, 8)) end
        end
      else
        local shade = view.background == 2 and 24 or 236
        gc.color = Color{ r = shade, g = shade, b = shade }
        gc:fillRect(area)
      end
      gc:drawImage(sheet,
        Rectangle((frame % art.columns) * art.frameWidth, (frame // art.columns) * art.frameHeight, art.frameWidth, art.frameHeight),
        Rectangle(math.floor(left + (cellWidth - drawnWidth) / 2 + view.x), math.floor(top + (cellHeight - caption - drawnHeight) / 2 + view.y), drawnWidth, drawnHeight))
      gc:restore()
      gc.color = app.theme.color.text
      gc:fillText(string.format("%s  %d/%d", cell.name, clocks[index].position, #cell.frames), left + 3, top + cellHeight - caption + 1)
    end
  end

  local function decide(choice)
    local data = dlg.data
    local reason
    for _, option in ipairs(review.reasons or {}) do if option.label == data.reason then reason = option.id end end
    if choice.needsReason and (not reason or not data.feedback:find("%S")) then
      dlg:modify{ id = "missing", text = "Falta escolher o motivo e escrever um comentário." }
      return
    end
    answer = { state = "decided", decision = choice.decision, feedback = data.feedback, reason = reason, zoom = view.zoom, contentHash = contentHash }
    dlg:close()
  end

  dlg = Dialog{
    title = review.title,
    -- The button of the title bar comes here too, and it decides nothing.
    onclose = function()
      timer:stop()
      approvals.open = nil
      state.approvalWindow = nil
      approvals.remember(id, answer)
    end
  }
  for _, line in ipairs(facts) do dlg:label{ text = line }:newrow() end
  if art then
    -- The first button takes Enter and the space bar, so it cannot be one that decides.
    dlg:button{ id = "play", text = "Pausar", onclick = function()
      view.playing = not view.playing
      dlg:modify{ id = "play", text = view.playing and "Pausar" or "Tocar" }
    end }
    local function move(amount)
      return function()
        view.playing = false
        dlg:modify{ id = "play", text = "Tocar" }
        step(amount)
        dlg:repaint()
      end
    end
    local function zoom(factor)
      return function()
        view.zoom = math.max(fit < 1 and fit or 1, math.min(64, factor > 1 and math.floor(view.zoom * factor + 0.999) or math.ceil(view.zoom * factor - 0.001)))
        if view.zoom <= fit then view.x, view.y = 0, 0 end
        dlg:repaint()
      end
    end
    dlg:button{ id = "previous", text = "< Quadro", onclick = move(-1) }
    dlg:button{ id = "next", text = "Quadro >", onclick = move(1) }
    dlg:button{ id = "closer", text = "Zoom +", onclick = zoom(1.5) }
    dlg:button{ id = "farther", text = "Zoom -", onclick = zoom(1 / 1.5) }
    dlg:button{ id = "background", text = "Fundo", onclick = function() view.background = view.background % 3 + 1 dlg:repaint() end }
    dlg:canvas{
      id = "art", width = width, height = height, onpaint = paint,
      onmousedown = function(ev) view.from = { ev.x - view.x, ev.y - view.y } end,
      onmousemove = function(ev) if view.from then view.x, view.y = ev.x - view.from[1], ev.y - view.from[2] dlg:repaint() end end,
      onmouseup = function() view.from = nil end
    }
  end
  if #notes > 0 then
    -- Said by a program, and it must not pass for something that was checked.
    dlg:separator{ text = "Texto escrito pela IA, não conferido" }
    for _, line in ipairs(notes) do dlg:label{ text = line }:newrow() end
  end
  dlg:separator{ text = "Sua decisão" }
  if #(review.reasons or {}) > 0 then
    local labels = { "Motivo, para recusar ou pedir mudanças" }
    for _, option in ipairs(review.reasons) do labels[#labels + 1] = option.label end
    dlg:combobox{ id = "reason", options = labels, option = labels[1] }
  end
  dlg:label{ id = "missing", text = "Comentário:" }:newrow()
  dlg:entry{ id = "feedback", text = "" }
  dlg:button{ id = "later", text = "Decidir depois", onclick = function() dlg:close() end }
  for _, choice in ipairs(review.choices) do
    -- A click or a key meant for the editor may land on a window that has just appeared, so these start disabled.
    dlg:button{ id = choice.decision, text = choice.label, enabled = false, onclick = function() decide(choice) end }
  end

  local ticks = 0
  timer = Timer{ interval = 0.02, ontick = function()
    ticks = ticks + 1
    if ticks == 40 then
      for _, choice in ipairs(review.choices) do dlg:modify{ id = choice.decision, enabled = true } end
    end
    if not view.playing then return end
    local changed = false
    for index, clock in ipairs(clocks) do
      clock.left = clock.left - 20
      while clock.left <= 0 do
        clock.position = clock.position % #cells[index].frames + 1
        clock.left = clock.left + math.max(1, cells[index].durationsMs[clock.position])
        changed = #cells[index].frames > 1
      end
    end
    if changed then dlg:repaint() end
  end }
  approvals.open = { id = id, dialog = dlg }
  state.approvalWindow = dlg
  dlg:show{ wait = false }
  timer:start()
end

-- Shows what waits for a decision, or tells what became of it. It never waits for the person: the server asks again.
handlers.show_human_approval = function(params)
  if not app.isUIAvailable then error("Human approval requires an interactive Aseprite UI.") end
  local id = params.approvalId
  if approvals.open and approvals.open.id == id then return { state = "open" } end
  local answer = approvals.answers[id]
  if not params.review then return answer or { state = "unknown" } end
  if answer and answer.state == "decided" then return answer end
  if approvals.open then return { state = "busy", openApprovalId = approvals.open.id } end
  approvals.show(id, params.contentHash, params.review)
  return { state = "open" }
end

local function scheduleReconnectFallback(generation, delay)
  if not state.reconnectEnabled or state.connectionGeneration ~= generation or state.authenticated then
    return
  end

  stopReconnectFallback()
  state.reconnectTries = (state.reconnectTries or 0) + 1
  local timer
  timer = Timer{
    interval = delay or state.reconnectTries <= QUICK_RECONNECTS and QUICK_RECONNECT_DELAY_SECONDS or RECONNECT_FALLBACK_DELAY_SECONDS,
    ontick = function()
      pcall(function() timer:stop() end)
      if state.reconnectTimer == timer then
        state.reconnectTimer = nil
      end
      if state.reconnectEnabled and state.connectionGeneration == generation and not state.authenticated then
        -- Do not stop the socket from its onreceive callback: in Aseprite 1.3
        -- that callback is dispatched by the WebSocket's own UI timer. Closing
        -- there can prevent the deferred recovery from ever running. The
        -- fallback timer is outside that callback and bounds each replacement.
        local staleWs = state.ws
        state.ws = nil
        if staleWs then
          pcall(function() staleWs:close() end)
        end
        initWebSocket()
      end
    end
  }
  state.reconnectTimer = timer
  timer:start()
end

-- ixwebsocket retries a successful-but-immediately-rejected connection without
-- applying its normal failed-connect delay. Do not call close() directly from
-- onreceive: Aseprite dispatches that callback from the socket's UI timer.
-- Deferring the stop by one UI tick shuts down that native retry loop safely,
-- then the guarded fallback below owns the next attempt.
local function deferSocketStopAndScheduleReconnect(generation, delay)
  if not state.reconnectEnabled or state.connectionGeneration ~= generation or state.socketStopTimer then
    return
  end

  local timer
  timer = Timer{
    interval = 0.001,
    ontick = function()
      pcall(function() timer:stop() end)
      if state.socketStopTimer == timer then
        state.socketStopTimer = nil
      end
      if not state.reconnectEnabled or state.connectionGeneration ~= generation or state.authenticated then
        return
      end

      local activeWs = state.ws
      state.ws = nil
      if activeWs then
        pcall(function() activeWs:close() end)
      end
      scheduleReconnectFallback(generation, delay)
    end
  }
  state.socketStopTimer = timer
  timer:start()
end

-- A TCP peer can disappear without an immediate CLOSE/ERROR notification on
-- some Aseprite 1.3 builds. A small ping from Aseprite makes that failure
-- observable, while the existing guarded fallback performs the replacement.
local function startBridgeHealthCheck()
  if state.healthTimer then
    return
  end

  local timer
  timer = Timer{
    interval = 3,
    ontick = function()
      if not state.reconnectEnabled then
        pcall(function() timer:stop() end)
        if state.healthTimer == timer then
          state.healthTimer = nil
        end
        return
      end

      state.healthCheckCount = state.healthCheckCount + 1
      -- Closing or renaming a sprite sends no event of its own.
      if state.runningCommands == 0 then documents.report() end
      if not state.authenticated then
        -- It may only be slow to connect: it gets the longest time.
        if not state.reconnectTimer and not state.socketStopTimer then
          scheduleReconnectFallback(state.connectionGeneration, RECONNECT_FALLBACK_DELAY_SECONDS)
        end
        return
      end

      local activeWs = state.ws
      local pinged = activeWs and pcall(function()
        activeWs:sendPing("aseprite-mcp-health")
      end)
      if not pinged then
        state.wsOpen = false
        state.authenticated = false
        if not state.reconnectTimer and not state.socketStopTimer then
          scheduleReconnectFallback(state.connectionGeneration)
        end
      end
    end
  }
  state.healthTimer = timer
  timer:start()
end

initWebSocket = function()
  stopReconnectFallback()
  stopDeferredSocketClose()
  state.reconnectEnabled = true
  state.connectionGeneration = state.connectionGeneration + 1
  local generation = state.connectionGeneration
  state.wsOpen = false
  state.authenticated = false
  local previousWs = state.ws
  state.ws = nil
  if previousWs then
    pcall(function() previousWs:close() end)
  end

  if not WebSocket then
    window.tell("This Aseprite was built without WebSocket, which the bridge needs")
    return
  end
  local token, problem = access.readToken()
  if not token then
    -- The daemon that this extension has just started may still be creating it.
    window.tell(problem)
    scheduleReconnectFallback(generation, 1)
    return
  end
  local nonce
  local daemonVerified = false
  local function giveUp(status)
    window.tell(status)
    state.wsOpen = false
    state.authenticated = false
    -- Who refused once will hardly accept a second later.
    deferSocketStopAndScheduleReconnect(generation, RECONNECT_FALLBACK_DELAY_SECONDS)
  end

  window.tell("Connecting to " .. BRIDGE_HOST .. ":" .. PORT .. "...")

  state.ws = WebSocket{
    url = WS_URL,
    deflate = false,
    -- ixwebsocket may retry on its own before the fallback runs. Keep that
    -- retry bounded too, so a deliberate server rejection cannot busy-loop.
    minreconnectwait = RECONNECT_FALLBACK_DELAY_SECONDS,
    maxreconnectwait = 30,
    onreceive = function(msgType, data, err)
      if state.connectionGeneration ~= generation then
        return
      elseif msgType == WebSocketMessageType.OPEN then
        state.wsOpen = true
        state.authenticated = false
        daemonVerified = false
        -- The socket reconnects on its own, so a new number is needed each time it opens.
        nonce = access.createNonce(token)
        window.tell("Authenticating (" .. PORT .. ")...")
        local hello = {
          event = "hello",
          data = { bridgeProtocolVersion = BRIDGE_PROTOCOL_VERSION, role = "bridge", nonce = nonce }
        }
        local sent = pcall(function() state.ws:sendText(bridgeJson.encode(hello)) end)
        if not sent then giveUp("Handshake failed (check server logs)") end

      elseif msgType == WebSocketMessageType.CLOSE then
        state.wsOpen = false
        state.authenticated = false
        window.tell("Disconnected (Reconnecting...)")
        deferSocketStopAndScheduleReconnect(generation)

      elseif msgType == WebSocketMessageType.ERROR then
        state.wsOpen = false
        state.authenticated = false
        window.tell("MCP server unavailable on " .. BRIDGE_HOST .. ":" .. PORT .. " (retrying...)")
        deferSocketStopAndScheduleReconnect(generation)

      elseif msgType == WebSocketMessageType.TEXT then
        local ok, req = pcall(bridgeJson.decode, data)
        if not ok or type(req) ~= "table" then
          return
        end

        if not state.authenticated then
          local details = type(req.data) == "table" and req.data or {}
          if req.event == "challenge" and not daemonVerified then
            local daemonNonce = tostring(details.nonce or "")
            if not daemonNonce:match("^[0-9a-f]+$") or #daemonNonce ~= 64
              or details.proof ~= access.proof(token, "daemon", PORT, nonce, daemonNonce) then
              return giveUp("Refused: the program on port " .. PORT .. " does not know the access token")
            end
            daemonVerified = true
            local authentication = {
              event = "authenticate",
              data = {
                proof = access.proof(token, "connection", PORT, nonce, daemonNonce),
                bridgeProtocolVersion = BRIDGE_PROTOCOL_VERSION,
                asepriteVersion = tostring(app.version or "unknown"),
                apiVersion = tonumber(app.apiVersion) or 0,
                sessionId = state.sessionId,
                revision = documents.active() and documents.active().revision or 0,
                extension = { version = BRIDGE_VERSION, build = BRIDGE_BUILD, installedAs = state.installedAs },
                capabilities = {
                  animationBatch = true,
                  changeJournal = true,
                  frameEvents = true,
                  layerEvents = true,
                  animationGif = true,
                  animationInspection = true,
                  humanApproval = true,
                  referenceImageDecode = true,
                  safeJson = true,
                  timelineEditing = true
                }
              }
            }
            local sent = pcall(function() state.ws:sendText(bridgeJson.encode(authentication)) end)
            if not sent then giveUp("Handshake failed (check server logs)") end
          elseif req.event == "hello_ack" and daemonVerified and details.sessionId == state.sessionId then
            state.authenticated = true
            state.reconnectTries = 0
            state.reported = {}
            documents.report()
            local syncStatus = details.resyncRequired and "resync required" or "in sync"
            window.tell("Connected (" .. PORT .. ") [" .. syncStatus .. "]")
            app.tip("Connected to MCP Server (" .. BRIDGE_HOST .. ":" .. PORT .. ")", 3)
          elseif req.event == "hello_rejected" then
            local reasons = {
              BRIDGE_BUSY = "Another Aseprite window is already connected (retrying...)",
              INCOMPATIBLE_PROTOCOL = "Extension and server versions differ; update both",
              TOKEN_UNAVAILABLE = "The server cannot read the access token; see its log",
              AUTHENTICATION_FAILED = "The server uses another access token; restart Aseprite"
            }
            giveUp(reasons[details.code] or "Connection refused by the server (retrying...)")
          else
            giveUp("The program on port " .. PORT .. " is not a compatible server (retrying...)")
          end
        elseif req.event == "client_left" and type(req.data) == "table" then
          documents.clientLeft(req.data.client)
        elseif req.id and req.command and handlers[req.command] and COMMAND_CONTRACT[req.command] then
          local success, result = documents.answer(req)
          if result ~= LATER then documents.send(req, success, result) end
        elseif req.id then
          local response = {
            id = req.id,
            success = false,
            error = {
              code = "UNKNOWN_COMMAND",
              message = "Unknown command: " .. tostring(req.command)
            }
          }
          pcall(function() state.ws:sendText(bridgeJson.encode(response)) end)
        end
      end
    end
  }

  state.ws:connect()
end

-- A command line that starts the daemon, whatever characters its folder has.
local launcher = {}

function launcher.command(node, daemon, windows)
  if (node .. daemon):find("[%c\"]") then return nil end
  if not windows then
    local function quoted(value) return "'" .. value:gsub("'", "'\\''") .. "'" end
    return quoted(node) .. " " .. quoted(daemon) .. " >/dev/null 2>&1 &"
  end
  -- The command line is read in the code page of the user, and the editor gives the path in UTF-8.
  -- The part that has the name of the user goes as a variable, which Windows expands by itself.
  local folder, rest = daemon:match("^(.-[/\\]AppData[/\\]Roaming)([/\\].*)$")
  if folder and folder:find("[\128-\255]") then daemon = "%APPDATA%" .. rest end
  if (rest or daemon):find("%", 1, true) or daemon:find("[\128-\255]") then return nil end
  return 'start "" /b "' .. node .. '" "' .. daemon .. '" >NUL 2>NUL'
end

-- The extension carries its own daemon, and starts it when the editor opens. Says what happened.
function launcher.start()
  local source = debug.getinfo(1, "S").source:gsub("^@", "")
  local separator = package.config:sub(1, 1)
  local folder = source:match("^(.*)[/\\][^/\\]+$")
  local daemon = folder and table.concat({ folder, "server", "dist", "bridge", "daemon.js" }, separator)
  if not daemon or not app.fs.isFile(daemon) then return "Connecting..." end

  local command = launcher.command(os.getenv("ASEPRITE_NODE_PATH") or "node", daemon, separator == "\\")
  if not command then
    return "Start your MCP client: the folder of this extension has a name that Aseprite cannot run programs from"
  end
  -- Inside a function so that the permission given to this script counts.
  local ok, result = pcall(function() return os.execute(command) end)
  if ok and result then return "Starting the MCP server..." end
  return "The MCP server could not be started. Is Node.js installed?"
end

if rawget(_G, "__ASEPRITE_MCP_LAUNCHER_TEST_MODE") then return launcher, access end

local function stopBridge()
  if documents.painting then pcall(documents.finishPainting) end
  state.reconnectEnabled = false
  state.connectionGeneration = state.connectionGeneration + 1
  state.wsOpen = false
  state.authenticated = false
  stopReconnectFallback()
  stopDeferredSocketClose()
  stopBridgeHealthCheck()
  if state.ws then
    pcall(function() state.ws:close() end)
    state.ws = nil
  end
end

function documents.tellPainting()
  if not state.dialog then return end
  local painting = documents.painting
  -- Drawing the window at every pixel would take longer than painting it.
  if painting and not painting.paused and painting.painted > 0 and painting.painted < painting.edit.count and os.clock() - (painting.toldAt or 0) < 0.1 then return end
  if painting then painting.toldAt = os.clock() end
  state.dialog:modify{ id = "painting_lbl", text = painting and painting.painted .. " of " .. painting.edit.count .. (painting.paused and ", paused" or "") or "nothing now" }
  state.dialog:modify{ id = "pause_btn", text = painting and painting.paused and "Continue" or "Pause", enabled = painting ~= nil }
  state.dialog:modify{ id = "stop_btn", enabled = painting ~= nil }
end

-- Only here: a program cannot give itself the right to paint without looking.
function window.showSettings()
  local dlg = Dialog{ title = "Painting steps", parent = state.dialog }
  dlg:check{ id = "on", text = "Look at the result before each change", selected = cycle.on, onclick = function()
    for _, id in ipairs({ "pixels", "fill", "area" }) do dlg:modify{ id = id, enabled = dlg.data.on } end
  end }
  dlg:number{ id = "pixels", label = "Pixels in one change:", text = tostring(cycle.limits.pixels), decimals = 0, enabled = cycle.on }
  dlg:number{ id = "fill", label = "Pixels in one fill:", text = tostring(cycle.limits.fill), decimals = 0, enabled = cycle.on }
  dlg:number{ id = "area", label = "Area around loose pixels:", text = tostring(cycle.limits.area), decimals = 0, enabled = cycle.on }
  dlg:button{ id = "ok", text = "OK", focus = true, onclick = function()
    local data = dlg.data
    cycle.configure(data.on and string.format("%d,%d,%d", math.max(1, data.pixels), math.max(1, data.fill), math.max(1, data.area)) or "off")
    cycle.given = {}
    if state.preferences then state.preferences.painting = cycle.settings() end
    dlg:close()
  end }
  dlg:button{ text = "Cancel" }
  dlg:show{ wait = false }
end

function window.show()
  if state.dialog then return end
  local dlg
  dlg = Dialog{
    title = "Aseprite MCP Bridge",
    onclose = function()
      state.windowBounds = dlg.bounds
      state.dialog = nil
      if state.reconnectEnabled then app.tip("The MCP bridge goes on working. File > Scripts > Aseprite MCP Bridge shows it again.", 4) end
    end
  }
  dlg:label{ id = "status_lbl", label = "Status:", text = state.statusText or "" }
  dlg:label{ id = "port_lbl", label = "Target:", text = WS_BASE_URL .. (PORT_FALLBACK and " (fallback default)" or "") }
  dlg:label{ id = "painting_lbl", label = "Painting:", text = "" }
  dlg:button{ id = "pause_btn", text = "Pause", onclick = function()
    if documents.painting then documents.painting.paused = not documents.painting.paused end
    documents.tellPainting()
  end }
  dlg:button{ id = "stop_btn", text = "Stop painting", onclick = function()
    if documents.painting then documents.painting.stop, documents.painting.paused = "The user stopped the painting.", false end
  end }
  dlg:newrow()
  dlg:button{ id = "settings_btn", text = "Painting steps...", onclick = function() window.showSettings() end }
  dlg:newrow()
  dlg:button{ id = "reconnect_btn", text = "Reconnect", onclick = function()
    stopBridge()
    initWebSocket()
    startBridgeHealthCheck()
  end }
  dlg:button{ id = "disconnect_btn", text = "Disconnect", onclick = function()
    stopBridge()
    window.tell("Disconnected. Reconnect brings it back.")
  end }
  dlg:button{ id = "close_btn", text = "Hide", onclick = function() dlg:close() end }
  dlg:show{ wait = false }
  state.dialog = dlg
  documents.tellPainting()
  -- In the corner next to the tools, and not over the middle of the drawing.
  pcall(function()
    local bounds = state.windowBounds or Rectangle(app.window.width - dlg.bounds.width - 32, 32, dlg.bounds.width, dlg.bounds.height)
    dlg.bounds = bounds
  end)
end

state.showWindow = window.show

local function initBridge()
  -- Extensions are also discovered by headless CLI invocations. There is no
  -- Dialog object in that mode, so leave the bridge dormant instead of
  -- failing extension initialization. A normal interactive editor calls this
  -- function again through init(plugin) and starts the connection there.
  if state.started or not app.isUIAvailable then
    return
  end
  state.started = true
  window.tell(launcher.start())
  window.show()
  initWebSocket()
  startBridgeHealthCheck()
end

-- During a command the active sprite may be a temporary one, so what changed is told at its end.
state.sitechangeListenerId = app.events:on('sitechange', function()
  if state.runningCommands == 0 then documents.report() end
end)
state.commandListenerId = app.events:on('beforecommand', function(event) documents.beforeUserCommand(event) end)
documents.report()

-- Launch bridge
initBridge()

-- Aseprite calls init() when this file is contributed by an extension. The
-- idempotent guard in initBridge keeps the direct File > Scripts behavior
-- intact while allowing the packaged extension to reconnect on editor startup.
function init(plugin)
  state.installedAs = "extension"
  state.preferences = plugin.preferences
  if (os.getenv("ASEPRITE_PAINTING_STEPS") or "") == "" then cycle.configure(plugin.preferences.painting) end
  plugin:newCommand{ id = "AsepriteMcpBridge", title = "Aseprite MCP Bridge", group = "file_scripts", onclick = function()
    -- The script run by hand takes the place of the extension, with a window of its own.
    local current = _G.__ASEPRITE_MCP_BRIDGE
    if current and current.showWindow then current.showWindow() end
  end }
  initBridge()
end

function exit(plugin)
  stopBridge()
  if state.dialog then state.dialog:close() end
end
