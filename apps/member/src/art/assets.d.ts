// Metro turns a required asset into a number: its id in the asset registry, which <Image> and expo-audio take as a
// source (expo/metro-config lists svg and wav as asset extensions).
declare module '*.svg' {
  const asset: number;
  export default asset;
}

declare module '*.wav' {
  const asset: number;
  export default asset;
}
