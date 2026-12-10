// Resumo do mês (o que a aba Relatórios mostra) como página para salvar em PDF. Função pura.
const escapar = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

const numero = (n) => Number(n || 0).toLocaleString('pt-BR')
const moeda = (n) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

export function rotuloMes(mes) {
  const m = String(mes || '').match(/^(\d{4})-(\d{2})$/)
  return m ? `${m[2]}/${m[1]}` : 'Todo o período'
}

function tabela(titulo, colunas, linhas, vazio) {
  const cabecalho = `<h2>${escapar(titulo)}</h2>`
  if (!linhas.length) return `${cabecalho}<p>${escapar(vazio)}</p>`
  return (
    `${cabecalho}<table><thead><tr>${colunas.map((c) => `<th>${escapar(c)}</th>`).join('')}</tr></thead><tbody>` +
    linhas.map((l) => `<tr>${l.map((c) => `<td>${escapar(c)}</td>`).join('')}</tr>`).join('') +
    '</tbody></table>'
  )
}

export function htmlResumoMes(dados, mes) {
  const titulo = `Resumo da Portaria - ${rotuloMes(mes)}`
  const partes = [
    tabela(
      `Rateio de táxi por centro de custo (${moeda(dados.totalTaxiGeral)})`,
      ['Centro de custo', 'Setor', 'Corridas', 'Valor', '%'],
      (dados.rateioTaxi || []).map((r) => [r.centro_custo, r.setor, numero(r.corridas), moeda(r.valor_total), `${r.percentual}%`]),
      'Nenhuma corrida de táxi no período.'
    ),
  ]
  if (Array.isArray(dados.kmPorPlaca)) {
    partes.push(
      tabela(
        'KM rodados e viagens por placa',
        ['Placa', 'Viagens', 'Na rua', 'KM rodados', 'Tempo acumulado'],
        dados.kmPorPlaca.map((k) => [k.placa, numero(k.viagens), numero(k.abertas), `${numero(k.km_rodados)} km`, k.tempo_formatado || '—']),
        'Nenhuma viagem da frota no período.'
      )
    )
  }
  partes.push(
    tabela(
      'Exceções de colaboradores por setor',
      ['Setor', 'Centro de custo', 'Fora de horário', 'Vestiário', 'Uniforme', 'Total'],
      (dados.excecoesPorSetor || []).map((s) => [s.setor, s.centro_custo || '—', numero(s.fora_horario), numero(s.vestiario), numero(s.uniforme), numero(s.total)]),
      'Nenhuma exceção no período.'
    )
  )
  return (
    `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><title>${escapar(titulo)}</title><style>` +
    '@page { size: A4; margin: 10mm } body { font-family: Arial, sans-serif; font-size: 11px; color: #111; margin: 18px; -webkit-print-color-adjust: exact; print-color-adjust: exact }' +
    ' h1 { font-size: 15px; color: #b91c1c; margin: 0 0 4px } h2 { font-size: 12px; margin: 14px 0 4px } table { border-collapse: collapse; width: 100% }' +
    ' th { background: #dc2626; color: #fff; text-align: left; padding: 3px 6px; font-size: 10px } td { border: 1px solid #ccc; padding: 3px 6px; font-size: 10px }' +
    ' @media print { body { margin: 0 } }</style></head><body>' +
    `<h1>${escapar(titulo)}</h1><p>Videplast · Portaria Rio Verde</p>` +
    partes.join('') +
    '</body></html>'
  )
}
