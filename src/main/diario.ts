import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { format } from 'node:util'
import { app, BrowserWindow, Menu, shell } from 'electron'
import { pastaDados } from './store'

// Diário em disco (vigia-log.txt): o que aconteceu com o Vigia e com o Windows (tela bloqueada, travamentos, quedas
// de processo, erros). Sem ele, um "parou de madrugada" não deixa rastro nenhum.

const arq = () => join(pastaDados(), 'vigia-log.txt')
const MAX = 2 * 1024 * 1024

let janelaLogs: BrowserWindow | null = null
let janelaLogsPronta = false

export function anotar(texto: string) {
  const quando = new Date().toLocaleString('pt-BR', { hour12: false })
  const linha = `${quando}  ${texto}`
  try {
    const a = arq()
    if (existsSync(a) && statSync(a).size > MAX) renameSync(a, a.replace(/\.txt$/, '.antigo.txt'))
    appendFileSync(a, `${linha}\n`)
  } catch {
    /* disco cheio etc.: não derruba nada */
  }
  if (janelaLogs && !janelaLogs.isDestroyed() && janelaLogsPronta) {
    void janelaLogs.webContents.executeJavaScript(`window.__addLog && window.__addLog(${JSON.stringify(linha)})`).catch(() => { })
  }
}

let consoleCapturado = false
/** Como o Vigia abre sem CMD, grava console.warn / console.error no diário e mostra na janela de logs. */
export function iniciarCapturaConsole() {
  if (consoleCapturado) return
  consoleCapturado = true
  const origErr = console.error.bind(console)
  const origWarn = console.warn.bind(console)
  let dentro = false
  const encaminhar = (tag: string, args: unknown[]) => {
    if (dentro) return
    const texto = format(...args)
    // Anúncio/iframe barrado pelo enxuto: é o bloqueio funcionando, não erro (e cada linha tinha KBs de URL).
    if (texto.includes('ERR_BLOCKED_BY_CLIENT')) return
    dentro = true
    try {
      anotar(`[${tag}] ${texto.length > 600 ? texto.slice(0, 600) + '…' : texto}`)
    } finally {
      dentro = false
    }
  }
  console.error = (...args: unknown[]) => {
    origErr(...args)
    encaminhar('ERRO console', args)
  }
  console.warn = (...args: unknown[]) => {
    origWarn(...args)
    encaminhar('AVISO console', args)
  }
}

function lerUltimasLinhas(limite = 600): string[] {
  try {
    const a = arq()
    if (!existsSync(a)) return []
    const linhas = readFileSync(a, 'utf8').split(/\r?\n/).filter(Boolean)
    return linhas.slice(-limite)
  } catch {
    return []
  }
}

const HTML_LOGS = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8" />
<title>Logs — Vigia</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: #1b1b1e; color: #f2f2f4; font: 13px/1.45 Consolas, 'Cascadia Mono', monospace; display: flex; flex-direction: column; }
  header { display: flex; align-items: center; gap: 8px; padding: 8px 12px; background: #232327; border-bottom: 1px solid #303036; font-family: 'Segoe UI', system-ui, sans-serif; }
  input[type="search"] { flex: 1; background: #161619; color: #f2f2f4; border: 1px solid #303036; border-radius: 6px; padding: 5px 9px; font: inherit; }
  button { background: #2a2a2f; color: #f2f2f4; border: 1px solid #303036; border-radius: 6px; padding: 5px 10px; font: inherit; cursor: pointer; }
  button:hover { background: #333339; }
  label { display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; color: #a3a3ab; user-select: none; }
  #cnt { color: #6f6f78; font-size: 12px; }
  #lista { flex: 1; overflow: auto; padding: 10px 12px; white-space: pre-wrap; word-break: break-word; }
  .l { padding: 1px 0; }
  .l.aviso { color: #ddc06e; }
  .l.erro { color: #e57c87; }
  .l.guarda { color: #6b8fd6; }
</style>
</head>
<body>
  <header>
    <input id="q" type="search" placeholder="Filtrar logs… (Ctrl+Shift+L ou Esc fecha)" />
    <span id="cnt">0 linhas</span>
    <label><input id="auto" type="checkbox" checked /> Auto-rolar</label>
    <button id="copiar">Copiar</button>
    <button id="limpar">Limpar tela</button>
  </header>
  <main id="lista"></main>
  <script>
    const el = document.getElementById('lista');
    const q = document.getElementById('q');
    const auto = document.getElementById('auto');
    const cnt = document.getElementById('cnt');
    let todas = [];
    const classe = (s) => /\\bERRO\\b|Erro não tratado|caiu/i.test(s) ? 'erro' : /\\bAVISO\\b/i.test(s) ? 'aviso' : /\\[guarda\\]/i.test(s) ? 'guarda' : '';
    const render = () => {
      const f = q.value.trim().toLowerCase();
      const vis = f ? todas.filter((l) => l.toLowerCase().includes(f)) : todas;
      el.innerHTML = '';
      const frag = document.createDocumentFragment();
      for (const l of vis) {
        const d = document.createElement('div');
        d.className = 'l ' + classe(l);
        d.textContent = l;
        frag.appendChild(d);
      }
      el.appendChild(frag);
      cnt.textContent = vis.length + ' linhas';
      if (auto.checked) el.scrollTop = el.scrollHeight;
    };
    window.__setLogs = (linhas) => { todas = Array.isArray(linhas) ? linhas : []; render(); };
    window.__addLog = (linha) => {
      todas.push(linha);
      if (todas.length > 2000) todas.shift();
      const f = q.value.trim().toLowerCase();
      if (!f || linha.toLowerCase().includes(f)) {
        const d = document.createElement('div');
        d.className = 'l ' + classe(linha);
        d.textContent = linha;
        el.appendChild(d);
        cnt.textContent = el.childElementCount + ' linhas';
        if (auto.checked) el.scrollTop = el.scrollHeight;
      }
    };
    q.addEventListener('input', render);
    document.getElementById('limpar').onclick = () => { todas = []; render(); };
    document.getElementById('copiar').onclick = () => navigator.clipboard && navigator.clipboard.writeText(todas.join('\\n'));
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.close(); });
  </script>
</body>
</html>`

/** Abre (ou alterna, quando chamado pelo atalho Ctrl+Shift+L) a janela de logs em tempo real. */
export function abrirJanelaLogs(pai?: BrowserWindow | null, alternar = false) {
  if (janelaLogs && !janelaLogs.isDestroyed()) {
    if (alternar && janelaLogs.isFocused()) {
      janelaLogs.close()
      return
    }
    if (janelaLogs.isMinimized()) janelaLogs.restore()
    janelaLogs.show()
    janelaLogs.focus()
    return
  }
  janelaLogsPronta = false
  const w = new BrowserWindow({
    width: 960,
    height: 580,
    title: 'Logs — Vigia',
    backgroundColor: '#1b1b1e',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  })
  const recarregar = () => {
    if (w.isDestroyed()) return
    void w.webContents.executeJavaScript(`window.__setLogs && window.__setLogs(${JSON.stringify(lerUltimasLinhas())})`).catch(() => { })
  }
  w.setMenu(
    Menu.buildFromTemplate([
      { label: 'Abrir vigia-log.txt', click: () => void shell.openPath(arq()) },
      { label: 'Abrir pasta de dados', click: () => void shell.openPath(pastaDados()) },
      { label: 'Recarregar', click: recarregar },
      {
        label: 'DevTools do Vigia',
        click: () => {
          if (pai && !pai.isDestroyed()) pai.webContents.toggleDevTools()
        },
      },
    ]),
  )
  w.webContents.once('did-finish-load', () => {
    janelaLogsPronta = true
    recarregar()
  })
  w.on('closed', () => {
    janelaLogs = null
    janelaLogsPronta = false
  })
  void w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(HTML_LOGS))
  janelaLogs = w
}

// ---------------------------------------------------------------------------------------------------------------
// Batimento + guarda. O Vigia grava "estou vivo" a cada 15 s. Um processo separado e pequeno (o guarda) confere a
// cada 30 s: se o Vigia fechou sem você mandar, ou parou de responder por 3 min, ele o encerra e abre de novo.
// Saindo pelo "Sair" da bandeja, o batimento diz "saiu" e o guarda só vai embora.

const arqBatimento = () => join(pastaDados(), 'batimento.json')

export function bater(saiu = false) {
  try {
    writeFileSync(arqBatimento(), JSON.stringify({ pid: process.pid, em: Date.now(), saiu }))
  } catch {
    /* ignora */
  }
}

const GUARDA = String.raw`
const { readFileSync, appendFileSync } = require('node:fs')
const { spawn, execFileSync } = require('node:child_process')
const [pid, batimento, log, cmd, argsJson, cwd] = process.argv.slice(2)
const alvo = Number(pid)
const PASSO = 30000, PARADO = 3 * 60000
const anotar = (t) => { try { appendFileSync(log, new Date().toLocaleString('pt-BR', { hour12: false }) + '  [guarda] ' + t + '\n') } catch {} }
const ler = () => { try { return JSON.parse(readFileSync(batimento, 'utf8')) } catch { return null } }
const vivo = () => { try { process.kill(alvo, 0); return true } catch { return false } }
function reabrir(motivo) {
  anotar(motivo + ' Abrindo o Vigia de novo.')
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  try { spawn(cmd, JSON.parse(argsJson), { cwd, env, detached: true, stdio: 'ignore', windowsHide: false }).unref() } catch (e) { anotar('Falhou ao reabrir: ' + e) }
  process.exit(0)
}
let ultimo = Date.now()
setInterval(() => {
  const agora = Date.now()
  const dormiu = agora - ultimo > PASSO * 3 // o PC (e o guarda junto) ficou suspenso: não conta como travamento
  ultimo = agora
  const b = ler()
  if (!b || b.pid !== alvo) process.exit(0) // outro Vigia assumiu (ele tem o próprio guarda)
  if (b.saiu) process.exit(0) // você saiu pelo "Sair"
  if (!vivo()) {
    setTimeout(() => { const b2 = ler(); if (b2 && b2.pid === alvo && !b2.saiu) reabrir('O Vigia fechou sozinho (sem o "Sair").'); else process.exit(0) }, 5000)
    return
  }
  if (dormiu) return
  if (agora - b.em > PARADO) {
    anotar('O Vigia não responde há ' + Math.round((agora - b.em) / 60000) + ' min (travado). Encerrando o processo travado.')
    try { execFileSync('taskkill', ['/PID', String(alvo), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }) } catch {}
    setTimeout(() => reabrir('Processo travado encerrado.'), 5000)
  }
}, PASSO)
`

export function iniciarGuarda() {
  if ((process.env.VIGIA_CAPTURA && !process.env.VIGIA_TESTAR_GUARDA) || process.platform !== 'win32') return
  try {
    bater()
    const script = join(pastaDados(), 'guarda.cjs')
    writeFileSync(script, GUARDA)
    const filho = spawn(
      process.execPath,
      [script, String(process.pid), arqBatimento(), arq(), process.execPath, JSON.stringify(process.argv.slice(1)), process.cwd()],
      { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, detached: true, stdio: 'ignore', windowsHide: true },
    )
    filho.unref()
    anotar(`Guarda ligado (pid ${filho.pid}).`)
  } catch (e) {
    anotar(`Não consegui ligar o guarda: ${e}`)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Abrir com o Windows: depois de um reinício (tela azul, Windows Update, queda de luz) o Vigia volta sozinho.
// Abre direto a última versão compilada (não recompila), com "--auto" para o diário saber que foi o Windows.
// Grava direto na chave Run do usuário (HKCU, sem precisar de administrador), com o caminho entre aspas.
const CHAVE_RUN = String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
const NOME_RUN = 'Vigia'

export function comandoDeInicio() {
  // Instalado (Vigia.exe): o próprio exe já é o app. Pelo código: electron.exe + a pasta do projeto.
  return app.isPackaged ? `"${process.execPath}" --auto` : `"${process.execPath}" "${app.getAppPath()}" --auto`
}

function lerRun(): string | null {
  try {
    const saida = execFileSync('reg', ['query', CHAVE_RUN, '/v', NOME_RUN], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    const m = saida.match(/REG_SZ\s+(.+)/)
    return m ? m[1].trim() : null
  } catch {
    return null // não existe
  }
}

export function aplicarInicioComWindows(ligado: boolean) {
  // Nunca nos testes: não pode deixar um Vigia de teste registrado para abrir com o Windows.
  if (process.env.VIGIA_DADOS || process.env.VIGIA_CAPTURA || process.platform !== 'win32') return
  try {
    const atual = lerRun()
    const cmd = comandoDeInicio()
    if (ligado && atual !== cmd) {
      execFileSync('reg', ['add', CHAVE_RUN, '/v', NOME_RUN, '/t', 'REG_SZ', '/d', cmd, '/f'], { windowsHide: true, stdio: 'ignore' })
      anotar(`Abrir com o Windows: ligado (${cmd}).`)
    } else if (!ligado && atual !== null) {
      execFileSync('reg', ['delete', CHAVE_RUN, '/v', NOME_RUN, '/f'], { windowsHide: true, stdio: 'ignore' })
      anotar('Abrir com o Windows: desligado.')
    }
  } catch (e) {
    anotar(`Não consegui mudar o "abrir com o Windows": ${e}`)
  }
}
