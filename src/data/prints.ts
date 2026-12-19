export const ART_SHEET_ORIGINAL_URL =
  'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20261204_135002_1ee3e789-246e-4687-948c-8ac101f1999f.png';

export const ART_SHEET_URL = '/art/silk-room.webp';

export const SHEET_W = 1744;
export const SHEET_H = 2336;
export const CELL_INSET = 6;

export const COL_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0, 570],
  [587, 1157],
  [1173, 1743],
];

export const ROW_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0, 767],
  [781, 1548],
  [1562, 2335],
];

export const DESCRIPTION_SUFFIX =
  ', sketched in loose couture gouache. Printed on archival paper with a soft matte finish.';

export interface PrintItem {
  id: number;
  title: string;
  artist: string;
  year: number;
  price: number;
  descriptionStart: string;
  description: string;
}

const RAW_PRINTS: Array<Omit<PrintItem, 'description'>> = [
  {
    id: 0,
    title: 'Midnight Silk',
    artist: 'Céleste Moreau',
    year: 2024,
    price: 65,
    descriptionStart:
      'A midnight-blue silk gown with long sleeves and a sweeping skirt',
  },
  {
    id: 1,
    title: 'Rose Satin',
    artist: 'Ilse Varga',
    year: 2024,
    price: 60,
    descriptionStart: 'A rose satin gown with a high neck and soft pleats',
  },
  {
    id: 2,
    title: 'Gold Taffeta',
    artist: 'Anouk Belair',
    year: 2023,
    price: 60,
    descriptionStart: 'A gold taffeta gown catching the light',
  },
  {
    id: 3,
    title: 'Velvet Hour',
    artist: 'Livia Strand',
    year: 2024,
    price: 65,
    descriptionStart: 'A deep burgundy velvet gown with a long train',
  },
  {
    id: 4,
    title: 'Pearl Organza',
    artist: 'Margaux Dell',
    year: 2023,
    price: 55,
    descriptionStart: 'A pearl-white organza gown, light as air',
  },
  {
    id: 5,
    title: 'Ink Crepe',
    artist: 'Hana Ferro',
    year: 2024,
    price: 60,
    descriptionStart: 'A black crepe gown dissolving into ink splashes',
  },
  {
    id: 6,
    title: 'Saffron Tulle',
    artist: 'Esmé Vale',
    year: 2022,
    price: 55,
    descriptionStart: 'A saffron tulle gown in layered folds',
  },
  {
    id: 7,
    title: 'Opera Blue',
    artist: 'Dora Lindgren',
    year: 2024,
    price: 65,
    descriptionStart: 'An opera-blue gown with a flowing train',
  },
  {
    id: 8,
    title: 'Last Dance',
    artist: 'Sabine Roux',
    year: 2023,
    price: 60,
    descriptionStart: 'A blush chiffon gown caught mid-twirl',
  },
];

export const PRINTS: ReadonlyArray<PrintItem> = RAW_PRINTS.map((p) => ({
  ...p,
  description: `${p.descriptionStart}${DESCRIPTION_SUFFIX}`,
}));

export const PAPER_OPTIONS = [
  'Art Paper',
  'Fine Art Paper',
  'Recycled Paper',
] as const;

export const SIZE_OPTIONS = [
  '11.7 × 16.5" (A3)',
  '16.5 × 23.4" (A2)',
  '23.4 × 33.1" (A1)',
  '33.1 × 46.8" (A0)',
] as const;

export const SIGNATURE_OPTIONS = ['Unsigned', 'Signed and Numbered'] as const;

export type FrameOptionId = 'Unframed' | 'Classic Frame' | 'Framed Canvas';

export const FRAME_OPTIONS: ReadonlyArray<{
  id: FrameOptionId;
  label: string;
}> = [
  { id: 'Unframed', label: 'Unframed' },
  { id: 'Classic Frame', label: 'Classic Frame' },
  { id: 'Framed Canvas', label: 'Framed Canvas' },
];

export const ACCORDION_ITEMS: ReadonlyArray<{
  id: string;
  title: string;
  body: string;
}> = [
  {
    id: 'paper',
    title: 'Paper & Sizes',
    body: 'Art Paper is a smooth 200 gsm matte stock. Fine Art Paper is a 310 gsm cotton rag with a soft texture. Recycled Paper is 100% post-consumer fibre.',
  },
  {
    id: 'delivery',
    title: 'Delivery Info',
    body: 'Prints are made to order and ship rolled in a tube within 3–5 working days. Framed pieces ship flat within 7–10 working days.',
  },
  {
    id: 'returns',
    title: 'Returns Policy',
    body: 'Unframed prints can be returned within 30 days in their original tube. Signed editions are final sale.',
  },
];

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function getPrintCrop(printIndex: number): CropRect {
  const safeIndex = ((printIndex % PRINTS.length) + PRINTS.length) % PRINTS.length;
  const col = safeIndex % 3;
  const row = Math.floor(safeIndex / 3);
  const [colStart, colEnd] = COL_RANGES[col];
  const [rowStart, rowEnd] = ROW_RANGES[row];
  return {
    x: colStart + CELL_INSET,
    y: rowStart + CELL_INSET,
    w: colEnd - colStart - CELL_INSET * 2,
    h: rowEnd - rowStart - CELL_INSET * 2,
  };
}

export interface WebGLUVTransform {
  repeatX: number;
  repeatY: number;
  offsetX: number;
  offsetY: number;
}

export function getWebGLUVTransform(printIndex: number): WebGLUVTransform {
  const { x, y, w, h } = getPrintCrop(printIndex);
  return {
    repeatX: w / SHEET_W,
    repeatY: h / SHEET_H,
    offsetX: x / SHEET_W,
    offsetY: 1 - (y + h) / SHEET_H,
  };
}

export interface DomCropStyle {
  backgroundSize: string;
  backgroundPosition: string;
}

export function getDomCropStyle(
  printIndex: number,
  widthPx: number,
  heightPx: number,
): DomCropStyle {
  const { x, y, w, h } = getPrintCrop(printIndex);
  const sx = widthPx / w;
  const sy = heightPx / h;
  return {
    backgroundSize: `${(SHEET_W * sx).toFixed(3)}px ${(SHEET_H * sy).toFixed(3)}px`,
    backgroundPosition: `${(-x * sx).toFixed(3)}px ${(-y * sy).toFixed(3)}px`,
  };
}

export function getCollectionPrints(currentId: number): PrintItem[] {
  const list: PrintItem[] = [];
  for (let offset = 0; offset < 4; offset++) {
    list.push(PRINTS[(currentId + offset) % PRINTS.length]);
  }
  return list;
}
