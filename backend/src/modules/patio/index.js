// Serviço de Pátio e Logística: Videira/Terceiros (SAP/SIGE), Visitantes (LGPD), Controle de Ônibus e Canhotos NF.
const {
  erro,
  textoLimpo,
  placaLivre,
  lerDataHora,
  interpretarDocumentoOuChaveNfe,
  calcularAtrasoHorarioPrevisto,
  extrairNfs,
  idValido,
} = require('../shared');
const { exigirOperacaoOuGestor, exigirLeitura } = require('../identidade');
const { faltandoDoCanhoto } = require('../frota');

const CATEGORIAS_PATIO = ['terceiro_carga', 'videira', 'visitante', 'onibus'];
const TIPOS_OPERACAO = ['', 'coleta', 'entrega', 'transferencia', 'residuos', 'servico', 'outro'];
const CANAIS = ['', 'whatsapp', 'email', 'pessoalmente', 'telefone', 'outro'];

function criarPatio({ repo, obterCadastro, turnos, agora = () => new Date().toISOString() }) {
  const t = turnos || { carimbo: async (u) => ({ turno: null, campos: { turno_id: null, registrado_por_cracha: u.cracha, registrado_por_nome: u.nome || u.cracha, registrado_por_funcao: '' } }), evento: async () => {} };

  async function resolverCentroCustoOpcional(codigoBruto, setorBruto) {
    const cadastro = await obterCadastro();
    const codigo = cadastro.ajustarUnidade(codigoBruto);
    if (codigo) {
      const item = cadastro.buscar(codigo);
      if (!item) throw erro(400, `Centro de custo "${codigoBruto}" não encontrado na unidade.`);
      return { centroCusto: item.codigo, setor: textoLimpo(setorBruto) || item.nome };
    }
    const porSetor = setorBruto ? cadastro.buscarPorNome(setorBruto) : [];
    if (porSetor.length === 1) {
      return { centroCusto: porSetor[0].codigo, setor: porSetor[0].nome };
    }
    return { centroCusto: '', setor: textoLimpo(setorBruto) };
  }

  async function listarPatio(usuario, filtros = {}) {
    exigirLeitura(usuario, 'patio');
    return repo.listarPatio({
      categoria: textoLimpo(filtros.categoria),
      status: textoLimpo(filtros.status),
      limite: 3000,
    });
  }

  async function registrarEntradaPatio(usuario, corpo) {
    exigirOperacaoOuGestor(usuario);
    const marca = await t.carimbo(usuario, corpo);
    const categoria = CATEGORIAS_PATIO.includes(corpo.categoria) ? corpo.categoria : '';
    if (!categoria) throw erro(400, 'Escolha o tipo de acesso (Videira, Terceiro/Carga, Visitante ou Ônibus).');

    const nomePessoa = textoLimpo(corpo.nome_pessoa).toUpperCase();
    if (!nomePessoa) throw erro(400, categoria === 'onibus' ? 'Informe o motorista ou identificação da linha.' : 'Informe o nome do motorista/visitante.');

    const empresa = textoLimpo(corpo.empresa).toUpperCase() || (categoria === 'videira' ? 'VIDEPLAST VIDEIRA' : '');
    if (!empresa && categoria !== 'visitante') throw erro(400, 'Informe a empresa ou transportadora.');

    // Visitante: setor visitado opcional. Carga e ônibus: destino/turno obrigatório
    const destinoBruto = textoLimpo(corpo.destino_setor);
    if (!destinoBruto && categoria === 'onibus') throw erro(400, 'Informe o turno ou destino do ônibus.');

    const numeroSapSige = textoLimpo(corpo.numero_sap_sige).toUpperCase();
    if ((categoria === 'videira' || categoria === 'terceiro_carga') && !numeroSapSige) {
      throw erro(400, 'Para caminhões da Videira e Terceiros é obrigatório informar o número SAP / SIGE antes de liberar a entrada.');
    }

    if (categoria === 'visitante' && corpo.lgpd_aceito === false) {
      throw erro(400, 'É necessário confirmar a ciência do termo LGPD/segurança para liberar o visitante.');
    }

    const placa = placaLivre(corpo.placa);
    if ((categoria === 'videira' || categoria === 'terceiro_carga' || categoria === 'onibus') && !placa) {
      throw erro(400, 'Informe a placa do veículo.');
    }

    const entradaEm = lerDataHora(corpo.entrada_em, 'a data/hora de entrada', agora());
    const horarioPrevisto = textoLimpo(corpo.horario_previsto);
    const atrasoMinutos =
      categoria === 'onibus' && horarioPrevisto
        ? calcularAtrasoHorarioPrevisto(horarioPrevisto, entradaEm)
        : Math.max(0, Number(corpo.atraso_minutos) || 0);

    const { centroCusto, setor } = await resolverCentroCustoOpcional(corpo.centro_custo, destinoBruto);
    const tipoOperacao = TIPOS_OPERACAO.includes(corpo.tipo_operacao) ? corpo.tipo_operacao : categoria === 'videira' ? 'transferencia' : '';

    const salvo = await repo.inserirPatio({
      categoria,
      nome_pessoa: nomePessoa,
      documento_pessoa: textoLimpo(corpo.documento_pessoa),
      empresa,
      placa,
      tipo_veiculo: textoLimpo(corpo.tipo_veiculo),
      tipo_operacao: tipoOperacao,
      destino_setor: setor || destinoBruto,
      centro_custo: centroCusto,
      numero_sap_sige: numeroSapSige,
      autorizador: textoLimpo(corpo.autorizador).toUpperCase(),
      autorizacao_canal: CANAIS.includes(corpo.autorizacao_canal) ? corpo.autorizacao_canal : '',
      cracha_provisorio: textoLimpo(corpo.cracha_provisorio),
      aso_integracao_valida: corpo.aso_integracao_valida !== false,
      lgpd_aceito: corpo.lgpd_aceito !== false,
      turno_onibus: textoLimpo(corpo.turno_onibus),
      horario_previsto: horarioPrevisto,
      atraso_minutos: atrasoMinutos,
      entrada_em: entradaEm,
      status: 'no_patio',
      portaria_entrada: textoLimpo(corpo.portaria_entrada) || marca.campos.registrado_por_nome,
      observacao: textoLimpo(corpo.observacao),
      ...marca.campos,
      criado_por: usuario.cracha,
      criado_em: agora(),
      atualizado_em: agora(),
    });
    await t.evento(marca, 'patio_entrada', { patio_id: salvo.id, categoria, placa });
    return salvo;
  }

  async function registrarSaidaPatio(usuario, idParam, corpo = {}) {
    exigirOperacaoOuGestor(usuario);
    const marca = await t.carimbo(usuario, corpo);
    const item = await repo.buscarPatio(idValido(idParam, 'Registro de pátio'));
    if (!item) throw erro(404, 'Registro de pátio não encontrado.');
    if (item.status !== 'no_patio') throw erro(400, 'Este acesso já teve saída registrada.');

    const saidaEm = lerDataHora(corpo.saida_em, 'a data/hora de saída', agora());
    if (new Date(saidaEm).getTime() < new Date(item.entrada_em).getTime()) {
      throw erro(400, 'A data/hora de saída não pode ser anterior à entrada.');
    }

    const salvo = await repo.atualizarPatio(item.id, {
      saida_em: saidaEm,
      status: 'finalizado',
      portaria_saida: textoLimpo(corpo.portaria_saida) || marca.campos.registrado_por_nome,
      observacao: textoLimpo(corpo.observacao) || item.observacao,
      atualizado_em: agora(),
    });
    await t.evento(marca, 'patio_saida', { patio_id: item.id, categoria: item.categoria, placa: item.placa });
    return salvo;
  }

  // ---------- Canhotos de NF ----------
  async function listarCanhotos(usuario, filtros = {}) {
    exigirLeitura(usuario, 'patio');
    const lista = await repo.listarCanhotos({
      status: textoLimpo(filtros.status),
      motorista: textoLimpo(filtros.motorista),
      limite: 5000,
    });
    return lista.map((c) => ({ ...c, faltando: faltandoDoCanhoto(c), qtd_faltando: Math.max(0, Number(c.qtd_total || 0) - Number(c.qtd_entregue || 0)) }));
  }

  async function registrarCanhoto(usuario, corpo) {
    exigirOperacaoOuGestor(usuario);
    const marca = await t.carimbo(usuario, corpo);
    const extraido = interpretarDocumentoOuChaveNfe(corpo.documento);
    const numerosNf = extrairNfs(corpo.numeros_nf);
    if (extraido.chaveNfe && !numerosNf.includes(extraido.documento)) numerosNf.push(extraido.documento);
    const documento = extraido.documento || numerosNf.join(' / ');
    if (!documento) throw erro(400, 'Informe as NFs (ou o documento) ou bipe a chave de 44 dígitos da NF-e.');

    const motoristaNome = textoLimpo(corpo.motorista_nome).toUpperCase();
    if (!motoristaNome) throw erro(400, 'Informe o nome do motorista responsável pelos canhotos.');

    const qtdTotal = numerosNf.length || Math.max(1, Math.floor(Number(corpo.qtd_total) || 1));
    const entregues = extrairNfs(corpo.numeros_entregues).filter((n) => numerosNf.includes(n));
    const qtdEntregue = numerosNf.length ? entregues.length : Math.max(0, Math.min(qtdTotal, Math.floor(Number(corpo.qtd_entregue) || 0)));
    const status = qtdEntregue === 0 ? 'pendente' : qtdEntregue >= qtdTotal ? 'completo' : 'parcial';

    const chaveExplicita = /^\d{44}$/.test(textoLimpo(corpo.chave_nfe).replace(/\D/g, ''))
      ? textoLimpo(corpo.chave_nfe).replace(/\D/g, '')
      : '';
    const chaveNfe = extraido.chaveNfe || chaveExplicita;

    const salvo = await repo.inserirCanhoto({
      viagem_id: corpo.viagem_id ? idValido(corpo.viagem_id, 'Viagem') : null,
      documento,
      chave_nfe: chaveNfe,
      numeros_nf: numerosNf,
      numeros_nf_entregues: entregues,
      placa: placaLivre(corpo.placa),
      motorista_nome: motoristaNome,
      cliente: textoLimpo(corpo.cliente).toUpperCase(),
      qtd_total: qtdTotal,
      qtd_entregue: qtdEntregue,
      status,
      recebido_em: qtdEntregue > 0 ? agora() : null,
      recebido_por: qtdEntregue > 0 ? marca.campos.registrado_por_nome : '',
      observacao: textoLimpo(corpo.observacao),
      ...marca.campos,
      criado_por: usuario.cracha,
      criado_em: agora(),
      atualizado_em: agora(),
    });
    await t.evento(marca, 'canhoto_registro', { canhoto_id: salvo.id, nfs: qtdTotal });
    return { ...salvo, faltando: faltandoDoCanhoto(salvo) };
  }

  /** Baixa (total ou parcial) dos canhotos que voltaram depois: pelas NFs marcadas ou, sem lista, pela quantidade. */
  async function baixarCanhoto(usuario, idParam, corpo = {}) {
    exigirOperacaoOuGestor(usuario);
    const marca = await t.carimbo(usuario, corpo);
    const atual = await repo.buscarCanhoto(idValido(idParam, 'Registro de canhoto'));
    if (!atual) throw erro(404, 'Registro de canhoto não encontrado.');
    if (atual.status === 'completo') throw erro(400, 'Os canhotos desta viagem já voltaram todos.');

    const esperadas = Array.isArray(atual.numeros_nf) ? atual.numeros_nf : [];
    const jaEntregues = Array.isArray(atual.numeros_nf_entregues) ? atual.numeros_nf_entregues : [];
    let entregues = jaEntregues;
    let qtdEntregue;
    if (esperadas.length) {
      const informadas = corpo.numeros_entregues !== undefined ? extrairNfs(corpo.numeros_entregues) : faltandoDoCanhoto(atual);
      const fora = informadas.filter((n) => !esperadas.includes(n));
      if (fora.length) throw erro(400, `A NF ${fora.join(', ')} não é desta viagem. NFs esperadas: ${esperadas.join(', ')}.`);
      entregues = [...new Set([...jaEntregues, ...informadas])];
      qtdEntregue = Math.min(atual.qtd_total, entregues.length);
    } else {
      const ja = Number(atual.qtd_entregue) || 0;
      const restante = Math.max(0, Number(atual.qtd_total) - ja);
      const temQtd = corpo.qtd_entregue !== undefined && corpo.qtd_entregue !== '';
      const recebidosAgora = temQtd ? Number(corpo.qtd_entregue) : restante;
      if (!Number.isInteger(recebidosAgora) || recebidosAgora < 1 || recebidosAgora > restante) {
        throw erro(400, `Informe uma quantidade recebida válida entre 1 e ${restante}.`);
      }
      qtdEntregue = ja + recebidosAgora;
    }

    const status = qtdEntregue === 0 ? 'pendente' : qtdEntregue >= atual.qtd_total ? 'completo' : 'parcial';
    const recebidoEm = lerDataHora(corpo.recebido_em, 'a data/hora do recebimento', agora());

    const salvo = await repo.atualizarCanhoto(atual.id, {
      numeros_nf_entregues: entregues,
      qtd_entregue: qtdEntregue,
      status,
      recebido_em: qtdEntregue > 0 ? recebidoEm : null,
      recebido_por: qtdEntregue > 0 ? marca.campos.registrado_por_nome : '',
      observacao: textoLimpo(corpo.observacao) || atual.observacao,
      atualizado_em: agora(),
    });
    if (!salvo) throw erro(404, 'Registro de canhoto não encontrado.');
    await t.evento(marca, 'canhoto_baixa', { canhoto_id: atual.id, recebidos: qtdEntregue - (atual.qtd_entregue || 0), faltando: faltandoDoCanhoto(salvo).length });
    return { ...salvo, faltando: faltandoDoCanhoto(salvo) };
  }

  return {
    listarPatio,
    registrarEntradaPatio,
    registrarSaidaPatio,
    listarCanhotos,
    registrarCanhoto,
    baixarCanhoto,
  };
}

module.exports = { criarPatio };
