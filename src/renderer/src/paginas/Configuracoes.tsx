import { useEffect, useRef, useState } from 'react'
import { FolderOpen, Plus, Send, Trash2 } from 'lucide-react'
import { GAME_URL, MAX_CONTAS, type Config, type Conta, type EstadoAtualizacao, type EstadoReset } from '@shared/types'
import { api, novoId } from '../api'
import { CartaoAtualizacao } from '../Atualizacao'
import { CartaoReset } from './CartaoReset'

function Chave(props: { checked: boolean; onChange: (v: boolean) => void; titulo: string; descricao?: string }) {
  return (
    <label className="chave">
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
      <i />
      <span>
        <b>{props.titulo}</b>
        {props.descricao && <small>{props.descricao}</small>}
      </span>
    </label>
  )
}

export function Configuracoes(props: { cfg: Config; salvar: (c: Config) => void; atualizacao?: EstadoAtualizacao; reset?: EstadoReset }) {
  const [c, setC] = useState<Config>(props.cfg)
  const [msg, setMsg] = useState('')
  // Config mudou por fora (salvou, ou o Vigia abriu/fechou uma live sozinho): sem edição pendente, pega tudo;
  // com edição pendente, pega só as lives, para não perder o que você está editando nem desfazer a mudança dele.
  const anterior = useRef(props.cfg)
  useEffect(() => {
    const velho = anterior.current
    anterior.current = props.cfg
    setC((atual) => (JSON.stringify(atual) === JSON.stringify(velho) ? props.cfg : { ...atual, lives: props.cfg.lives }))
  }, [props.cfg])

  const sujo = JSON.stringify(c) !== JSON.stringify(props.cfg)
  const conta = (id: string, p: Partial<Conta>) => setC({ ...c, contas: c.contas.map((x) => (x.id === id ? { ...x, ...p } : x)) })
  const adicionarConta = () => {
    if (c.contas.length >= MAX_CONTAS) return
    setC({ ...c, contas: [...c.contas, { id: novoId(), nome: `Conta ${c.contas.length + 1}`, url: GAME_URL, ativa: true }] })
  }
  const alertas = (p: Partial<Config['alertas']>) => setC({ ...c, alertas: { ...c.alertas, ...p } })
  const monitor = (p: Partial<Config['monitor']>) => setC({ ...c, monitor: { ...c.monitor, ...p } })
  const desempenho = (p: Partial<Config['desempenho']>) => setC({ ...c, desempenho: { ...c.desempenho, ...p } })
  const lives = (p: Partial<Config['livesOpcoes']>) => setC({ ...c, livesOpcoes: { ...c.livesOpcoes, ...p } })

  return (
    <div className="pagina-interna" style={{ maxWidth: 900 }}>
      <div className="cabecalho">
        <div>
          <h1>Ajustes</h1>
          <p>Nada aqui faz o Vigia jogar por você: ele só observa, avisa e sugere.</p>
        </div>
      </div>

      <CartaoAtualizacao a={props.atualizacao} />

      <section className="cartao">
        <h2>
          Contas do jogo <span className="t3">· {c.contas.length}/{MAX_CONTAS}</span>
        </h2>
        <p className="dica">O limite de {MAX_CONTAS} contas é o permitido pelo jogo. Cada conta guarda o próprio login.</p>
        <table className="tabela">
          <thead>
            <tr>
              <th>Nome</th>
              <th>Endereço</th>
              <th>Ativa</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {c.contas.map((x) => (
              <tr key={x.id}>
                <td>
                  <input value={x.nome} onChange={(e) => conta(x.id, { nome: e.target.value })} />
                </td>
                <td>
                  <input value={x.url} onChange={(e) => conta(x.id, { url: e.target.value })} />
                </td>
                <td>
                  <input type="checkbox" checked={x.ativa} onChange={(e) => conta(x.id, { ativa: e.target.checked })} />
                </td>
                <td style={{ width: 44 }}>
                  <button
                    className="icone"
                    title="Remover"
                    onClick={() => {
                      if (confirm(`Remover "${x.nome}" da lista? (o login salvo dessa sessão continua no disco)`)) setC({ ...c, contas: c.contas.filter((y) => y.id !== x.id) })
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="linha-botoes" style={{ marginTop: 8 }}>
          <button className="fantasma" onClick={adicionarConta} disabled={c.contas.length >= MAX_CONTAS}>
            <Plus size={15} /> Adicionar conta
          </button>
        </div>
      </section>

      <section className="cartao">
        <h2>Desempenho</h2>
        <div className="pilha">
          <Chave
            checked={c.desempenho.ativo}
            onChange={(v) => desempenho({ ativo: v })}
            titulo="Modo desempenho"
            descricao="As contas continuam rodando, mas não são desenhadas: você vê um print atualizado. Medido: ~90% menos CPU/GPU por conta."
          />
          <label className="campo curto">
            <span>Segundos entre prints</span>
            <input type="number" min={5} max={300} value={c.desempenho.segundosEntrePrints} onChange={(e) => desempenho({ segundosEntrePrints: Math.min(300, Math.max(5, Number(e.target.value) || 20)) })} />
          </label>
          <p className="dica" style={{ margin: 0 }}>
            Independente desse modo, quando você está em outra aba ou com o Vigia minimizado/na bandeja, nada é desenhado.
          </p>
        </div>
      </section>

      <CartaoReset valor={c.reset} mudar={(reset) => setC({ ...c, reset })} estado={props.reset} />

      <section className="cartao">
        <h2>Modo jogo</h2>
        <div className="pilha">
          <Chave
            checked={c.modoJogo.ativo}
            onChange={(v) => setC({ ...c, modoJogo: { ...c.modoJogo, ativo: v } })}
            titulo="Sair da frente quando eu abrir um jogo"
            descricao="Com um jogo da lista aberto: as lives pausam (nada de vídeo baixando), as contas viram print e o Vigia fica com prioridade baixa no processador. As contas seguem farmando. Fechou o jogo, tudo volta sozinho."
          />
          <label className="campo">
            <span>Jogos (nome do executável, separados por vírgula)</span>
            <input value={c.modoJogo.jogos} onChange={(e) => setC({ ...c, modoJogo: { ...c.modoJogo, jogos: e.target.value } })} placeholder="cs2.exe, VALORANT-Win64-Shipping.exe" />
          </label>
          <p className="dica" style={{ margin: 0 }}>
            O nome está no Gerenciador de Tarefas → Detalhes. O Vigia só olha a lista de programas abertos; não mexe no jogo.
          </p>
        </div>
      </section>

      <section className="cartao">
        <h2>Lives</h2>
        <div className="pilha">
          <Chave
            checked={c.livesOpcoes.seguirOficiais}
            onChange={(v) => lives({ seguirOficiais: v })}
            titulo="Seguir os streamers oficiais ao vivo"
            descricao="Abre sozinho as lives oficiais do jogo que estão no ar e fecha as que acabaram. As lives que você abriu não são mexidas."
          />
          <label className="campo curto">
            <span>Máximo de lives por plataforma</span>
            <input type="number" min={1} max={12} value={c.livesOpcoes.maxPorPlataforma} onChange={(e) => lives({ maxPorPlataforma: Math.min(12, Math.max(1, Number(e.target.value) || 6)) })} />
          </label>
          <label className="campo curto">
            <span>Canal fora do ar: checar se entrou a cada (minutos)</span>
            <input type="number" min={1} max={30} value={c.livesOpcoes.minutosEntreChecagens} onChange={(e) => lives({ minutosEntreChecagens: Math.min(30, Math.max(1, Number(e.target.value) || 3)) })} />
          </label>
          <Chave checked={c.livesOpcoes.avisarAoVivo} onChange={(v) => lives({ avisarAoVivo: v })} titulo="Avisar quando um canal entrar ao vivo" descricao="Notificação (e Discord/Telegram, se ligados) quando um dos seus canais entra no ar." />
          <Chave checked={c.livesOpcoes.paginaLeve} onChange={(v) => lives({ paginaLeve: v })} titulo="Player leve na Kick" descricao="Só o player, sem chat: ~40% menos RAM por live. Na Twitch a página é sempre a completa (o player sozinho rendia menos pontos)." />
          <Chave checked={c.livesOpcoes.resgatarBau} onChange={(v) => lives({ resgatarBau: v })} titulo="Resgatar baú de bônus (Twitch)" descricao="Clica no baú de pontos do canal quando ele aparece." />
          <Chave
            checked={c.livesOpcoes.aceitarAvisoConteudo}
            onChange={(v) => lives({ aceitarAvisoConteudo: v })}
            titulo="Passar pelo aviso de conteúdo (Twitch)"
            descricao="Alguns canais pedem confirmação antes de tocar; sem isso a live fica parada e não pontua."
          />
          <label className="campo curto">
            <span>Recarregar cada live a cada (horas, 0 = nunca)</span>
            <input type="number" min={0} max={48} value={c.livesOpcoes.recarregarHoras} onChange={(e) => lives({ recarregarHoras: Math.max(0, Number(e.target.value) || 0) })} />
          </label>
        </div>
      </section>

      <section className="cartao">
        <h2>Alertas</h2>
        <div className="pilha">
          <Chave checked={c.alertas.windows} onChange={(v) => alertas({ windows: v })} titulo="Notificação do Windows" />
          <Chave checked={c.alertas.som} onChange={(v) => alertas({ som: v })} titulo="Som" />
          <label className="campo">
            <span>Webhook do Discord</span>
            <input type="password" placeholder="https://discord.com/api/webhooks/..." value={c.alertas.discordWebhook} onChange={(e) => alertas({ discordWebhook: e.target.value })} />
          </label>
          <div className="duas">
            <label className="campo">
              <span>Token do bot do Telegram</span>
              <input type="password" value={c.alertas.telegramToken} onChange={(e) => alertas({ telegramToken: e.target.value })} />
            </label>
            <label className="campo">
              <span>Chat ID do Telegram</span>
              <input value={c.alertas.telegramChatId} onChange={(e) => alertas({ telegramChatId: e.target.value })} />
            </label>
          </div>
          <div className="linha-botoes">
            <button className="fantasma" disabled={sujo} title={sujo ? 'Salve antes de testar' : ''} onClick={() => void api.testarAlerta().then(setMsg)}>
              <Send size={15} /> Testar alertas
            </button>
            {msg && <span className="dica">{msg}</span>}
          </div>
        </div>
      </section>

      <section className="cartao">
        <h2>Monitor</h2>
        <div className="pilha">
          <Chave checked={c.monitor.recarregarSozinho} onChange={(v) => monitor({ recarregarSozinho: v })} titulo="Recarregar sozinho quando cair ou travar" />
          <Chave checked={c.monitor.abrirComWindows} onChange={(v) => monitor({ abrirComWindows: v })} titulo="Abrir o Vigia sozinho quando o Windows ligar" />
          <Chave
            checked={c.monitor.avisarAoMinimizarBandeja}
            onChange={(v) => monitor({ avisarAoMinimizarBandeja: v })}
            titulo="Avisar ao clicar no X que o Vigia continua na bandeja"
            descricao="Mostra um aviso explicando que fechar a janela não encerra as contas."
          />
          <label className="campo curto">
            <span>Considerar travada após (minutos sem dados do jogo)</span>
            <input type="number" min={1} max={60} value={c.monitor.minutosSemDadosParaTravado} onChange={(e) => monitor({ minutosSemDadosParaTravado: Math.max(1, Number(e.target.value) || 3) })} />
          </label>
          <label className="campo">
            <span>Textos vigiados (um por linha): avisa quando aparecerem na tela de uma conta</span>
            <textarea rows={3} value={c.monitor.textosVigiados.join('\n')} onChange={(e) => monitor({ textosVigiados: e.target.value.split('\n') })} />
          </label>
          <div className="linha-botoes">
            <button className="fantasma" onClick={() => void api.abrirPastaDados()}>
              <FolderOpen size={15} /> Abrir pasta de dados do Vigia
            </button>
          </div>
        </div>
      </section>

      <div className="rodape-salvar">
        <button className="primario" disabled={!sujo} onClick={() => props.salvar({ ...c, monitor: { ...c.monitor, textosVigiados: c.monitor.textosVigiados.map((t) => t.trim()).filter(Boolean) } })}>
          Salvar
        </button>
        <button className="fantasma" disabled={!sujo} onClick={() => setC(props.cfg)}>
          Descartar
        </button>
      </div>
    </div>
  )
}
