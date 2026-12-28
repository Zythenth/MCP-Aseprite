-- Describes a sprite as JSON. Used both inside the live editor (through the probe)
-- and in a separate batch process that only sees the saved file.
local function hexOf(sprite, value)
  if sprite.colorMode == ColorMode.INDEXED then return value end
  local pc = app.pixelColor
  if sprite.colorMode == ColorMode.GRAYSCALE then
    return string.format("#%02X%02X", pc.grayaV(value), pc.grayaA(value))
  end
  return string.format("#%02X%02X%02X%02X", pc.rgbaR(value), pc.rgbaG(value), pc.rgbaB(value), pc.rgbaA(value))
end

local function describeSprite(sprite)
  local layers = {}
  local function visit(container, path)
    for _, layer in ipairs(container.layers or {}) do
      local item = {
        name = layer.name, path = path .. layer.name, isGroup = layer.isGroup == true,
        isTilemap = layer.isTilemap == true, isVisible = layer.isVisible, isEditable = layer.isEditable,
        opacity = layer.opacity or 255, blendMode = tostring(layer.blendMode), cels = {}
      }
      layers[#layers + 1] = item
      if layer.isGroup then
        visit(layer, path .. layer.name .. "/")
      else
        for _, cel in ipairs(layer.cels) do
          local pixels, count = {}, 0
          for it in cel.image:pixels() do
            local value = it()
            local empty = value == 0
            if sprite.colorMode == ColorMode.INDEXED then empty = value == sprite.transparentColor end
            if layer.isTilemap then empty = value == 0 end
            if not empty then
              count = count + 1
              if count <= 20000 then
                pixels[#pixels + 1] = { it.x + (layer.isTilemap and 0 or cel.position.x), it.y + (layer.isTilemap and 0 or cel.position.y), layer.isTilemap and value or hexOf(sprite, value) }
              end
            end
          end
          item.cels[#item.cels + 1] = {
            frame = cel.frame.frameNumber, x = cel.position.x, y = cel.position.y,
            width = cel.image.width, height = cel.image.height, opacity = cel.opacity,
            imageId = cel.image.id, count = count, pixels = pixels
          }
        end
      end
    end
  end
  visit(sprite, "")
  local durations, tags, palette = {}, {}, {}
  for _, frame in ipairs(sprite.frames) do durations[#durations + 1] = math.floor(frame.duration * 1000 + 0.5) end
  for _, tag in ipairs(sprite.tags) do
    tags[#tags + 1] = { name = tag.name, from = tag.fromFrame.frameNumber, to = tag.toFrame.frameNumber, repeats = tag.repeats }
  end
  local first = sprite.palettes[1]
  for i = 0, math.min(#first, 64) - 1 do
    local c = first:getColor(i)
    palette[#palette + 1] = string.format("#%02X%02X%02X%02X", c.red, c.green, c.blue, c.alpha)
  end
  local mode = sprite.colorMode == ColorMode.RGB and "rgb" or sprite.colorMode == ColorMode.INDEXED and "indexed" or "grayscale"
  return json.encode({
    width = sprite.width, height = sprite.height, colorMode = mode, filename = sprite.filename,
    isModified = sprite.isModified, layers = layers, durations = durations, tags = tags, palette = palette
  })
end
