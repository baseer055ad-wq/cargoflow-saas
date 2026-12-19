// Type declarations for tesseract.js modules used in ocr.ts

declare module "tesseract.js/src/createWorker.js" {
  export default function createWorker(lang: string, psm?: number, options?: any): Promise<any>;
}

declare module "tesseract.js/src/worker/node/defaultOptions.js" {
  export const defaultOptions: {
    oem: number;
    psm: number;
    lang: string;
    tweet_id?: string;
  };
}
