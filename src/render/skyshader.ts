// The sky dome's GLSL, split from aurora.ts (which owns the wiring and the
// survival journey math) so each file is one job. One shader serves both
// worlds: every survival-only term is gated by a uniform whose default is zero,
// so at defaults this renders the time-trial night sky bit-for-bit.

export const SKY_VERTEX_SHADER = `
  varying vec3 vDir;
  void main() {
    vDir = position; // dome is centered on the camera, so local dir = world dir
    gl_Position = (projectionMatrix * modelViewMatrix * vec4(position, 1.0)).xyww; // at the far plane, whatever its size: behind everything already drawn
  }
`;

export const SKY_FRAGMENT_SHADER = `
  precision highp float;
  varying vec3 vDir;
  uniform float uTime;
  uniform vec3 uHorizon;
  uniform vec3 uZenith;
  uniform vec3 uSkyMid;
  uniform float uSkyMidStrength;
  uniform vec3 uLow;
  uniform vec3 uMid;
  uniform vec3 uHigh;
  uniform float uBoost;
  uniform float uWispy;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunStrength;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x),
               mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.0; a *= 0.5; }
    return v;
  }

  void main() {
    vec3 dir = normalize(vDir);
    float h = dir.y;

    // Dark base sky: deepest at the zenith, lifting toward the horizon. The
    // exponent keeps the horizon colour through the low and mid sky and only
    // falls to the deep zenith near straight up - at 0.6 the sky was already
    // two thirds black 30 degrees up, so every crest that pitched the camera
    // filled the screen with void.
    vec3 sky = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 1.5));

    // A third stop, for skies that stratify: a belt inserted between horizon
    // and zenith (a sunset's magenta band). Strength 0 leaves the two-stop
    // gradient exactly as it was - the ice sky never sets it.
    float band = smoothstep(0.02, 0.22, h) * smoothstep(0.65, 0.25, h);
    sky = mix(sky, uSkyMid, uSkyMidStrength * band);

    // The sun: a tight core inside two widening halos, all additive, so it
    // reads as glare in the air rather than a pasted disc. Strength 0 (ice,
    // and the scorched end of survival where the sun has set) removes it.
    // Halos kept small: at 0.35/0.12 the wide terms washed a quarter of the
    // dome toward white and the sun read as a searchlight, not daylight.
    float toSun = max(dot(dir, uSunDir), 0.0);
    sky += uSunColor * uSunStrength *
           (pow(toSun, 350.0) * 0.9 + pow(toSun, 24.0) * 0.16 + pow(toSun, 6.0) * 0.04);

    // Aurora above the horizon. A (cos,sin) azimuth loop keeps the curtains
    // seamless all the way around; height drives the vertical streaking.
    // uWispy slides the same fbm from aurora (vertical streaks, drifting) to
    // cirrus (flat strata, near-still) - survival's clouds are the time trial's
    // curtains lying down, which is what keeps the two skies one system.
    float azimuth = atan(dir.z, dir.x);
    vec2 loop = vec2(cos(azimuth), sin(azimuth)) * mix(2.0, 3.0, uWispy);
    float hs1 = mix(2.5, 12.0, uWispy);
    float hs2 = mix(3.5, 14.0, uWispy);
    float drift = mix(1.0, 0.35, uWispy);
    float c1 = fbm(loop + vec2(uTime * 0.04 * drift, h * hs1 - uTime * 0.06 * drift));
    float c2 = fbm(loop * 1.7 + vec2(-uTime * 0.03 * drift, h * hs2 + uTime * 0.05 * drift));
    float curtain = pow(c1, 2.2) * 0.7 + pow(c2, 3.0) * 0.5;
    curtain *= smoothstep(-0.02, 0.5, h) * smoothstep(1.0, 0.3, h);

    // Three-stop gradient up the curtain, nudged by noise. Uniforms rather than
    // constants so a second world can burn where this one glows - the SHAPE of
    // the aurora is the thing worth keeping across both, not its colour.
    float hue = clamp(h * 1.5 + c2 * 0.5, 0.0, 1.0);
    vec3 aurora = mix(uLow, uMid, smoothstep(0.0, 0.5, hue));
    aurora = mix(aurora, uHigh, smoothstep(0.5, 1.0, hue));

    gl_FragColor = vec4(sky + aurora * curtain * 1.5 * uBoost, 1.0);
  }
`;
