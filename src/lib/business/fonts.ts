import fs from "fs";
import path from "path";

let fontCache: {
  notoSansRegular?: Buffer;
  notoSansBold?: Buffer;
  notoSansArabicRegular?: Buffer;
  notoSansArabicBold?: Buffer;
  notoNastaliqUrduRegular?: Buffer;
} = {};

export function loadFontBuffers(): typeof fontCache {
  if (fontCache.notoSansRegular) {
    return fontCache;
  }

  const fontsDir = path.join(process.cwd(), "public", "fonts");

  try {
    fontCache.notoSansRegular = fs.readFileSync(path.join(fontsDir, "NotoSans-Regular.ttf"));
  } catch (e) {
    console.warn("NotoSans-Regular.ttf not found:", e);
  }

  try {
    fontCache.notoSansBold = fs.readFileSync(path.join(fontsDir, "NotoSans-Bold.ttf"));
  } catch (e) {
    console.warn("NotoSans-Bold.ttf not found:", e);
  }

  try {
    fontCache.notoSansArabicRegular = fs.readFileSync(path.join(fontsDir, "NotoSansArabic-Regular.ttf"));
  } catch (e) {
    console.warn("NotoSansArabic-Regular.ttf not found:", e);
  }

  try {
    fontCache.notoSansArabicBold = fs.readFileSync(path.join(fontsDir, "NotoSansArabic-Bold.ttf"));
  } catch (e) {
    console.warn("NotoSansArabic-Bold.ttf not found:", e);
  }

  try {
    fontCache.notoNastaliqUrduRegular = fs.readFileSync(path.join(fontsDir, "NotoNastaliqUrdu-Regular.ttf"));
  } catch (e) {
    console.warn("NotoNastaliqUrdu-Regular.ttf not found:", e);
  }

  return fontCache;
}

export function getFontBuffer(fontName: keyof typeof fontCache): Buffer | undefined {
  loadFontBuffers();
  return fontCache[fontName];
}