precision mediump float;
uniform sampler2D screenTexture;
uniform vec2 cursorPos;
uniform float spotlightRadius;
uniform float dimIntensity;
varying vec2 texCoord;
void main() { vec4 color = texture2D(screenTexture, texCoord); float distanceFromCursor = distance(gl_FragCoord.xy, cursorPos); float dim = smoothstep(spotlightRadius, spotlightRadius + 80.0, distanceFromCursor); color.rgb *= 1.0 - dim * dimIntensity; gl_FragColor = color; }
