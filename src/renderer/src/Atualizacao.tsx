import { Download, RefreshCw, RotateCw } from 'lucide-react'
import type { EstadoAtualizacao } from '@shared/types'
import { api } from './api'

const hora = (t?: number) => (t ? new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '')

/** Texto curto do estado, para o cartão dos Ajustes. */
export function textoAtualizacao(a: EstadoAtualizacao): string {
  switch (a.fase) {
    case 'codigo':
      return 'Rodando pelo código (Vigia.vbs / npm run dev): atualiza com git pull, não sozinho.'
    case 'desligado':
      return 'Atualização automática desligada nesta cópia.'
    case 'procurando':
      return 'Procurando versão nova…'
    case 'em-dia':
      return `Você está na versão mais nova. Última checagem às ${hora(a.checadoEm)}; procura de novo sozinho a cada 4 h.`
    case 'baixando':
      return `Baixando a versão ${a.nova} em segundo plano… ${a.progresso ?? 0}%`
    case 'pronta':
      return `Versão ${a.nova} baixada. Reinicia sozinho para instalar${a.instalaEm ? ` por volta das ${hora(a.instalaEm)}` : ''} (espera você sair do jogo se o modo jogo estiver ligado). As contas voltam em seguida.`
    case 'erro':
      return `Não consegui procurar atualização${/404|No published versions/i.test(a.erro ?? '') ? ' (ainda não há versão publicada no GitHub)' : ''}. Tento de novo em 4 h.`
  }
}

/** Rodapé da barra lateral: versão sempre à vista; vira botão de destaque quando há atualização. */
export function SeloVersao(props: { a?: EstadoAtualizacao; irAjustes: () => void }) {
  const a = props.a
  if (!a) return null
  if (a.fase === 'pronta')
    return (
      <button className="selo-versao novo" title={`Reiniciar agora e instalar a versão ${a.nova}`} onClick={() => void api.instalarAtualizacao()}>
        <Download size={14} />
        <span>Atualizar</span>
        <small>v{a.nova}</small>
      </button>
    )
  if (a.fase === 'baixando')
    return (
      <button className="selo-versao baixando" title={`Baixando a versão ${a.nova}`} onClick={props.irAjustes}>
        <RefreshCw size={13} className="girando" />
        <small>{a.progresso ?? 0}%</small>
      </button>
    )
  return (
    <button className="selo-versao" title={textoAtualizacao(a)} onClick={props.irAjustes}>
      <small>v{a.versao}</small>
    </button>
  )
}

/** Cartão no topo dos Ajustes. */
export function CartaoAtualizacao(props: { a?: EstadoAtualizacao }) {
  const a = props.a
  if (!a) return null
  const pacote = a.fase !== 'codigo' && a.fase !== 'desligado' && a.fase !== 'baixando'
  return (
    <section className={`cartao cartao-atualizacao ${a.fase === 'pronta' ? 'destaque' : ''}`}>
      <div className="linha-atualizacao">
        <div>
          <h2>
            Vigia <span className="t3">· versão {a.versao}</span>
          </h2>
          <p className="dica">{textoAtualizacao(a)}</p>
          {a.fase === 'baixando' && (
            <div className="barra-progresso">
              <i style={{ width: `${a.progresso ?? 0}%` }} />
            </div>
          )}
        </div>
        {pacote &&
          (a.fase === 'pronta' ? (
            <button className="primario" onClick={() => void api.instalarAtualizacao()}>
              <RotateCw size={15} /> Reiniciar e atualizar agora
            </button>
          ) : (
            <button className="fantasma" disabled={a.fase === 'procurando'} onClick={() => void api.procurarAtualizacao()}>
              <RefreshCw size={15} /> Procurar atualização
            </button>
          ))}
      </div>
    </section>
  )
}
