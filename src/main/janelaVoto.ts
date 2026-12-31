import { app, BrowserWindow, session, shell, webContents, type Session } from 'electron'

// Vote & Ganhe: cada conta do jogo tem o SEU navegador de voto (partição própria, login do Google
// separado e guardado: conta 1 → web 1, conta 2 → web 2...). Ele só existe enquanto a janela está
// aberta: ao fechar, a página, os pop-ups de login e o processo dela são encerrados.
// Quem vota é você: o Vigia só abre a página que o jogo indicou, com o nick já preenchido.

const janelas = new Map<string, BrowserWindow>()

// Login do Google (pop-up ou redirecionamento) e a própria página de voto ficam dentro da janela;
// qualquer outro link vai para o navegador padrão.
const DENTRO = /^https:\/\/([a-z0-9-]+\.)*(idlehub\.io|google\.com|gstatic\.com|googleusercontent\.com)(\/|$)/i

export const particaoDoVoto = (contaId: string) => `persist:voto-${contaId}`

export function abrirJanelaVoto(o: { contaId: string; nome: string; url: string; preparar: (s: Session) => void }) {
  const atual = janelas.get(o.contaId)
  if (atual && !atual.isDestroyed()) {
    if (atual.isMinimized()) atual.restore()
    atual.show()
    atual.focus()
    return
  }

  // Antes de criar a janela: o login do Google precisa valer já na primeira página.
  o.preparar(session.fromPartition(particaoDoVoto(o.contaId)))
  const w = new BrowserWindow({
    width: 560,
    height: 840,
    title: `Votar — ${o.nome}`,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      partition: particaoDoVoto(o.contaId),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  janelas.set(o.contaId, w)

  const filhas = new Set<BrowserWindow>()
  const pids = new Set<number>()
  const anotarPid = (wc: Electron.WebContents) => {
    try {
      const pid = wc.getOSProcessId()
      if (pid > 0) pids.add(pid)
    } catch {
      /* ainda sem processo */
    }
  }

  const tratarLink = (wc: Electron.WebContents) =>
    wc.setWindowOpenHandler(({ url }) => {
      if (DENTRO.test(url)) return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 720, autoHideMenuBar: true, parent: w } }
      if (/^https:\/\//i.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
  tratarLink(w.webContents)
  w.webContents.on('did-create-window', (filha) => {
    filhas.add(filha)
    tratarLink(filha.webContents)
    filha.webContents.on('did-finish-load', () => anotarPid(filha.webContents))
    filha.on('closed', () => filhas.delete(filha))
  })
  w.webContents.on('did-finish-load', () => anotarPid(w.webContents))
  w.on('page-title-updated', (e) => {
    e.preventDefault() // mantém "Votar — conta" no título, para saber qual web é qual
  })
  w.once('ready-to-show', () => w.show())

  w.on('close', () => {
    anotarPid(w.webContents)
    for (const f of filhas) if (!f.isDestroyed()) f.destroy()
  })
  w.on('closed', () => {
    janelas.delete(o.contaId)
    // O Chromium normalmente encerra o processo sozinho; se ele ficar para trás, encerro eu,
    // mas só se nenhuma outra página do Vigia estiver usando o mesmo processo.
    setTimeout(() => {
      const emUso = new Set(
        webContents.getAllWebContents().filter((x) => !x.isDestroyed()).map((x) => {
          try {
            return x.getOSProcessId()
          } catch {
            return -1
          }
        }),
      )
      const vivos = new Set(app.getAppMetrics().map((m) => m.pid))
      for (const pid of pids) {
        if (emUso.has(pid) || !vivos.has(pid)) continue
        try {
          process.kill(pid)
        } catch {
          /* já saiu */
        }
      }
    }, 2000)
  })

  void w.loadURL(o.url)
}
