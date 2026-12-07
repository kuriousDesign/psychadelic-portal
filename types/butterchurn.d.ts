// butterchurn and butterchurn-presets ship no type declarations; these cover the parts the app uses.
declare module "butterchurn" {
  export type ButterchurnVisualizer = {
    connectAudio(node: AudioNode): void;
    disconnectAudio(node: AudioNode): void;
    loadPreset(preset: unknown, blendSeconds: number): void;
    setRendererSize(width: number, height: number): void;
    render(): void;
  };

  const butterchurn: {
    createVisualizer(
      ctx: AudioContext,
      canvas: HTMLCanvasElement,
      options: { width: number; height: number },
    ): ButterchurnVisualizer;
  };
  export default butterchurn;
}

declare module "butterchurn-presets" {
  const butterchurnPresets: { getPresets(): Record<string, unknown> };
  export default butterchurnPresets;
}
