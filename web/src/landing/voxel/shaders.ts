// Flat colour by palette index; light only as whole palette steps, its pools
// dithered with a 4×4 ordered matrix in art space (docs/brand.md, "Light").

export const VERT = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aArt;
layout(location = 2) in int aCol;
uniform mat4 uMVP;
out vec2 vArt;
flat out int vCol;
void main() {
  gl_Position = uMVP * vec4(aPos, 1.0);
  vArt = aArt * 0.5;
  vCol = aCol;
}`;

export const FRAG = `#version 300 es
precision highp float;
precision highp int;
in vec2 vArt;
flat in int vCol;
uniform vec3 uPal[16];
uniform int uDark[16];
uniform int uWarm[16];
uniform int uCool[16];
uniform vec4 uPools[12];
uniform int uNPools;
uniform int uUnlit;
out vec4 outColour;
const float bayer[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
void main() {
  int c = vCol & 15;
  int shade = vCol >> 4;
  ivec2 p = ivec2(floor(vArt));
  float th = bayer[(p.y & 3) * 4 + (p.x & 3)] / 16.0;
  for (int i = 0; i < 12; i++) {
    if (i >= uNPools) break;
    vec4 pl = uPools[i];
    float t = (pl.z - length(vec2(p) + 0.5 - pl.xy)) / (pl.z * 0.55);
    if (t > th) {
      c = pl.w > 0.5 ? uCool[c] : uWarm[c];
      break;
    }
  }
  if (shade == 1) c = uDark[c];
  if (uUnlit == 1) c = uDark[c];
  outColour = vec4(uPal[c], 1.0);
}`;
