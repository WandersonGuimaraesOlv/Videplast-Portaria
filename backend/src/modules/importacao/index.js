// Importação das planilhas antigas da guarita (CONTROLE VEÍCULOS.xlsx e CONTROLE DIÁRIO.xlsx).
// Cada aba é reconhecida pelo NOME e cada coluna pelo TEXTO do cabeçalho (docs/ESPECIFICACAO-V2.md).
// Toda linha gravada leva uma chave_importacao (hash da aba + conteúdo da linha): importar de novo não duplica.
// Sem `gravar`, só confere: conta novas/repetidas/ignoradas e não grava nada.
// As datas da planilha são hora de Brasília (-03:00) e viram ISO UTC com isoDeBrasilia.
const crypto = require('crypto');
const XLSX = require('xlsx');
const { exigirGestor } = require('../identidade');
const { erro, textoLimpo, textoMultilinha, isoDeBrasilia, calcularMinutos, interpretarDocumentoOuChaveNfe } = require('../shared');

const NAO_INFORMADO = 'NÃO INFORMADO';
const LIMITE_AVISOS = 30;
const REGEX_PLACA = /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/;

// ---------- Texto ----------

/** Sem acento, maiúsculo, só letras/números separados por um espaço (cabeçalhos, nomes de aba, comparações). */
function normalizar(valor) {
  return String(valor === null || valor === undefined ? '' : valor)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

/** Texto de uma célula (número inteiro sem ".0";   e espaços duplos limpos). */
function textoCelula(valor) {
  if (typeof valor === 'number') return String(valor);
  return textoLimpo(valor);
}

/** Valor de célula para a chave de importação: estável e sem diferença de acento/caixa/espaços. */
function valorParaChave(valor) {
  if (typeof valor === 'number') return String(valor);
  return normalizar(textoLimpo(valor));
}

function chaveImportacao(nomeAba, linha, maxColunas, foraDaChave = new Set()) {
  const celulas = (maxColunas ? linha.slice(0, maxColunas) : linha).map((v, i) => (foraDaChave.has(i) ? '' : valorParaChave(v)));
  while (celulas.length && !celulas[celulas.length - 1]) celulas.pop();
  return crypto.createHash('sha1').update(`${normalizar(nomeAba)}\u0001${celulas.join('\u0001')}`).digest('hex').slice(0, 24);
}

function placaDaAba(nome) {
  const limpa = String(nome || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return REGEX_PLACA.test(limpa) ? limpa : '';
}

/** 'entrada' / 'saida' quando o texto fala só de um dos sentidos. */
function extrairSentido(texto) {
  const n = normalizar(texto);
  const entrada = /\b(ENTRADA|ENTRANDO|ENTROU|ENTRAR)\b/.test(n);
  const saida = /\b(SAIDA|SAINDO|SAIU|SAIR)\b/.test(n);
  if (entrada && !saida) return 'entrada';
  if (saida && !entrada) return 'saida';
  return '';
}

/** Canal da autorização escrito na planilha. */
function canalDe(texto) {
  const n = normalizar(texto);
  if (!n) return '';
  if (/WHATS|ZAP|WPP/.test(n)) return 'whatsapp';
  if (/\bE ?MAIL\b|EMAIL/.test(n)) return 'email';
  if (/PESSOAL|PRESENCIAL|VERBAL/.test(n)) return 'pessoalmente';
  if (/TELEFON|LIGAC|LIGOU|CELULAR|RAMAL/.test(n)) return 'telefone';
  return '';
}

/** "SIM (WHATSAPP)", "SIM (E-MAIL)", "NÃO" -> { confirmada, canal }. */
function lerAutorizacao(texto) {
  const n = normalizar(texto);
  if (!n) return { confirmada: null, canal: '' };
  if (/^N(AO)?\b/.test(n)) return { confirmada: false, canal: '' };
  const canal = canalDe(n);
  if (/^S(IM)?\b/.test(n) || canal) return { confirmada: true, canal };
  return { confirmada: null, canal: '' };
}

function categoriaDoMotivo(texto) {
  const n = normalizar(texto);
  if (!n) return '';
  if (/BLOQUEI/.test(n)) return 'bloqueio_horario';
  if (/PAGANDO|PAGAR HORA|BANCO DE HORA|HORA EXTRA/.test(n)) return 'pagando_horas';
  if (/ESQUEC/.test(n)) return 'esqueceu_cracha';
  if (/CRACHA/.test(n) && /\b(SEM|NAO|PERDEU|PERDIDO)\b/.test(n)) return 'sem_cracha';
  if (/CURSO|TREINAMENTO|INTEGRACAO|PALESTRA/.test(n)) return 'curso_treinamento';
  return 'outro';
}

/** Números de NF de um texto "123 / 456" (ou chave NF-e de 44 dígitos). */
function extrairNfs(texto) {
  const lista = [];
  for (const parte of textoCelula(texto).split(/[\/;,|]+|\s+E\s+/i)) {
    const digitos = parte.replace(/\D/g, '');
    if (!digitos) continue;
    const nf = digitos.length === 44 ? interpretarDocumentoOuChaveNfe(digitos).documento : digitos.length <= 15 ? String(Number(digitos)) : digitos;
    if (nf && !lista.includes(nf)) lista.push(nf);
  }
  return lista;
}

const REGEX_MANUTENCAO =
  /OFICINA|LAVA ?JATO|LAVACAO|BORRACHARIA|POSTO|MECANIC|ELETRIC|AUTO ?CENTER|PNEU|FREIO|LUBRIFIC|RETIFICA|FUNILARIA|TACOGRAFO|REVISAO|MANUTENCAO|CONCESSIONARIA|GUINCHO|AUTO ?PECAS/;

// ---------- Números ----------

/** KM inteiro. "12.345" = 12345 (ponto de milhar). Decimal ou "12,345" = ambíguo. */
function lerKm(valor) {
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor)) return { erro: `"${valor}" não é um número` };
    if (Number.isInteger(valor)) return valor < 0 ? { erro: `"${valor}" é negativo` } : { valor };
    return { erro: `"${valor}" não é inteiro (ambíguo)` };
  }
  const original = textoLimpo(valor);
  const t = original.toUpperCase().replace(/\s*KM$/, '').replace(/\s+/g, '');
  if (!t) return { vazio: true };
  if (/^\d+$/.test(t)) return { valor: Number(t) };
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) return { valor: Number(t.replace(/\./g, '')) };
  return { erro: `"${original}" ambíguo` };
}

/** Inteiro simples (quantidade de canhotos, faltantes). */
function lerInteiro(valor) {
  if (typeof valor === 'number') return Number.isFinite(valor) ? Math.max(0, Math.round(valor)) : 0;
  const m = /\d+/.exec(textoLimpo(valor).replace(/\./g, ''));
  return m ? Number(m[0]) : 0;
}

/** Número pt-BR: "7.760" = 7760; "1.234,5" = 1234.5; "2,5" = 2.5; "1.5" = 1.5. */
function numeroPtBr(texto) {
  let n = String(texto).replace(/[.,]$/, '');
  if (n.includes(',')) n = n.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(n)) n = n.replace(/\./g, '');
  const v = Number(n);
  return Number.isFinite(v) ? v : 0;
}

const UNIDADES = [
  [/^(UN|UND|UNID|UNIDADE|UNIDADES|UNIDS|UNS|U)$/, 'UN'],
  [/^(KG|KGS|KILO|KILOS|QUILO|QUILOS)$/, 'KG'],
  [/^(G|GR|GRAMA|GRAMAS)$/, 'G'],
  [/^(M|MT|MTS|METRO|METROS)$/, 'M'],
  [/^(M2|METRO QUADRADO|METROS QUADRADOS)$/, 'M2'],
  [/^(L|LT|LTS|LITRO|LITROS)$/, 'L'],
  [/^(PC|PCS|PECA|PECAS)$/, 'PC'],
  [/^(CX|CXS|CAIXA|CAIXAS)$/, 'CX'],
  [/^(RL|ROLO|ROLOS)$/, 'RL'],
  [/^(PAR|PARES)$/, 'PAR'],
  [/^(PCT|PACOTE|PACOTES)$/, 'PCT'],
];

/** "2 UNID", "3 M", "7.760 Kg" -> { quantidade, unidade, texto }. */
function lerQuantidade(valor) {
  if (typeof valor === 'number') return { quantidade: Math.round(valor * 1000) / 1000, unidade: 'UN', texto: String(valor) };
  const texto = textoLimpo(valor);
  const m = /^(\d[\d.,]*)\s*(.*)$/.exec(texto);
  if (!m) return { quantidade: 0, unidade: 'UN', texto };
  const quantidade = Math.round(numeroPtBr(m[1]) * 1000) / 1000;
  const sufixo = normalizar(m[2]);
  let unidade = 'UN';
  if (sufixo) {
    const achada = UNIDADES.find(([re]) => re.test(sufixo));
    unidade = achada ? achada[1] : sufixo.slice(0, 10);
  }
  return { quantidade, unidade, texto };
}

// ---------- Datas (sempre hora de Brasília) ----------

function dataValida(ano, mes, dia) {
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return false;
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  return d.getUTCFullYear() === ano && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
}

/** Número de série do Excel -> partes (sem ambiguidade). */
function partesDeSerial(n) {
  let dias = Math.floor(n);
  let seg = Math.round((n - dias) * 86400);
  if (seg >= 86400) {
    dias += 1;
    seg -= 86400;
  }
  const base = dias > 0 ? XLSX.SSF.parse_date_code(dias) : null;
  return {
    ano: base ? base.y : 0,
    mes: base ? base.m : 0,
    dia: base ? base.d : 0,
    hora: Math.floor(seg / 3600),
    minuto: Math.floor((seg % 3600) / 60),
    segundo: seg % 60,
    temData: Boolean(base),
  };
}

/** Hora: fração do Excel ou texto "14:30", "14::30", "1430", "14h30", "2:30 PM". */
function lerHora(valor) {
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor)) return { erro: `hora "${valor}" inválida` };
    const p = partesDeSerial(valor - Math.floor(valor));
    return { hora: p.hora, minuto: p.minuto, segundo: p.segundo };
  }
  let t = textoLimpo(valor).toUpperCase().replace(/:{2,}/g, ':').replace(/\s*:\s*/g, ':');
  if (!t) return null;
  let ajuste = '';
  const ampm = /\s*\b(AM|PM|A M|P M)\.?$/.exec(t);
  if (ampm) {
    ajuste = ampm[1].replace(/\s/g, '');
    t = t.slice(0, ampm.index).trim();
  }
  const m = /^(\d{1,2})(?:[:H.]?(\d{2}))?(?::(\d{2}))?\s*(?:H|HS|HRS|MIN)?$/.exec(t);
  if (!m) return { erro: `hora "${textoLimpo(valor)}" não reconhecida` };
  let hora = Number(m[1]);
  const minuto = Number(m[2] || 0);
  const segundo = Number(m[3] || 0);
  if (ajuste === 'PM' && hora < 12) hora += 12;
  if (ajuste === 'AM' && hora === 12) hora = 0;
  if (hora > 23 || minuto > 59 || segundo > 59) return { erro: `hora "${textoLimpo(valor)}" inválida` };
  return { hora, minuto, segundo };
}

const msDe = (p) => Date.parse(isoDeBrasilia(p.ano, p.mes, p.dia, p.hora || 0, p.minuto || 0, p.segundo || 0));

/**
 * Texto "dd/mm/aaaa hh:mm" (tolerando "dd//mm/aaaa", "dd/mm/aaaahh:mm", "hh::mm", "1430").
 * ordem 'auto' (planilha de veículos): d/m ou m/d; na dúvida, a mais perto da referência (ou d/m, avisando).
 */
function partesDeTexto(texto, ordem, referencia) {
  const t = texto.replace(/\/{2,}/g, '/').replace(/:{2,}/g, ':');
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(.*))?$/.exec(t);
  let ano;
  let candidatos;
  let resto;
  if (m) {
    ano = Number(m[1]);
    candidatos = [{ dia: Number(m[3]), mes: Number(m[2]) }];
    resto = m[4] || '';
  } else {
    m = /^(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d+)(.*)$/.exec(t);
    if (!m) return { erro: `data "${texto}" não reconhecida` };
    let anoTexto = m[3];
    resto = m[4] || '';
    if (/^[:hH]/.test(resto) && anoTexto.length >= 3) {
      // "dd/mm/aaaahh:mm": a hora veio grudada no ano
      const tamAno = anoTexto.length >= 5 ? 4 : 2;
      resto = anoTexto.slice(tamAno) + resto;
      anoTexto = anoTexto.slice(0, tamAno);
    }
    if (anoTexto.length !== 2 && anoTexto.length !== 4) return { erro: `data "${texto}" com ano de ${anoTexto.length} dígitos` };
    ano = anoTexto.length === 2 ? 2000 + Number(anoTexto) : Number(anoTexto);
    const a = Number(m[1]);
    const b = Number(m[2]);
    candidatos = [{ dia: a, mes: b }];
    if (ordem === 'auto' && a !== b) candidatos.push({ dia: b, mes: a });
  }
  candidatos = candidatos.filter((c) => dataValida(ano, c.mes, c.dia));
  if (!candidatos.length) return { erro: `data "${texto}" inválida` };

  let hora = { hora: 0, minuto: 0, segundo: 0 };
  const textoHora = resto.replace(/^[^\d]+/, '').trim();
  if (textoHora) {
    const h = lerHora(textoHora);
    if (h && h.erro) return { erro: `${h.erro} em "${texto}"` };
    if (h) hora = h;
  }
  let escolhido = candidatos[0];
  let ambigua = false;
  if (candidatos.length > 1) {
    if (Number.isFinite(referencia)) {
      const dist = (c) => Math.abs(msDe({ ano, ...c, ...hora }) - referencia);
      escolhido = dist(candidatos[1]) < dist(candidatos[0]) ? candidatos[1] : candidatos[0];
    } else {
      ambigua = true;
    }
  }
  return { ano, mes: escolhido.mes, dia: escolhido.dia, ...hora, ambigua };
}

/**
 * Data/hora de uma célula (número do Excel ou texto), com a hora opcional em outra célula.
 * Devolve null (vazia), { erro } ou { iso, ms, ambigua }.
 */
function lerDataHora(valor, { hora, ordem = 'dm', referencia = null } = {}) {
  let partes;
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor) || valor <= 0) return null;
    partes = partesDeSerial(valor);
    if (!partes.temData) return { erro: `data "${textoCelula(valor)}" sem dia/mês/ano` };
  } else {
    const t = textoLimpo(valor);
    if (!t || /^0+([:.]0+)*$/.test(t)) return null;
    partes = partesDeTexto(t, ordem, referencia);
    if (partes.erro) return partes;
  }
  if (hora !== undefined && hora !== null && textoCelula(hora) !== '') {
    const h = lerHora(hora);
    if (h && h.erro) return h;
    if (h) Object.assign(partes, h);
  }
  if (partes.ano < 2000 || partes.ano > 2100) return { erro: `ano ${partes.ano} fora do esperado` };
  const iso = isoDeBrasilia(partes.ano, partes.mes, partes.dia, partes.hora, partes.minuto, partes.segundo);
  if (!iso) return { erro: 'data inválida' };
  return { iso, ms: Date.parse(iso), ambigua: Boolean(partes.ambigua) };
}

// ---------- Abas e cabeçalhos ----------

const testeDe = (t) => (typeof t === 'function' ? t : (h) => t.test(h));
const CRACHA = /CRACHA|MATRICULA/;
const NOME = /^NOME|FUNCIONARIO|COLABORADOR/;
const PORTARIA = /PORTARIA|VIGILANTE/;

const TIPOS = {
  veiculo: {
    destino: 'por_frota_viagens',
    foraDaChave: ['tempo', 'km_rodados'],
    specs: [
      ['km_saida', (h) => /\bKM\b/.test(h) && /SAIDA/.test(h)],
      ['km_chegada', (h) => /\bKM\b/.test(h) && /CHEGADA/.test(h)],
      ['km_rodados', (h) => /\bKM\b/.test(h) && /RODAD/.test(h)],
      ['saida', (h) => /SAIDA/.test(h) && /DATA|HORA/.test(h)],
      ['chegada', (h) => /CHEGADA/.test(h) && /DATA|HORA/.test(h)],
      ['doc', /^(DOC|N DOC|NUMERO DOC|NF\b)/],
      ['motorista', /MOTORISTA/],
      ['cliente', /CLIENTE/],
      ['destino', /DESTINO/],
      ['tempo', /TEMPO/],
      ['portaria', PORTARIA],
    ],
  },
  fora_horario: {
    destino: 'por_registros_pessoas',
    specs: [
      ['autorizacao', /^AUTORIZACAO/],
      ['autorizado', /AUTORIZADO/],
      ['data', /^DATA/],
      ['cracha', CRACHA],
      ['nome', NOME],
      ['setor', /^SETOR/],
      ['observacao', /OBSERVA/],
      ['portaria', PORTARIA],
      ['motivo', /^MOTIVO/],
    ],
  },
  vestiario: {
    destino: 'por_registros_pessoas',
    specs: [
      ['data', /^DATA/],
      ['hora', /^HORA/],
      ['cracha', CRACHA],
      ['nome', NOME],
      ['setor', /^SETOR/],
      ['portaria', PORTARIA],
      ['motivo', /^MOTI/],
      ['canal', /AUTORIZ/],
      ['observacao', /OBSERVA/],
    ],
  },
  uniforme: {
    destino: 'por_registros_pessoas',
    specs: [
      ['data', /^DATA/],
      ['observacao', /OBSERVA/],
      ['cracha', CRACHA],
      ['nome', NOME],
      ['setor', /^SETOR/],
      ['vestimenta', /VESTIMENTA|ROUPA|UNIFORME/],
      ['portaria', PORTARIA],
      ['autorizado', /AUTORIZ/],
    ],
  },
  taxi: {
    destino: 'por_registros_pessoas',
    specs: [
      ['data', /^DATA/],
      ['cracha', CRACHA],
      ['nome', NOME],
      ['setor', /^SETOR/],
      ['autorizado', /AUTORIZ/],
      ['origem', /ORIGEM/],
      ['destino', /DESTINO/],
      ['placa', /PLACA/],
      ['valor', /VALOR/],
      ['portaria', PORTARIA],
      ['observacao', /OBSERVA/],
    ],
  },
  visitante: {
    destino: 'por_patio_acessos',
    specs: [
      ['saida', /SAIDA/],
      ['entrada', /ENTRADA|CHEGADA/],
      ['nome', /^NOME|VISITANTE/],
      ['empresa', /EMPRESA/],
      ['autorizado', /AUTORIZ/],
      ['observacao', /OBSERVA/],
      ['portaria', PORTARIA],
      ['documento', /^(RG|CPF|DOCUMENTO)/],
      ['placa', /PLACA/],
      ['setor', /SETOR|DESTINO/],
    ],
  },
  videira: {
    destino: 'por_patio_acessos',
    maxColunas: 8, // só A–H têm dado
    specs: [
      ['entrada', /CHEGADA|ENTRADA/],
      ['saida', /SAIDA/],
      ['motorista', /MOTORISTA|^NOME/],
      ['cliente', /CLIENTE|EMPRESA/],
      ['placa', /PLACA/],
      ['destino', /DESTINO/],
      ['sap', /SAP|SIGE/],
      ['portaria', PORTARIA],
    ],
  },
  canhotos: {
    destino: 'por_canhotos',
    specs: [
      ['quantidade', /QUANTIDADE|^QTD/],
      ['faltantes', /FALTANTE/],
      ['nfs', /CANHOTO|^N F\b|^NF\b|NOTA/],
      ['documento', /DOC/],
      ['data', /^DATA/],
      ['hora', /^HORA/],
      ['motorista', /MOTORISTA/],
      ['recebido_por', PORTARIA],
      ['observacao', /OBSERVA/],
    ],
  },
  ocorrencias: {
    destino: 'por_ocorrencias',
    minimo: 2,
    specs: [
      ['data', /^DATA/],
      ['situacao', /SITUA|RELATO|OCORRENCIA|DESCRI/],
      ['portaria', PORTARIA],
    ],
  },
  almoxarifado: {
    destino: 'por_almoxarifado_retiradas',
    specs: [
      ['setor_uso', (h) => /SETOR/.test(h) && /USAD|UTILIZ|\bUSO\b/.test(h)],
      ['maquina', /MAQUINA|EQUIPAMENTO/],
      ['setor', /^SETOR/],
      ['data', /^DATA/],
      ['nome', /^NOME|SOLICITANTE|FUNCIONARIO/],
      ['cracha', CRACHA],
      ['codigo', /CODIGO|^COD\b/],
      ['descricao', /DESCRI|MATERIAL/],
      ['quantidade', /QUANTIDADE|^QTD/],
      ['autorizado', /AUTORIZ/],
      ['nota', /NOTA|\bSAP\b|REQUISI/],
      ['portaria', PORTARIA],
      ['observacao', /OBSERVA/],
    ],
  },
  ramal: {
    destino: 'por_ramais',
    minimo: 2,
    specs: [
      ['ramal', /^RAMA/],
      ['nome', /^NOME/],
      ['setor', /SETOR|DEPARTAMENTO/],
    ],
  },
};

function tipoDaAba(nome) {
  if (placaDaAba(nome)) return 'veiculo';
  const n = normalizar(nome);
  if (/FORA (DE )?HORARIO/.test(n)) return 'fora_horario';
  if (/VESTIARIO/.test(n)) return 'vestiario';
  if (/UNIFORME/.test(n)) return 'uniforme';
  if (/\bTAXI\b/.test(n)) return 'taxi';
  if (/VISITANTE/.test(n)) return 'visitante';
  if (/VIDEIRA|TERCEIRO/.test(n)) return 'videira';
  if (/CANHOTO/.test(n)) return 'canhotos';
  if (/OCORRENCIA/.test(n)) return 'ocorrencias';
  if (/ALMOXARIFADO|RETIRADA/.test(n)) return 'almoxarifado';
  if (/^RAMA/.test(n)) return 'ramal';
  return null;
}

/** Matriz da aba (linhas ocultas incluídas) e o número da primeira linha. */
function lerMatriz(ws) {
  if (!ws || !ws['!ref']) return { matriz: [], inicio: 1 };
  const inicio = XLSX.utils.decode_range(ws['!ref']).s.r + 1;
  const matriz = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true, blankrows: true });
  return { matriz, inicio };
}

function mapearColunas(linha, { specs, maxColunas }) {
  const cab = (linha || []).slice(0, maxColunas || undefined).map(normalizar);
  const usadas = new Set();
  const mapa = {};
  for (const [campo, teste] of specs) {
    const t = testeDe(teste);
    const idx = cab.findIndex((h, i) => h && !usadas.has(i) && t(h));
    if (idx >= 0) {
      mapa[campo] = idx;
      usadas.add(idx);
    }
  }
  return { mapa, cab, usadas };
}

/** Linha do cabeçalho: a primeira das 10 primeiras com pelo menos 3 cabeçalhos conhecidos. */
function acharCabecalho(matriz, tipo) {
  const minimo = tipo.minimo || 3;
  for (let i = 0; i < Math.min(10, matriz.length); i++) {
    const r = mapearColunas(matriz[i], tipo);
    if (Object.keys(r.mapa).length >= minimo) return { linha: i, ...r };
  }
  return null;
}

// ---------- Módulo ----------

function criarImportacao({ repo, obterCadastro, filial = 1005, agora = () => new Date().toISOString() }) {
  async function importar(usuario, arquivo, { gravar = false } = {}) {
    exigirGestor(usuario);
    if (!arquivo || !arquivo.buffer || !arquivo.buffer.length) throw erro(400, 'Envie a planilha (.xlsx) no campo "planilha".');
    let wb;
    try {
      wb = XLSX.read(arquivo.buffer, { type: 'buffer', cellDates: false });
    } catch (e) {
      throw erro(400, 'Não consegui ler o arquivo. Envie a planilha .xlsx original.');
    }
    if (!wb.SheetNames || !wb.SheetNames.length) throw erro(400, 'A planilha não tem abas.');

    gravar = Boolean(gravar);
    const momento = agora();
    const cadastro = obterCadastro ? await obterCadastro() : null;
    const quem = { cracha: usuario.cracha, nome: usuario.nome || usuario.cracha };

    // Campos que toda linha de movimento gravada leva (ramais não têm essas colunas)
    const carimbo = (chave) => ({
      chave_importacao: chave,
      turno_id: null,
      registrado_por_cracha: quem.cracha,
      registrado_por_nome: quem.nome,
      registrado_por_funcao: 'importacao',
      criado_por: quem.cracha,
    });

    const ccs = new Map();
    function ccDoSetor(setor) {
      const s = textoLimpo(setor);
      if (!cadastro || !s) return '';
      if (ccs.has(s)) return ccs.get(s);
      let lista = (cadastro.buscarPorNome && cadastro.buscarPorNome(s)) || [];
      if (lista.length > 1) {
        const daFilial = lista.filter((i) => String(i.unidade) === String(filial));
        if (daFilial.length === 1) lista = daFilial;
      }
      let cc = '';
      if (lista.length === 1) cc = cadastro.ajustarUnidade ? cadastro.ajustarUnidade(lista[0].codigo) : lista[0].codigo;
      ccs.set(s, cc);
      return cc;
    }

    const novoResultado = (aba, destino) => ({ aba, destino, lidas: 0, novas: 0, repetidas: 0, ignoradas: 0, avisos: [] });
    const avisar = (res, texto) => res.avisos.push(texto);
    const ignorar = (res, linha, motivo) => {
      res.ignoradas++;
      avisar(res, `Linha ${linha}: ${motivo} — linha ignorada.`);
    };

    /** Tira as repetidas (na própria aba e já gravadas antes). Devolve só as novas. */
    async function separarNovas(tabela, res, itens) {
      const vistos = new Set();
      const unicos = [];
      for (const it of itens) {
        if (vistos.has(it.chave)) {
          res.repetidas++;
          avisar(res, `Linha ${it.linha}: igual a outra linha desta aba; contada uma vez só.`);
          continue;
        }
        vistos.add(it.chave);
        unicos.push(it);
      }
      const existentes = unicos.length ? await repo.chavesImportadas(tabela, unicos.map((i) => i.chave)) : new Set();
      const novos = unicos.filter((i) => !existentes.has(i.chave));
      res.repetidas += unicos.length - novos.length;
      res.novas = novos.length;
      return novos;
    }

    async function gravarNovas(tabela, res, novos) {
      if (!gravar || !novos.length) return [];
      const gravadas = await repo.inserirImportacao(tabela, novos.map((i) => i.dados));
      res.repetidas += novos.length - gravadas.length;
      res.novas = gravadas.length;
      return gravadas;
    }

    /** Percorre as linhas de dados de uma aba já com o cabeçalho achado. */
    function linhasDe(aba, tipo, res) {
      const { matriz, inicio } = lerMatriz(wb.Sheets[aba]);
      const cab = acharCabecalho(matriz, tipo);
      if (!cab) {
        avisar(res, 'Não achei a linha de cabeçalho nas 10 primeiras linhas; nada importado desta aba.');
        return null;
      }
      // Colunas de fórmula (TEMPO GASTO, KM RODADOS) ficam fora da chave: o Excel pode recalcular (ex.: AGORA()) e duplicar
      const foraDaChave = new Set((tipo.foraDaChave || []).map((c) => cab.mapa[c]).filter((i) => i !== undefined));
      const linhas = [];
      for (let r = cab.linha + 1; r < matriz.length; r++) {
        const bruta = matriz[r] || [];
        const cel = (campo) => (cab.mapa[campo] === undefined ? '' : bruta[cab.mapa[campo]]);
        const txt = (campo) => textoCelula(cel(campo));
        linhas.push({ numero: r + inicio, bruta, cel, txt, chave: chaveImportacao(aba, bruta, tipo.maxColunas, foraDaChave) });
      }
      return { cab, linhas };
    }

    // ---------- 1. Veículos (uma aba por placa) ----------
    async function importarVeiculos(abas) {
      const tipo = TIPOS.veiculo;
      const porAba = [];
      for (const aba of abas) {
        const res = novoResultado(aba, tipo.destino);
        const placa = placaDaAba(aba);
        const lido = linhasDe(aba, tipo, res);
        const itens = [];
        porAba.push({ res, placa, itens, novos: [] });
        if (!lido) continue;
        const { mapa } = lido.cab;
        if (mapa.km_chegada === undefined && mapa.km_saida !== undefined && mapa.km_rodados === mapa.km_saida + 2) {
          mapa.km_chegada = mapa.km_saida + 1;
          avisar(res, 'Cabeçalho "KM CHEGADA" faltando: usei a coluna entre KM SAÍDA e KM RODADOS.');
        }

        let referencia = null;
        for (const l of lido.linhas) {
          const motorista = l.txt('motorista').toUpperCase();
          const kmS = lerKm(l.cel('km_saida'));
          if (!motorista && (kmS.vazio || kmS.valor === 0)) continue; // resto de fórmula (00:00:00 e 0) ou linha vazia
          res.lidas++;
          if (kmS.erro) {
            ignorar(res, l.numero, `KM de saída ${kmS.erro}`);
            continue;
          }
          if (kmS.vazio) {
            ignorar(res, l.numero, 'sem KM de saída');
            continue;
          }
          let kmC = lerKm(l.cel('km_chegada'));
          if (kmC.erro) {
            ignorar(res, l.numero, `KM de chegada ${kmC.erro}`);
            continue;
          }
          if (kmC.valor === 0) kmC = { vazio: true };
          const saida = lerDataHora(l.cel('saida'), { ordem: 'auto', referencia });
          if (!saida) {
            ignorar(res, l.numero, 'sem data/hora de saída');
            continue;
          }
          if (saida.erro) {
            ignorar(res, l.numero, `saída com ${saida.erro}`);
            continue;
          }
          const chegada = lerDataHora(l.cel('chegada'), { ordem: 'auto', referencia: saida.ms });
          if (chegada && chegada.erro) {
            ignorar(res, l.numero, `chegada com ${chegada.erro}`);
            continue;
          }
          if (saida.ambigua) avisar(res, `Linha ${l.numero}: data de saída "${l.txt('saida')}" serve como dia/mês e mês/dia; usei dia/mês.`);
          referencia = saida.ms;

          const observacoes = [];
          const kmSaida = kmS.valor;
          let kmChegada = kmC.vazio ? null : kmC.valor;
          let kmChegadaInformado = null;
          if (kmChegada !== null && kmChegada < kmSaida) {
            kmChegadaInformado = kmChegada;
            kmChegada = kmSaida;
            avisar(res, `Linha ${l.numero}: KM de chegada (${kmChegadaInformado}) menor que o de saída (${kmSaida}); guardei o valor informado e usei KM chegada = saída.`);
            observacoes.push(`Importação: KM de chegada da planilha (${kmChegadaInformado}) era menor que o de saída.`);
          }
          let chegadaEm = chegada ? chegada.iso : null;
          let chegadaInformada = null;
          if (chegadaEm && chegada.ms < saida.ms) {
            chegadaInformada = chegadaEm;
            chegadaEm = saida.iso;
            avisar(res, `Linha ${l.numero}: chegada anterior à saída; guardei a data informada e usei chegada = saída.`);
            observacoes.push('Importação: a chegada da planilha era anterior à saída.');
          }
          if (!motorista) avisar(res, `Linha ${l.numero}: sem motorista; gravado como "${NAO_INFORMADO}".`);

          const doc = l.txt('doc');
          const cliente = l.txt('cliente').toUpperCase();
          const sige = /^SIGE/.test(normalizar(doc));
          const tipoViagem = sige ? 'manutencao' : doc ? 'entrega' : REGEX_MANUTENCAO.test(normalizar(cliente)) ? 'manutencao' : 'administrativo';
          const nfs = doc && !sige ? extrairNfs(doc) : [];
          const portaria = l.txt('portaria').toUpperCase();

          itens.push({
            chave: l.chave,
            linha: l.numero,
            saidaMs: saida.ms,
            semChegada: !chegadaEm && kmChegada === null,
            dados: {
              placa,
              tipo_viagem: tipoViagem,
              documento: doc,
              numeros_nf: nfs.length > 1 ? nfs : [],
              motorista_nome: motorista || NAO_INFORMADO,
              motorista_cracha: '',
              cliente: cliente || NAO_INFORMADO,
              destino: l.txt('destino').toUpperCase() || NAO_INFORMADO,
              saida_em: saida.iso,
              chegada_em: chegadaEm,
              chegada_informada_em: chegadaInformada,
              km_saida: kmSaida,
              km_chegada: kmChegada,
              km_chegada_informado: kmChegadaInformado,
              km_rodados: kmChegada === null ? null : kmChegada - kmSaida,
              minutos_gastos: chegadaEm ? calcularMinutos(saida.iso, chegadaEm) : null,
              status: 'concluida',
              portaria_saida: portaria,
              portaria_chegada: chegadaEm || kmChegada !== null ? portaria : '',
              divergencia_km_motivo: '',
              observacao: observacoes.join(' '),
              criado_em: momento,
              atualizado_por: quem.cracha,
              atualizado_em: momento,
              ...carimbo(l.chave),
            },
          });
        }

        // Só a última viagem da placa (por saída) pode ficar aberta, e só se o banco não tiver outra aberta
        const ordenadas = [...itens].sort((a, b) => a.saidaMs - b.saidaMs || a.linha - b.linha);
        const ultima = ordenadas[ordenadas.length - 1];
        const abertaNoBanco = itens.some((i) => i.semChegada) ? await repo.buscarViagemAbertaPorPlaca(placa) : null;
        for (const it of ordenadas) {
          if (!it.semChegada) continue;
          if (it === ultima && (!abertaNoBanco || abertaNoBanco.chave_importacao === it.chave)) {
            it.dados.status = 'aberta';
          } else if (it === ultima) {
            avisar(res, `Linha ${it.linha}: viagem sem chegada, mas o sistema já tem outra viagem aberta da placa ${placa}; marcada como concluída.`);
          } else {
            avisar(res, `Linha ${it.linha}: viagem sem chegada e não é a última da placa; marcada como concluída sem KM final.`);
          }
        }
      }

      // Conta novas/repetidas de todas as abas antes de gravar qualquer coisa
      for (const a of porAba) a.novos = await separarNovas(tipo.destino, a.res, a.itens);
      const resultadosVeiculos = porAba.map((a) => a.res);
      if (!gravar) return resultadosVeiculos;

      // Veículos e motoristas só depois de montar e validar todas as viagens
      for (const a of porAba) {
        if (!a.itens.length) continue;
        const maxKm = a.itens.reduce((m, i) => Math.max(m, i.dados.km_saida, i.dados.km_chegada || 0), 0);
        const ficouAberta = a.novos.some((i) => i.dados.status === 'aberta');
        const atual = await repo.buscarVeiculo(a.placa);
        if (!atual) {
          await repo.salvarVeiculo(
            {
              placa: a.placa,
              descricao: 'Frota Videplast',
              tipo: 'caminhao',
              ultimo_km: maxKm,
              situacao: ficouAberta ? 'em_viagem' : 'no_patio',
              motorista_padrao: '',
              filial,
              observacao: '',
              atualizado_por: quem.cracha,
              atualizado_em: momento,
            },
            false
          );
        } else {
          const campos = {};
          if (maxKm > (Number(atual.ultimo_km) || 0)) campos.ultimo_km = maxKm;
          if (ficouAberta && atual.situacao === 'no_patio') campos.situacao = 'em_viagem';
          if (Object.keys(campos).length) {
            await repo.salvarVeiculo({ placa: a.placa, ...campos, atualizado_por: quem.cracha, atualizado_em: momento }, true);
          }
        }
      }

      const existentes = new Set((await repo.listarMotoristas()).map((m) => normalizar(m.nome)));
      for (const a of porAba) {
        for (const it of a.itens) {
          const nome = it.dados.motorista_nome;
          const n = normalizar(nome);
          if (!n || nome === NAO_INFORMADO || existentes.has(n)) continue;
          existentes.add(n);
          await repo.inserirMotorista({ nome, ativo: true });
        }
      }

      for (const a of porAba) await gravarNovas(tipo.destino, a.res, a.novos);
      return resultadosVeiculos;
    }

    // ---------- 2 a 5. Colaboradores (fora de horário, vestiário, uniforme, táxi) ----------
    function registroPessoa(chave, campos) {
      return {
        tipo: campos.tipo,
        cracha: campos.cracha || '',
        nome_colaborador: campos.nome_colaborador || NAO_INFORMADO,
        setor: campos.setor || '',
        centro_custo: campos.centro_custo || '',
        autorizador: campos.autorizador || '',
        cracha_provisorio: '',
        dupla_batida_confirmada: false,
        motivo: campos.motivo || '',
        motivo_categoria: campos.motivo_categoria || '',
        tipo_vestimenta: campos.tipo_vestimenta || '',
        taxi_empresa_placa: campos.taxi_empresa_placa || '',
        taxi_origem: campos.taxi_origem || '',
        taxi_destino: campos.taxi_destino || '',
        taxi_valor: campos.taxi_valor === undefined ? null : campos.taxi_valor,
        entrada_em: campos.entrada_em,
        saida_baixa_em: campos.entrada_em,
        status: 'concluido',
        portaria: campos.portaria || '',
        observacao: campos.observacao || '',
        sentido: campos.sentido || '',
        autorizacao_canal: campos.autorizacao_canal || '',
        autorizacao_confirmada: campos.autorizacao_confirmada === undefined ? null : campos.autorizacao_confirmada,
        passageiros: campos.passageiros || [],
        criado_em: momento,
        atualizado_em: momento,
        ...carimbo(chave),
      };
    }

    const juntar = (...partes) => partes.map((p) => textoLimpo(p)).filter(Boolean).join(' | ');

    /** Lê data (e hora separada, se houver); avisa e devolve null quando a linha deve ser ignorada. */
    function dataDaLinha(res, l, campo = 'data', campoHora = null) {
      const d = lerDataHora(l.cel(campo), campoHora ? { hora: l.cel(campoHora) } : {});
      if (!d) {
        ignorar(res, l.numero, 'sem data/hora');
        return null;
      }
      if (d.erro) {
        ignorar(res, l.numero, `${d.erro}`);
        return null;
      }
      return d;
    }

    async function importarPessoas(aba, tipoAba) {
      const tipo = TIPOS[tipoAba];
      const res = novoResultado(aba, tipo.destino);
      const lido = linhasDe(aba, tipo, res);
      if (!lido) return res;
      const { mapa, cab, usadas } = lido.cab;

      // Fora de horário: coluna I (cabeçalho é uma instrução) = motivo; coluna J (sem cabeçalho) = observação
      let colMotivo = mapa.motivo;
      let colObsExtra;
      if (tipoAba === 'fora_horario') {
        if (colMotivo === undefined) colMotivo = cab.findIndex((h, i) => h && !usadas.has(i) && /MOTIVO|BLOQUEI|PAGANDO|PREENCH|SELECION|INFORM|ESCOLH/.test(h));
        if (colMotivo === undefined || colMotivo < 0) colMotivo = cab.findIndex((h, i) => h && !usadas.has(i));
        if (colMotivo < 0 && !usadas.has(8)) colMotivo = 8;
        if (colMotivo >= 0 && !cab[colMotivo + 1]) colObsExtra = colMotivo + 1;
        else if (!usadas.has(9) && !cab[9]) colObsExtra = 9;
      }

      const itens = [];
      for (const l of lido.linhas) {
        const motivoBruto = colMotivo >= 0 ? textoCelula(l.bruta[colMotivo]) : '';
        const obsExtra = colObsExtra !== undefined ? textoCelula(l.bruta[colObsExtra]) : '';
        const cracha = l.txt('cracha');
        const nome = l.txt('nome');
        if (!cracha && !nome) continue; // linha vazia
        res.lidas++;
        const data = dataDaLinha(res, l, 'data', tipoAba === 'vestiario' && mapa.hora !== undefined ? 'hora' : null);
        if (!data) continue;
        const setor = l.txt('setor');
        const portaria = l.txt('portaria').toUpperCase();
        let campos;

        if (tipoAba === 'fora_horario') {
          const obs = l.txt('observacao');
          const sentidoPuro = /^(ENTRADA|ENTRANDO|SAIDA|SAINDO)$/.test(normalizar(obs));
          const aut = lerAutorizacao(l.txt('autorizacao'));
          campos = {
            cracha,
            nome_colaborador: nome,
            setor,
            centro_custo: ccDoSetor(setor),
            autorizador: l.txt('autorizado'),
            sentido: extrairSentido(obs),
            observacao: juntar(sentidoPuro ? '' : obs, obsExtra),
            autorizacao_confirmada: aut.confirmada,
            autorizacao_canal: aut.canal,
            motivo: motivoBruto,
            motivo_categoria: categoriaDoMotivo(motivoBruto),
          };
        } else if (tipoAba === 'vestiario') {
          const motivo = l.txt('motivo');
          const aut = /\(\s*AUT[^:)]*:\s*([^)]*)\)/i.exec(motivo);
          const canalTexto = l.txt('canal');
          const canal = canalDe(canalTexto);
          let autorizador = aut ? textoLimpo(aut[1]) : '';
          let obs = l.txt('observacao');
          if (canalTexto && !canal) {
            // A coluna "AUTORIZADO POR" é, na prática, o canal; se vier um nome, vira o autorizador
            if (!autorizador) autorizador = canalTexto;
            else obs = juntar(obs, `Autorizado por: ${canalTexto}`);
          }
          campos = {
            cracha,
            nome_colaborador: nome,
            setor,
            centro_custo: ccDoSetor(setor),
            autorizador,
            motivo,
            sentido: extrairSentido(motivo),
            autorizacao_canal: canal,
            observacao: obs,
          };
        } else if (tipoAba === 'uniforme') {
          const obs = l.txt('observacao');
          campos = {
            cracha,
            nome_colaborador: nome,
            setor,
            centro_custo: ccDoSetor(setor),
            autorizador: l.txt('autorizado'),
            tipo_vestimenta: l.txt('vestimenta'),
            sentido: extrairSentido(obs),
            observacao: obs,
          };
        } else {
          // Táxi: CRACHÁ e NOME podem ter 2 a 4 pessoas separadas por "/"
          const crachas = cracha.split('/').map((x) => textoLimpo(x));
          const nomes = nome.split('/').map((x) => textoLimpo(x));
          const setores = setor.split('/').map((x) => textoLimpo(x));
          const n = Math.max(crachas.length, nomes.length);
          const passageiros = [];
          for (let i = 0; i < n; i++) {
            const s = setores.length === n ? setores[i] : setor;
            const p = { cracha: crachas[i] || '', nome: nomes[i] || '', setor: s, centro_custo: ccDoSetor(s) };
            if (p.cracha || p.nome) passageiros.push(p);
          }
          if (crachas.length > 1 && nomes.length > 1 && crachas.length !== nomes.length) {
            avisar(res, `Linha ${l.numero}: ${crachas.length} crachás e ${nomes.length} nomes; confira os passageiros.`);
          }
          const valorBruto = l.cel('valor');
          const valor = typeof valorBruto === 'number' ? valorBruto : textoCelula(valorBruto) ? numeroPtBr(textoCelula(valorBruto).replace(/[^\d.,]/g, '')) : null;
          const primeiro = passageiros[0] || { cracha: '', nome: '', centro_custo: '' };
          campos = {
            cracha: primeiro.cracha,
            nome_colaborador: primeiro.nome,
            setor,
            centro_custo: primeiro.centro_custo,
            autorizador: l.txt('autorizado'),
            taxi_origem: l.txt('origem'),
            taxi_destino: l.txt('destino'),
            taxi_empresa_placa: l.txt('placa').toUpperCase(),
            taxi_valor: valor && valor > 0 ? Math.round(valor * 100) / 100 : null,
            passageiros,
            observacao: l.txt('observacao'),
          };
        }
        if (!campos.nome_colaborador) avisar(res, `Linha ${l.numero}: sem nome; gravado como "${NAO_INFORMADO}".`);
        itens.push({ chave: l.chave, linha: l.numero, dados: registroPessoa(l.chave, { tipo: tipoAba, entrada_em: data.iso, portaria, ...campos }) });
      }
      await gravarNovas(tipo.destino, res, await separarNovas(tipo.destino, res, itens));
      return res;
    }

    // ---------- 6 e 7. Pátio (visitantes, Videira e terceiros) ----------
    function acessoPatio(chave, c) {
      return {
        categoria: c.categoria,
        nome_pessoa: c.nome_pessoa || NAO_INFORMADO,
        documento_pessoa: c.documento_pessoa || '',
        empresa: c.empresa || '',
        placa: c.placa || '',
        tipo_veiculo: '',
        destino_setor: c.destino_setor || '',
        centro_custo: '',
        numero_sap_sige: c.numero_sap_sige || '',
        autorizador: c.autorizador || '',
        cracha_provisorio: '',
        aso_integracao_valida: true,
        lgpd_aceito: true,
        turno_onibus: '',
        horario_previsto: '',
        atraso_minutos: 0,
        entrada_em: c.entrada_em,
        saida_em: c.saida_em || null,
        status: 'finalizado',
        portaria_entrada: c.portaria || '',
        portaria_saida: c.saida_em ? c.portaria || '' : '',
        observacao: c.observacao || '',
        tipo_operacao: c.tipo_operacao || '',
        autorizacao_canal: c.autorizacao_canal || '',
        criado_em: momento,
        atualizado_em: momento,
        ...carimbo(chave),
      };
    }

    async function importarPatio(aba, tipoAba) {
      const tipo = TIPOS[tipoAba];
      const res = novoResultado(aba, tipo.destino);
      const lido = linhasDe(aba, tipo, res);
      if (!lido) return res;
      const itens = [];
      for (const l of lido.linhas) {
        const nome = l.txt(tipoAba === 'videira' ? 'motorista' : 'nome');
        const empresa = l.txt(tipoAba === 'videira' ? 'cliente' : 'empresa');
        const placaTexto = l.txt('placa');
        if (!nome && !empresa && !placaTexto) continue;
        res.lidas++;
        const entrada = dataDaLinha(res, l, 'entrada');
        if (!entrada) continue;
        let saida = lerDataHora(l.cel('saida'), { referencia: entrada.ms });
        if (saida && saida.erro) {
          avisar(res, `Linha ${l.numero}: saída com ${saida.erro}; gravada sem saída.`);
          saida = null;
        }
        if (saida && saida.ms < entrada.ms) {
          avisar(res, `Linha ${l.numero}: saída anterior à entrada; gravada sem saída.`);
          saida = null;
        }
        const portaria = l.txt('portaria').toUpperCase();
        let campos;
        if (tipoAba === 'visitante') {
          const autorizado = l.txt('autorizado');
          campos = {
            categoria: 'visitante',
            nome_pessoa: nome,
            documento_pessoa: l.txt('documento'),
            empresa,
            placa: placaTexto.toUpperCase().replace(/[^A-Z0-9]/g, ''),
            destino_setor: l.txt('setor'),
            autorizador: autorizado,
            autorizacao_canal: canalDe(autorizado),
            observacao: l.txt('observacao'),
          };
        } else {
          const cli = normalizar(empresa);
          const videira = /VIDEIRA|TRANSFERENCIA/.test(cli);
          campos = {
            categoria: videira ? 'videira' : 'terceiro_carga',
            tipo_operacao: videira ? 'transferencia' : /COLETA/.test(cli) ? 'coleta' : '',
            nome_pessoa: nome.toUpperCase(),
            empresa: empresa.toUpperCase(),
            placa: placaTexto.toUpperCase().replace(/[^A-Z0-9]/g, ''),
            destino_setor: l.txt('destino'),
            numero_sap_sige: l.txt('sap'),
          };
        }
        if (!campos.nome_pessoa) avisar(res, `Linha ${l.numero}: sem nome; gravado como "${NAO_INFORMADO}".`);
        itens.push({ chave: l.chave, linha: l.numero, dados: acessoPatio(l.chave, { ...campos, portaria, entrada_em: entrada.iso, saida_em: saida ? saida.iso : null }) });
      }
      await gravarNovas(tipo.destino, res, await separarNovas(tipo.destino, res, itens));
      return res;
    }

    // ---------- 8. Canhotos de NF ----------
    async function importarCanhotos(aba) {
      const tipo = TIPOS.canhotos;
      const res = novoResultado(aba, tipo.destino);
      const lido = linhasDe(aba, tipo, res);
      if (!lido) return res;
      const itens = [];
      for (const l of lido.linhas) {
        const doc = l.txt('documento');
        const nfs = extrairNfs(l.cel('nfs'));
        const motorista = l.txt('motorista').toUpperCase();
        if (!doc && !nfs.length && !motorista) continue;
        res.lidas++;
        const data = dataDaLinha(res, l, 'data', mapaTem(lido, 'hora') ? 'hora' : null);
        if (!data) continue;
        const quantidade = lerInteiro(l.cel('quantidade'));
        const faltantes = lerInteiro(l.cel('faltantes'));
        const qtdTotal = Math.max(1, Math.max(quantidade, nfs.length) + faltantes);
        const qtdEntregue = Math.max(0, Math.min(qtdTotal, qtdTotal - faltantes));
        itens.push({
          chave: l.chave,
          linha: l.numero,
          doc,
          recebidoMs: data.ms,
          dados: {
            viagem_id: null,
            documento: doc || nfs.join(' / ') || NAO_INFORMADO,
            chave_nfe: '',
            placa: '',
            motorista_nome: motorista || NAO_INFORMADO,
            cliente: '',
            qtd_total: qtdTotal,
            qtd_entregue: qtdEntregue,
            status: qtdEntregue >= qtdTotal ? 'completo' : qtdEntregue > 0 ? 'parcial' : 'pendente',
            recebido_em: data.iso,
            recebido_por: l.txt('recebido_por').toUpperCase(),
            observacao: l.txt('observacao'),
            numeros_nf: nfs,
            numeros_nf_entregues: nfs,
            criado_em: data.iso,
            atualizado_em: momento,
            ...carimbo(l.chave),
          },
        });
      }
      const novos = await separarNovas(tipo.destino, res, itens);

      // Liga à viagem com o mesmo documento (as abas de veículos já foram gravadas antes)
      if (gravar && novos.some((i) => i.doc)) {
        const porDoc = new Map();
        for (const v of await repo.listarViagens({ limite: 50000 })) {
          const d = normalizar(v.documento).replace(/\s/g, '');
          if (!d) continue;
          porDoc.set(d, [...(porDoc.get(d) || []), v]);
        }
        let semViagem = 0;
        for (const it of novos) {
          if (!it.doc) continue;
          const candidatas = porDoc.get(normalizar(it.doc).replace(/\s/g, '')) || [];
          if (!candidatas.length) {
            semViagem++;
            continue;
          }
          // Mais de uma viagem com o mesmo DOC: a última que saiu antes do recebimento (ou a mais próxima)
          const ms = (v) => Date.parse(v.saida_em);
          const antes = candidatas.filter((v) => ms(v) <= it.recebidoMs).sort((a, b) => ms(b) - ms(a));
          const viagem = antes[0] || [...candidatas].sort((a, b) => Math.abs(ms(a) - it.recebidoMs) - Math.abs(ms(b) - it.recebidoMs))[0];
          it.dados.viagem_id = viagem.id;
          it.dados.placa = viagem.placa || '';
          it.dados.cliente = viagem.cliente || '';
          if (it.dados.motorista_nome === NAO_INFORMADO && viagem.motorista_nome) it.dados.motorista_nome = viagem.motorista_nome;
        }
        if (semViagem) avisar(res, `${semViagem} canhoto(s) sem viagem com o mesmo DOC; gravados sem viagem ligada.`);
      }
      await gravarNovas(tipo.destino, res, novos);
      return res;
    }

    const mapaTem = (lido, campo) => lido.cab.mapa[campo] !== undefined;

    // ---------- 9. Ocorrências ----------
    async function importarOcorrencias(aba) {
      const tipo = TIPOS.ocorrencias;
      const res = novoResultado(aba, tipo.destino);
      const lido = linhasDe(aba, tipo, res);
      if (!lido) return res;
      const itens = [];
      for (const l of lido.linhas) {
        const relato = textoMultilinha(textoCelula(l.cel('situacao')) === '' ? '' : String(l.cel('situacao')));
        if (!relato) continue;
        res.lidas++;
        const data = dataDaLinha(res, l, 'data');
        if (!data) continue;
        const palavras = textoLimpo(relato).split(' ');
        let titulo = palavras.slice(0, 8).join(' ');
        if (palavras.length > 8) titulo += '…';
        if (titulo.length > 120) titulo = `${titulo.slice(0, 119)}…`;
        itens.push({
          chave: l.chave,
          linha: l.numero,
          dados: {
            categoria: 'outros',
            gravidade: 'baixa',
            portaria_posto: 'Portaria Principal',
            turno: '',
            titulo: titulo || NAO_INFORMADO,
            relato,
            envolvidos: '',
            placa_relacionada: '',
            complementos: [],
            foto_caminho: '',
            registrado_em: data.iso,
            ...carimbo(l.chave),
            criado_por_nome: l.txt('portaria').toUpperCase(),
          },
        });
      }
      await gravarNovas(tipo.destino, res, await separarNovas(tipo.destino, res, itens));
      return res;
    }

    // ---------- 10. Retirada de material no almoxarifado ----------
    async function importarAlmoxarifado(aba) {
      const tipo = TIPOS.almoxarifado;
      const res = novoResultado(aba, tipo.destino);
      const lido = linhasDe(aba, tipo, res); // sheet_to_json inclui as linhas ocultas
      if (!lido) return res;
      const itens = [];
      for (const l of lido.linhas) {
        const nome = l.txt('nome');
        const cracha = l.txt('cracha');
        const descricao = l.txt('descricao');
        const codigo = l.txt('codigo');
        if (!nome && !cracha && !descricao && !codigo) continue;
        res.lidas++;
        const data = dataDaLinha(res, l, 'data');
        if (!data) continue;
        const q = lerQuantidade(l.cel('quantidade'));
        if (!(q.quantidade > 0)) {
          ignorar(res, l.numero, `quantidade "${q.texto}" sem número maior que zero`);
          continue;
        }
        let nota = l.txt('nota');
        if (/^(NAO INFORMAD[OA]|N INFORMAD[OA]|SEM NOTA|NAO TEM|N A|NA|NAO)$/.test(normalizar(nota)) || !normalizar(nota)) nota = '';
        const lancada = /\d/.test(nota);
        const setorUso = l.txt('setor_uso');
        itens.push({
          chave: l.chave,
          linha: l.numero,
          dados: {
            codigo_material: codigo || 'SEM CODIGO',
            descricao_material: descricao || NAO_INFORMADO,
            quantidade: q.quantidade,
            unidade_medida: q.unidade,
            quantidade_texto: q.texto,
            maquina_equipamento: l.txt('maquina') || NAO_INFORMADO,
            setor: setorUso,
            centro_custo: ccDoSetor(setorUso),
            setor_solicitante: l.txt('setor'),
            solicitante_cracha: cracha,
            solicitante_nome: nome || NAO_INFORMADO,
            autorizador: l.txt('autorizado'),
            retirado_em: data.iso,
            nota_sap: nota,
            baixa_sap_status: lancada ? 'lancado_sap' : 'pendente',
            baixa_sap_documento: lancada ? nota.toUpperCase() : '',
            baixa_sap_por: lancada ? quem.nome : '',
            baixa_sap_em: lancada ? data.iso : null,
            portaria: l.txt('portaria').toUpperCase(),
            observacao: l.txt('observacao'),
            criado_em: momento,
            ...carimbo(l.chave),
          },
        });
      }
      await gravarNovas(tipo.destino, res, await separarNovas(tipo.destino, res, itens));
      return res;
    }

    // ---------- 11. Ramais ----------
    async function importarRamais(aba) {
      const tipo = TIPOS.ramal;
      const res = novoResultado(aba, tipo.destino);
      const lido = linhasDe(aba, tipo, res);
      if (!lido) return res;
      const { mapa, cab } = lido.cab;
      // A:B pode estar mesclado: se a coluna do ramal vier vazia, usa a vizinha sem cabeçalho
      const vizinha = mapa.ramal !== undefined && !cab[mapa.ramal + 1] ? mapa.ramal + 1 : undefined;
      const jaCadastrados = new Set((await repo.listarRamais()).map((r) => `${normalizar(r.ramal)}|${normalizar(r.nome)}`));
      const itens = [];
      let repetidasCadastro = 0;
      for (const l of lido.linhas) {
        let ramal = l.txt('ramal');
        if (!ramal && vizinha !== undefined) ramal = textoCelula(l.bruta[vizinha]);
        const nome = l.txt('nome');
        const setor = l.txt('setor');
        if (!ramal && !nome) continue;
        res.lidas++;
        if (!ramal) {
          ignorar(res, l.numero, 'sem número de ramal');
          continue;
        }
        if (jaCadastrados.has(`${normalizar(ramal)}|${normalizar(nome)}`)) {
          repetidasCadastro++;
          continue;
        }
        itens.push({
          chave: l.chave,
          linha: l.numero,
          dados: { ramal, nome, setor, observacao: '', ativo: true, chave_importacao: l.chave, criado_em: momento, atualizado_em: momento, atualizado_por: quem.cracha },
        });
      }
      const novos = await separarNovas(tipo.destino, res, itens);
      res.repetidas += repetidasCadastro;
      await gravarNovas(tipo.destino, res, novos);
      return res;
    }

    // ---------- Ordem: veículos antes dos canhotos ----------
    const abas = wb.SheetNames.map((nome) => ({ nome, tipo: tipoDaAba(nome) }));
    const resultados = new Map();
    const abasVeiculo = abas.filter((a) => a.tipo === 'veiculo').map((a) => a.nome);
    if (abasVeiculo.length) {
      for (const r of await importarVeiculos(abasVeiculo)) resultados.set(r.aba, r);
    }

    for (const a of abas.filter((x) => x.tipo && x.tipo !== 'veiculo' && x.tipo !== 'canhotos')) {
      let r;
      if (['fora_horario', 'vestiario', 'uniforme', 'taxi'].includes(a.tipo)) r = await importarPessoas(a.nome, a.tipo);
      else if (a.tipo === 'visitante' || a.tipo === 'videira') r = await importarPatio(a.nome, a.tipo);
      else if (a.tipo === 'ocorrencias') r = await importarOcorrencias(a.nome);
      else if (a.tipo === 'almoxarifado') r = await importarAlmoxarifado(a.nome);
      else if (a.tipo === 'ramal') r = await importarRamais(a.nome);
      resultados.set(a.nome, r);
    }
    for (const a of abas.filter((x) => x.tipo === 'canhotos')) resultados.set(a.nome, await importarCanhotos(a.nome));

    const lista = abas.map((a) => {
      const r = resultados.get(a.nome);
      if (r) return r;
      const { matriz } = lerMatriz(wb.Sheets[a.nome]);
      const temDados = matriz.some((linha) => (linha || []).some((c) => textoCelula(c) !== ''));
      return { ...novoResultado(a.nome, 'ignorada'), avisos: temDados ? ['Aba não reconhecida; nada importado.'] : [] };
    });
    for (const r of lista) {
      if (r.avisos.length > LIMITE_AVISOS) {
        const resto = r.avisos.length - (LIMITE_AVISOS - 1);
        r.avisos = [...r.avisos.slice(0, LIMITE_AVISOS - 1), `… e mais ${resto} aviso(s).`];
      }
    }

    if (gravar) {
      await repo.registrarHistorico({
        modulo: 'importacao',
        chave: (arquivo.originalname || 'planilha.xlsx').slice(0, 200),
        acao: 'importou_planilha',
        mudancas: lista.filter((r) => r.destino !== 'ignorada').map(({ aba, destino, lidas, novas, repetidas, ignoradas }) => ({ aba, destino, lidas, novas, repetidas, ignoradas })),
        quem_cracha: quem.cracha,
        quem_nome: usuario.nome || '',
        quando: momento,
      });
    }

    return { gravado: gravar, abas: lista };
  }

  return { importar };
}

module.exports = {
  criarImportacao,
  // expostos para testes
  _interno: { lerDataHora, lerKm, lerQuantidade, extrairNfs, lerAutorizacao, categoriaDoMotivo, tipoDaAba, chaveImportacao },
};
