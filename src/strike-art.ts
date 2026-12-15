import * as THREE from 'three';

// Paint the two crossed strokes once. The long end of each stroke points
// along the hit direction. The transparent gaps keep the blades readable.
export function strikeArt(counter: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 192;
  const ctx = canvas.getContext('2d')!;
  const ink = '#081532', edge = counter ? '#ff451d' : '#0060ed';
  const hot = counter ? '#ffcd32' : '#1feaff';
  ctx.translate(384, 96);
  if (counter) ctx.scale(1, -1);
  const fill = (color: string, path: string) => {
    ctx.fillStyle = color;
    ctx.fill(new Path2D(path));
  };
  // Tapered brush cuts, with broken parallel lines outside the main bolt.
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, side);
    fill(ink, 'M46 -24 L232 -61 L106 -29 Z M128 42 L330 65 L173 42 Z M280 -41 L374 -48 L313 -41 Z');
    fill(edge, 'M92 -33 L275 -71 L145 -39 Z M103 50 L210 75 L164 58 Z M252 31 L362 52 L261 38 Z');
    fill(hot, 'M89 28 L221 38 L142 37 Z M194 -48 L360 -80 L238 -52 Z M67 -24 L135 -63 L98 -35 Z');
    fill(ink, 'M46 10 L70 24 L60 25 L118 72 L52 31 L57 28 Z M146 -66 L178 -88 L159 -67 Z');
    fill('#fff', 'M50 11 L65 23 L56 23 L80 46 L51 28 L55 26 Z M147 -57 L208 -74 L170 -60 Z');
    ctx.restore();
  }
  const bolt = new Path2D(counter
    ? 'M-378 10 L-238 -21 L-245 -6 L-116 -30 L-135 -10 L0 -15 L135 -36 L121 -17 L353 -23 L184 0 L205 9 L82 12 L108 28 L0 13 L-163 18 L-143 5 L-272 23 L-258 5 Z'
    : 'M-366 -9 L-208 -18 L-221 -5 L-67 -21 L-79 -12 L0 -19 L120 -9 L100 -30 L224 -8 L203 -25 L380 6 L169 6 L188 24 L55 10 L72 27 L0 15 L-94 8 L-157 31 L-141 16 L-278 22 L-246 6 Z');
  ctx.lineJoin = 'bevel';
  ctx.strokeStyle = ink;
  ctx.lineWidth = 7;
  ctx.stroke(bolt);
  ctx.fillStyle = edge;
  ctx.fill(bolt);
  for (const [scale, color] of [[.68, hot], [.33, '#fff']] as const) {
    ctx.save();
    ctx.scale(.96, scale);
    ctx.fillStyle = color;
    ctx.fill(bolt);
    ctx.restore();
  }
  fill(hot, 'M-86 0 L-18 -12 L-28 -73 L-4 -24 L19 -87 L16 -14 L93 -4 L18 10 L26 62 L6 26 L-17 88 L-14 10 Z');
  fill('#fff', 'M-125 0 L-10 -8 L-6 -47 L6 -11 L152 0 L10 8 L-1 58 L-9 9 Z');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
