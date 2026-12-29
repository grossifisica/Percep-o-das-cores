export type ObjectId = 'sphere' | 'pyramid' | 'cube';

export type SpectralBand =
  | 'Vermelho'
  | 'Laranja'
  | 'Amarelo'
  | 'Verde'
  | 'Azul'
  | 'Anil'
  | 'Violeta';

export interface ColorPreset {
  id: string;
  name: string;
  hex: string;
  spectrumLabel?: string;
}

export const RAINBOW_SPECTRUM: {
  id: string;
  name: SpectralBand;
  lightName: string;
  hex: string;
  wavelength: string;
}[] = [
  { id: 'red', name: 'Vermelho', lightName: 'Vermelha', hex: '#ff0000', wavelength: '650 nm' },
  { id: 'orange', name: 'Laranja', lightName: 'Laranja', hex: '#ff7f00', wavelength: '600 nm' },
  { id: 'yellow', name: 'Amarelo', lightName: 'Amarela', hex: '#ffff00', wavelength: '580 nm' },
  { id: 'green', name: 'Verde', lightName: 'Verde', hex: '#00ff00', wavelength: '532 nm' },
  { id: 'blue', name: 'Azul', lightName: 'Azul', hex: '#0055ff', wavelength: '460 nm' },
  { id: 'indigo', name: 'Anil', lightName: 'Anil', hex: '#3300cc', wavelength: '445 nm' },
  { id: 'violet', name: 'Violeta', lightName: 'Violeta', hex: '#9400d3', wavelength: '410 nm' },
];

export const SPECTRAL_BAND_META: Record<SpectralBand, { hex: string; wavelength: string }> =
  Object.fromEntries(
    RAINBOW_SPECTRUM.map((band) => [
      band.name,
      { hex: band.hex, wavelength: band.wavelength },
    ]),
  ) as Record<SpectralBand, { hex: string; wavelength: string }>;

const RAINBOW_NAMES: SpectralBand[] = RAINBOW_SPECTRUM.map((c) => c.name);

export const LIGHT_PRESETS: ColorPreset[] = [
  { id: 'white', name: 'Branca', hex: '#ffffff', spectrumLabel: '7 cores' },
  ...RAINBOW_SPECTRUM.map((band) => ({
    id: band.id,
    name: band.lightName,
    hex: band.hex,
    spectrumLabel: band.wavelength,
  })),
];

export const OBJECT_PRESETS: ColorPreset[] = [
  { id: 'white', name: 'Branco', hex: '#ffffff' },
  ...RAINBOW_SPECTRUM.map((band) => ({
    id: band.id,
    name: band.name,
    hex: band.hex,
  })),
  { id: 'black', name: 'Preto', hex: '#000000' },
];

export const OBJECT_META: Record<ObjectId, { label: string }> = {
  sphere: { label: 'Esfera' },
  pyramid: { label: 'Pirâmide' },
  cube: { label: 'Cubo' },
};

export const INITIAL_STATE = {
  lightColor: '#ffffff',
  lightIntensity: 1.0,
  colors: {
    sphere: '#ff0000',
    pyramid: '#ffff00',
    cube: '#0055ff',
  } as Record<ObjectId, string>,
};

const HEX_TO_BAND: Record<string, SpectralBand> = Object.fromEntries(
  RAINBOW_SPECTRUM.map((band) => [band.hex.toLowerCase(), band.name]),
) as Record<string, SpectralBand>;

export interface ReflectionAnalysis {
  reflected: SpectralBand[];
  absorbed: SpectralBand[];
  perceivedHex: string;
  perceivedName: string;
  lightCode: string;
  isWhiteLight: boolean;
}

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) return [0, 0, 0];
  return [
    ((num >> 16) & 255) / 255,
    ((num >> 8) & 255) / 255,
    (num & 255) / 255,
  ];
}

function rgb01ToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

/**
 * Pure monochromatic spectral reflectance rule:
 * - White light contains all 7 rainbow colors.
 * - White pigment diffuses every incident color.
 * - Black pigment absorbs every incident color.
 * - Each rainbow pigment diffuses ONLY its own monochromatic wavelength and absorbs all others.
 */
export function getPerceivedBaseHex(lightHex: string, objectHex: string): string {
  const lightLower = lightHex.toLowerCase();
  const objLower = objectHex.toLowerCase();

  if (lightLower === '#ffffff') return objLower;
  if (objLower === '#ffffff') return lightLower;
  if (objLower === '#000000') return '#000000';

  return lightLower === objLower ? lightLower : '#000000';
}

export function computePerceivedHex(
  lightHex: string,
  objectHex: string,
  intensity = 1,
): string {
  const base = getPerceivedBaseHex(lightHex, objectHex);
  const [r, g, b] = hexToRgb01(base);
  const scale = Math.max(0, Math.min(1, intensity));
  return rgb01ToHex(r * scale, g * scale, b * scale);
}

export function getColorName(hex: string, presets: ColorPreset[]): string {
  const lower = hex.toLowerCase();
  const match = presets.find((p) => p.hex.toLowerCase() === lower);
  return match ? match.name : lower.toUpperCase();
}

export function describePerceivedColor(hex: string): string {
  const lower = hex.toLowerCase();
  if (lower === '#000000') return 'Preto';
  if (lower === '#ffffff') return 'Branco';
  const exactBand = HEX_TO_BAND[lower];
  if (exactBand) return exactBand;

  const [r, g, b] = hexToRgb01(hex);
  const max = Math.max(r, g, b);
  if (max < 0.04) return 'Preto';
  const nr = r / max;
  const ng = g / max;
  const nb = b / max;
  if (nr > 0.72 && ng > 0.72 && nb > 0.72) return 'Branco';
  if (nr > 0.85 && ng > 0.35 && ng < 0.72 && nb < 0.15) return 'Laranja';
  if (nr > 0.8 && ng > 0.8 && nb < 0.25) return 'Amarelo';
  if (nr > 0.8 && ng < 0.25 && nb < 0.25) return 'Vermelho';
  if (nr < 0.25 && ng > 0.8 && nb < 0.25) return 'Verde';
  if (nb > 0.8 && nr > 0.4 && ng < 0.15) return 'Violeta';
  if (nb > 0.8 && nr > 0.1 && ng < 0.15) return 'Anil';
  if (nb > 0.8 && nr < 0.2 && ng >= 0.15) return 'Azul';
  return hex.toUpperCase();
}

export function analyzeReflection(
  lightHex: string,
  objectHex: string,
  intensity = 1,
): ReflectionAnalysis {
  const lightLower = lightHex.toLowerCase();
  const objLower = objectHex.toLowerCase();
  const isWhiteLight = lightLower === '#ffffff';
  const lightCode = getLightSpectrumCode(lightLower);
  const basePerceived = getPerceivedBaseHex(lightLower, objLower);
  const perceivedHex = computePerceivedHex(lightLower, objLower, intensity);
  const perceivedName = describePerceivedColor(basePerceived);

  const emitted: SpectralBand[] = isWhiteLight
    ? [...RAINBOW_NAMES]
    : HEX_TO_BAND[lightLower]
      ? [HEX_TO_BAND[lightLower]]
      : [];

  let reflected: SpectralBand[];
  let absorbed: SpectralBand[];

  if (objLower === '#ffffff') {
    reflected = [...emitted];
    absorbed = [];
  } else if (objLower === '#000000') {
    reflected = [];
    absorbed = [...emitted];
  } else {
    const objBand = HEX_TO_BAND[objLower];
    reflected = objBand && emitted.includes(objBand) ? [objBand] : [];
    absorbed = emitted.filter((band) => band !== objBand);
  }

  return {
    reflected,
    absorbed,
    perceivedHex,
    perceivedName,
    lightCode,
    isWhiteLight,
  };
}

export function getLightSpectrumCode(lightHex: string): string {
  const lower = lightHex.toLowerCase();
  return LIGHT_PRESETS.find((p) => p.hex.toLowerCase() === lower)?.spectrumLabel ?? '—';
}

export function isLightHexBright(hex: string): boolean {
  const [r, g, b] = hexToRgb01(hex);
  return 0.299 * r + 0.587 * g + 0.114 * b > 0.62;
}
