// Instalador do Vigia (electron-builder). Gera um .exe que instala só para o usuário (sem administrador),
// cria atalhos e publica nas Releases do GitHub. O app instalado procura versão nova lá sozinho (electron-updater).
//
// Publicar uma versão: suba o "version" do package.json, faça commit e crie a tag igual (ex.: v0.2.0):
//   git tag v0.2.0 && git push origin main --tags
// O GitHub Actions (.github/workflows/release.yml) compila e publica; quem tem o Vigia instalado recebe sozinho.
//
// VIGIA_OUT (padrão "out") escolhe a pasta compilada que entra no instalador: para testar sem mexer no app aberto,
// use VIGIA_OUT=out-pacote (o electron-vite compila lá e o instalador pega de lá).
const saida = process.env.VIGIA_OUT || 'out'

module.exports = {
  appId: 'io.github.ellifas.vigia',
  productName: 'Vigia',
  // Mesma pasta de dados de quem já usa pelo código (%APPDATA%\Vigia): contas, lives e histórico continuam.
  directories: { output: process.env.VIGIA_PACOTE || 'dist' },
  files: [`${saida}/**`, 'build/icon.png', 'package.json'],
  extraMetadata: { main: `${saida}/main/index.js` },
  asar: true,
  win: { icon: 'build/icon.png', target: [{ target: 'nsis', arch: ['x64'] }] },
  nsis: {
    oneClick: true, // instala com um clique, sem perguntas
    perMachine: false, // só para o usuário: não pede administrador
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Vigia',
    artifactName: 'Vigia-Setup-${version}.${ext}', // sem espaços: o mesmo nome que fica nas Releases
    deleteAppDataOnUninstall: false, // desinstalar não apaga contas, lives nem histórico
  },
  publish: [{ provider: 'github', owner: 'Ellifas', repo: 'Vigia', releaseType: 'release' }],
}
