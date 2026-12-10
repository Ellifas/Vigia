// Gera build/icon.png (256x256) com o mesmo desenho do ícone da bandeja. Rode: node build/gerar-icone.cjs
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { deflateSync } = require('node:zlib')

const T = 256
const c = (T - 1) / 2
const R = T / 2 - 2
const px = Buffer.alloc(T * (T * 4 + 1))
for (let y = 0; y < T; y++) {
  px[y * (T * 4 + 1)] = 0 // filtro "nenhum" da linha
  for (let x = 0; x < T; x++) {
    const dx = x - c
    const dy = y - c
    const d = Math.hypot(dx, dy)
    const i = y * (T * 4 + 1) + 1 + x * 4
    if (d > R) continue
    // Um olho (Vigia): fundo escuro, olho branco em forma de amêndoa, íris vermelha, pupila e um brilho.
    let cor = [32, 34, 40]
    const k = R * 1.25 // raio dos dois arcos que formam a amêndoa
    const dentroOlho = Math.hypot(dx, dy - (k - R * 0.42)) < k && Math.hypot(dx, dy + (k - R * 0.42)) < k && Math.abs(dx) < R * 0.86
    if (dentroOlho) cor = [245, 245, 245]
    if (dentroOlho && d < R * 0.36) cor = [230, 60, 60]
    if (d < R * 0.17) cor = [24, 24, 28]
    if (Math.hypot(dx + R * 0.12, dy + R * 0.12) < R * 0.07) cor = [255, 255, 255]
    const alfa = Math.max(0, Math.min(1, R - d)) // borda suave
    px[i] = cor[0]
    px[i + 1] = cor[1]
    px[i + 2] = cor[2]
    px[i + 3] = Math.round(255 * alfa)
  }
}

const crcTab = Array.from({ length: 256 }, (_, n) => {
  let k = n
  for (let j = 0; j < 8; j++) k = k & 1 ? 0xedb88320 ^ (k >>> 1) : k >>> 1
  return k >>> 0
})
const crc = (b) => {
  let r = 0xffffffff
  for (const v of b) r = crcTab[(r ^ v) & 0xff] ^ (r >>> 8)
  return (r ^ 0xffffffff) >>> 0
}
const bloco = (tipo, dados) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(dados.length)
  const td = Buffer.concat([Buffer.from(tipo), dados])
  const cr = Buffer.alloc(4)
  cr.writeUInt32BE(crc(td))
  return Buffer.concat([len, td, cr])
}
const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(T, 0)
ihdr.writeUInt32BE(T, 4)
ihdr[8] = 8 // bits
ihdr[9] = 6 // RGBA
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), bloco('IHDR', ihdr), bloco('IDAT', deflateSync(px)), bloco('IEND', Buffer.alloc(0))])
writeFileSync(join(__dirname, 'icon.png'), png)
console.log('build/icon.png', png.length, 'bytes')
