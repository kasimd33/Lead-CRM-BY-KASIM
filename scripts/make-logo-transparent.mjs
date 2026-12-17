// One-off: syvaxia-logo.jpeg sits on a black plate — convert near-black
// pixels to transparency so the logo works on light and dark themes.
// Output: public/syvaxia-logo.png
import Jimp from 'jimp'

const SRC = 'public/syvaxia-logo.jpeg'
const OUT = 'public/syvaxia-logo.png'

const img = await Jimp.read(SRC)
const THRESHOLD = 42      // luminance below this = background
const SOFTEN = 26         // alpha ramp width above the threshold

img.scan(0, 0, img.bitmap.width, img.bitmap.height, function (x, y, idx) {
  const r = this.bitmap.data[idx]
  const g = this.bitmap.data[idx + 1]
  const b = this.bitmap.data[idx + 2]
  const lum = 0.299 * r + 0.587 * g + 0.114 * b
  let alpha = 255
  if (lum <= THRESHOLD) alpha = 0
  else if (lum < THRESHOLD + SOFTEN) {
    // soften the edge so colored petals don't keep a black fringe
    alpha = Math.round(((lum - THRESHOLD) / SOFTEN) * 255)
  }
  this.bitmap.data[idx + 3] = alpha
})

await img.writeAsync(OUT)
console.log(`wrote ${OUT} (${img.bitmap.width}x${img.bitmap.height})`)
