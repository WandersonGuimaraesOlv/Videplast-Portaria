// Resumo do turno no formato que a guarita já manda por e-mail.
// Funções puras: não usam a tela nem a API, então dá para testar sem navegador.

export const ASSINATURA_PORTARIA = 'Portaria Rio Verde'
const FUSO = 'America/Sao_Paulo'
// O Windows costuma recusar ou cortar links "mailto:" muito longos.
export const LIMITE_LINK = 1900
const CORPO_PARA_COLAR = 'Clique aqui, aperte Ctrl+A e depois Ctrl+V para colar o relatório.'

// Mesmos valores gravados pelo backend (modules/pessoas).
const CANAL = { whatsapp: 'WHATSAPP', email: 'E-MAIL', pessoalmente: 'PESSOALMENTE', telefone: 'TELEFONE', outro: 'OUTRO' }
const MOTIVO = {
  bloqueio_horario: 'BLOQUEIO DE HORÁRIO',
  pagando_horas: 'PAGANDO HORAS',
  sem_cracha: 'SEM CRACHÁ',
  esqueceu_cracha: 'ESQUECEU O CRACHÁ',
  curso_treinamento: 'CURSO / TREINAMENTO',
  outro: '',
}
const SENTIDO = { entrada: 'ENTRADA', saida: 'SAÍDA' }

function hora(iso) {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: FUSO })
}

function data(iso) {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: FUSO })
}

const dataHora = (iso) => (iso ? `${data(iso)} ${hora(iso)}` : '—')

function saudacao(iso) {
  const h = Number(hora(iso || new Date().toISOString()).slice(0, 2))
  if (h >= 5 && h < 12) return 'Bom dia!'
  if (h >= 12 && h < 18) return 'Boa tarde!'
  return 'Boa noite!'
}

/** "2º Turno" -> "2°" (como o e-mail escreve). */
function numeroTurno(nome) {
  const m = String(nome || '').match(/(\d+)/)
  return m ? `${m[1]}°` : ''
}

function autorizacao(r) {
  if (!r.autorizacao_confirmada) return ''
  const canal = CANAL[r.autorizacao_canal] || ''
  return canal ? `SIM (${canal})` : 'SIM'
}

const semVazio = (v) => (v === null || v === undefined || v === '' ? '—' : String(v))
const juntar = (...partes) => semVazio(partes.filter(Boolean).join(' - '))
const motivoDe = (r) => [MOTIVO[r.motivo_categoria] || '', r.motivo || ''].filter(Boolean).join(' - ')

/** Táxi com vários passageiros: os campos de cada um saem juntos, separados por "/". */
function doTaxi(r, campo, principal) {
  const lista = Array.isArray(r.passageiros) ? r.passageiros : []
  const valores = lista.map((p) => p && p[campo]).filter(Boolean)
  return semVazio(valores.length ? valores.join('/') : principal)
}

const ROTULO_ABERTO = {
  viagens: 'Veículos da frota ainda na rua',
  patio: 'Ainda no pátio',
  pessoas: 'Crachás / registros sem baixa',
  canhotos: 'Canhotos pendentes',
  almoxarifado: 'Retiradas sem baixa SAP',
}

/** Uma linha legível de um item que está em aberto. */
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

/** Pendências de todos os turnos (relatorio.emAberto), agrupadas por tipo. */
export function listarPendencias(relatorio) {
  const emAberto = (relatorio && relatorio.emAberto) || {}
  return Object.keys(ROTULO_ABERTO)
    .map((cat) => ({
      cat,
      rotulo: ROTULO_ABERTO[cat],
      itens: (Array.isArray(emAberto[cat]) ? emAberto[cat] : []).map((it, i) => ({
        chave: it.id || i,
        texto: descreverItem(cat, it) || `#${it.id}`,
        desde: it.saida_em || it.entrada_em || it.retirado_em || it.criado_em || '',
      })),
    }))
    .filter((p) => p.itens.length > 0)
}

/** Monta o resumo a partir do relatório do turno (GET /api/turnos/:id/relatorio). */
export function montarResumoTurno(relatorio) {
  const t = (relatorio && relatorio.turno) || {}
  const itens = (relatorio && relatorio.itens) || {}
  const pessoas = [...(Array.isArray(itens.pessoas) ? itens.pessoas : [])].sort((a, b) =>
    String(a.entrada_em || '').localeCompare(String(b.entrada_em || ''))
  )
  const ocorrencias = Array.isArray(itens.ocorrencias) ? itens.ocorrencias : []
  const numero = numeroTurno(t.turno)

  const vestiario = pessoas
    .filter((r) => r.tipo === 'vestiario')
    .map((r) => [
      data(r.entrada_em),
      semVazio(r.cracha),
      semVazio(r.nome_colaborador),
      hora(r.entrada_em),
      semVazio(r.setor),
      semVazio(r.portaria),
      juntar(SENTIDO[r.sentido], motivoDe(r), r.observacao),
    ])

  const foraDeHora = pessoas
    .filter((r) => r.tipo === 'fora_horario')
    .map((r) => [
      dataHora(r.entrada_em),
      semVazio(r.cracha),
      semVazio(r.nome_colaborador),
      semVazio(r.setor),
      semVazio(r.autorizador),
      juntar(SENTIDO[r.sentido], r.observacao),
      semVazio(r.portaria),
      autorizacao(r),
      semVazio(motivoDe(r)),
    ])

  const taxi = pessoas
    .filter((r) => r.tipo === 'taxi')
    .map((r) => [
      dataHora(r.entrada_em),
      doTaxi(r, 'cracha', r.cracha),
      doTaxi(r, 'nome', r.nome_colaborador),
      doTaxi(r, 'setor', r.setor),
      semVazio(r.autorizador),
      semVazio(r.taxi_origem),
      semVazio(r.taxi_destino),
      semVazio(r.taxi_empresa_placa),
      semVazio(r.portaria),
    ])

  const textoOcorrencias = ocorrencias
    .map((o) => [o.titulo, o.relato].filter(Boolean).join(' — '))
    .filter(Boolean)
    .join('; ')

  return {
    assunto: `RELATÓRIO DA PORTARIA - ${numero ? `${numero} ` : ''}TURNO`,
    saudacao: saudacao(t.fechado_em),
    porteiro: t.porteiro_nome || t.porteiro_cracha || '—',
    vigilante: t.vigilante_nome || t.vigilante_cracha || '—',
    substituto: t.substituto_nome || '',
    horario: `${hora(t.aberto_em)} às ${t.fechado_em ? hora(t.fechado_em) : '(ainda aberto)'}`,
    ocorrencia: textoOcorrencias || 'Sem ocorrência.',
    destinatarios: (relatorio && relatorio.destinatarios_email) || [],
    tabelas: [
      {
        titulo: 'Vestiário',
        colunas: ['DATA', 'CRACHÁ', 'NOME', 'HORÁRIO', 'SETOR', 'VIGILANTE/PORTARIA', 'MOTIVO'],
        linhas: vestiario,
      },
      {
        titulo: 'Funcionário fora de hora',
        colunas: ['DATA/HORA', 'CRACHÁ', 'NOME', 'SETOR', 'AUTORIZADO POR', 'OBSERVAÇÃO', 'PORTARIA', 'AUTORIZAÇÃO', 'MOTIVO'],
        linhas: foraDeHora,
      },
      {
        titulo: 'Táxi',
        colunas: ['DATA/HORA', 'CRACHÁ', 'NOME', 'SETOR', 'AUTORIZADO POR', 'ORIGEM', 'DESTINO', 'PLACA', 'PORTARIA'],
        linhas: taxi,
      },
      {
        titulo: 'Pendências em aberto (todos os turnos)',
        colunas: ['PENDÊNCIA', 'DESCRIÇÃO', 'DESDE'],
        linhas: listarPendencias(relatorio).flatMap((p) => p.itens.map((it) => [p.rotulo, it.texto, dataHora(it.desde)])),
      },
    ],
  }
}

/** Versão em texto simples (usada no link do e-mail e como reserva da cópia). */
export function textoResumo(r) {
  const partes = [
    r.saudacao,
    'Segue relatório referente ao turno finalizado.',
    '',
    `Portaria: ${r.porteiro} - ${r.horario}`,
    `Vigilante: ${r.vigilante} - ${r.horario}`,
    ...(r.substituto ? [`Vigilante substituto: ${r.substituto} - ${r.horario}`] : []),
    '',
    `Ocorrência: ${r.ocorrencia}`,
    '',
  ]
  for (const t of r.tabelas) {
    partes.push(`${t.titulo}:`)
    if (t.linhas.length) partes.push(t.colunas.join(' | '), ...t.linhas.map((l) => l.join(' | ')))
    else partes.push('(nenhum)')
    partes.push('')
  }
  partes.push(`Atenciosamente, ${r.porteiro}`, ASSINATURA_PORTARIA)
  return partes.join('\n')
}

/**
 * Rascunho de e-mail (link mailto:, não envia nada). Turno pequeno vai preenchido no próprio link;
 * turno grande abre o rascunho com um aviso e "copiar" = true: a tela copia o relatório para colar.
 */
export function prepararEmail(r) {
  const enc = encodeURIComponent
  const montar = (corpo) =>
    `mailto:${r.destinatarios.map(enc).join(',')}?subject=${enc(r.assunto)}&body=${enc(corpo)}`
  const completo = montar(textoResumo(r))
  if (completo.length <= LIMITE_LINK) return { link: completo, copiar: false }
  return { link: montar(CORPO_PARA_COLAR), copiar: true }
}

const escapar = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

// Estilos dentro de cada elemento: o Outlook ignora a folha de estilo quando o texto é colado.
function tabelaHtml(t) {
  const titulo = `<p style="margin:12px 0 4px"><b>${escapar(t.titulo)}:</b></p>`
  if (!t.linhas.length) return `${titulo}<p style="margin:0">(nenhum)</p>`
  const th = 'background:#dc2626;color:#ffffff;text-align:left;padding:3px 6px;font-size:10px;border:1px solid #dc2626'
  const td = 'padding:3px 6px;font-size:10px;border:1px solid #cccccc;vertical-align:top'
  return (
    titulo +
    '<table style="border-collapse:collapse;width:100%"><thead><tr>' +
    t.colunas.map((c) => `<th style="${th}">${escapar(c)}</th>`).join('') +
    '</tr></thead><tbody>' +
    t.linhas.map((l) => '<tr>' + l.map((c) => `<td style="${td}">${escapar(c)}</td>`).join('') + '</tr>').join('') +
    '</tbody></table>'
  )
}

/** Relatório formatado (o que vai para a área de transferência e para o PDF). */
export function htmlCorpo(r) {
  return (
    '<div style="font-family:Calibri,Arial,sans-serif;font-size:12px;color:#111111">' +
    `<p style="margin:0">${escapar(r.saudacao)}<br>Segue relatório referente ao turno finalizado.</p>` +
    `<p style="margin:12px 0"><b>Portaria: ${escapar(r.porteiro)} - ${escapar(r.horario)}<br>` +
    `Vigilante: ${escapar(r.vigilante)} - ${escapar(r.horario)}` +
    (r.substituto ? `<br>Vigilante substituto: ${escapar(r.substituto)} - ${escapar(r.horario)}` : '') +
    '</b></p>' +
    `<p style="margin:0"><b>Ocorrência:</b> ${escapar(r.ocorrencia)}</p>` +
    r.tabelas.map(tabelaHtml).join('') +
    `<p style="margin:14px 0 0">Atenciosamente, ${escapar(r.porteiro)}<br>${escapar(ASSINATURA_PORTARIA)}</p>` +
    '</div>'
  )
}

/** Página para imprimir / salvar como PDF (o próprio navegador faz o PDF). */
export function htmlResumo(r) {
  return (
    `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><title>${escapar(r.assunto)}</title>` +
    '<style>@page { size: A4 landscape; margin: 10mm } body { margin: 18px; -webkit-print-color-adjust: exact; print-color-adjust: exact }' +
    ' @media print { body { margin: 0 } }</style></head><body>' +
    `<h1 style="font-family:Arial,sans-serif;font-size:15px;color:#b91c1c">${escapar(r.assunto)}</h1>` +
    htmlCorpo(r) +
    '</body></html>'
  )
}
