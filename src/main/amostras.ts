import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pastaDados } from './store'

// Leitura automática do protocolo do jogo, sem nenhum botão:
//  1) Catálogo de mensagens: para cada tipo ("t") recebido, guarda quantas vezes chegou e a última amostra,
//     com campos sensíveis (token, senha, e-mail...) apagados. Só mensagens RECEBIDAS: as enviadas carregam o login.
//  2) Cliente do jogo: guarda o app.js e os módulos do jogo, uma vez por sessão, e avisa quando a versão muda.
// Serve para escrever e manter os leitores (time, mercado, PvP) e perceber quando o jogo muda o formato.

const LIMITE_AMOSTRA = 2 * 1024 * 1024
const CHAVE_SENSIVEL = /token|senha|password|pass$|email|e-mail|cpf|telefone|phone|ip$|^ip|cookie|sess(ao|ion)id|segredo|secret/i
const TIPO_SENSIVEL = new Set(['sessao.renovada', 'hello', 'login'])

export const pastaLeitura = () => {
  const p = join(pastaDados(), 'leitura')
  mkdirSync(join(p, 'mensagens'), { recursive: true })
  mkdirSync(join(p, 'cliente'), { recursive: true })
  return p
}

interface Registro {
  n: number
  primeiraEm: number
  ultimaEm: number
  bytesMax: number
  contas: string[]
  amostra?: string
  sujo: boolean
}

function apagarSensivel(v: unknown, prof = 0): unknown {
  if (prof > 40 || v == null || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.slice(0, 200).map((x) => apagarSensivel(x, prof + 1)) // listas longas: 200 itens bastam
  const o: Record<string, unknown> = {}
  for (const [k, x] of Object.entries(v)) o[k] = CHAVE_SENSIVEL.test(k) ? '[apagado]' : apagarSensivel(x, prof + 1)
  return o
}

class Amostrador {
  private tipos = new Map<string, Registro>()
  private clienteSalvo = new Set<string>()
  private carregado = false

  private carregar() {
    if (this.carregado) return
    this.carregado = true
    try {
      const i = JSON.parse(readFileSync(join(pastaLeitura(), 'indice.json'), 'utf8'))
      for (const [t, r] of Object.entries<any>(i.tipos ?? {})) this.tipos.set(t, { ...r, sujo: false, amostra: undefined })
    } catch {
      /* primeira vez */
    }
  }

  registrar(tipo: string, dados: string, conta: string) {
    this.carregar()
    if (TIPO_SENSIVEL.has(tipo)) return
    const agora = Date.now()
    const r = this.tipos.get(tipo) ?? { n: 0, primeiraEm: agora, ultimaEm: agora, bytesMax: 0, contas: [], sujo: true }
    r.n++
    r.ultimaEm = agora
    r.bytesMax = Math.max(r.bytesMax, dados.length)
    if (!r.contas.includes(conta) && r.contas.length < 8) r.contas.push(conta)
    // Guarda a amostra sem processar; o tratamento (apagar sensível) só acontece na hora de salvar.
    r.amostra = dados.length > LIMITE_AMOSTRA ? undefined : dados
    r.sujo = true
    this.tipos.set(tipo, r)
  }

  get total() {
    this.carregar()
    return this.tipos.size
  }

  // Chamado a cada minuto: grava só os tipos que mudaram.
  salvar() {
    if (!this.carregado) return
    const pasta = pastaLeitura()
    let mudou = false
    for (const [t, r] of this.tipos) {
      if (!r.sujo) continue
      r.sujo = false
      mudou = true
      if (!r.amostra) continue
      try {
        const limpo = apagarSensivel(JSON.parse(r.amostra))
        writeFileSync(join(pasta, 'mensagens', `${t.replace(/[^a-z0-9._-]+/gi, '_')}.json`), JSON.stringify(limpo, null, 1))
      } catch {
        /* amostra não era JSON */
      }
      r.amostra = undefined // libera memória; a próxima mensagem desse tipo traz outra
    }
    if (mudou) {
      const tipos = Object.fromEntries([...this.tipos].sort((a, b) => b[1].n - a[1].n).map(([t, r]) => [t, { n: r.n, primeiraEm: r.primeiraEm, ultimaEm: r.ultimaEm, bytesMax: r.bytesMax, contas: r.contas }]))
      writeFileSync(join(pasta, 'indice.json'), JSON.stringify({ atualizadoEm: Date.now(), tipos }, null, 1))
    }
  }

  // Arquivos do cliente do jogo (JS/MJS/JSON do pokeidle.io): uma vez por sessão do app.
  querCliente(url: string): boolean {
    if (!/^https:\/\/([a-z0-9-]+\.)?pokeidle\.io\//i.test(url)) return false
    const caminho = new URL(url).pathname
    if (!/\.(m?js|json)$/i.test(caminho) && caminho !== '/app') return false
    if (/asset-packs\/categories/i.test(caminho)) return false // roupas de personagem: irrelevante e numeroso
    return !this.clienteSalvo.has(caminho)
  }

  // Devolve a versão nova (hash curto) quando o app.js mudou desde a última vez.
  salvarCliente(url: string, corpo: Buffer): string | null {
    const caminho = new URL(url).pathname
    this.clienteSalvo.add(caminho)
    const nome = caminho.replace(/^\/+/, '').replace(/[^a-z0-9._-]+/gi, '_').slice(0, 150) || 'raiz'
    const arq = join(pastaLeitura(), 'cliente', nome)
    const hash = createHash('sha1').update(corpo).digest('hex').slice(0, 12)
    let anterior: string | null = null
    if (existsSync(arq)) anterior = createHash('sha1').update(readFileSync(arq)).digest('hex').slice(0, 12)
    if (anterior === hash) return null
    writeFileSync(arq, corpo)
    return nome === 'app.js' && anterior ? hash : null
  }
}

export const amostrador = new Amostrador()
