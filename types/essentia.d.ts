// essentia.js ships no type declarations for its ES builds; these cover the parts the app uses.
declare module "essentia.js/dist/essentia-wasm.web.js" {
  const createEssentiaWASM: (options?: { locateFile?: (path: string) => string }) => Promise<unknown>;
  export default createEssentiaWASM;
}

declare module "essentia.js/dist/essentia.js-core.es.js" {
  export type EssentiaVector = { delete(): void };

  export default class Essentia {
    constructor(wasm: unknown, isDebug?: boolean);
    arrayToVector(input: Float32Array): EssentiaVector;
    vectorToArray(vector: EssentiaVector): Float32Array;
    Windowing(frame: EssentiaVector, normalized?: boolean, size?: number, type?: string): { frame: EssentiaVector };
    Spectrum(frame: EssentiaVector, size?: number): { spectrum: EssentiaVector };
    RMS(array: EssentiaVector): { rms: number };
    ZeroCrossingRate(signal: EssentiaVector): { zeroCrossingRate: number };
    Crest(array: EssentiaVector): { crest: number };
    Centroid(array: EssentiaVector, range?: number): { centroid: number };
    Flatness(array: EssentiaVector): { flatness: number };
    Flux(spectrum: EssentiaVector, halfRectify?: boolean): { flux: number };
    PitchYin(
      signal: EssentiaVector,
      frameSize?: number,
      interpolate?: boolean,
      maxFrequency?: number,
      minFrequency?: number,
      sampleRate?: number,
      tolerance?: number,
    ): { pitch: number; pitchConfidence: number };
    EnergyBandRatio(
      spectrum: EssentiaVector,
      sampleRate?: number,
      startFrequency?: number,
      stopFrequency?: number,
    ): { energyBandRatio: number };
  }
}
