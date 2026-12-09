import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Download, MessageSquare, Gift, LogIn, Pause, Play, Plus, RotateCw, Sparkles, Tv, UserCheck, Users, X } from 'lucide-react'
import type { Config, EstadoLive, Live, Oficial, Plataforma, StatusGeral } from '@shared/types'
import { particaoDaLive, urlDaLive } from '@shared/lives'
import { api, atras, duracao, novoId } from '../api'
import { Webview } from '../Webview'

const ROTULO: Record<EstadoLive, string> = {
  carregando: 'Carregando',
  tocando: 'Tocando',
  pausada: 'Pausada',
  offline: 'Offline',
  'precisa-login': 'Precisa login',
  erro: 'Erro',
}
const NOME: Record<Plataforma, string> = { twitch: 'Twitch', kick: 'Kick' }
const num = (n: number) => n.toLocaleString('pt-BR')

function Oficiais(props: { cfg: Config; geral: StatusGeral; salvar: (c: Config) => void; adicionar: (p: Plataforma, canais: string[]) => void }) {
  const [aberto, setAberto] = useState(false)
  const [verOffline, setVerOffline] = useState(false)
  const of = props.geral.oficiais
  const op = props.cfg.livesOpcoes
  const naLista = (p: Plataforma, c: string) => props.cfg.lives.some((l) => l.plataforma === p && l.canal === c)
  const aoVivo = (p: Plataforma) => of[p].filter((o) => o.aoVivo).sort((a, b) => b.espectadores - a.espectadores)
  const totalAoVivo = aoVivo('twitch').length + aoVivo('kick').length
  const opcoes = (p: Partial<Config['livesOpcoes']>) => props.salvar({ ...props.cfg, livesOpcoes: { ...op, ...p } })

  const chip = (p: Plataforma, o: Oficial) => {
    const ja = naLista(p, o.canal)
    return (
      <button
        key={o.canal}
        className={`oficial ${o.aoVivo ? 'no-ar' : ''} ${ja ? 'ja' : ''}`}
        disabled={ja}
        title={ja ? 'Já está nas suas lives' : `Abrir ${o.nome} no Vigia`}
        onClick={() => props.adicionar(p, [o.canal])}
      >
        <i />
        {o.nome}
        {o.aoVivo && (
          <small className="num">
            <Users size={11} /> {num(o.espectadores)}
          </small>
        )}
        {!ja && <Plus size={13} />}
      </button>
    )
  }

  return (
    <section className="oficiais">
      <header>
        <button className="icone" onClick={() => setAberto(!aberto)} title={aberto ? 'Recolher' : 'Mostrar'}>
          {aberto ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        </button>
        <strong>Streamers oficiais do jogo</strong>
        <span className="dica">
          {of.em ? `${totalAoVivo} ao vivo · lista do servidor ${atras(of.em)}` : 'a lista chega quando uma conta conecta ao jogo'}
        </span>
        <span className="espaco" />
        <label className="chave" title="Abre sozinho os oficiais que estão ao vivo (mais espectadores primeiro) e fecha os que acabaram. As lives que você abriu não são mexidas.">
          <input type="checkbox" checked={op.seguirOficiais} onChange={(e) => opcoes({ seguirOficiais: e.target.checked })} />
          <i />
          <span>
            <Sparkles size={13} style={{ verticalAlign: -2 }} /> Seguir os oficiais ao vivo
          </span>
        </label>
        <label className="dica" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          até
          <select value={op.maxPorPlataforma} onChange={(e) => opcoes({ maxPorPlataforma: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5, 6, 8, 10, 12].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          por plataforma
        </label>
      </header>
      {aberto && of.em > 0 && (
        <div className="oficiais-corpo">
          {(['twitch', 'kick'] as const).map((p) => {
            const vivos = aoVivo(p)
            const faltam = vivos.filter((o) => !naLista(p, o.canal)).map((o) => o.canal)
            const offline = of[p].filter((o) => !o.aoVivo)
            return (
              <div key={p} className="oficiais-plat">
                <div className="oficiais-titulo">
                  <i className={`plat ${p}`} /> {NOME[p]} <span className="t3">· {vivos.length} ao vivo</span>
                  <span className="espaco" />
                  {faltam.length > 0 && !op.seguirOficiais && (
                    <button className="fantasma" style={{ padding: '2px 10px' }} onClick={() => props.adicionar(p, faltam)}>
                      <Plus size={13} /> Abrir os {faltam.length} ao vivo
                    </button>
                  )}
                </div>
                <div className="oficiais-lista">
                  {vivos.map((o) => chip(p, o))}
                  {!vivos.length && <span className="dica">Ninguém ao vivo agora.</span>}
                  {verOffline && offline.map((o) => chip(p, o))}
                </div>
              </div>
            )
          })}
          <button className="icone dica" style={{ alignSelf: 'flex-start', fontSize: 12 }} onClick={() => setVerOffline(!verOffline)}>
            {verOffline ? 'Esconder offline' : `Mostrar offline (${of.twitch.length + of.kick.length - totalAoVivo})`}
          </button>
        </div>
      )}
    </section>
  )
}

const doisDigitos = (n: number) => String(n).padStart(2, '0')
const contagem = (ate?: number) => {
  if (!ate) return ''
  const s = Math.max(0, Math.round((ate - Date.now()) / 1000))
  return `${Math.floor(s / 60)}:${doisDigitos(s % 60)}`
}
const haQuanto = (t?: number) => {
  if (!t) return ''
  const min = Math.round((Date.now() - t) / 60_000)
  if (min < 1) return 'agora há pouco'
  if (min < 60) return `há ${min} min`
  const h = Math.floor(min / 60)
  return h < 48 ? `há ${h}h${min % 60 ? ` ${doisDigitos(min % 60)}` : ''}` : `há ${Math.floor(h / 24)} dias`
}
const noArHa = (t?: number) => {
  if (!t) return ''
  const min = Math.max(0, Math.round((Date.now() - t) / 60_000))
  return `${Math.floor(min / 60)}h${doisDigitos(min % 60)}`
}

function Avatar({ l, url }: { l: Live; url?: string }) {
  const [falhou, setFalhou] = useState(false)
  return url && !falhou ? (
    <img className="avatar" src={url} alt="" onError={() => setFalhou(true)} />
  ) : (
    <span className={`avatar letra ${l.plataforma}`}>{l.canal[0]?.toUpperCase()}</span>
  )
}

export function Lives(props: { cfg: Config; geral: StatusGeral; salvar: (c: Config) => void; foco: { id: string; n: number } | null }) {
  const [plataforma, setPlataforma] = useState<Plataforma>('twitch')
  const [canal, setCanal] = useState('')
  const [destaque, setDestaque] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const [, tic] = useState(0)
  const grade = useRef<HTMLDivElement>(null)
  const lives = props.cfg.lives
  const op = props.cfg.livesOpcoes

  // Relógio das contagens ("checa em 1:42").
  useEffect(() => {
    const t = setInterval(() => tic((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [])

  // Live aberta pelo jogo: rola até ela e destaca o quadro.
  useEffect(() => {
    if (!props.foco) return
    setDestaque(props.foco.id)
    void api.checarLiveAgora(props.foco.id)
    const t1 = setTimeout(() => grade.current?.querySelector(`[data-live="${props.foco!.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 100)
    const t2 = setTimeout(() => setDestaque(null), 2600)
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
    }
  }, [props.foco])

  const adicionarCanais = (lista: { plataforma: Plataforma; canal: string }[]) => {
    const novos = lista.filter((c, i) => lista.findIndex((x) => x.plataforma === c.plataforma && x.canal === c.canal) === i && !lives.some((l) => l.plataforma === c.plataforma && l.canal === c.canal))
    if (novos.length) props.salvar({ ...props.cfg, lives: [...lives, ...novos.map((c) => ({ id: novoId(), plataforma: c.plataforma, canal: c.canal, ativa: true }))] })
    return novos.length
  }
  const adicionar = () => {
    adicionarCanais(
      canal
        .split(/[\s,;]+/)
        .map((c) => c.trim().replace(/^https?:\/\/(www\.)?(twitch\.tv|kick\.com)\//i, '').replace(/[/?#].*$/, '').toLowerCase())
        .filter(Boolean)
        .map((c) => ({ plataforma, canal: c })),
    )
    setCanal('')
  }
  const importar = async () => {
    const achados = await api.importarDoIdleDeck()
    const n = adicionarCanais(achados)
    setMsg(achados.length ? `IdleDeck: ${achados.length} canais encontrados, ${n} novos adicionados.` : 'Não achei os dados do IdleDeck neste PC.')
    setTimeout(() => setMsg(''), 8000)
  }
  // Mexeu numa live automática: ela passa a ser sua (o modo automático não fecha mais).
  const alterar = (id: string, p: Partial<Live>) => props.salvar({ ...props.cfg, lives: lives.map((l) => (l.id === id ? { ...l, ...p, auto: false } : l)) })
  const remover = (id: string) => props.salvar({ ...props.cfg, lives: lives.filter((l) => l.id !== id) })

  const st = props.geral.lives
  // No ar com player aberto / no ar esperando vaga no rodízio / fora do ar ou pausadas.
  const noAr = lives.filter((l) => l.ativa && st[l.id]?.fase === 'no-ar' && !st[l.id]?.naFila)
  const naFila = lives.filter((l) => l.ativa && st[l.id]?.fase === 'no-ar' && st[l.id]?.naFila)
  const aguardando = lives.filter((l) => !noAr.includes(l) && !naFila.includes(l))
  const opcao = (p: Partial<typeof op>) => props.salvar({ ...props.cfg, livesOpcoes: { ...op, ...p } })
  const tocando = noAr.filter((l) => st[l.id]?.estado === 'tocando').length
  const assistidoHoje = lives.reduce((s, l) => s + (st[l.id]?.assistidoHojeS ?? 0), 0)
  const precisaLogin = (p: Plataforma) => !props.geral.loginsLives?.[p]?.logado && noAr.some((l) => l.plataforma === p && st[l.id]?.logado === false)
  const memLives = noAr.reduce((s, l) => s + (st[l.id]?.memoriaMB ?? 0), 0)

  const acoes = (l: Live, comRecarregar: boolean) => (
    <>
      <button className="icone chat" title="Chat e pontos: abre a página completa do canal (já logada) para trocar os pontos" onClick={() => void api.abrirChatDaLive(l.id)}>
        <MessageSquare size={15} />
      </button>
      {comRecarregar && (
        <button className="icone" title="Recarregar" onClick={() => void api.recarregarLive(l.id)}>
          <RotateCw size={15} />
        </button>
      )}
      <button className="icone" title={l.ativa ? 'Pausar (não abre nem checa)' : 'Voltar a farmar'} onClick={() => alterar(l.id, { ativa: !l.ativa })}>
        {l.ativa ? <Pause size={15} /> : <Play size={15} />}
      </button>
      <button className="icone" title="Remover" onClick={() => remover(l.id)}>
        <X size={15} />
      </button>
    </>
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="barra">
        <span className="titulo-barra">Lives</span>
        <div className="segmentos">
          {(['twitch', 'kick'] as const).map((p) => (
            <button key={p} className={plataforma === p ? 'ativo' : ''} onClick={() => setPlataforma(p)}>
              <i className={`plat ${p}`} /> {NOME[p]}
            </button>
          ))}
        </div>
        <input
          placeholder="canal (pode colar vários, separados por espaço)"
          value={canal}
          onChange={(e) => setCanal(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && adicionar()}
          className="campo-canal"
        />
        <button className="primario" onClick={adicionar}>
          <Plus size={15} /> Adicionar
        </button>
        <button className="fantasma" onClick={() => void importar()} title="Traz os canais que você assistia no IdleDeck (abas, canais fixos e histórico das lives)">
          <Download size={15} /> <span className="rotulo-longo">Importar do </span>IdleDeck
        </button>
        <span className="espaco" />
        {(['twitch', 'kick'] as const).map((p) => {
          const login = props.geral.loginsLives?.[p]
          if (login?.logado) {
            return (
              <button
                key={p}
                className="fantasma"
                style={{ borderColor: 'rgba(79, 174, 115, 0.45)', color: 'var(--ok)' }}
                onClick={() => void api.abrirLoginLive(p)}
                title={`Conectado na ${NOME[p]}${login.usuario ? ` como ${login.usuario}` : ''} · clique para trocar de conta ou desconectar`}
              >
                <i className={`plat ${p}`} />
                <UserCheck size={14} />
                <span>{login.usuario || `${NOME[p]} logada`}</span>
              </button>
            )
          }
          return (
            <button
              key={p}
              className={precisaLogin(p) ? 'primario' : 'fantasma'}
              onClick={() => void api.abrirLoginLive(p)}
              title="Abre o login numa janela do navegador; ao concluir, as lives recarregam já logadas"
            >
              <LogIn size={15} /> <span className="rotulo-longo">Entrar na </span>
              {NOME[p]}
            </button>
          )
        })}
      </div>
      {/* Daqui para baixo tudo rola junto: em janela baixa, as opções não comem metade da tela. */}
      <div className="lives-tudo">
        <div className="barra" style={{ background: 'transparent', minHeight: 0, paddingTop: 8, paddingBottom: 0 }}>
          <span className="uso num">
            <span>
              <b>{noAr.length}</b> no ar{noAr.length ? ` (${tocando} tocando)` : ''}
            </span>
            {naFila.length > 0 && (
              <span>
                <b>{naFila.length}</b> na fila
              </span>
            )}
            <span>
              <b>{aguardando.length}</b> aguardando
            </span>
            <span>
              <b>{duracao(assistidoHoje)}</b> assistido hoje
            </span>
            <span>
              <b>{(memLives / 1024).toFixed(1)} GB</b> nas lives
            </span>
          </span>
          {msg && <span className="dica">{msg}</span>}
          <span className="espaco" />
          <span className="rodizio" title="Quantas lives de cada plataforma tocam ao mesmo tempo. As outras que estiverem no ar esperam na fila, sem página aberta, e entram quando uma sai do ar (ou no rodízio).">
            Tocar juntas:
            <i className="plat twitch" />
            <select value={op.maxTocandoTwitch} onChange={(e) => opcao({ maxTocandoTwitch: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
            <i className="plat kick" />
            <select value={op.maxTocandoKick} onChange={(e) => opcao({ maxTocandoKick: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
            rodízio
            <select value={op.rodizioMinutos} onChange={(e) => opcao({ rodizioMinutos: Number(e.target.value) })} title="Com fila: de quanto em quanto tempo a live que toca há mais tempo cede a vez">
              {[0, 15, 30, 45, 60, 90, 120].map((n) => (
                <option key={n} value={n}>
                  {n ? `${n} min` : 'desligado'}
                </option>
              ))}
            </select>
          </span>
          <label className="chave" title="Kick: só o player (bem mais leve). A Twitch usa sempre a página completa, porque o player sozinho rendia menos pontos.">
            <input type="checkbox" checked={op.paginaLeve} onChange={(e) => props.salvar({ ...props.cfg, livesOpcoes: { ...op, paginaLeve: e.target.checked } })} />
            <i />
            <span>Player leve (Kick)</span>
          </label>
          <label className="chave" title="Clica sozinho no baú de bônus de pontos do canal (Twitch)">
            <input type="checkbox" checked={op.resgatarBau} onChange={(e) => props.salvar({ ...props.cfg, livesOpcoes: { ...op, resgatarBau: e.target.checked } })} />
            <i />
            <span>Resgatar baú</span>
          </label>
          <label className="chave" title="Notificação quando um canal seu entra ao vivo">
            <input type="checkbox" checked={op.avisarAoVivo} onChange={(e) => props.salvar({ ...props.cfg, livesOpcoes: { ...op, avisarAoVivo: e.target.checked } })} />
            <i />
            <span>Avisar quando entrar</span>
          </label>
        </div>
        <Oficiais cfg={props.cfg} geral={props.geral} salvar={props.salvar} adicionar={(p, canais) => adicionarCanais(canais.map((c) => ({ plataforma: p, canal: c })))} />
        {lives.length === 0 ? (
          <div className="vazio">
            <Tv size={40} strokeWidth={1.5} />
            <h2>Nenhuma live ainda</h2>
            <p>Adicione os canais que você farma, ou traga a lista do IdleDeck. Canal fora do ar não abre página nenhuma: o Vigia só confere de tempos em tempos e abre o player quando ele entra.</p>
            <button className="primario" onClick={() => void importar()}>
              <Download size={15} /> Importar do IdleDeck
            </button>
          </div>
        ) : (
          <div className="lives-rolagem" ref={grade}>
            {noAr.length > 0 && (
              <>
                <h3 className="secao-lives">
                  <i className="ponto-vivo" /> No ar <span className="t3">· {noAr.length}</span>
                </h3>
                <div className="lives-grade">
                  {noAr.map((l) => {
                    const s = st[l.id]
                    const e = s?.estado ?? 'carregando'
                    return (
                      <section key={l.id} data-live={l.id} className={`live ${destaque === l.id ? 'destaque' : ''}`}>
                        <header>
                          <Avatar l={l} url={s?.avatar} />
                          <div className="live-nome">
                            <strong>
                              <i className={`plat ${l.plataforma}`} /> {l.canal}
                              {l.auto && <Sparkles size={11} className="selo-auto" />}
                            </strong>
                            <small title={s?.titulo}>{s?.titulo ?? (s?.aoVivoDesde ? `no ar há ${noArHa(s.aoVivoDesde)}` : 'ao vivo')}</small>
                          </div>
                          <span className="espaco" />
                          {acoes(l, true)}
                        </header>
                        <div className="video">
                          <Webview tipo="live" id={l.id} src={urlDaLive(l, op.paginaLeve)} particao={particaoDaLive(l)} />
                        </div>
                        <footer className="num">
                          <span className={`estado e-${e === 'offline' ? 'offline-live' : e}`}>
                            {ROTULO[e]}
                            {e === 'tocando' && s?.qualidade ? ` ${s.qualidade}p` : ''}
                          </span>
                          {s?.aoVivoDesde && <span title="Tempo de live">⏱ {noArHa(s.aoVivoDesde)}</span>}
                          {s?.espectadores && (
                            <span>
                              <Users size={12} /> {s.espectadores}
                            </span>
                          )}
                          <span title="Quanto tempo o Vigia assistiu hoje">👁 {duracao(s?.assistidoHojeS ?? 0)}</span>
                          {s?.semPontos && (
                            <span className="sem-ganho" title="Tocou 45+ min sem ganhar ponto nenhum. Se houver outra live na fila, ela entra no lugar.">
                              ⚠ não pontua
                            </span>
                          )}
                          {s?.saldoPontos != null ? (
                            <span className="pontos" title={`Saldo de pontos do canal, lido às ${new Date(s.saldoEm!).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`}>
                              <Gift size={12} /> {s.saldoPontos.toLocaleString('pt-BR')}
                              {s.ganhoPorHora != null && <b className={s.ganhoPorHora > 0 ? 'ganho' : 'sem-ganho'}>{s.ganhoPorHora > 0 ? ` +${s.ganhoPorHora}/h` : ' parado'}</b>}
                            </span>
                          ) : (
                            s?.pontos && (
                              <span className="pontos" title="Pontos do canal">
                                <Gift size={12} /> {s.pontos}
                              </span>
                            )
                          )}
                        </footer>
                      </section>
                    )
                  })}
                </div>
              </>
            )}
            {naFila.length > 0 && (
              <>
                <h3 className="secao-lives">
                  <i className="ponto-vivo" /> Na fila <span className="t3">· {naFila.length} · no ar, esperando vaga (sem página aberta)</span>
                </h3>
                <div className="aguardando">
                  {naFila.map((l) => {
                    const s = st[l.id]
                    return (
                      <section key={l.id} data-live={l.id} className={`espera ${destaque === l.id ? 'destaque' : ''}`}>
                        <Avatar l={l} url={s?.avatar} />
                        <div className="live-nome">
                          <strong>
                            <i className={`plat ${l.plataforma}`} /> {l.canal}
                          </strong>
                          <small className="num">{s?.semPontos ? '⚠ não pontuou da última vez' : `no ar${s?.aoVivoDesde ? ` há ${noArHa(s.aoVivoDesde)}` : ''}`}</small>
                          <small className="t3">👁 {duracao(s?.assistidoHojeS ?? 0)} hoje</small>
                        </div>
                        <span className="espaco" />
                        <span className="acoes-ocultas">{acoes(l, false)}</span>
                      </section>
                    )
                  })}
                </div>
              </>
            )}
            {aguardando.length > 0 && (
              <>
                <h3 className="secao-lives">
                  Aguardando <span className="t3">· {aguardando.length} · sem página aberta, checando a cada {op.minutosEntreChecagens} min</span>
                </h3>
                <div className="aguardando">
                  {aguardando.map((l) => {
                    const s = st[l.id]
                    const checando = s?.checando || !s?.fase || s.fase === 'verificando'
                    return (
                      <section key={l.id} data-live={l.id} className={`espera ${l.ativa ? '' : 'pausada-pelo-usuario'} ${destaque === l.id ? 'destaque' : ''}`}>
                        <Avatar l={l} url={s?.avatar} />
                        <div className="live-nome">
                          <strong>
                            <i className={`plat ${l.plataforma}`} /> {l.canal}
                            {l.auto && <Sparkles size={11} className="selo-auto" />}
                          </strong>
                          <small className="num">
                            {!l.ativa ? 'pausada por você' : checando ? 'verificando…' : `checa em ${contagem(s?.proximaChecagemEm)}`}
                          </small>
                          <small className="t3">{s?.vistoAoVivoEm ? `no ar ${haQuanto(s.vistoAoVivoEm)}` : 'nunca visto no ar'}</small>
                        </div>
                        <span className="espaco" />
                        {l.ativa && (
                          <button className="icone" title="Verificar agora" disabled={checando} onClick={() => void api.checarLiveAgora(l.id)}>
                            <RotateCw size={15} className={checando ? 'girando' : ''} />
                          </button>
                        )}
                        <span className="acoes-ocultas">{acoes(l, false)}</span>
                      </section>
                    )
                  })}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
