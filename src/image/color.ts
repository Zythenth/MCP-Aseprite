export interface RgbaColor { r: number; g: number; b: number; a: number }
export interface LabColor { l: number; a: number; b: number }

function byteHex(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0").toUpperCase();
}

export function rgbaToHex(color: RgbaColor): string {
  return `#${byteHex(color.r)}${byteHex(color.g)}${byteHex(color.b)}${byteHex(color.a)}`;
}

export function parseHexColor(input: string): RgbaColor {
  let value = input.trim().replace(/^#/, "");
  if (value.length === 3 || value.length === 4) value = [...value].map((part) => part + part).join("");
  if (value.length === 6) value += "FF";
  if (!/^[0-9a-fA-F]{8}$/.test(value)) throw new Error(`Invalid hex color: ${input}`);
  return {
    r: Number.parseInt(value.slice(0, 2), 16),
    g: Number.parseInt(value.slice(2, 4), 16),
    b: Number.parseInt(value.slice(4, 6), 16),
    a: Number.parseInt(value.slice(6, 8), 16),
  };
}

function srgbChannelToLinear(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

export function rgbToLab(color: RgbaColor): LabColor {
  const red = srgbChannelToLinear(color.r);
  const green = srgbChannelToLinear(color.g);
  const blue = srgbChannelToLinear(color.b);
  const x = (red * 0.4124564 + green * 0.3575761 + blue * 0.1804375) / 0.95047;
  const y = red * 0.2126729 + green * 0.7151522 + blue * 0.072175;
  const z = (red * 0.0193339 + green * 0.119192 + blue * 0.9503041) / 1.08883;
  const transform = (value: number): number => value > 216 / 24389
    ? Math.cbrt(value)
    : (24389 / 27 * value + 16) / 116;
  const fx = transform(x);
  const fy = transform(y);
  const fz = transform(z);
  return { l: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

function degreesToRadians(value: number): number { return value * Math.PI / 180; }
function radiansToDegrees(value: number): number { return value * 180 / Math.PI; }

/** CIEDE2000 perceptual color difference. */
export function deltaE2000(left: LabColor, right: LabColor): number {
  const avgLightness = (left.l + right.l) / 2;
  const chroma1 = Math.hypot(left.a, left.b);
  const chroma2 = Math.hypot(right.a, right.b);
  const avgChroma = (chroma1 + chroma2) / 2;
  const compensation = 0.5 * (1 - Math.sqrt(avgChroma ** 7 / (avgChroma ** 7 + 25 ** 7)));
  const adjustedA1 = (1 + compensation) * left.a;
  const adjustedA2 = (1 + compensation) * right.a;
  const adjustedChroma1 = Math.hypot(adjustedA1, left.b);
  const adjustedChroma2 = Math.hypot(adjustedA2, right.b);
  const avgAdjustedChroma = (adjustedChroma1 + adjustedChroma2) / 2;
  const hue = (a: number, b: number): number => {
    const result = radiansToDegrees(Math.atan2(b, a));
    return result >= 0 ? result : result + 360;
  };
  const hue1 = hue(adjustedA1, left.b);
  const hue2 = hue(adjustedA2, right.b);
  const hueDifferenceRaw = hue2 - hue1;
  const hueDifference = adjustedChroma1 * adjustedChroma2 === 0 ? 0
    : Math.abs(hueDifferenceRaw) <= 180 ? hueDifferenceRaw
      : hueDifferenceRaw > 180 ? hueDifferenceRaw - 360 : hueDifferenceRaw + 360;
  const avgHue = adjustedChroma1 * adjustedChroma2 === 0 ? hue1 + hue2
    : Math.abs(hue1 - hue2) <= 180 ? (hue1 + hue2) / 2
      : (hue1 + hue2 + 360) / 2 % 360;
  const deltaLightness = right.l - left.l;
  const deltaChroma = adjustedChroma2 - adjustedChroma1;
  const deltaHue = 2 * Math.sqrt(adjustedChroma1 * adjustedChroma2) * Math.sin(degreesToRadians(hueDifference / 2));
  const weighting = 1
    - 0.17 * Math.cos(degreesToRadians(avgHue - 30))
    + 0.24 * Math.cos(degreesToRadians(2 * avgHue))
    + 0.32 * Math.cos(degreesToRadians(3 * avgHue + 6))
    - 0.20 * Math.cos(degreesToRadians(4 * avgHue - 63));
  const lightnessWeight = 1 + 0.015 * (avgLightness - 50) ** 2 / Math.sqrt(20 + (avgLightness - 50) ** 2);
  const chromaWeight = 1 + 0.045 * avgAdjustedChroma;
  const hueWeight = 1 + 0.015 * avgAdjustedChroma * weighting;
  const rotation = 30 * Math.exp(-(((avgHue - 275) / 25) ** 2));
  const chromaFactor = 2 * Math.sqrt(avgAdjustedChroma ** 7 / (avgAdjustedChroma ** 7 + 25 ** 7));
  const interaction = -Math.sin(degreesToRadians(2 * rotation)) * chromaFactor;
  const normalizedL = deltaLightness / lightnessWeight;
  const normalizedC = deltaChroma / chromaWeight;
  const normalizedH = deltaHue / hueWeight;
  return Math.sqrt(normalizedL ** 2 + normalizedC ** 2 + normalizedH ** 2 + interaction * normalizedC * normalizedH);
}
