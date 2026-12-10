// Depois de gerar o instalador, copia para a pasta principal do projeto com um nome fixo e fácil de achar.
const fs = require('fs')
const path = require('path')
const raiz = path.join(__dirname, '..')
const versao = require(path.join(raiz, 'package.json')).version
const origem = path.join(raiz, process.env.VIGIA_PACOTE || 'dist', `Vigia-Setup-${versao}.exe`)
const destino = path.join(raiz, 'Instalar Vigia.exe')
if (!fs.existsSync(origem)) {
  console.error('Instalador não encontrado:', origem)
  process.exit(1)
}
fs.copyFileSync(origem, destino)
console.log(`Instalador da versão ${versao} copiado para: ${destino}`)
