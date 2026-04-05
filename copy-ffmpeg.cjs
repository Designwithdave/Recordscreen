/**
 * copy-ffmpeg.cjs
 *
 * Copies the ffmpeg binary from ffmpeg-static into dist-electron/
 * so the Electron main process can find it at runtime during development.
 *
 * Run via: node copy-ffmpeg.cjs
 * Or automatically via the "postinstall" npm script.
 */

const fs   = require('fs')
const path = require('path')

let ffmpegSrc
try {
  ffmpegSrc = require('ffmpeg-static')
} catch (e) {
  console.error('❌ ffmpeg-static is not installed. Run: npm install ffmpeg-static')
  process.exit(1)
}

if (!ffmpegSrc) {
  console.error('❌ ffmpeg-static returned an empty path.')
  process.exit(1)
}

const destDir  = path.join(__dirname, 'dist-electron')
const ext      = process.platform === 'win32' ? '.exe' : ''
const destFile = path.join(destDir, `ffmpeg${ext}`)

// Make sure dest directory exists
if (!fs.existsSync(destDir)) {
  fs.mkdirSync(destDir, { recursive: true })
  console.log(`📁 Created directory: dist-electron/`)
}

try {
  fs.copyFileSync(ffmpegSrc, destFile)
  // Make executable on unix
  if (process.platform !== 'win32') {
    fs.chmodSync(destFile, 0o755)
  }
  console.log(`✅ ffmpeg copied to: ${destFile}`)
  console.log(`   Source: ${ffmpegSrc}`)
} catch (err) {
  console.error(`❌ Failed to copy ffmpeg: ${err.message}`)
  process.exit(1)
}
