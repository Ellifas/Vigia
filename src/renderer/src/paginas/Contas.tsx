import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, Compass, Eye, EyeOff, Flame, Gamepad2, LayoutGrid, Maximize2, Minimize2, PanelRight, RotateCw, Square, Vote, X, Zap } from 'lucide-react'
import { distribuirIvTotal } from '@shared/calculadora'
import type { Config, EstadoConta, EstadoVoto, HuntLinha, HuntOpcoes, StatsSeis, StatusConta, StatusGeral } from '@shared/types'
import { api, atras } from '../api'
import { Webview } from '../Webview'

// Tamanho em que o jogo é desenhado antes de encolher: numa tela cheia (1920 px, grade 2x2) cada quadro já tem isso,
// então lá nada muda; em janela menor o jogo diminui por igual.
const JOGO_MINIMO = { largura: 880, altura: 440 }

type LayoutContas = 'grade' | 'principal' | 'foco' | 'oculto'

export const ROTULO_ESTADO: Record<EstadoConta, string> = {
  parada: 'Parada',
  carregando: 'Carregando',
  ok: 'Rodando',
  'sem-conexao': 'Sem conexão',
  travada: 'Travada',
  caiu: 'Caiu',
  offline: 'Sem internet',
}

export function Selo({ s }: { s?: StatusConta }) {
  const e = s?.estado ?? 'parada'
  const falta = s?.proximaTentativaEm ? Math.max(0, Math.round((s.proximaTentativaEm - Date.now()) / 1000)) : null
  return (
    <span className={`estado e-${e}`} title={s?.motivo}>
      {ROTULO_ESTADO[e]}
      {falta != null && ` · ${falta}s`}
    </span>
  )
}

// Vote & Ganhe: depois de clicar em Votar, o jogo só confirma no próximo recarregamento da conta;
// até lá (ou por 20 h) o botão não volta a pedir voto.
const ESPERA_APOS_ABRIR_MS = 20 * 3600_000
const votoPronto = (v?: EstadoVoto) =>
  !!v?.ativo && v.disponivelEm <= Date.now() && !(v.abertoEm && v.abertoEm > v.lidoEm && Date.now() - v.abertoEm < ESPERA_APOS_ABRIR_MS)
const duracao = (ms: number) => {
  const min = Math.max(1, Math.round(ms / 60_000))
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`
}
function dicaVoto(v?: EstadoVoto) {
  if (!v) return 'Vote & Ganhe: o jogo ainda não mandou o painel de voto desta conta (chega quando a página carrega).'
  if (!v.ativo) return 'Vote & Ganhe está desligado no servidor agora.'
  const diamante = v.faltamParaDiamante != null ? ` · ${v.faltamParaDiamante === 1 ? 'falta 1 voto' : `faltam ${v.faltamParaDiamante} votos`} para o próximo 💎` : ''
  if (votoPronto(v)) return `Voto disponível: abre o IdleHub.io no navegador com o nick preenchido. Entre com o Google e confirme${diamante}`
  if (v.abertoEm && v.abertoEm > v.lidoEm) return `Página de voto aberta ${atras(v.abertoEm)}. O jogo confirma no próximo recarregamento da conta${diamante}`
  return `Próximo voto em ${duracao(v.disponivelEm - Date.now())}${diamante}`
}

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms))
const fmtCurto = (n?: number | null) =>
  n == null || !Number.isFinite(n)
    ? '—'
    : Math.abs(n) < 10_000
      ? Math.round(n).toLocaleString('pt-BR')
      : new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumSignificantDigits: 3 }).format(n)

function extrairIvs(raw?: Record<string, number>): StatsSeis | null {
  if (!raw) return null
  const ler = (...chaves: string[]) => {
    for (const k of chaves) {
      const v = raw[k]
      if (typeof v === 'number' && Number.isFinite(v)) return v
    }
    return undefined
  }
  const hp = ler('hp', 'HP')
  const atk = ler('atk', 'attack', 'Atk', 'ATK')
  const def = ler('def', 'defense', 'Def', 'DEF')
  const spAtk = ler('spAtk', 'spa', 'spatk', 'SpAtk', 'sp_atk')
  const spDef = ler('spDef', 'spd', 'spdef', 'SpDef', 'sp_def')
  const speed = ler('speed', 'spe', 'Speed', 'SPE')
  if ([hp, atk, def, spAtk, spDef, speed].every((v) => v === undefined)) return null
  return { hp: hp ?? 1, atk: atk ?? 1, def: def ?? 1, spAtk: spAtk ?? 1, spDef: spDef ?? 1, speed: speed ?? 1 }
}

interface Print {
  url: string
  em: number
}

interface SugestaoHuntRapida {
  conta: string
  modo: 'xp' | 'outland'
  pkNome: string
  hunt?: HuntLinha
  ganhoPct?: number | null
  erro?: string
}

export function Contas(props: { cfg: Config; geral: StatusGeral; salvar: (c: Config) => void; naTela: boolean; segundoPlano: boolean; irConfig: () => void }) {
  const ativas = props.cfg.contas.filter((c) => c.ativa)
  const [layout, setLayout] = useState<LayoutContas>(() => {
    const salvo = localStorage.getItem('vigia.layout')
    return salvo === 'principal' || salvo === 'foco' || salvo === 'grade' || salvo === 'oculto' ? salvo : 'principal'
  })
  const [principal, setPrincipal] = useState<string | null>(null)
  const [aoVivo, setAoVivo] = useState<string | null>(null) // no modo desempenho: conta mostrada ao vivo
  const [piscando, setPiscando] = useState<string | null>(null)
  const [prints, setPrints] = useState<Record<string, Print>>({})
  const [, forcar] = useState(0)

  // Atalho de Melhor Hunt na barra superior
  const [buscandoHunt, setBuscandoHunt] = useState<'xp' | 'outland' | null>(null)
  const [sugestaoHunt, setSugestaoHunt] = useState<SugestaoHuntRapida | null>(null)

  // Encolher o jogo para caber no quadro (padrão: ligado). Fica salvo só neste PC.
  const [encaixe, setEncaixe] = useState(() => localStorage.getItem('vigia.encaixe') !== 'nao')
  const alternarEncaixe = () => {
    localStorage.setItem('vigia.encaixe', encaixe ? 'nao' : 'sim')
    setEncaixe(!encaixe)
  }

  const mudarLayout = (novo: LayoutContas) => {
    localStorage.setItem('vigia.layout', novo)
    setLayout(novo)
  }

  const idPrincipal = ativas.some((c) => c.id === principal) ? principal! : ativas[0]?.id
  const contaEmEvidencia = ativas.find((c) => c.id === idPrincipal) ?? ativas[0]

  // Coloca a conta em evidência, ativa o "ao vivo" nela e vai para o modo Principal (ou o modo pedido).
  const focarConta = useCallback(
    (id: string, modoAlvo?: LayoutContas) => {
      setPrincipal(id)
      setAoVivo(id)
      setSugestaoHunt(null)
      if (modoAlvo) {
        localStorage.setItem('vigia.layout', modoAlvo)
        setLayout(modoAlvo)
      } else if (layout === 'grade' || layout === 'oculto') {
        localStorage.setItem('vigia.layout', 'principal')
        setLayout('principal')
      }
    },
    [layout],
  )

  // Atalhos Alt+1 .. Alt+4 para alternar contas rapidamente.
  useEffect(() => {
    if (!props.naTela) return
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.shiftKey) return
      const idx = Number(e.key) - 1
      if (idx >= 0 && idx < ativas.length) {
        e.preventDefault()
        focarConta(ativas[idx].id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [props.naTela, ativas, focarConta])

  // Com o Vigia em segundo plano (você em outro programa), as contas viram print mesmo com o modo desempenho desligado.
  // No modo jogo (CS2 etc. aberto) também: o PC fica para o seu jogo.
  const desempenho = props.cfg.desempenho.ativo || props.segundoPlano || !!props.geral.modoJogo
  const ocupado = useRef(false)

  // "Pisca" a aba (visível por baixo do print por ~350 ms), tira o print e esconde de novo.
  const capturar = async (id: string) => {
    setPiscando(id)
    await espera(350)
    const url = await api.capturarConta(id)
    setPiscando(null)
    if (url) setPrints((p) => ({ ...p, [id]: { url, em: Date.now() } }))
  }

  const ids = ativas.map((c) => c.id).join(',')
  useEffect(() => {
    if (!desempenho || !props.naTela || layout === 'oculto') return
    let vivo = true
    const rodada = async () => {
      if (ocupado.current) return
      ocupado.current = true
      for (const id of ids.split(',').filter(Boolean)) {
        if (!vivo) break
        // No modo Foco, não precisa tirar print das contas escondidas.
        if (layout === 'foco' && id !== idPrincipal) continue
        if (id !== aoVivo || props.segundoPlano) await capturar(id)
        await espera(150)
      }
      ocupado.current = false
    }
    void rodada()
    const t = setInterval(rodada, Math.max(5, props.cfg.desempenho.segundosEntrePrints) * 1000)
    return () => {
      vivo = false
      clearInterval(t)
    }
  }, [desempenho, props.naTela, props.segundoPlano, ids, aoVivo, layout, idPrincipal, props.cfg.desempenho.segundosEntrePrints])

  // Atualiza o "há Xs" dos prints.
  useEffect(() => {
    const t = setInterval(() => forcar((n) => n + 1), 5000)
    return () => clearInterval(t)
  }, [])

  const buscarMelhorHunt = async (modo: 'xp' | 'outland') => {
    if (!contaEmEvidencia || buscandoHunt) return
    setBuscandoHunt(modo)
    try {
      const [meus, contasEst] = await Promise.all([api.obterMeusPokemons(), api.huntContas()])
      const est = contasEst.find((c) => c.conta === contaEmEvidencia.nome)
      const pksConta = meus.filter((p) => p.conta === contaEmEvidencia.nome)
      const pk =
        (est?.pokemonAtivoId ? pksConta.find((p) => p.id === est.pokemonAtivoId) : undefined) ??
        [...pksConta].sort((a, b) => (b.poder ?? 0) - (a.poder ?? 0))[0]

      if (!pk || !pk.speciesId) {
        setSugestaoHunt({
          conta: contaEmEvidencia.nome,
          modo,
          pkNome: '',
          erro: `Ainda não li os Pokémon de ${contaEmEvidencia.nome} (recarregue a conta uma vez).`,
        })
        return
      }

      const op: HuntOpcoes = {
        treinador: est?.nivelTreinador ?? pk.level ?? null,
        bike: est?.bike ?? 'comum',
        vip: est?.vip ?? true,
        pocao: true,
        xpBoost: est?.xpBoost ?? false,
        xpBoostPokemon: est?.xpBoostPokemon ?? false,
        lootBoost: est?.lootBoost ?? false,
        sacrificio: est?.sacrificio ?? false,
        boostGuild: est?.boostGuild ?? false,
        guildPos: est?.guildPos ?? 0,
        twitch: est?.twitch ?? false,
        kick: est?.kick ?? false,
        bolaId: 4,
        captureBoost: est?.captureBoost ?? false,
        shinyLure: est?.shinyLure ?? false,
        liveCaptura: false,
        atrasados: !!est?.atrasadosAlvo,
        atrasadosAlvo: est?.atrasadosAlvo ?? null,
        podio: 0,
        tipoDoDia: 'auto',
        escudo: false,
        usarEventoServidor: true,
        objetivo: modo === 'outland' ? 'kph' : 'xp',
        soLiberadas: true,
        semMortes: true,
        regiao: modo === 'outland' ? 'outland' : '',
        minhaHunt: est?.huntAtual ?? '',
        limite: 20,
      }

      const res = await api.huntAnalisar({
        pk: {
          speciesId: pk.speciesId,
          level: pk.level ?? 100,
          potencia: pk.potencia ?? 1,
          quality: pk.quality ?? 1.5,
          shiny: !!pk.shiny,
          ivs: extrairIvs(pk.ivs) ?? distribuirIvTotal(pk.ivTotal ?? 120),
          tmElemental: pk.tmElemental ?? null,
          tmFisico: false,
          tmAoe: !!pk.tmAoe,
        },
        op,
      })

      if (res.erro || !res.melhor) {
        setSugestaoHunt({
          conta: contaEmEvidencia.nome,
          modo,
          pkNome: pk.nome,
          erro: res.erro || (modo === 'outland' ? 'Nenhuma Outland segura liberada.' : 'Nenhuma hunt segura encontrada.'),
        })
        return
      }

      const metrica = (h: HuntLinha) => (modo === 'outland' ? h.kph : h.xpPokemonH)
      const ganhoPct =
        res.minhaHunt && res.minhaHunt.slug !== res.melhor.slug && metrica(res.minhaHunt) > 0
          ? Math.round(((metrica(res.melhor) - metrica(res.minhaHunt)) / metrica(res.minhaHunt)) * 100)
          : null

      setSugestaoHunt({
        conta: contaEmEvidencia.nome,
        modo,
        pkNome: pk.nome,
        hunt: res.melhor,
        ganhoPct,
      })
    } catch (e: any) {
      setSugestaoHunt({
        conta: contaEmEvidencia.nome,
        modo,
        pkNome: '',
        erro: String(e?.message ?? e),
      })
    } finally {
      setBuscandoHunt(null)
    }
  }

  if (!ativas.length)
    return (
      <div className="vazio">
        <Gamepad2 size={40} strokeWidth={1.5} />
        <h2>Nenhuma conta ainda</h2>
        <p>Adicione até 4 contas do pokeidle.io. Cada uma tem login, cookies e cache separados.</p>
        <button className="primario" onClick={props.irConfig}>
          Adicionar contas
        </button>
      </div>
    )

  const alternarDesempenho = () => {
    setAoVivo(null)
    props.salvar({ ...props.cfg, desempenho: { ...props.cfg.desempenho, ativo: !props.cfg.desempenho.ativo } })
  }

  return (
    <div className="contas" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="barra">
        <span className="titulo-barra">Contas</span>

        {/* Modos de visualização: Grade / Principal / Foco / Ocultar */}
        <div className="segmentos">
          <button className={layout === 'grade' ? 'ativo' : ''} onClick={() => mudarLayout('grade')} title="Ver todas as contas em grade">
            <LayoutGrid size={13} /> Grade
          </button>
          <button className={layout === 'principal' ? 'ativo' : ''} onClick={() => mudarLayout('principal')} title="1 conta grande + miniaturas na lateral">
            <PanelRight size={13} /> Principal
          </button>
          <button className={layout === 'foco' ? 'ativo' : ''} onClick={() => mudarLayout('foco')} title="1 conta ocupando a tela inteira (as outras seguem rodando)">
            <Square size={13} /> Foco
          </button>
          <button className={layout === 'oculto' ? 'ativo' : ''} onClick={() => mudarLayout('oculto')} title="Esconde todas as telas (as contas seguem rodando sem consumir GPU)">
            <EyeOff size={13} /> Ocultar
          </button>
        </div>

        {/* Abas rápidas das contas (Alt+1..4) */}
        <div className="contas-abas" role="tablist" aria-label="Alternar conta em evidência">
          {ativas.map((c, idx) => {
            const st = props.geral.contas[c.id]?.estado ?? 'parada'
            const ativa = (layout === 'principal' || layout === 'foco') && c.id === idPrincipal
            return (
              <button
                key={c.id}
                role="tab"
                aria-selected={ativa}
                className={`conta-aba ${ativa ? 'ativa' : ''}`}
                onClick={() => focarConta(c.id)}
                title={`Colocar ${c.nome} em evidência (Alt+${idx + 1})`}
              >
                <span className={`conta-ponto e-${st}`} />
                <kbd>{idx + 1}</kbd>
                <span>{c.nome}</span>
              </button>
            )
          })}
        </div>

        {/* Atalho de Melhor Hunt / Outland para a conta em evidência */}
        <div className="contas-hunt-atalho">
          <button
            className="fantasma"
            disabled={!!buscandoHunt}
            onClick={() => void buscarMelhorHunt('xp')}
            title={`Melhor hunt segura de XP/h para ${contaEmEvidencia?.nome ?? 'a conta'}`}
          >
            <Compass size={13} className={buscandoHunt === 'xp' ? 'girando' : ''} />
            XP/h
          </button>
          <button
            className="fantasma"
            disabled={!!buscandoHunt}
            onClick={() => void buscarMelhorHunt('outland')}
            title={`Outland segura com mais abates/h para ${contaEmEvidencia?.nome ?? 'a conta'}`}
          >
            <Flame size={13} className={buscandoHunt === 'outland' ? 'girando' : ''} />
            Outland
          </button>
        </div>

        {sugestaoHunt && (
          <span
            className={`estado ${sugestaoHunt.erro ? 'e-caiu' : 'e-ok'} contas-hunt-res num`}
            title={
              sugestaoHunt.hunt
                ? `${sugestaoHunt.conta} (${sugestaoHunt.pkNome}) → ${sugestaoHunt.hunt.nome} (Nv. ${sugestaoHunt.hunt.nivel}) · ${sugestaoHunt.modo === 'outland'
                  ? `${Math.round(sugestaoHunt.hunt.kph).toLocaleString('pt-BR')} abates/h`
                  : `${fmtCurto(sugestaoHunt.hunt.xpPokemonH)} XP/h`
                }`
                : sugestaoHunt.erro
            }
          >
            {sugestaoHunt.erro ? (
              sugestaoHunt.erro
            ) : (
              <>
                <b>{sugestaoHunt.hunt?.nome}</b>
                <span>(Nv {sugestaoHunt.hunt?.nivel})</span>
                <span>
                  ·{' '}
                  {sugestaoHunt.modo === 'outland'
                    ? `${Math.round(sugestaoHunt.hunt?.kph ?? 0).toLocaleString('pt-BR')} abates/h`
                    : `${fmtCurto(sugestaoHunt.hunt?.xpPokemonH)} XP/h`}
                </span>
                {sugestaoHunt.ganhoPct != null && sugestaoHunt.ganhoPct > 0 && <b>+{sugestaoHunt.ganhoPct}%</b>}
              </>
            )}
            <button className="icone" style={{ padding: 2 }} title="Fechar" onClick={() => setSugestaoHunt(null)}>
              <X size={12} />
            </button>
          </span>
        )}

        <span className="espaco" />

        {(() => {
          const prontas = ativas.filter((c) => votoPronto(props.geral.contas[c.id]?.voto))
          const comPainel = ativas.filter((c) => props.geral.contas[c.id]?.voto?.ativo)
          if (!comPainel.length) return null
          return (
            <button
              className={`fantasma botao-voto ${prontas.length ? 'tem-voto' : ''}`}
              disabled={!prontas.length}
              onClick={() => prontas.forEach((c) => void api.votarConta(c.id))}
              title={
                prontas.length
                  ? `Abre o IdleHub.io no navegador para ${prontas.map((c) => c.nome).join(', ')}. Quem confirma o voto é você (1 💎 a cada 2 votos, um voto por dia).`
                  : 'Nenhuma conta com voto disponível agora.\n' + comPainel.map((c) => `${c.nome}: ${dicaVoto(props.geral.contas[c.id]?.voto)}`).join('\n')
              }
            >
              <Vote size={13} /> Votar{prontas.length ? ` (${prontas.length})` : ''}
            </button>
          )
        })()}

        <label className="chave" title="O jogo continua rodando normalmente; só deixa de ser desenhado. Você vê um print atualizado a cada poucos segundos.">
          <input type="checkbox" checked={props.cfg.desempenho.ativo} onChange={alternarDesempenho} />
          <i />
          <span>
            <b>
              <Zap size={13} style={{ verticalAlign: -2 }} /> Desempenho
            </b>
          </span>
        </label>
        <label className="chave" title="Em janela pequena, o jogo diminui inteiro para caber no quadro, em vez de cortar.">
          <input type="checkbox" checked={encaixe} onChange={alternarEncaixe} />
          <i />
          <span>
            <b>
              <Minimize2 size={13} style={{ verticalAlign: -2 }} /> Encaixar
            </b>
          </span>
        </label>

        <span className="uso num">
          <span>
            <b>{(props.geral.memoriaTotalMB / 1024).toFixed(1)} GB</b> RAM
          </span>
          <span>
            <b>{Math.round(props.geral.cpuTotal)}%</b> CPU
          </span>
        </span>
      </div>

      <div className={`deck deck-${layout} n${ativas.length}`}>
        {layout === 'oculto' && (
          <div className="contas-ocultas-aviso">
            <EyeOff size={34} strokeWidth={1.5} />
            <h2>Telas ocultas</h2>
            <p>
              Suas {ativas.length} {ativas.length === 1 ? 'conta continua' : 'contas continuam'} rodando normalmente em segundo plano, sem desenhar o jogo na tela.
            </p>
            <div className="contas-ocultas-lista">
              {ativas.map((c, idx) => (
                <button key={c.id} className="fantasma" onClick={() => focarConta(c.id, 'principal')}>
                  <span className={`conta-ponto e-${props.geral.contas[c.id]?.estado ?? 'parada'}`} />
                  <b>{c.nome}</b>
                  <Selo s={props.geral.contas[c.id]} />
                  <kbd style={{ marginLeft: 4 }}>Alt+{idx + 1}</kbd>
                </button>
              ))}
            </div>
          </div>
        )}

        {ativas.map((c) => {
          const s = props.geral.contas[c.id]
          const ehPrincipal = (layout === 'principal' || layout === 'foco') && c.id === idPrincipal
          const ehMiniatura = layout === 'principal' && !ehPrincipal
          const oculta = layout === 'oculto' || (layout === 'foco' && !ehPrincipal)
          const vivo = !desempenho || (!props.segundoPlano && aoVivo === c.id)
          const pr = prints[c.id]
          const problema = s?.estado && !['ok', 'carregando', 'parada'].includes(s.estado)
          return (
            <section
              key={c.id}
              className={`tile ${ehPrincipal ? 'principal' : ''} ${ehMiniatura ? 'miniatura' : ''} ${oculta ? 'oculta-foco' : ''} ${problema ? 'problema' : ''} ${desempenho ? 'desempenho' : ''} ${vivo ? 'ao-vivo' : ''} ${piscando === c.id ? 'piscando' : ''}`}
            >
              <header
                className={ehMiniatura || layout === 'grade' ? 'clicavel' : ''}
                onClick={ehMiniatura ? () => focarConta(c.id, 'principal') : undefined}
                onDoubleClick={() => focarConta(c.id, 'principal')}
                title={
                  ehMiniatura
                    ? 'Clique para colocar em evidência no modo Principal'
                    : layout === 'grade'
                      ? 'Duplo clique para abrir no modo Principal com esta conta em foco'
                      : 'Duplo clique para manter em evidência no modo Principal'
                }
              >
                <strong>{c.nome}</strong>
                <Selo s={s} />
                <span className="info" title="Última mensagem do servidor do jogo">
                  {s?.ultimoFrameEm ? atras(s.ultimoFrameEm) : ''}
                </span>
                <span className="espaco" />
                {desempenho && !ehMiniatura && (
                  <button
                    className={`icone ${vivo ? 'ligado' : ''}`}
                    title={vivo ? 'Voltar para o print (poupa recursos)' : 'Ver ao vivo'}
                    onClick={(e) => {
                      e.stopPropagation()
                      setAoVivo(vivo ? null : c.id)
                    }}
                  >
                    {vivo ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                )}
                {!ehPrincipal && (
                  <button
                    className="icone"
                    title="Colocar em evidência"
                    onClick={(e) => {
                      e.stopPropagation()
                      focarConta(c.id, 'principal')
                    }}
                  >
                    <Maximize2 size={16} />
                  </button>
                )}
                {s?.voto?.ativo && (
                  <button
                    className={`icone botao-voto ${votoPronto(s.voto) ? 'tem-voto' : ''}`}
                    title={dicaVoto(s.voto)}
                    disabled={!votoPronto(s.voto)}
                    onClick={(e) => {
                      e.stopPropagation()
                      void api.votarConta(c.id)
                    }}
                  >
                    <Vote size={16} />
                  </button>
                )}
                <button
                  className="icone"
                  title="Recarregar"
                  onClick={(e) => {
                    e.stopPropagation()
                    void api.recarregarConta(c.id)
                  }}
                >
                  <RotateCw size={16} />
                </button>
              </header>
              <div className="corpo">
                <Webview tipo="conta" id={c.id} src={c.url} particao={`persist:conta-${c.id}`} className="tela" encaixar={encaixe ? JOGO_MINIMO : null} />
                {desempenho && !vivo && (
                  <>
                    {pr ? (
                      <img
                        className="print"
                        src={pr.url}
                        alt=""
                        onClick={() => (ehMiniatura ? focarConta(c.id, 'principal') : setAoVivo(c.id))}
                        onDoubleClick={() => focarConta(c.id, 'principal')}
                        title={
                          layout === 'grade'
                            ? 'Clique para ver ao vivo · Duplo clique para abrir em Principal'
                            : ehMiniatura
                              ? 'Clique para colocar em evidência ao vivo'
                              : 'Clique para ver ao vivo'
                        }
                      />
                    ) : (
                      <div
                        className="print-vazio"
                        onClick={ehMiniatura ? () => focarConta(c.id, 'principal') : undefined}
                        onDoubleClick={() => focarConta(c.id, 'principal')}
                      >
                        Tirando o primeiro print…
                      </div>
                    )}
                    {pr && (
                      <span className="selo-print num">
                        <Camera size={12} /> {atras(pr.em)}
                      </span>
                    )}
                  </>
                )}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}
