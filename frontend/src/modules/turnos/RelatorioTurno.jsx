import { formatarDataHora } from '../../shared/lib/formatadores.js'
import { montarResumoTurno, prepararEmail, textoResumo, htmlCorpo, htmlResumo } from './emailTurno.js'

export const TURNOS = ['1º Turno', '2º Turno', '3º Turno']

// Rótulos dos totais (aceita os nomes da especificação e os do backend).
const ROTULO_TOTAL = {
  viagens: 'Frota (saídas e chegadas)',
  viagens_saida: 'Saídas da frota',
  viagens_chegada: 'Chegadas da frota',
  patio: 'Pátio (entradas e saídas)',
  patio_entradas: 'Entradas no pátio',
  patio_saidas: 'Saídas do pátio',
  pessoas: 'Colaboradores',
  canhotos: 'Canhotos NF',
  canhotos_baixados: 'Canhotos baixados',
  almoxarifado: 'Almoxarifado',
  ocorrencias: 'Ocorrências',
}

export const ROTULO_ACAO = {
  frota_saida: 'Saída da frota',
  frota_chegada: 'Chegada da frota',
  frota_cancelada: 'Viagem cancelada',
  patio_entrada: 'Entrada no pátio',
  patio_saida: 'Saída do pátio',
  canhoto_registro: 'Canhoto registrado',
  canhoto_baixa: 'Baixa de canhoto',
  pessoa_registro: 'Registro de colaborador',
  pessoa_baixa: 'Baixa de colaborador',
  almox_retirada: 'Retirada no almoxarifado',
  almox_baixa_sap: 'Baixa SAP do almoxarifado',
  ocorrencia: 'Ocorrência',
  ocorrencia_complemento: 'Complemento de ocorrência',
}

const ROTULO_ABERTO = {
  viagens: 'Veículos da frota ainda na rua',
  patio: 'Ainda no pátio',
  pessoas: 'Crachás / registros sem baixa',
  canhotos: 'Canhotos pendentes',
  almoxarifado: 'Retiradas sem baixa SAP',
}

const ROTULO_FUNCAO = { porteiro: 'Porteiro', vigilante: 'Vigilante', gestor: 'Gestão' }

export const rotuloFuncao = (f) => ROTULO_FUNCAO[f] || f || ''

/** Imprime só o bloco .area-impressao (o resto da tela some no papel). */
export function imprimirRelatorio() {
  document.body.classList.add('imprimir-relatorio')
  const limpar = () => {
    document.body.classList.remove('imprimir-relatorio')
    window.removeEventListener('afterprint', limpar)
  }
  window.addEventListener('afterprint', limpar)
  window.print()
  // alguns navegadores de celular não disparam afterprint
  setTimeout(limpar, 1500)
}

/** Abre o rascunho no programa de e-mail do PC. Turno grande: copia o relatório formatado para colar no rascunho. */
async function abrirRascunho(resumo) {
  const { link, copiar } = prepararEmail(resumo)
  if (copiar) {
    try {
      await navigator.clipboard.write([
        new window.ClipboardItem({
          'text/html': new Blob([htmlCorpo(resumo)], { type: 'text/html' }),
          'text/plain': new Blob([textoResumo(resumo)], { type: 'text/plain' }),
        }),
      ])
    } catch {
      window.alert('Não consegui copiar o relatório. Use o botão Resumo em PDF e anexe o arquivo ao e-mail.')
      return
    }
  }
  window.location.href = link
}

function resumoMudanca(m) {
  if (!m || typeof m !== 'object') return ''
  return Object.entries(m)
    .filter(([k, v]) => k !== 'funcao' && v !== null && v !== undefined && v !== '' && typeof v !== 'object')
    .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`)
    .join(' · ')
}

/** Uma linha legível de um item que ficou em aberto. */
function descreverItem(cat, it) {
  if (cat === 'viagens') return [it.placa, it.motorista_nome, it.destino].filter(Boolean).join(' · ')
  if (cat === 'patio') return [it.placa, it.nome_pessoa, it.empresa].filter(Boolean).join(' · ')
  if (cat === 'pessoas') return [it.nome_colaborador, it.cracha ? `crachá ${it.cracha}` : ''].filter(Boolean).join(' · ')
  if (cat === 'canhotos') {
    const qtdFalt = Math.max(0, Number(it.qtd_total || 0) - Number(it.qtd_entregue || 0))
    const falt =
      Array.isArray(it.faltando) && it.faltando.length
        ? `faltam NF ${it.faltando.join(', ')}`
        : qtdFalt > 0
          ? `faltam ${qtdFalt} canhoto(s)`
          : ''
    return [it.documento ? `DOC ${it.documento}` : it.placa, it.motorista_nome, falt].filter(Boolean).join(' · ')
  }
  if (cat === 'almoxarifado') {
    const mat = [it.codigo_material, it.descricao_material || it.material || it.descricao].filter(Boolean).join(' - ')
    const sol = it.solicitante_nome || it.nome_colaborador || it.solicitante
    return [mat, sol, it.setor || it.centro_custo].filter(Boolean).join(' · ')
  }
  return String(it.id || '')
}

const FILTRO_ABERTO = {
  viagens: (v) => v.status === 'aberta',
  patio: (p) => p.status === 'no_patio',
  pessoas: (p) => p.status === 'aberto',
  canhotos: (c) => c.status !== 'completo' && c.status !== 'cancelado',
  almoxarifado: (a) => a.baixa_sap_status === 'pendente',
}

/** Relatório de um turno: cabeçalho, totais, porteiro x vigilante, pendências e linha do tempo. */
export default function RelatorioTurno({ relatorio }) {
  if (!relatorio) return null
  const t = relatorio.turno || {}
  const resumo = montarResumoTurno(relatorio)
  const fechado = t.status !== 'aberto'
  const totais = relatorio.totais || {}
  const porQuem = relatorio.porQuem || relatorio.por_quem || {}
  const abertos = relatorio.abertosAgora || relatorio.abertos || {}
  const itens = relatorio.itens || {}
  const eventos = Array.isArray(relatorio.eventos) ? relatorio.eventos : []

  const chavesTotais = Object.keys(totais).filter((k) => k !== 'total' && typeof totais[k] === 'number')
  const totalGeral = typeof totais.total === 'number' ? totais.total : chavesTotais.reduce((s, k) => s + totais[k], 0)
  const pendencias = Object.keys(ROTULO_ABERTO)
    .map((cat) => {
      const lista = Array.isArray(itens[cat]) ? itens[cat].filter(FILTRO_ABERTO[cat]) : []
      const qtd = typeof abertos[cat] === 'number' ? abertos[cat] : lista.length
      return { cat, qtd, lista }
    })
    .filter((p) => p.qtd > 0)

  return (
    <div className="relatorio-turno area-impressao">
      <div className="relatorio-cabecalho">
        <div>
          <h3>
            {t.turno || 'Turno'} · {t.posto || ''}
          </h3>
          <p className="explicacao">
            Aberto em {formatarDataHora(t.aberto_em)}
            {t.aberto_por ? ` por ${t.aberto_por}` : ''} ·{' '}
            {t.fechado_em ? `fechado em ${formatarDataHora(t.fechado_em)}${t.fechado_por ? ` por ${t.fechado_por}` : ''}` : 'ainda aberto'}
          </p>
        </div>
        <span className={`selo ${t.status === 'aberto' ? 'selo-atencao' : 'selo-ok'}`}>{t.status === 'aberto' ? 'Aberto' : 'Fechado'}</span>
      </div>

      <div className="etiquetas" style={{ marginBottom: '.75rem' }}>
        <span className="selo selo-info">Porteiro: {t.porteiro_nome || t.porteiro_cracha || '—'}</span>
        <span className="selo selo-info">Vigilante: {t.vigilante_nome || t.vigilante_cracha || '—'}</span>
        {t.substituto_nome && <span className="selo selo-info">Substituto: {t.substituto_nome}</span>}
      </div>

      <div className="acoes-relatorio nao-imprimir">
        <button type="button" className="botao botao-primario" disabled={!fechado} title={fechado ? 'Abre um rascunho no seu Outlook. Não envia sozinho.' : 'Feche o turno para enviar o relatório.'}
          onClick={() => abrirRascunho(resumo)}>
          Enviar por e-mail
        </button>
        <button type="button" className="botao botao-discreto" disabled={!fechado} title={fechado ? 'Abre o resumo para salvar como PDF.' : 'Feche o turno para gerar o PDF.'}
          onClick={() => {
            const janela = window.open('', '_blank')
            if (!janela) return
            janela.document.write(htmlResumo(resumo))
            janela.document.close()
            janela.focus()
            janela.print()
          }}>
          Resumo em PDF
        </button>
      </div>

      <h4>Totais do turno ({totalGeral} registros)</h4>
      <div className="resumos resumos-estaticos">
        {chavesTotais.length === 0 && <p className="vazio">Nenhum registro neste turno.</p>}
        {chavesTotais.map((k) => (
          <div key={k} className="resumo-chip">
            <strong>{totais[k]}</strong>
            <span>{ROTULO_TOTAL[k] || k.replace(/_/g, ' ')}</span>
          </div>
        ))}
      </div>

      <h4>Quem registrou</h4>
      <div className="resumos resumos-estaticos">
        <div className="resumo-chip">
          <strong>{porQuem.porteiro || 0}</strong>
          <span>Porteiro{t.porteiro_nome ? ` (${t.porteiro_nome})` : ''}</span>
        </div>
        <div className="resumo-chip">
          <strong>{porQuem.vigilante || 0}</strong>
          <span>Vigilante{t.vigilante_nome ? ` (${t.vigilante_nome})` : ''}</span>
        </div>
        {porQuem.gestor > 0 && (
          <div className="resumo-chip">
            <strong>{porQuem.gestor}</strong>
            <span>Gestão</span>
          </div>
        )}
      </div>

      <h4>O que ficou em aberto</h4>
      {pendencias.length === 0 ? (
        <p className="vazio">Nada ficou em aberto deste turno.</p>
      ) : (
        <ul className="lista-pendencias">
          {pendencias.map((p) => (
            <li key={p.cat}>
              <strong>
                {ROTULO_ABERTO[p.cat]}: {p.qtd}
              </strong>
              {p.lista.length > 0 && (
                <ul>
                  {p.lista.slice(0, 20).map((it, i) => (
                    <li key={it.id || i}>{descreverItem(p.cat, it) || `#${it.id}`}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}

      {(t.observacao_abertura || t.observacao_fechamento) && (
        <>
          <h4>Observações</h4>
          {t.observacao_abertura && <p className="texto-livre">Abertura: {t.observacao_abertura}</p>}
          {t.observacao_fechamento && <p className="texto-livre">Fechamento: {t.observacao_fechamento}</p>}
        </>
      )}

      <h4>Linha do tempo ({eventos.length})</h4>
      {eventos.length === 0 ? (
        <p className="vazio">Nenhum evento registrado.</p>
      ) : (
        <ol className="linha-tempo">
          {eventos.map((e, i) => {
            const m = Array.isArray(e.mudancas) ? e.mudancas[0] : null
            const funcao = m && m.funcao
            return (
              <li key={e.id || i}>
                <span className="linha-tempo-hora">{formatarDataHora(e.quando)}</span>
                <div className="duas-linhas">
                  <strong>
                    {ROTULO_ACAO[e.acao] || String(e.acao || '').replace(/_/g, ' ')}
                    {funcao ? <span className="selo" style={{ marginLeft: '.4rem' }}>{rotuloFuncao(funcao)}</span> : null}
                  </strong>
                  <small>
                    {e.quem_nome || ''}
                    {resumoMudanca(m) ? ` — ${resumoMudanca(m)}` : ''}
                  </small>
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
