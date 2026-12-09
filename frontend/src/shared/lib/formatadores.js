export function formatarDataHora(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso)
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function agoraParaInputLocal() {
  const d = new Date()
  const off = d.getTimezoneOffset() * 60000
  return new Date(d.getTime() - off).toISOString().slice(0, 16)
}

export function inputLocalParaIso(valor) {
  if (!valor) return ''
  const d = new Date(valor)
  return Number.isNaN(d.getTime()) ? '' : d.toISOString()
}

export function formatarDuracao(minutos) {
  if (minutos === null || minutos === undefined || Number.isNaN(Number(minutos))) return 'Em andamento'
  const total = Math.max(0, Math.floor(Number(minutos)))
  const dias = Math.floor(total / 1440)
  const resto = total % 1440
  const horas = Math.floor(resto / 60)
  const mins = resto % 60
  const hh = String(horas).padStart(2, '0')
  const mm = String(mins).padStart(2, '0')
  return dias > 0 ? `${dias}d ${hh}h ${mm}m` : `${hh}h ${mm}m`
}

export function formatarMoeda(valor) {
  return Number(valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export function formatarNumero(valor) {
  if (valor === null || valor === undefined || valor === '') return '—'
  return Number(valor).toLocaleString('pt-BR')
}

export const ROTULO_CATEGORIA_PATIO = {
  videira: 'Videira (Transferência)',
  terceiro_carga: 'Terceiro / Carga',
  visitante: 'Visitante / Prestador',
  onibus: 'Ônibus / Fretado',
}

export const ROTULO_TIPO_PESSOA = {
  fora_horario: 'Fora de Horário / Provisório',
  vestiario: 'Acesso ao Vestiário',
  uniforme: 'Saída de Uniforme',
  taxi: 'Corrida de Táxi',
}

export const ROTULO_CATEGORIA_OCORRENCIA = {
  seguranca: 'Segurança Patrimonial',
  patrimonio: 'Patrimônio / Instalações',
  transito_patio: 'Trânsito / Pátio',
  rh_conduta: 'Colaboradores / Conduta',
  equipamento_guarita: 'Equipamentos da Guarita',
  outros: 'Outros',
}
