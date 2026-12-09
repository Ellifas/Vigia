import { useEffect, useState } from 'react'
import { Bot, Calculator, Coins, Gamepad2, LayoutDashboard, Settings, Swords, Tv } from 'lucide-react'
import type { Config, Evento, StatusGeral } from '@shared/types'
import { api, tocarSom } from './api'
import { Contas } from './paginas/Contas'
import { Lives } from './paginas/Lives'
import { Painel } from './paginas/Painel'
import { Configuracoes } from './paginas/Configuracoes'
import { PvP } from './paginas/PvP'
import { Mercado } from './paginas/Mercado'
import { Calculadora } from './paginas/Calculadora'
import { Agente } from './paginas/Agente'

type Pagina = 'contas' | 'lives' | 'pvp' | 'mercado' | 'calculadora' | 'agente' | 'painel' | 'config'

const MENU: { id: Pagina; rotulo: string; Icone: typeof Tv }[] = [
  { id: 'contas', rotulo: 'Contas', Icone: Gamepad2 },
  { id: 'lives', rotulo: 'Lives', Icone: Tv },
  { id: 'pvp', rotulo: 'PvP', Icone: Swords },
  { id: 'mercado', rotulo: 'Mercado', Icone: Coins },
  { id: 'calculadora', rotulo: 'Calc', Icone: Calculator },
  { id: 'agente', rotulo: 'Agente', Icone: Bot },
  { id: 'painel', rotulo: 'Painel', Icone: LayoutDashboard },
  { id: 'config', rotulo: 'Ajustes', Icone: Settings },
]

const GERAL_VAZIO: StatusGeral = {
  contas: {},
  lives: {},
  loginsLives: { twitch: { logado: false }, kick: { logado: false } },
  memoriaTotalMB: 0,
  cpuTotal: 0,
  tiposDeMensagem: 0,
  oficiais: { twitch: [], kick: [], em: 0 },
}

function Marca() {
  // Olho dentro de um círculo dividido: "vigia".
  return (
    <svg className="marca" viewBox="0 0 36 36" aria-label="Vigia">
      <circle cx="18" cy="18" r="16" fill="#2a2a2f" />
      <path d="M2 18a16 16 0 0 1 32 0Z" fill="#ef5b6b" />
      <rect x="2" y="16.6" width="32" height="2.8" fill="#1b1b1e" />
      <circle cx="18" cy="18" r="6" fill="#1b1b1e" />
      <circle cx="18" cy="18" r="3.6" fill="#f2f2f4" />
      <circle cx="18" cy="18" r="1.6" fill="#1b1b1e" />
    </svg>
  )
}

export default function App() {
  const [pagina, setPagina] = useState<Pagina>('contas')
  const [cfg, setCfg] = useState<Config | null>(null)
  const [geral, setGeral] = useState<StatusGeral>(GERAL_VAZIO)
  const [eventos, setEventos] = useState<Evento[]>([])
  const [janelaVisivel, setJanelaVisivel] = useState(true)
  const [segundoPlano, setSegundoPlano] = useState(false) // você está em outro programa
  const [focoLive, setFocoLive] = useState<{ id: string; n: number } | null>(null)

  useEffect(() => {
    void api.obterConfig().then(setCfg)
    void api.obterEventos().then(setEventos)
    const desligar = [
      api.aoStatus(setGeral),
      api.aoEvento((e) => setEventos((l) => [...l.slice(-499), e])),
      api.aoSom(tocarSom),
      api.aoJanelaVisivel(setJanelaVisivel),
      (() => {
        // Espera 3 s antes de esconder (um alt-tab rápido não pisca nada); ao voltar, é na hora.
        let t: ReturnType<typeof setTimeout> | undefined
        const parar = api.aoJanelaFocada((focada) => {
          clearTimeout(t)
          if (focada) setSegundoPlano(false)
          else t = setTimeout(() => setSegundoPlano(true), 3000)
        })
        return () => {
          clearTimeout(t)
          parar()
        }
      })(),
      api.aoConfig(setCfg),
      api.aoAbrirLive((id) => {
        setPagina('lives')
        setFocoLive((f) => ({ id, n: (f?.n ?? 0) + 1 }))
      }),
    ]
    return () => desligar.forEach((f) => f())
  }, [])

  if (!cfg) return null

  const salvar = async (novo: Config) => setCfg(await api.salvarConfig(novo))
  const problemas = Object.values(geral.contas).filter((s) => !['ok', 'parada', 'carregando'].includes(s.estado)).length
  const contasNaTela = janelaVisivel && pagina === 'contas'
  const livesNaTela = janelaVisivel && pagina === 'lives'

  return (
    <div className="app">
      <nav className="menu">
        <Marca />
        {MENU.map(({ id, rotulo, Icone }) => (
          <button key={id} className={pagina === id ? 'ativo' : ''} onClick={() => setPagina(id)} title={rotulo}>
            <Icone size={20} strokeWidth={1.8} />
            <span className="menu-rotulo">{rotulo}</span>
            {id === 'painel' && problemas > 0 && <b className="selo">{problemas}</b>}
          </button>
        ))}
        <div className="rodape-menu num" title="Memória e CPU usadas pelo Vigia inteiro (contas + lives)">
          {(geral.memoriaTotalMB / 1024).toFixed(1)} GB
          <br />
          {Math.round(geral.cpuTotal)}% CPU
        </div>
      </nav>
      <main className="conteudo">
        {/* Contas e lives ficam sempre montadas (rodando); fora da tela, as abas são escondidas e não desenham. */}
        <div className={`camada ${pagina === 'contas' ? 'frente' : ''} ${contasNaTela ? '' : 'oculta'}`}>
          <Contas cfg={cfg} geral={geral} salvar={salvar} naTela={contasNaTela} segundoPlano={segundoPlano} irConfig={() => setPagina('config')} />
        </div>
        <div className={`camada ${pagina === 'lives' ? 'frente' : ''} ${livesNaTela ? '' : 'oculta'}`}>
          <Lives cfg={cfg} geral={geral} salvar={salvar} foco={focoLive} />
        </div>
        {/* O chat fica montado o tempo todo: a resposta continua chegando mesmo se você trocar de tela. */}
        <div className={`camada ${pagina === 'agente' ? 'frente' : ''}`}>
          <Agente />
        </div>
        {pagina !== 'contas' && pagina !== 'lives' && pagina !== 'agente' && (
          <div className="camada frente pagina">
            {pagina === 'pvp' && <PvP />}
            {pagina === 'mercado' && <Mercado cfg={cfg} geral={geral} salvar={salvar} />}
            {pagina === 'calculadora' && <Calculadora />}
            {pagina === 'painel' && <Painel cfg={cfg} geral={geral} eventos={eventos} />}
            {pagina === 'config' && <Configuracoes cfg={cfg} salvar={salvar} />}
          </div>
        )}
      </main>
    </div>
  )
}
