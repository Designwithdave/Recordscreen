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
const { spawnSync } = require('child_process')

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

/**
 * Windows reports ERROR_BAD_EXE_FORMAT (Node's EFTYPE) when a downloaded PE
 * file is truncated. Check the section table instead of trusting that the
 * file exists: ffmpeg-static's installer skips any existing file, even a
 * partial download left behind by an interrupted install.
 */
function isValidWindowsExecutable(file) {
  try {
    const bytes = fs.readFileSync(file)
    if (bytes.length < 0x40 || bytes.toString('ascii', 0, 2) !== 'MZ') return false

    const peOffset = bytes.readUInt32LE(0x3c)
    if (peOffset < 0x40 || peOffset + 24 > bytes.length) return false
    if (bytes.toString('ascii', peOffset, peOffset + 4) !== 'PE\0\0') return false

    const sectionCount = bytes.readUInt16LE(peOffset + 6)
    const optionalHeaderSize = bytes.readUInt16LE(peOffset + 20)
    if (sectionCount === 0 || sectionCount > 96) return false

    const sectionTable = peOffset + 24 + optionalHeaderSize
    if (sectionTable + sectionCount * 40 > bytes.length) return false

    for (let index = 0; index < sectionCount; index += 1) {
      const section = sectionTable + index * 40
      const rawSize = bytes.readUInt32LE(section + 16)
      const rawOffset = bytes.readUInt32LE(section + 20)
      if (rawSize > 0 && rawOffset + rawSize > bytes.length) return false
    }

    return true
  } catch {
    return false
  }
}

function ensureValidWindowsExecutable(file) {
  if (process.platform !== 'win32' || isValidWindowsExecutable(file)) return

  console.warn('⚠️ ffmpeg-static contains an incomplete Windows executable; downloading a fresh copy...')
  fs.rmSync(file, { force: true })

  const installer = require.resolve('ffmpeg-static/install.js')
  const install = spawnSync(process.execPath, [installer], { stdio: 'inherit' })
  if (install.error) throw install.error
  if (install.status !== 0) {
    throw new Error(`ffmpeg-static download failed with exit code ${install.status}`)
  }
  if (!isValidWindowsExecutable(file)) {
    throw new Error(`ffmpeg-static downloaded an invalid or incomplete executable: ${file}`)
  }
}

try {
  ensureValidWindowsExecutable(ffmpegSrc)
} catch (err) {
  console.error(`❌ ${err.message}`)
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
