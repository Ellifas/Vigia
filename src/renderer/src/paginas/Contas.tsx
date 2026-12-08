import { useEffect, useRef, useState } from 'react'
import { Camera, Eye, EyeOff, Gamepad2, Maximize2, Minimize2, RotateCw, Zap } from 'lucide-react'
import type { Config, EstadoConta, StatusConta, StatusGeral } from '@shared/types'
import { api, atras } from '../api'
import { Webview } from '../Webview'

// Tamanho em que o jogo é desenhado antes de encolher: numa tela cheia (1920 px, grade 2x2) cada quadro já tem isso,
// então lá nada muda; em janela menor o jogo diminui por igual.
const JOGO_MINIMO = { largura: 880, altura: 440 }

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

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms))

interface Print {
  url: string
  em: number
}

export function Contas(props: { cfg: Config; geral: StatusGeral; salvar: (c: Config) => void; naTela: boolean; segundoPlano: boolean; irConfig: () => void }) {
  const ativas = props.cfg.contas.filter((c) => c.ativa)
  const [layout, setLayout] = useState<'grade' | 'principal'>('grade')
  const [principal, setPrincipal] = useState<string | null>(null)
  const [aoVivo, setAoVivo] = useState<string | null>(null) // no modo desempenho: conta mostrada ao vivo
  const [piscando, setPiscando] = useState<string | null>(null)
  const [prints, setPrints] = useState<Record<string, Print>>({})
  const [, forcar] = useState(0)
  // Encolher o jogo para caber no quadro (padrão: ligado). Fica salvo só neste PC.
  const [encaixe, setEncaixe] = useState(() => localStorage.getItem('vigia.encaixe') !== 'nao')
  const alternarEncaixe = () => {
    localStorage.setItem('vigia.encaixe', encaixe ? 'nao' : 'sim')
    setEncaixe(!encaixe)
  }
  const idPrincipal = ativas.some((c) => c.id === principal) ? principal : ativas[0]?.id
  // Com o Vigia em segundo plano (você em outro programa), as contas viram print mesmo com o modo desempenho desligado.
  // No modo jogo (CS2 etc. aberto) também: o PC fica para o seu jogo.
  const desempenho = props.cfg.desempenho.ativo || props.segundoPlano || !!props.geral.modoJogo
  const ocupado = useRef(false)

  // "Pisca" a aba (visível por baixo do print por ~350 ms), tira o print e esconde de novo.
  // Medido: ~370 ms e ~20 KB por print; com 1 print a cada 20 s o custo é praticamente zero.
  const capturar = async (id: string) => {
    setPiscando(id)
    await espera(350)
    const url = await api.capturarConta(id)
    setPiscando(null)
    if (url) setPrints((p) => ({ ...p, [id]: { url, em: Date.now() } }))
  }

  const ids = ativas.map((c) => c.id).join(',')
  useEffect(() => {
    if (!desempenho || !props.naTela) return
    let vivo = true
    const rodada = async () => {
      if (ocupado.current) return
      ocupado.current = true
      for (const id of ids.split(',').filter(Boolean)) {
        if (!vivo) break
        if (id !== aoVivo || props.segundoPlano) await capturar(id)
        await espera(150)
      }
      ocupado.current = false
    }
    void rodada() // ao voltar para a tela, atualiza na hora
    const t = setInterval(rodada, Math.max(5, props.cfg.desempenho.segundosEntrePrints) * 1000)
    return () => {
      vivo = false
      clearInterval(t)
    }
  }, [desempenho, props.naTela, props.segundoPlano, ids, aoVivo, props.cfg.desempenho.segundosEntrePrints])

  // Atualiza o "há Xs" dos prints.
  useEffect(() => {
    const t = setInterval(() => forcar((n) => n + 1), 5000)
    return () => clearInterval(t)
  }, [])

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
        <div className="segmentos">
          <button className={layout === 'grade' ? 'ativo' : ''} onClick={() => setLayout('grade')}>
            Grade
          </button>
          <button className={layout === 'principal' ? 'ativo' : ''} onClick={() => setLayout('principal')}>
            Principal<span className="rotulo-longo"> + miniaturas</span>
          </button>
        </div>
        <label className="chave" title="O jogo continua rodando normalmente; só deixa de ser desenhado. Você vê um print atualizado a cada poucos segundos.">
          <input type="checkbox" checked={props.cfg.desempenho.ativo} onChange={alternarDesempenho} />
          <i />
          <span>
            <b>
              <Zap size={13} style={{ verticalAlign: -2 }} /> Modo desempenho
            </b>
          </span>
        </label>
        <label className="chave" title="Em janela pequena, o jogo diminui inteiro para caber no quadro (como se ele estivesse numa tela de ~900 px), em vez de cortar e mostrar barras de rolagem.">
          <input type="checkbox" checked={encaixe} onChange={alternarEncaixe} />
          <i />
          <span>
            <b>
              <Minimize2 size={13} style={{ verticalAlign: -2 }} /> Encaixar
            </b>
          </span>
        </label>
        {props.geral.modoJogo ? (
          <span className="dica">Modo jogo ({props.geral.modoJogo} aberto): contas no print, lives pausadas, Vigia em prioridade baixa · as contas seguem farmando</span>
        ) : props.segundoPlano ? (
          <span className="dica">Vigia em segundo plano: contas pausadas no print (o jogo segue rodando) · volte aqui e elas aparecem ao vivo</span>
        ) : (
          desempenho && <span className="dica">print a cada {props.cfg.desempenho.segundosEntrePrints}s · clique num print para ver ao vivo</span>
        )}
        <span className="espaco" />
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
        {ativas.map((c) => {
          const s = props.geral.contas[c.id]
          const ehPrincipal = layout === 'principal' && c.id === idPrincipal
          const vivo = !desempenho || (!props.segundoPlano && aoVivo === c.id)
          const pr = prints[c.id]
          const problema = s?.estado && !['ok', 'carregando', 'parada'].includes(s.estado)
          return (
            <section
              key={c.id}
              className={`tile ${ehPrincipal ? 'principal' : ''} ${problema ? 'problema' : ''} ${desempenho ? 'desempenho' : ''} ${vivo ? 'ao-vivo' : ''} ${piscando === c.id ? 'piscando' : ''}`}
            >
              <header>
                <strong>{c.nome}</strong>
                <Selo s={s} />
                <span className="info" title="Última mensagem do servidor do jogo">
                  {s?.ultimoFrameEm ? atras(s.ultimoFrameEm) : ''}
                </span>
                <span className="espaco" />
                {desempenho && (
                  <button className={`icone ${vivo ? 'ligado' : ''}`} title={vivo ? 'Voltar para o print (poupa recursos)' : 'Ver ao vivo'} onClick={() => setAoVivo(vivo ? null : c.id)}>
                    {vivo ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                )}
                {layout === 'principal' && !ehPrincipal && (
                  <button className="icone" title="Ampliar" onClick={() => setPrincipal(c.id)}>
                    <Maximize2 size={16} />
                  </button>
                )}
                <button className="icone" title="Recarregar" onClick={() => void api.recarregarConta(c.id)}>
                  <RotateCw size={16} />
                </button>
              </header>
              <div className="corpo">
                <Webview tipo="conta" id={c.id} src={c.url} particao={`persist:conta-${c.id}`} className="tela" encaixar={encaixe ? JOGO_MINIMO : null} />
                {desempenho && !vivo && (
                  <>
                    {pr ? (
                      <img className="print" src={pr.url} alt="" onClick={() => setAoVivo(c.id)} title="Clique para ver ao vivo" />
                    ) : (
                      <div className="print-vazio">Tirando o primeiro print…</div>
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
