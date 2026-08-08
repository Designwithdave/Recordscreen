precision mediump float;
uniform sampler2D screenTexture;
uniform vec2 viewportXY;
uniform vec2 viewportSize;
uniform vec2 screenSize;
varying vec2 texCoord;
void main() { vec2 sourceUV = clamp((texCoord * viewportSize + viewportXY) / screenSize, 0.0, 1.0); gl_FragColor = texture2D(screenTexture, sourceUV); }
