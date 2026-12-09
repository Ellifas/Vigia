import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { session } from 'electron'
import type { LoginLive, Plataforma } from '@shared/types'
import { gravarJson, pastaDados } from './store'

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms))

const NAVEGADORES_WINDOWS = [
    join(process.env['PROGRAMFILES'] ?? 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    join(process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    join(process.env['LOCALAPPDATA'] ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    join(process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    join(process.env['PROGRAMFILES'] ?? 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    join(process.env['PROGRAMFILES'] ?? 'C:\\Program Files', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    join(process.env['LOCALAPPDATA'] ?? '', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
]

export function localizarNavegadorReal(): string | null {
    if (process.platform !== 'win32') return null
    for (const exe of NAVEGADORES_WINDOWS) {
        if (exe && existsSync(exe)) return exe
    }
    return null
}

// ------------------------------------------------------------------ Estado de login das lives (Twitch / Kick)

const arqContas = () => join(pastaDados(), 'lives-contas.json')

function lerNomesSalvos(): Partial<Record<Plataforma, string>> {
    try {
        return existsSync(arqContas()) ? JSON.parse(readFileSync(arqContas(), 'utf8')) : {}
    } catch {
        return {}
    }
}

function salvarNomeConta(p: Plataforma, usuario?: string) {
    const atual = lerNomesSalvos()
    if (usuario) atual[p] = usuario
    else delete atual[p]
    gravarJson(arqContas(), atual)
}

const estadoLogins: Record<Plataforma, LoginLive> = {
    twitch: { logado: false },
    kick: { logado: false },
}

export function obterLoginsLives(): Record<Plataforma, LoginLive> {
    return {
        twitch: { ...estadoLogins.twitch },
        kick: { ...estadoLogins.kick },
    }
}

const filtroDaPlataforma = (p: Plataforma) =>
    p === 'twitch'
        ? (h: string) => /(^|\.)twitch\.tv$/i.test(h.replace(/^\./, ''))
        : (h: string) => /(^|\.)kick\.com$/i.test(h.replace(/^\./, ''))

function usuarioDosCookiesTwitch(cookies: { name: string; value: string }[]): string | undefined {
    const tw = cookies.find((c) => c.name === 'twilight-user' && c.value)
    if (tw) {
        try {
            const parsed = JSON.parse(decodeURIComponent(tw.value))
            const nome = String(parsed?.displayName || parsed?.login || '').trim()
            if (nome) return nome
        } catch {
            /* ignora JSON malformado */
        }
    }
    const login = cookies.find((c) => (c.name === 'login' || c.name === 'name') && c.value)
    if (login) {
        try {
            const nome = decodeURIComponent(login.value).replace(/^"|"$/g, '').trim()
            if (nome) return nome
        } catch {
            return login.value
        }
    }
    return undefined
}

async function verificarPlataforma(p: Plataforma): Promise<LoginLive> {
    const ses = session.fromPartition(`persist:live-${p}`)
    const filtro = filtroDaPlataforma(p)
    const todos = await ses.cookies.get({})
    const daPlat = todos.filter((c) => filtro(c.domain ?? ''))
    const salvos = lerNomesSalvos()

    if (p === 'twitch') {
        const auth = daPlat.find((c) => c.name === 'auth-token' && c.value.length >= 10)
        if (!auth) {
            if (salvos.twitch) salvarNomeConta('twitch', undefined)
            return { logado: false }
        }
        let usuario = usuarioDosCookiesTwitch(daPlat) ?? salvos.twitch
        if (!usuario) {
            try {
                const r = await ses.fetch('https://id.twitch.tv/oauth2/validate', {
                    headers: { Authorization: `OAuth ${auth.value}` },
                })
                if (r.ok) {
                    const j: any = await r.json()
                    if (j?.login) usuario = String(j.login)
                }
            } catch {
                /* sem rede ou token de formato interno */
            }
        }
        if (usuario && usuario !== salvos.twitch) salvarNomeConta('twitch', usuario)
        return { logado: true, usuario }
    }

    // Kick
    const tokenCookie = daPlat.find((c) => c.name === 'session_token' && c.value.length >= 10)
    const rememberCookie = daPlat.find((c) => c.name.startsWith('remember_web') && c.value.length >= 10)
    if (!tokenCookie && !rememberCookie) {
        if (salvos.kick) salvarNomeConta('kick', undefined)
        return { logado: false }
    }
    let usuario = salvos.kick
    if (!usuario) {
        try {
            const headers: Record<string, string> = { Accept: 'application/json' }
            if (tokenCookie) headers.Authorization = `Bearer ${decodeURIComponent(tokenCookie.value)}`
            const r = await ses.fetch('https://kick.com/api/v1/user', { headers })
            if (r.ok) {
                const j: any = await r.json()
                const nome = String(j?.username || j?.name || '').trim()
                if (nome) usuario = nome
            }
        } catch {
            /* Cloudflare pode bloquear fetch direto fora da página; nome é preenchido pelo login via navegador */
        }
    }
    if (usuario && usuario !== salvos.kick) salvarNomeConta('kick', usuario)
    return { logado: true, usuario }
}

/** Revalida os cookies das partições de live e atualiza o status/nome das contas conectadas. */
export async function atualizarLoginsLives(): Promise<Record<Plataforma, LoginLive>> {
    const [twitch, kick] = await Promise.all([
        verificarPlataforma('twitch').catch(() => estadoLogins.twitch),
        verificarPlataforma('kick').catch(() => estadoLogins.kick),
    ])
    estadoLogins.twitch = twitch
    estadoLogins.kick = kick
    return obterLoginsLives()
}

/** Remove os cookies da plataforma no Vigia (desconecta). */
export async function desconectarLive(p: Plataforma): Promise<void> {
    const ses = session.fromPartition(`persist:live-${p}`)
    const filtro = filtroDaPlataforma(p)
    const antigos = await ses.cookies.get({})
    for (const a of antigos) {
        if (!filtro(a.domain ?? '')) continue
        const host = (a.domain ?? '').replace(/^\./, '')
        if (!host) continue
        const url = `${a.secure ? 'https' : 'http'}://${host}${a.path || '/'}`
        await ses.cookies.remove(url, a.name).catch(() => { })
    }
    await ses.cookies.flushStore()
    salvarNomeConta(p, undefined)
    estadoLogins[p] = { logado: false }
}

// ------------------------------------------------------------------ Login via Chrome/Edge/Brave real (CDP)

function portaLivre(): Promise<number> {
    return new Promise((resolve, reject) => {
        const srv = createServer()
        srv.unref()
        srv.on('error', reject)
        srv.listen(0, '127.0.0.1', () => {
            const addr = srv.address()
            const porta = typeof addr === 'object' && addr ? addr.port : 0
            srv.close(() => (porta ? resolve(porta) : reject(new Error('sem porta livre'))))
        })
    })
}

async function fetchJson<T>(url: string, timeoutMs = 2500): Promise<T | null> {
    const ac = new AbortController()
    const t = setTimeout(() => ac.abort(), timeoutMs)
    try {
        const r = await fetch(url, { signal: ac.signal })
        if (!r.ok) return null
        return (await r.json()) as T
    } catch {
        return null
    } finally {
        clearTimeout(t)
    }
}

interface CdpCookie {
    name: string
    value: string
    domain: string
    path: string
    expires?: number
    httpOnly?: boolean
    secure?: boolean
    sameSite?: string
}

function cdpComando<T = any>(wsUrl: string, method: string, params: Record<string, unknown> = {}): Promise<T> {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(wsUrl)
        const id = 1
        let finalizado = false
        const fim = (fn: () => void) => {
            if (finalizado) return
            finalizado = true
            clearTimeout(timer)
            try {
                ws.close()
            } catch {
                /* ignora */
            }
            fn()
        }
        const timer = setTimeout(() => fim(() => reject(new Error(`timeout CDP ${method}`))), 5000)
        ws.onopen = () => {
            ws.send(JSON.stringify({ id, method, params }))
        }
        ws.onmessage = (ev) => {
            try {
                const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data))
                if (msg.id !== id) return
                if (msg.error) fim(() => reject(new Error(String(msg.error.message ?? 'erro CDP'))))
                else fim(() => resolve(msg.result as T))
            } catch {
                /* ignora frame inválido */
            }
        }
        ws.onerror = () => fim(() => reject(new Error(`falha WebSocket CDP ${method}`)))
        ws.onclose = () => fim(() => reject(new Error(`CDP fechado em ${method}`)))
    })
}

async function lerCookiesViaCdp(
    porta: number,
    browserWs: string,
    filtroDominio: (host: string) => boolean,
): Promise<CdpCookie[]> {
    let todos: CdpCookie[] = []
    try {
        const res = await cdpComando<{ cookies?: CdpCookie[] }>(browserWs, 'Storage.getCookies')
        if (Array.isArray(res?.cookies)) todos = res.cookies
    } catch {
        /* tenta pelo target da aba */
    }
    if (!todos.length) {
        const alvos = await fetchJson<{ type?: string; webSocketDebuggerUrl?: string }[]>(`http://127.0.0.1:${porta}/json/list`)
        const abaWs = alvos?.find((a) => a.type === 'page' && a.webSocketDebuggerUrl)?.webSocketDebuggerUrl
        if (abaWs) {
            try {
                const res = await cdpComando<{ cookies?: CdpCookie[] }>(abaWs, 'Network.getAllCookies')
                if (Array.isArray(res?.cookies)) todos = res.cookies
            } catch {
                /* ignora */
            }
        }
    }
    return todos.filter((c) => c.name && c.value && filtroDominio(c.domain ?? ''))
}

async function lerUsuarioViaCdp(porta: number, p: Plataforma): Promise<string | undefined> {
    const alvos = await fetchJson<{ type?: string; url?: string; webSocketDebuggerUrl?: string }[]>(`http://127.0.0.1:${porta}/json/list`)
    const hostRe = p === 'twitch' ? /twitch\.tv/i : /kick\.com/i
    const aba = alvos?.find((a) => a.type === 'page' && a.webSocketDebuggerUrl && hostRe.test(a.url ?? ''))
    if (!aba?.webSocketDebuggerUrl) return undefined

    const expr =
        p === 'kick'
            ? `fetch('/api/v1/user', { credentials: 'include', headers: { Accept: 'application/json' } }).then(r => r.ok ? r.json() : null).then(d => (d && (d.username || d.name)) || '').catch(() => '')`
            : `(() => {
          const m = document.cookie.match(/(?:^|;\\s*)twilight-user=([^;]+)/);
          if (m) { try { const u = JSON.parse(decodeURIComponent(m[1])); return u.displayName || u.login || ''; } catch {} }
          const l = document.cookie.match(/(?:^|;\\s*)login=([^;]+)/);
          return l ? decodeURIComponent(l[1]).replace(/^"|"$/g, '') : '';
        })()`
    try {
        const res = await cdpComando<{ result?: { value?: unknown } }>(aba.webSocketDebuggerUrl, 'Runtime.evaluate', {
            expression: expr,
            awaitPromise: true,
            returnByValue: true,
        })
        const nome = typeof res?.result?.value === 'string' ? res.result.value.trim() : ''
        return nome || undefined
    } catch {
        return undefined
    }
}

function temSessaoValida(p: Plataforma, cookies: CdpCookie[]): boolean {
    if (!cookies.length) return false
    if (p === 'twitch') return cookies.some((c) => c.name === 'auth-token' && c.value.length >= 10)
    return cookies.some((c) => (c.name === 'session_token' || c.name.startsWith('remember_web')) && c.value.length >= 10)
}

function mapearSameSite(s?: string): 'unspecified' | 'no_restriction' | 'lax' | 'strict' {
    if (s === 'Strict') return 'strict'
    if (s === 'Lax') return 'lax'
    if (s === 'None') return 'no_restriction'
    return 'unspecified'
}

async function injetarCookiesNaParticao(
    p: Plataforma,
    cookies: CdpCookie[],
    filtroDominio: (host: string) => boolean,
): Promise<number> {
    const ses = session.fromPartition(`persist:live-${p}`)

    const antigos = await ses.cookies.get({})
    for (const a of antigos) {
        if (!filtroDominio(a.domain ?? '')) continue
        const host = (a.domain ?? '').replace(/^\./, '')
        if (!host) continue
        const url = `${a.secure ? 'https' : 'http'}://${host}${a.path || '/'}`
        await ses.cookies.remove(url, a.name).catch(() => { })
    }

    // Cookies de sessão (ex.: auth-token da Twitch) ganham 180 dias para não deslogar ao reiniciar o Vigia.
    const expiraPadrao = Math.floor(Date.now() / 1000) + 180 * 86_400
    let aplicados = 0
    for (const c of cookies) {
        const cleanHost = (c.domain ?? '').replace(/^\./, '')
        if (!cleanHost) continue
        const ehHostPrefix = c.name.startsWith('__Host-')
        const ehSecurePrefix = c.name.startsWith('__Secure-')
        const sameSite = mapearSameSite(c.sameSite)
        const secure = ehHostPrefix || ehSecurePrefix || sameSite === 'no_restriction' || !!c.secure
        const domain = !ehHostPrefix && c.domain.startsWith('.') ? c.domain : undefined
        const path = ehHostPrefix ? '/' : c.path || '/'
        const url = `${secure ? 'https' : 'http'}://${cleanHost}${path}`
        const expirationDate = c.expires && c.expires > 0 ? c.expires : expiraPadrao
        try {
            await ses.cookies.set({
                url,
                name: c.name,
                value: c.value,
                domain,
                path,
                secure,
                httpOnly: !!c.httpOnly,
                sameSite,
                expirationDate,
            })
            aplicados++
        } catch {
            /* ignora cookie incompatível */
        }
    }
    await ses.cookies.flushStore()
    return aplicados
}

export type ResultadoLoginExterno = 'ok' | 'cancelado' | 'sem-navegador'

const emAndamento = new Set<Plataforma>()

/**
 * Abre uma janela limpa do Chrome/Edge/Brave real com CDP local (perfil temporário isolado),
 * espera o login concluir, captura o nome da conta + cookies descriptografados direto para a partição
 * do Electron e fecha a janela temporária sozinho.
 */
export async function loginViaNavegadorReal(
    p: Plataforma,
    aoStatus?: (msg: string, nivel?: 'info' | 'aviso' | 'erro') => void,
): Promise<ResultadoLoginExterno> {
    if (emAndamento.has(p)) return 'cancelado'
    const exe = localizarNavegadorReal()
    if (!exe) return 'sem-navegador'

    emAndamento.add(p)
    const nomePlat = p === 'twitch' ? 'Twitch' : 'Kick'
    const perfilTemp = mkdtempSync(join(tmpdir(), `vigia-login-${p}-`))
    const limparTemp = () =>
        setTimeout(() => {
            try {
                rmSync(perfilTemp, { recursive: true, force: true })
            } catch {
                /* pasta ainda liberando no Windows */
            }
        }, 3000)

    let porta: number
    try {
        porta = await portaLivre()
    } catch {
        emAndamento.delete(p)
        limparTemp()
        return 'sem-navegador'
    }

    const urlInicial = p === 'twitch' ? 'https://www.twitch.tv/login' : 'https://kick.com/'
    const filtro = filtroDaPlataforma(p)

    aoStatus?.(`Abrindo navegador real para entrar na ${nomePlat}. Faça login normalmente que a sessão será importada sozinha.`, 'info')

    const proc = spawn(
        exe,
        [
            `--user-data-dir=${perfilTemp}`,
            `--remote-debugging-port=${porta}`,
            '--remote-debugging-address=127.0.0.1',
            '--remote-allow-origins=*',
            '--no-first-run',
            '--no-default-browser-check',
            '--new-window',
            urlInicial,
        ],
        { detached: true, stdio: 'ignore', windowsHide: false },
    )
    proc.unref()

    let procSaiu = false
    proc.on('exit', () => {
        procSaiu = true
    })

    const limiteMs = 4 * 60_000
    const inicio = Date.now()
    let browserWs: string | null = null
    let falhasAposConectar = 0
    let cookiesCapturados: CdpCookie[] = []
    let usuarioDetectado: string | undefined

    try {
        while (Date.now() - inicio < limiteMs) {
            await espera(1200)
            const info = await fetchJson<{ webSocketDebuggerUrl?: string }>(`http://127.0.0.1:${porta}/json/version`)
            if (!info?.webSocketDebuggerUrl) {
                if (browserWs) {
                    falhasAposConectar++
                    if (falhasAposConectar >= 2) break // usuário fechou o navegador
                } else if (procSaiu && Date.now() - inicio > 8000) {
                    break
                }
                continue
            }
            browserWs = info.webSocketDebuggerUrl
            falhasAposConectar = 0

            const abas = await fetchJson<{ type?: string }[]>(`http://127.0.0.1:${porta}/json/list`)
            if (Array.isArray(abas) && abas.filter((a) => a.type === 'page').length === 0) break

            const achados = await lerCookiesViaCdp(porta, browserWs, filtro)
            let ok = temSessaoValida(p, achados)
            if (!ok && p === 'kick' && achados.length > 0) {
                // Garante detecção na Kick mesmo se o nome do cookie de sessão mudar.
                const u = await lerUsuarioViaCdp(porta, 'kick')
                if (u) {
                    usuarioDetectado = u
                    ok = true
                }
            }
            if (ok) {
                await espera(1500)
                const finais = await lerCookiesViaCdp(porta, browserWs, filtro)
                cookiesCapturados = finais.length >= achados.length ? finais : achados
                if (!usuarioDetectado) {
                    usuarioDetectado =
                        (p === 'twitch' ? usuarioDosCookiesTwitch(cookiesCapturados) : undefined) ?? (await lerUsuarioViaCdp(porta, p))
                }
                break
            }
        }

        if (browserWs) {
            await cdpComando(browserWs, 'Browser.close').catch(() => { })
        }
        try {
            if (!procSaiu) proc.kill()
        } catch {
            /* ignora */
        }

        if (cookiesCapturados.length) {
            const n = await injetarCookiesNaParticao(p, cookiesCapturados, filtro)
            if (usuarioDetectado) salvarNomeConta(p, usuarioDetectado)
            await atualizarLoginsLives()
            const quem = estadoLogins[p].usuario ? ` (${estadoLogins[p].usuario})` : ''
            aoStatus?.(`Login da ${nomePlat}${quem} importado (${n} cookies) e lives atualizadas.`, 'info')
            return 'ok'
        }

        aoStatus?.(`Login da ${nomePlat} não foi concluído.`, 'aviso')
        return 'cancelado'
    } finally {
        emAndamento.delete(p)
        limparTemp()
    }
}
