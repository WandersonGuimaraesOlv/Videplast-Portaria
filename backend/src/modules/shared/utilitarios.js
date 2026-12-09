const { erro } = require('./erros');

/** Limpa espaços duplicados e bordas. */
function textoLimpo(valor, padrao = '') {
  if (valor === null || valor === undefined) return padrao;
  return String(valor).replace(/\s+/g, ' ').trim();
}

/** Normaliza placa brasileira (antiga ABC-1234 ou Mercosul ABC1D23) para 7 caracteres sem traço. */
function normalizarPlaca(valor, obrigatoria = false) {
  const limpa = String(valor || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (!limpa) {
    if (obrigatoria) throw erro(400, 'Informe a placa do veículo.');
    return '';
  }
  if (!/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(limpa)) {
    throw erro(400, `Placa "${valor}" inválida. Use o formato ABC1234 ou ABC1D23.`);
  }
  return limpa;
}

/** Valida e converte data/hora ISO (ou devolve agora()). */
function lerDataHora(valor, rotulo, padraoIso = null) {
  const t = textoLimpo(valor);
  if (!t) {
    if (padraoIso) return padraoIso;
    throw erro(400, `Informe ${rotulo}.`);
  }
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) {
    throw erro(400, `Data/hora inválida em ${rotulo}.`);
  }
  return d.toISOString();
}

/** Calcula diferença inteira em minutos entre duas datas ISO. */
function calcularMinutos(inicioIso, fimIso) {
  const ini = new Date(inicioIso).getTime();
  const fim = new Date(fimIso).getTime();
  if (Number.isNaN(ini) || Number.isNaN(fim)) return null;
  return Math.max(0, Math.round((fim - ini) / 60000));
}

/** Formata minutos gastos como "2d 05h 30m" ou "03h 15m" (sem truncar 24h como o Excel). */
function formatarDuracaoMinutos(minutos) {
  if (minutos === null || minutos === undefined || Number.isNaN(Number(minutos))) return '';
  const total = Math.max(0, Math.floor(Number(minutos)));
  const dias = Math.floor(total / 1440);
  const resto = total % 1440;
  const horas = Math.floor(resto / 60);
  const mins = resto % 60;
  const hh = String(horas).padStart(2, '0');
  const mm = String(mins).padStart(2, '0');
  return dias > 0 ? `${dias}d ${hh}h ${mm}m` : `${hh}h ${mm}m`;
}

/**
 * Se o operador bipar a chave de acesso de 44 dígitos da NF-e no leitor USB,
 * extrai automaticamente o número da NF (posições 25 a 34, sem zeros à esquerda).
 */
function interpretarDocumentoOuChaveNfe(entrada) {
  const bruto = textoLimpo(entrada);
  const apenasDigitos = bruto.replace(/\D/g, '');
  if (apenasDigitos.length === 44) {
    const numeroNf = String(Number(apenasDigitos.slice(25, 34)) || apenasDigitos.slice(25, 34));
    return { documento: numeroNf, chaveNfe: apenasDigitos };
  }
  return { documento: bruto, chaveNfe: '' };
}

/** Como textoLimpo, mas mantém as quebras de linha (relatos e complementos do livro de ocorrências). */
function textoMultilinha(valor, padrao = '') {
  if (valor === null || valor === undefined) return padrao;
  return String(valor)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[ \t\f\v]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ---------- Horário de Brasília ----------
// O servidor roda em UTC; a guarita, as planilhas e os relatórios usam a hora de Brasília (sem horário de verão desde 2019).
const FUSO = 'America/Sao_Paulo';
const OFFSET_BRASILIA = '-03:00';
const formatoPartes = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

/** { ano, mes, dia, hora, minuto, segundo } de um instante, na hora de Brasília. */
function partesBrasilia(iso) {
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(formatoPartes.formatToParts(d).map((x) => [x.type, x.value]));
  return { ano: Number(p.year), mes: Number(p.month), dia: Number(p.day), hora: Number(p.hour), minuto: Number(p.minute), segundo: Number(p.second) };
}

/** "YYYY-MM" do instante na hora de Brasília (um táxi às 22h de 30/11 é de novembro, não de dezembro). */
function mesBrasilia(iso) {
  const p = partesBrasilia(iso);
  return p ? `${p.ano}-${String(p.mes).padStart(2, '0')}` : '';
}

/** Instante ISO de uma data/hora "de parede" de Brasília (ex.: o que está escrito na planilha). */
function isoDeBrasilia(ano, mes, dia, hora = 0, minuto = 0, segundo = 0) {
  const z = (n, t = 2) => String(n).padStart(t, '0');
  const d = new Date(`${z(ano, 4)}-${z(mes)}-${z(dia)}T${z(hora)}:${z(minuto)}:${z(Math.floor(segundo))}${OFFSET_BRASILIA}`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Intervalo [desde, ate) de um mês "YYYY-MM" em Brasília, para filtrar no banco. */
function intervaloDoMes(mes) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(mes || '').trim());
  if (!m) return null;
  const ano = Number(m[1]);
  const mm = Number(m[2]);
  const prox = mm === 12 ? { ano: ano + 1, mes: 1 } : { ano, mes: mm + 1 };
  return { desde: isoDeBrasilia(ano, mm, 1), ate: isoDeBrasilia(prox.ano, prox.mes, 1) };
}

/** "dd/mm/aaaa hh:mm" na hora de Brasília (Excel exportado e mensagens). */
function formatarDataHoraBrasilia(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/**
 * Lista de números de NF: aceita lista ou texto ("123/456", "123, 456", chave de 44 dígitos).
 * Devolve só os números, sem zeros à esquerda e sem repetir, na ordem em que vieram.
 */
function extrairNfs(entrada) {
  const partes = Array.isArray(entrada) ? entrada : String(entrada ?? '').split(/[\/,;\n]+/);
  const saida = [];
  for (const parte of partes) {
    for (const pedaco of String(parte ?? '').split(/\s+/)) {
      const digitos = pedaco.replace(/\D/g, '');
      if (!digitos) continue;
      const numero = digitos.length === 44 ? String(Number(digitos.slice(25, 34))) : String(Number(digitos));
      if (numero && numero !== '0' && !saida.includes(numero)) saida.push(numero);
    }
  }
  return saida;
}

/** Id numérico de rota (/:id); inválido vira 404 em vez de erro do banco. */
function idValido(valor, rotulo = 'Registro') {
  const n = Number(valor);
  if (!Number.isInteger(n) || n <= 0) throw erro(404, `${rotulo} não encontrado.`);
  return n;
}

/** Placa de terceiro/visitante: qualquer combinação de 5 a 8 letras e números (a planilha tem placas fora do padrão). */
function placaLivre(valor) {
  const limpa = String(valor || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!limpa) return '';
  if (limpa.length < 5 || limpa.length > 8) throw erro(400, `Placa "${valor}" inválida.`);
  return limpa;
}

/** Calcula atraso em minutos entre horário previsto ("HH:MM", hora de Brasília) e o instante real de entrada. */
function calcularAtrasoHorarioPrevisto(horarioPrevisto, entradaIso) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(textoLimpo(horarioPrevisto));
  if (!m) return 0;
  const d = new Date(entradaIso);
  const p = partesBrasilia(d);
  if (!p) return 0;
  const previsto = new Date(isoDeBrasilia(p.ano, p.mes, p.dia, Number(m[1]), Number(m[2])));
  const diffMin = Math.round((d.getTime() - previsto.getTime()) / 60000);
  // Se passou da meia-noite (ex.: previsto 23:50, chegou 00:10)
  if (diffMin < -720) return diffMin + 1440;
  return diffMin > 0 ? diffMin : 0;
}

module.exports = {
  textoLimpo,
  textoMultilinha,
  extrairNfs,
  idValido,
  placaLivre,
  partesBrasilia,
  mesBrasilia,
  isoDeBrasilia,
  intervaloDoMes,
  formatarDataHoraBrasilia,
  normalizarPlaca,
  lerDataHora,
  calcularMinutos,
  formatarDuracaoMinutos,
  interpretarDocumentoOuChaveNfe,
  calcularAtrasoHorarioPrevisto,
};
