/* Rename here and replace only the two wordmark files. The house and dragon stay. */
window.MAHJONG_BRAND = Object.freeze({
  name: 'Daily Mahjong',
  artworkVersion: 'sunburst-house-v1',
  exactGeometryOff: true, // Same pixels; code dims the unpowered state.
  generatedOffReferences: { surround: 'assets/dragon-off.webp', wordmark: 'assets/wordmark-off.webp' },
  assets: {
    house: 'assets/mahjong-house.webp',
    surroundOn: 'assets/dragon-on.webp',
    surroundOff: 'assets/dragon-off.webp',
    wordmarkOn: 'assets/wordmark-on.webp',
    wordmarkOff: 'assets/wordmark-off.webp'
  }
});
