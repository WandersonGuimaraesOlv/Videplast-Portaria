// Turnos da guarita: cada turno tem um porteiro e um vigilante. Todo registro guarda o turno e quem dos dois registrou,
// e cada ação vira um "evento do turno" (por_historico, modulo 'turno'), que alimenta o relatório de fechamento
// e os indicadores da semana e do mês (qual turno está dando mais trabalho).
const { erro, textoLimpo, textoMultilinha, partesBrasilia, isoDeBrasilia, mesBrasilia } = require('../shared');
const { exigirOperacaoOuGestor, exigirLeitura } = require('../identidade');

const TURNOS = ['1º Turno', '2º Turno', '3º Turno'];
// Categoria de cada ação, para os totais
const CATEGORIA = {
  frota_saida: 'viagens', frota_chegada: 'viagens', frota_cancelada: 'viagens',
  patio_entrada: 'patio', patio_saida: 'patio',
  canhoto_registro: 'canhotos', canhoto_baixa: 'canhotos',
  pessoa_registro: 'pessoas', pessoa_baixa: 'pessoas',
  almox_retirada: 'almoxarifado', almox_baixa_sap: 'almoxarifado',
  ocorrencia: 'ocorrencias', ocorrencia_complemento: 'ocorrencias',
};
const CATEGORIAS = ['viagens', 'patio', 'pessoas', 'canhotos', 'almoxarifado', 'ocorrencias'];
const TABELAS_MOVIMENTO = {
  viagens: 'por_frota_viagens', patio: 'por_patio_acessos', pessoas: 'por_registros_pessoas',
  canhotos: 'por_canhotos', almoxarifado: 'por_almoxarifado_retiradas', ocorrencias: 'por_ocorrencias',
};

/** Canhoto com a lista das NFs que ainda não voltaram. */
function comFaltando(c) {
  const esperadas = Array.isArray(c.numeros_nf) ? c.numeros_nf : [];
  const entregues = new Set(Array.isArray(c.numeros_nf_entregues) ? c.numeros_nf_entregues : []);
  return { ...c, faltando: esperadas.filter((n) => !entregues.has(n)) };
}

function criarTurnos({ repo, aoMudar = () => {}, agora = () => new Date().toISOString(), emailRelatorio = '' }) {
  // Quem recebe o relatório por e-mail: vem do .env do servidor (EMAIL_RELATORIO), fora do código.
  const destinatariosEmail = String(emailRelatorio).split(/[,;]/).map((e) => e.trim()).filter(Boolean);
  async function pessoaOperador(cracha, funcaoEsperada) {
    const c = textoLimpo(cracha);
    if (!c) return { cracha: '', nome: '' };
    const op = await repo.buscarOperador(c);
    if (!op || op.ativo === false) throw erro(400, `O crachá ${c} não está cadastrado como operador de guarita (Cadastros & Equipe).`);
    if (funcaoEsperada && op.funcao && op.funcao !== funcaoEsperada) {
      throw erro(400, `${op.nome || c} está cadastrado como ${op.funcao}, não como ${funcaoEsperada}.`);
    }
    return { cracha: c, nome: op.nome || c };
  }

  async function atual(usuario, posto) {
    exigirLeitura(usuario, 'guarita');
    return repo.buscarTurnoAberto(textoLimpo(posto) || usuario.posto || 'Portaria Principal');
  }

  async function abrir(usuario, corpo = {}) {
    exigirOperacaoOuGestor(usuario);
    const posto = textoLimpo(corpo.posto) || usuario.posto || 'Portaria Principal';
    const turno = TURNOS.includes(corpo.turno) ? corpo.turno : '';
    if (!turno) throw erro(400, 'Escolha o turno (1º, 2º ou 3º).');
    const aberto = await repo.buscarTurnoAberto(posto);
    if (aberto) throw erro(400, `Já existe um turno aberto na ${posto} (${aberto.turno}, aberto por ${aberto.aberto_por}). Feche-o antes de abrir outro.`);
    const porteiro = await pessoaOperador(corpo.porteiro_cracha, 'porteiro');
    const vigilante = await pessoaOperador(corpo.vigilante_cracha, 'vigilante');
    const substitutoNome = textoLimpo(corpo.substituto_nome).toUpperCase().slice(0, 120);
    const substitutoCracha = textoLimpo(corpo.substituto_cracha).slice(0, 30);
    if (substitutoCracha && !substitutoNome) throw erro(400, 'Informe o nome do vigilante substituto.');
    if (!porteiro.cracha) throw erro(400, 'Informe o porteiro do turno.');
    if (!vigilante.cracha && !substitutoNome) throw erro(400, 'Informe o vigilante do turno (ou o vigilante substituto).');
    const novo = await repo.inserirTurno({
      posto, turno,
      porteiro_cracha: porteiro.cracha, porteiro_nome: porteiro.nome,
      vigilante_cracha: vigilante.cracha, vigilante_nome: vigilante.nome,
      substituto_cracha: substitutoCracha, substituto_nome: substitutoNome,
      status: 'aberto', aberto_em: agora(), aberto_por: usuario.nome || usuario.cracha,
      observacao_abertura: textoMultilinha(corpo.observacao).slice(0, 1000),
    });
    aoMudar();
    return novo;
  }

  async function fechar(usuario, idParam, corpo = {}) {
    exigirOperacaoOuGestor(usuario);
    const t = await repo.buscarTurno(Number(idParam));
    if (!t) throw erro(404, 'Turno não encontrado.');
    if (t.status !== 'aberto') throw erro(400, 'Este turno já foi fechado.');
    const fechado = await repo.atualizarTurno(t.id, {
      status: 'fechado', fechado_em: agora(), fechado_por: usuario.nome || usuario.cracha,
      observacao_fechamento: textoMultilinha(corpo.observacao).slice(0, 2000),
    });
    aoMudar();
    return { turno: fechado, relatorio: await relatorio(usuario, fechado.id) };
  }

  /**
   * Turno e autor de um registro. Operador precisa de turno aberto no posto. Gestor registra sem turno se não houver.
   * registrado_por: 'porteiro' | 'vigilante' | 'substituto' (padrão: a função de quem está logado).
   */
  async function carimbo(usuario, corpo = {}) {
    const posto = textoLimpo(corpo.posto) || usuario.posto || 'Portaria Principal';
    const t = await repo.buscarTurnoAberto(posto);
    if (!t) {
      if (usuario.operador && !usuario.gestor) throw erro(400, `Abra o turno da ${posto} (porteiro e vigilante) antes de registrar.`);
      return { turno: null, campos: { turno_id: null, registrado_por_cracha: usuario.cracha, registrado_por_nome: usuario.nome || usuario.cracha, registrado_por_funcao: usuario.gestor ? 'gestor' : '' } };
    }
    let funcao = ['porteiro', 'vigilante', 'substituto'].includes(corpo.registrado_por) ? corpo.registrado_por : '';
    if (!funcao) {
      if (usuario.cracha === t.porteiro_cracha) funcao = 'porteiro';
      else if (usuario.cracha === t.vigilante_cracha) funcao = 'vigilante';
      else funcao = usuario.funcao || (t.vigilante_cracha || t.substituto_nome ? 'vigilante' : 'porteiro');
    }
    // O substituto registra como vigilante, com o próprio nome
    const substituto = Boolean(t.substituto_nome) && (funcao === 'substituto' || (funcao === 'vigilante' && !t.vigilante_cracha));
    if (funcao === 'substituto') funcao = 'vigilante';
    const cracha = substituto ? t.substituto_cracha : funcao === 'porteiro' ? t.porteiro_cracha : t.vigilante_cracha;
    const nome = substituto ? t.substituto_nome : funcao === 'porteiro' ? t.porteiro_nome : t.vigilante_nome;
    return {
      turno: t,
      campos: {
        turno_id: t.id,
        registrado_por_cracha: substituto ? cracha : cracha || usuario.cracha,
        registrado_por_nome: nome || usuario.nome || usuario.cracha,
        registrado_por_funcao: cracha || substituto ? funcao : usuario.gestor ? 'gestor' : funcao,
      },
    };
  }

  /** Guarda a ação no histórico do turno (também chegadas e baixas, que acontecem em outro turno). */
  async function evento(marca, acao, resumo = {}) {
    if (!marca || !marca.turno) return;
    await repo.registrarHistorico({
      modulo: 'turno',
      chave: String(marca.turno.id),
      acao,
      mudancas: [{ ...resumo, funcao: marca.campos.registrado_por_funcao }],
      quem_cracha: marca.campos.registrado_por_cracha,
      quem_nome: marca.campos.registrado_por_nome,
      quando: agora(),
    });
  }

  function totaisVazios() {
    return Object.fromEntries(CATEGORIAS.map((c) => [c, 0]));
  }

  async function relatorio(usuario, idParam) {
    exigirLeitura(usuario, 'guarita');
    const t = await repo.buscarTurno(Number(idParam));
    if (!t) throw erro(404, 'Turno não encontrado.');
    const eventos = await repo.listarHistoricoDasChaves('turno', [String(t.id)]);
    const porAcao = {};
    const porQuem = { porteiro: 0, vigilante: 0, gestor: 0 };
    const totais = totaisVazios();
    for (const e of eventos) {
      porAcao[e.acao] = (porAcao[e.acao] || 0) + 1;
      const cat = CATEGORIA[e.acao];
      if (cat) totais[cat] += 1;
      const funcao = (Array.isArray(e.mudancas) && e.mudancas[0] && e.mudancas[0].funcao) || '';
      if (porQuem[funcao] !== undefined) porQuem[funcao] += 1;
    }
    const itens = {};
    await Promise.all(
      Object.entries(TABELAS_MOVIMENTO).map(async ([cat, tabela]) => {
        const lista = await repo.listarDosTurnos(tabela, [t.id]);
        if (cat === 'canhotos') {
          itens[cat] = lista.map(comFaltando);
        } else {
          itens[cat] = lista;
        }
      })
    );
    // Em aberto: tudo o que está pendente agora, de qualquer turno (a pendência não some quando o turno fecha)
    const [viagens, patio, pessoas, canhotos, almoxarifado] = await Promise.all([
      repo.listarViagens({ status: 'aberta', limite: 500 }),
      repo.listarPatio({ status: 'no_patio', limite: 500 }),
      repo.listarRegistrosPessoas({ status: 'aberto', limite: 500 }),
      repo.listarCanhotos({ status: 'pendentes', limite: 500 }),
      repo.listarAlmoxarifado({ statusSap: 'pendente', limite: 500 }),
    ]);
    const emAberto = { viagens, patio, pessoas, canhotos: canhotos.map(comFaltando), almoxarifado };
    const abertosAgora = Object.fromEntries(Object.entries(emAberto).map(([cat, lista]) => [cat, lista.length]));
    return {
      turno: t,
      totais: { ...totais, total: eventos.length },
      porAcao,
      porQuem,
      por_quem: porQuem,
      abertosAgora,
      emAberto,
      eventos: eventos.sort((a, b) => String(a.quando).localeCompare(String(b.quando))),
      itens,
      destinatarios_email: destinatariosEmail,
    };
  }

  async function listar(usuario, { de = '', ate = '' } = {}) {
    exigirLeitura(usuario, 'guarita');
    const desde = /^\d{4}-\d{2}-\d{2}$/.test(de) ? isoDeBrasilia(...de.split('-').map(Number)) : '';
    let ateIso = '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(ate)) {
      const [a, m, d] = ate.split('-').map(Number);
      ateIso = new Date(new Date(isoDeBrasilia(a, m, d)).getTime() + 86400000).toISOString();
    }
    const turnos = await repo.listarTurnos({ desde, ate: ateIso, limite: 1000 });
    const eventos = await repo.listarHistoricoDasChaves('turno', turnos.map((t) => String(t.id)));
    const contagem = new Map();
    for (const e of eventos) contagem.set(e.chave, (contagem.get(e.chave) || 0) + 1);
    return turnos.map((t) => ({ ...t, total_eventos: contagem.get(String(t.id)) || 0 }));
  }

  /** Semana (segunda a domingo) ou mês de uma data de referência, em Brasília. */
  function intervalo(periodo, ref) {
    const p = partesBrasilia(/^\d{4}-\d{2}-\d{2}$/.test(ref || '') ? isoDeBrasilia(...ref.split('-').map(Number), 12) : agora());
    if (periodo === 'mes') {
      const prox = p.mes === 12 ? [p.ano + 1, 1] : [p.ano, p.mes + 1];
      return { de: isoDeBrasilia(p.ano, p.mes, 1), ate: isoDeBrasilia(prox[0], prox[1], 1) };
    }
    const meioDia = new Date(isoDeBrasilia(p.ano, p.mes, p.dia, 12));
    const diaSemana = (meioDia.getUTCDay() + 6) % 7; // 0 = segunda
    const segunda = partesBrasilia(new Date(meioDia.getTime() - diaSemana * 86400000));
    const inicio = isoDeBrasilia(segunda.ano, segunda.mes, segunda.dia);
    return { de: inicio, ate: new Date(new Date(inicio).getTime() + 7 * 86400000).toISOString() };
  }

  async function indicadores(usuario, { periodo = 'semana', ref = '' } = {}) {
    exigirLeitura(usuario, 'guarita');
    const per = periodo === 'mes' ? 'mes' : 'semana';
    const { de, ate } = intervalo(per, ref);
    const turnos = await repo.listarTurnos({ desde: de, ate, limite: 3000 });
    const porId = new Map(turnos.map((t) => [String(t.id), t]));
    const eventos = await repo.listarHistoricoDasChaves('turno', [...porId.keys()]);

    const linhas = new Map(TURNOS.map((nome) => [nome, { turno: nome, turnos_abertos: 0, total: 0, ...totaisVazios(), ocorrencias_graves: 0 }]));
    for (const t of turnos) {
      if (!linhas.has(t.turno)) linhas.set(t.turno, { turno: t.turno, turnos_abertos: 0, total: 0, ...totaisVazios(), ocorrencias_graves: 0 });
      linhas.get(t.turno).turnos_abertos += 1;
    }
    const porDia = new Map();
    for (const e of eventos) {
      const t = porId.get(e.chave);
      if (!t) continue;
      const linha = linhas.get(t.turno);
      const cat = CATEGORIA[e.acao];
      linha.total += 1;
      if (cat) linha[cat] += 1;
      const resumo = (Array.isArray(e.mudancas) && e.mudancas[0]) || {};
      if (e.acao === 'ocorrencia' && ['alta', 'critica'].includes(resumo.gravidade)) linha.ocorrencias_graves += 1;
      const p = partesBrasilia(e.quando);
      const dia = p ? `${p.ano}-${String(p.mes).padStart(2, '0')}-${String(p.dia).padStart(2, '0')}` : '';
      if (!porDia.has(dia)) porDia.set(dia, { dia, ...Object.fromEntries(TURNOS.map((n) => [n, 0])) });
      porDia.get(dia)[t.turno] = (porDia.get(dia)[t.turno] || 0) + 1;
    }
    const porTurno = [...linhas.values()].map((l) => ({ ...l, media_por_turno: l.turnos_abertos ? Math.round((l.total / l.turnos_abertos) * 10) / 10 : 0 }));
    const destaque = porTurno.filter((l) => l.total > 0).sort((a, b) => b.media_por_turno - a.media_por_turno || b.total - a.total)[0];
    return {
      periodo: per,
      de, ate,
      mes: mesBrasilia(de),
      porTurno,
      porDia: [...porDia.values()].sort((a, b) => a.dia.localeCompare(b.dia)),
      destaque: destaque ? destaque.turno : '',
    };
  }

  return { atual, abrir, fechar, carimbo, evento, relatorio, listar, indicadores, TURNOS };
}

module.exports = { criarTurnos };
