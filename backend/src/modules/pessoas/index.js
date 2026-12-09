// Serviço de Colaboradores e Exceções: Funcionários fora de horário (dupla batida + crachá provisório),
// Controle de Vestiário, Funcionários saindo de uniforme e Táxi (passageiros com Centro de Custo para o rateio).
const { erro, textoLimpo, placaLivre, lerDataHora, idValido } = require('../shared');
const { exigirOperacaoOuGestor, exigirLeitura } = require('../identidade');

const TIPOS_REGISTRO = ['fora_horario', 'vestiario', 'uniforme', 'taxi'];
const SENTIDOS = ['', 'entrada', 'saida'];
const CANAIS = ['', 'whatsapp', 'email', 'pessoalmente', 'telefone', 'outro'];
const MOTIVOS = ['', 'bloqueio_horario', 'pagando_horas', 'sem_cracha', 'esqueceu_cracha', 'curso_treinamento', 'outro'];

function criarPessoas({ repo, obterCadastro, turnos, agora = () => new Date().toISOString() }) {
  const t = turnos || { carimbo: async (u) => ({ turno: null, campos: { turno_id: null, registrado_por_cracha: u.cracha, registrado_por_nome: u.nome || u.cracha, registrado_por_funcao: '' } }), evento: async () => {} };

  async function validarSetorECentroCusto(ccBruto, setorBruto, obrigatorioCc = false) {
    const cadastro = await obterCadastro();
    const codigo = cadastro.ajustarUnidade(ccBruto);
    let item = codigo ? cadastro.buscar(codigo) : null;

    if (!item && !codigo && setorBruto) {
      const correspondentes = cadastro.buscarPorNome(setorBruto);
      if (correspondentes.length === 1) item = correspondentes[0];
    }

    if (codigo && !item) {
      const sugestoes = cadastro.sugerirParaCodigo(ccBruto);
      const dica = sugestoes.length ? ` Você quis dizer ${sugestoes[0].codigo}?` : '';
      throw erro(400, `Centro de custo "${ccBruto}" não existe no cadastro da filial.${dica}`);
    }

    if (obrigatorioCc && !item) {
      throw erro(400, 'Selecione um Centro de Custo válido para o rateio.');
    }

    return {
      centroCusto: item ? item.codigo : '',
      setor: textoLimpo(setorBruto) || (item ? item.nome : ''),
    };
  }

  async function listar(usuario, filtros = {}) {
    exigirLeitura(usuario, 'pessoas');
    return repo.listarRegistrosPessoas({
      tipo: textoLimpo(filtros.tipo),
      status: textoLimpo(filtros.status),
      limite: 3000,
    });
  }

  /** Um passageiro do táxi: crachá (busca nome e setor na base), nome, setor e CC (obrigatório para o rateio). */
  async function lerPassageiro(p) {
    const cracha = textoLimpo(p.cracha);
    const pessoa = cracha ? await repo.buscarCracha(cracha).catch(() => null) : null;
    const nome = (textoLimpo(p.nome) || (pessoa ? pessoa.nome : '')).toUpperCase();
    if (!nome) throw erro(400, 'Informe o nome de cada passageiro do táxi.');
    const setorInicial = textoLimpo(p.setor) || (pessoa ? pessoa.setor : '');
    const ccInicial = textoLimpo(p.centro_custo) || (pessoa && pessoa.centro_custo) || '';
    const { centroCusto, setor } = await validarSetorECentroCusto(ccInicial, setorInicial, true);
    return { cracha, nome, setor, centro_custo: centroCusto };
  }

  async function registrar(usuario, corpo) {
    exigirOperacaoOuGestor(usuario);
    const marca = await t.carimbo(usuario, corpo);
    const tipo = TIPOS_REGISTRO.includes(corpo.tipo) ? corpo.tipo : '';
    if (!tipo) throw erro(400, 'Informe o tipo de controle (Fora de Horário, Vestiário, Uniforme ou Táxi).');

    const motivoCategoria = MOTIVOS.includes(corpo.motivo_categoria) ? corpo.motivo_categoria : '';
    const semCracha = motivoCategoria === 'sem_cracha' || motivoCategoria === 'esqueceu_cracha';

    // Táxi: um ou mais passageiros; o primeiro também fica nos campos principais
    let passageiros = [];
    if (tipo === 'taxi') {
      const lista = Array.isArray(corpo.passageiros) && corpo.passageiros.length
        ? corpo.passageiros
        : [{ cracha: corpo.cracha, nome: corpo.nome_colaborador, setor: corpo.setor, centro_custo: corpo.centro_custo }];
      if (lista.length > 6) throw erro(400, 'No máximo 6 passageiros por corrida.');
      for (const p of lista) passageiros.push(await lerPassageiro(p || {}));
    }

    const cracha = tipo === 'taxi' ? passageiros[0].cracha : textoLimpo(corpo.cracha);
    if (!cracha && !semCracha && tipo !== 'taxi') throw erro(400, 'Informe ou bipe o crachá do colaborador (ou escolha o motivo "sem crachá").');

    const cadastroCracha = cracha ? await repo.buscarCracha(cracha).catch(() => null) : null;
    const nomeColaborador = tipo === 'taxi'
      ? passageiros[0].nome
      : textoLimpo(corpo.nome_colaborador).toUpperCase() || (cadastroCracha ? cadastroCracha.nome.toUpperCase() : '');
    if (!nomeColaborador) throw erro(400, 'Informe o nome do colaborador.');

    let centroCusto = '';
    let setor = '';
    if (tipo === 'taxi') {
      centroCusto = passageiros[0].centro_custo;
      setor = passageiros[0].setor;
    } else {
      const setorInicial = textoLimpo(corpo.setor) || (cadastroCracha ? cadastroCracha.setor : '');
      const ccInicial = textoLimpo(corpo.centro_custo) || (cadastroCracha && cadastroCracha.centro_custo) || '';
      ({ centroCusto, setor } = await validarSetorECentroCusto(ccInicial, setorInicial, false));
      if (!setor && !centroCusto) throw erro(400, 'Informe o setor ou centro de custo do colaborador.');
    }

    const autorizador = textoLimpo(corpo.autorizador).toUpperCase();
    if ((tipo === 'fora_horario' || tipo === 'taxi') && !autorizador) {
      throw erro(400, 'Informe quem autorizou o acesso/corrida.');
    }

    const crachaProvisorio = textoLimpo(corpo.cracha_provisorio);
    if (tipo === 'fora_horario' && crachaProvisorio && !corpo.dupla_batida_confirmada) {
      throw erro(400, 'Na entrega de crachá provisório da portaria, confirme a orientação de dupla batida (crachá próprio + provisório).');
    }

    if (tipo === 'uniforme' && !textoLimpo(corpo.tipo_vestimenta)) {
      throw erro(400, 'Informe o tipo de vestimenta/uniforme (ex.: Camisa, Calça, Blusa, Conjunto).');
    }

    let taxiValor = null;
    let taxiPlaca = textoLimpo(corpo.taxi_empresa_placa).toUpperCase();
    if (tipo === 'taxi') {
      if (!textoLimpo(corpo.taxi_origem) || !textoLimpo(corpo.taxi_destino)) {
        throw erro(400, 'Informe a origem e o destino da corrida de táxi.');
      }
      const bruto = String(corpo.taxi_valor ?? '').trim();
      if (bruto !== '') {
        const valor = Number(bruto.replace(/\./g, '').replace(',', '.'));
        if (!Number.isFinite(valor) || valor < 0) throw erro(400, 'Valor da corrida inválido.');
        taxiValor = Math.round(valor * 100) / 100;
      }
      if (corpo.placa_taxi) taxiPlaca = placaLivre(corpo.placa_taxi);
    }

    const entradaEm = lerDataHora(corpo.entrada_em, 'a data/hora do registro', agora());
    // Só o crachá provisório da portaria fica em aberto até ser devolvido; o resto é registro de um momento
    const ficaAberto = tipo === 'fora_horario' && Boolean(crachaProvisorio);
    const confirmada = corpo.autorizacao_confirmada === true || corpo.autorizacao_confirmada === 'sim' ? true
      : corpo.autorizacao_confirmada === false || corpo.autorizacao_confirmada === 'nao' ? false : null;

    const salvo = await repo.inserirRegistroPessoa({
      tipo,
      cracha: cracha || '',
      nome_colaborador: nomeColaborador,
      setor,
      centro_custo: centroCusto,
      autorizador,
      autorizacao_canal: CANAIS.includes(corpo.autorizacao_canal) ? corpo.autorizacao_canal : '',
      autorizacao_confirmada: confirmada,
      sentido: SENTIDOS.includes(corpo.sentido) ? corpo.sentido : '',
      motivo_categoria: motivoCategoria,
      cracha_provisorio: crachaProvisorio,
      dupla_batida_confirmada: Boolean(corpo.dupla_batida_confirmada),
      motivo: textoLimpo(corpo.motivo),
      tipo_vestimenta: textoLimpo(corpo.tipo_vestimenta).toUpperCase(),
      taxi_empresa_placa: taxiPlaca,
      taxi_origem: textoLimpo(corpo.taxi_origem).toUpperCase(),
      taxi_destino: textoLimpo(corpo.taxi_destino).toUpperCase(),
      taxi_valor: taxiValor,
      passageiros,
      entrada_em: entradaEm,
      saida_baixa_em: ficaAberto ? null : entradaEm,
      status: ficaAberto ? 'aberto' : 'concluido',
      portaria: textoLimpo(corpo.portaria) || marca.campos.registrado_por_nome,
      observacao: textoLimpo(corpo.observacao),
      ...marca.campos,
      criado_por: usuario.cracha,
      criado_em: agora(),
      atualizado_em: agora(),
    });
    await t.evento(marca, 'pessoa_registro', { registro_id: salvo.id, tipo, passageiros: passageiros.length || 1 });
    return salvo;
  }

  async function concluir(usuario, idParam, corpo = {}) {
    exigirOperacaoOuGestor(usuario);
    const marca = await t.carimbo(usuario, corpo);
    const atual = await repo.buscarRegistroPessoa(idValido(idParam, 'Registro'));
    if (!atual) throw erro(404, 'Registro não encontrado.');
    if (atual.status === 'concluido') throw erro(400, 'Este registro já foi baixado.');

    const baixaEm = lerDataHora(corpo.saida_baixa_em, 'a data/hora de baixa/saída', agora());
    if (new Date(baixaEm).getTime() < new Date(atual.entrada_em).getTime()) {
      throw erro(400, 'O horário de devolução/saída não pode ser anterior à entrada.');
    }

    const salvo = await repo.atualizarRegistroPessoa(atual.id, {
      saida_baixa_em: baixaEm,
      status: 'concluido',
      observacao: textoLimpo(corpo.observacao) || atual.observacao,
      atualizado_em: agora(),
    });
    await t.evento(marca, 'pessoa_baixa', { registro_id: atual.id, tipo: atual.tipo });
    return salvo;
  }

  return { listar, registrar, concluir };
}

module.exports = { criarPessoas };
