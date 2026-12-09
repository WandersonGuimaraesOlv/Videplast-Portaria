// Serviço de Frota Interna: veículos, motoristas e viagens com trava de KM, tempo real e vínculo com canhotos NF.
// Saída: o motorista informa as NFs que leva. Chegada: confere os canhotos que voltaram contra essas NFs.
const {
  erro,
  textoLimpo,
  normalizarPlaca,
  lerDataHora,
  calcularMinutos,
  interpretarDocumentoOuChaveNfe,
  extrairNfs,
  idValido,
  formatarDataHoraBrasilia,
} = require('../shared');
const { exigirOperacaoOuGestor, exigirGestor, exigirLeitura } = require('../identidade');

const TIPOS_VEICULO = ['caminhao', 'carreta', 'utilitario', 'leve', 'outro'];
const SITUACOES_VEICULO = ['no_patio', 'em_viagem', 'manutencao', 'inativo'];
const TIPOS_VIAGEM = ['entrega', 'manutencao', 'administrativo'];

/** O que falta voltar de um canhoto (lista de NFs ou, sem lista, só a quantidade). */
function faltandoDoCanhoto(c) {
  const esperadas = Array.isArray(c.numeros_nf) ? c.numeros_nf : [];
  const entregues = new Set(Array.isArray(c.numeros_nf_entregues) ? c.numeros_nf_entregues : []);
  return esperadas.filter((n) => !entregues.has(n));
}

function criarFrota({ repo, filial = 1005, turnos, agora = () => new Date().toISOString() }) {
  const semTurno = { carimbo: async (u) => ({ turno: null, campos: { turno_id: null, registrado_por_cracha: u.cracha, registrado_por_nome: u.nome || u.cracha, registrado_por_funcao: '' } }), evento: async () => {} };
  const t = turnos || semTurno;

  async function listarTudo(usuario) {
    exigirLeitura(usuario, 'frota');
    const [veiculos, motoristas, viagens, canhotosPendentes] = await Promise.all([
      repo.listarVeiculos(),
      repo.listarMotoristas(),
      repo.listarViagens({ limite: 3000 }),
      repo.listarCanhotos({ status: 'pendentes', limite: 5000 }),
    ]);

    // Canhotos faltantes de cada motorista, para alertar na guarita
    const pendenciasMotorista = {};
    for (const c of canhotosPendentes) {
      const chave = textoLimpo(c.motorista_nome).toUpperCase();
      if (!chave) continue;
      const faltam = Math.max(0, Number(c.qtd_total || 1) - Number(c.qtd_entregue || 0));
      pendenciasMotorista[chave] = (pendenciasMotorista[chave] || 0) + faltam;
    }
    // Canhoto da viagem junto (NFs esperadas e as que faltam), para a conferência na chegada
    const canhotoDaViagem = new Map(canhotosPendentes.filter((c) => c.viagem_id).map((c) => [c.viagem_id, { ...c, faltando: faltandoDoCanhoto(c) }]));
    const viagensComCanhoto = viagens.map((v) => (canhotoDaViagem.has(v.id) ? { ...v, canhoto: canhotoDaViagem.get(v.id) } : v));

    // Expedição só consulta: sem telefones nem observações dos motoristas
    const motoristasVisiveis = usuario.gestor || usuario.operador ? motoristas : motoristas.map((m) => ({ id: m.id, nome: m.nome, ativo: m.ativo }));
    return { veiculos, motoristas: motoristasVisiveis, viagens: viagensComCanhoto, pendenciasMotorista };
  }

  async function salvarVeiculo(usuario, corpo) {
    exigirGestor(usuario);
    const placa = normalizarPlaca(corpo.placa, true);
    const atual = await repo.buscarVeiculo(placa);
    // Campo vazio ou não enviado não apaga o que já está cadastrado
    const texto = (campo) => (textoLimpo(corpo[campo]) || (atual ? atual[campo] || '' : ''));
    const tipo = TIPOS_VEICULO.includes(corpo.tipo) ? corpo.tipo : atual ? atual.tipo : 'caminhao';
    const situacaoPedida = SITUACOES_VEICULO.includes(corpo.situacao) ? corpo.situacao : atual ? atual.situacao : 'no_patio';
    let kmInformado = corpo.ultimo_km === undefined || corpo.ultimo_km === '' || corpo.ultimo_km === null ? null : Number(corpo.ultimo_km);
    if (atual && kmInformado === 0) kmInformado = null; // formulário com 0 = não mexer no KM
    if (kmInformado !== null && (!Number.isInteger(kmInformado) || kmInformado < 0)) {
      throw erro(400, 'O KM atual do veículo deve ser um número inteiro maior ou igual a zero.');
    }
    const ultimoKm = atual ? Math.max(atual.ultimo_km || 0, kmInformado || 0) : kmInformado || 0;
    if (atual && kmInformado !== null && kmInformado < (atual.ultimo_km || 0) && !textoLimpo(corpo.motivo)) {
      throw erro(400, `O KM informado (${kmInformado}) é menor que o último KM da placa (${atual.ultimo_km}). Para corrigir o hodômetro, informe o motivo.`);
    }
    const kmFinal = atual && kmInformado !== null && kmInformado < (atual.ultimo_km || 0) ? kmInformado : ultimoKm;

    let situacao = situacaoPedida;
    if (atual && atual.situacao === 'em_viagem') {
      const aberta = await repo.buscarViagemAbertaPorPlaca(placa);
      if (aberta && situacaoPedida !== 'em_viagem') {
        throw erro(400, `O veículo ${placa} possui uma viagem em aberto (#${aberta.id}). Registre a chegada antes de mudar a situação.`);
      }
      if (aberta) situacao = 'em_viagem';
    }
    if (situacao === 'em_viagem' && !(atual && atual.situacao === 'em_viagem')) situacao = atual ? atual.situacao : 'no_patio';

    const salvo = await repo.salvarVeiculo(
      {
        placa,
        descricao: texto('descricao'),
        tipo,
        ultimo_km: kmFinal,
        situacao,
        motorista_padrao: (textoLimpo(corpo.motorista_padrao) || (atual ? atual.motorista_padrao || '' : '')).toUpperCase(),
        filial,
        observacao: texto('observacao'),
        atualizado_em: agora(),
        atualizado_por: usuario.cracha,
      },
      Boolean(atual)
    );

    await repo.registrarHistorico({
      modulo: 'frota_veiculo',
      chave: placa,
      acao: atual ? 'atualizou_veiculo' : 'cadastrou_veiculo',
      mudancas: [
        { campo: 'ultimo_km', antes: atual ? atual.ultimo_km : null, depois: salvo.ultimo_km },
        { campo: 'situacao', antes: atual ? atual.situacao : null, depois: salvo.situacao },
      ],
      motivo: textoLimpo(corpo.motivo),
      quem_cracha: usuario.cracha,
      quem_nome: usuario.nome,
      quando: agora(),
    });

    return salvo;
  }

  async function excluirVeiculo(usuario, placaParam, motivo) {
    exigirGestor(usuario);
    const placa = normalizarPlaca(placaParam, true);
    const viagens = await repo.listarViagens({ placa, limite: 1 });
    if (viagens.length > 0) {
      throw erro(400, `Não é possível excluir a placa ${placa} porque já existem viagens registradas para ela. Marque o veículo como inativo.`);
    }
    await repo.excluirVeiculo(placa);
    await repo.registrarHistorico({
      modulo: 'frota_veiculo',
      chave: placa,
      acao: 'excluiu_veiculo',
      motivo: textoLimpo(motivo),
      quem_cracha: usuario.cracha,
      quem_nome: usuario.nome,
      quando: agora(),
    });
  }

  async function salvarMotorista(usuario, corpo, idParam = null) {
    exigirGestor(usuario);
    const nome = textoLimpo(corpo.nome).toUpperCase();
    if (!nome) throw erro(400, 'Informe o nome do motorista.');
    const dados = {
      cracha: textoLimpo(corpo.cracha),
      nome,
      telefone: textoLimpo(corpo.telefone),
      cnh_validade: textoLimpo(corpo.cnh_validade) || null,
      ativo: corpo.ativo !== false,
      observacao: textoLimpo(corpo.observacao),
    };
    if (idParam) {
      const atualizado = await repo.atualizarMotorista(idValido(idParam, 'Motorista'), dados);
      if (!atualizado) throw erro(404, 'Motorista não encontrado.');
      return atualizado;
    }
    return repo.inserirMotorista(dados);
  }

  async function excluirMotorista(usuario, idParam) {
    exigirGestor(usuario);
    await repo.excluirMotorista(idValido(idParam, 'Motorista'));
  }

  async function registrarSaida(usuario, corpo) {
    exigirOperacaoOuGestor(usuario);
    const marca = await t.carimbo(usuario, corpo);
    const placa = normalizarPlaca(corpo.placa, true);
    const veiculo = await repo.buscarVeiculo(placa);
    if (!veiculo) throw erro(404, `A placa ${placa} não está cadastrada na frota.`);
    if (veiculo.situacao === 'inativo') throw erro(400, `O veículo ${placa} está inativo.`);
    if (veiculo.situacao === 'manutencao' && corpo.tipo_viagem !== 'manutencao') {
      throw erro(400, `O veículo ${placa} está em manutenção. Para levá-lo à oficina, escolha a viagem do tipo manutenção.`);
    }

    const aberta = await repo.buscarViagemAbertaPorPlaca(placa);
    if (aberta) {
      throw erro(400, `A placa ${placa} já está na rua desde ${formatarDataHoraBrasilia(aberta.saida_em)} com ${aberta.motorista_nome}. Registre a chegada antes de abrir nova saída.`);
    }

    const motoristaNome = textoLimpo(corpo.motorista_nome).toUpperCase();
    if (!motoristaNome) throw erro(400, 'Informe o nome do motorista.');

    // Confere se o motorista já não está com outro veículo em viagem aberta
    const abertas = await repo.listarViagens({ status: 'aberta', limite: 500 });
    const outraDoMotorista = abertas.find((v) => v.motorista_nome.toUpperCase() === motoristaNome);
    if (outraDoMotorista) {
      throw erro(400, `O motorista ${motoristaNome} já consta em viagem aberta com a placa ${outraDoMotorista.placa}.`);
    }

    const tipoViagem = TIPOS_VIAGEM.includes(corpo.tipo_viagem) ? corpo.tipo_viagem : 'entrega';
    const docExtraido = interpretarDocumentoOuChaveNfe(corpo.documento);
    // NFs que saem com o motorista (campo NF da saída); a chave de 44 dígitos no documento também conta
    const numerosNf = extrairNfs(corpo.numeros_nf);
    if (docExtraido.chaveNfe && !numerosNf.includes(docExtraido.documento)) numerosNf.push(docExtraido.documento);
    if (tipoViagem === 'entrega' && !docExtraido.documento && !numerosNf.length) {
      throw erro(400, 'Informe as NFs (ou o documento/romaneio) da saída de entrega.');
    }

    const cliente = textoLimpo(corpo.cliente).toUpperCase();
    const destino = textoLimpo(corpo.destino).toUpperCase();
    if (!cliente) throw erro(400, 'Informe o cliente ou local (ex.: BRF S.A, LAVA JATO, OFICINA).');
    if (!destino) throw erro(400, 'Informe a cidade/destino.');

    const kmSaida = Number(corpo.km_saida);
    if (!Number.isInteger(kmSaida) || kmSaida < 0) {
      throw erro(400, 'Informe um KM de saída inteiro válido.');
    }

    const divergenciaKmMotivo = textoLimpo(corpo.divergencia_km_motivo);
    if (kmSaida < veiculo.ultimo_km && !divergenciaKmMotivo) {
      throw erro(
        400,
        `O KM de saída (${kmSaida}) é menor que o último KM registrado da placa ${placa} (${veiculo.ultimo_km}). Confira o hodômetro ou informe o motivo da divergência.`
      );
    }

    const saidaEm = lerDataHora(corpo.saida_em, 'a data/hora de saída', agora());
    const portariaSaida = textoLimpo(corpo.portaria_saida) || marca.campos.registrado_por_nome || usuario.nome || usuario.cracha;

    const viagem = await repo.inserirViagem({
      placa,
      tipo_viagem: tipoViagem,
      documento: docExtraido.documento || numerosNf.join(' / '),
      numeros_nf: numerosNf,
      motorista_nome: motoristaNome,
      motorista_cracha: textoLimpo(corpo.motorista_cracha),
      cliente,
      destino,
      saida_em: saidaEm,
      km_saida: kmSaida,
      status: 'aberta',
      portaria_saida: portariaSaida,
      divergencia_km_motivo: divergenciaKmMotivo,
      observacao: textoLimpo(corpo.observacao),
      ...marca.campos,
      criado_por: usuario.cracha,
      criado_em: agora(),
      atualizado_por: usuario.cracha,
      atualizado_em: agora(),
    });

    await repo.salvarVeiculo(
      {
        ...veiculo,
        situacao: 'em_viagem',
        ultimo_km: Math.max(veiculo.ultimo_km, kmSaida),
        atualizado_em: agora(),
        atualizado_por: usuario.cracha,
      },
      true
    );

    // Controle de canhoto: um por viagem de entrega, com a lista de NFs que precisam voltar assinadas
    let canhoto = null;
    if (tipoViagem === 'entrega' && corpo.gerar_canhoto !== false && (numerosNf.length || docExtraido.documento)) {
      const qtdCanhotos = numerosNf.length || Math.max(1, Number(corpo.qtd_canhotos) || 1);
      canhoto = await repo.inserirCanhoto({
        viagem_id: viagem.id,
        documento: docExtraido.documento || numerosNf.join(' / '),
        chave_nfe: docExtraido.chaveNfe,
        numeros_nf: numerosNf,
        numeros_nf_entregues: [],
        placa,
        motorista_nome: motoristaNome,
        cliente,
        qtd_total: qtdCanhotos,
        qtd_entregue: 0,
        status: 'pendente',
        ...marca.campos,
        criado_por: usuario.cracha,
        criado_em: agora(),
        atualizado_em: agora(),
      });
    }

    await t.evento(marca, 'frota_saida', { viagem_id: viagem.id, placa, motorista: motoristaNome, nfs: numerosNf.length });
    return { viagem, canhoto };
  }

  async function registrarChegada(usuario, idParam, corpo) {
    exigirOperacaoOuGestor(usuario);
    const marca = await t.carimbo(usuario, corpo);
    const viagem = await repo.buscarViagem(idValido(idParam, 'Viagem'));
    if (!viagem) throw erro(404, 'Viagem não encontrada.');
    if (viagem.status !== 'aberta') throw erro(400, 'Esta viagem já foi encerrada ou cancelada.');

    const chegadaEm = lerDataHora(corpo.chegada_em, 'a data/hora de chegada', agora());
    if (new Date(chegadaEm).getTime() < new Date(viagem.saida_em).getTime()) {
      throw erro(400, 'A data/hora de chegada não pode ser anterior à data/hora de saída.');
    }

    const kmChegada = Number(corpo.km_chegada);
    if (!Number.isInteger(kmChegada) || kmChegada < viagem.km_saida) {
      throw erro(
        400,
        `O KM de chegada (${corpo.km_chegada ?? ''}) não pode ser menor que o KM de saída (${viagem.km_saida}). Isso evita KM rodado negativo.`
      );
    }

    const kmRodados = kmChegada - viagem.km_saida;
    const minutosGastos = calcularMinutos(viagem.saida_em, chegadaEm);
    const portariaChegada = textoLimpo(corpo.portaria_chegada) || marca.campos.registrado_por_nome || usuario.nome || usuario.cracha;

    const atualizada = await repo.atualizarViagem(viagem.id, {
      chegada_em: chegadaEm,
      km_chegada: kmChegada,
      km_rodados: kmRodados,
      minutos_gastos: minutosGastos,
      status: 'concluida',
      portaria_chegada: portariaChegada,
      observacao: textoLimpo(corpo.observacao) || viagem.observacao,
      atualizado_por: usuario.cracha,
      atualizado_em: agora(),
    });
    if (!atualizada) throw erro(404, 'Viagem não encontrada.');

    const veiculo = await repo.buscarVeiculo(viagem.placa);
    if (veiculo) {
      await repo.salvarVeiculo(
        {
          ...veiculo,
          situacao: veiculo.situacao === 'em_viagem' ? 'no_patio' : veiculo.situacao,
          ultimo_km: Math.max(veiculo.ultimo_km, kmChegada),
          atualizado_em: agora(),
          atualizado_por: usuario.cracha,
        },
        true
      );
    }

    // Conferência dos canhotos: NFs que saíram x canhotos que voltaram
    let conferencia = null;
    const canhotos = (await repo.listarCanhotos({ limite: 5000 })).filter((c) => Number(c.viagem_id) === Number(viagem.id));
    const canhoto = canhotos[0] || null;
    if (canhoto) {
      const esperadas = Array.isArray(canhoto.numeros_nf) ? canhoto.numeros_nf : [];
      const recebidasInformadas = extrairNfs(corpo.canhotos_recebidos);
      const jaEntregues = Array.isArray(canhoto.numeros_nf_entregues) ? canhoto.numeros_nf_entregues : [];
      let qtdEntregue;
      let entregues;
      if (esperadas.length) {
        entregues = [...new Set([...jaEntregues, ...recebidasInformadas.filter((n) => esperadas.includes(n))])];
        qtdEntregue = Math.min(canhoto.qtd_total, entregues.length);
      } else {
        entregues = [...new Set([...jaEntregues, ...recebidasInformadas])];
        const temInputQtd = corpo.qtd_canhotos_recebidos !== undefined && corpo.qtd_canhotos_recebidos !== '';
        const delta = temInputQtd ? Number(corpo.qtd_canhotos_recebidos) : recebidasInformadas.length;
        const somado = (Number(canhoto.qtd_entregue) || 0) + (Number.isInteger(delta) && delta > 0 ? delta : 0);
        qtdEntregue = Math.max(Number(canhoto.qtd_entregue) || 0, Math.min(canhoto.qtd_total, somado));
      }
      const status = qtdEntregue === 0 ? 'pendente' : qtdEntregue >= canhoto.qtd_total ? 'completo' : 'parcial';
      const atualizado = await repo.atualizarCanhoto(canhoto.id, {
        numeros_nf_entregues: entregues,
        qtd_entregue: qtdEntregue,
        status,
        recebido_em: qtdEntregue > 0 ? chegadaEm : null,
        recebido_por: qtdEntregue > 0 ? marca.campos.registrado_por_nome : '',
        observacao: textoLimpo(corpo.canhotos_observacao) || canhoto.observacao,
        atualizado_em: agora(),
      });
      const faltando = esperadas.filter((n) => !entregues.includes(n));
      const extras = recebidasInformadas.filter((n) => !esperadas.includes(n));
      conferencia = {
        canhoto_id: canhoto.id,
        esperadas,
        recebidas: entregues,
        faltando,
        extras: esperadas.length ? extras : [],
        qtd_total: canhoto.qtd_total,
        qtd_entregue: qtdEntregue,
        qtd_faltando: Math.max(0, canhoto.qtd_total - qtdEntregue),
        por_quantidade: esperadas.length === 0,
        status: atualizado ? atualizado.status : status,
        ok: status === 'completo' && !(esperadas.length && extras.length),
      };
      if (qtdEntregue > 0) await t.evento(marca, 'canhoto_baixa', { canhoto_id: canhoto.id, recebidos: qtdEntregue, faltando: faltando.length });
    }

    await t.evento(marca, 'frota_chegada', { viagem_id: viagem.id, placa: viagem.placa, km_rodados: kmRodados });
    return { viagem: atualizada, conferencia };
  }

  async function cancelarViagem(usuario, idParam, motivo) {
    exigirGestor(usuario);
    const motivoLimpo = textoLimpo(motivo);
    if (!motivoLimpo) throw erro(400, 'Informe o motivo para cancelar o registro da viagem.');

    const viagem = await repo.buscarViagem(idValido(idParam, 'Viagem'));
    if (!viagem) throw erro(404, 'Viagem não encontrada.');
    if (viagem.status === 'cancelada') throw erro(400, 'A viagem já está cancelada.');

    const atualizada = await repo.atualizarViagem(viagem.id, {
      status: 'cancelada',
      atualizado_por: usuario.cracha,
      atualizado_em: agora(),
    });

    if (viagem.status === 'aberta') {
      const veiculo = await repo.buscarVeiculo(viagem.placa);
      if (veiculo && veiculo.situacao === 'em_viagem') {
        await repo.salvarVeiculo({ ...veiculo, situacao: 'no_patio', atualizado_em: agora(), atualizado_por: usuario.cracha }, true);
      }
    }

    await repo.registrarHistorico({
      modulo: 'frota_viagem',
      chave: String(viagem.id),
      acao: 'cancelou_viagem',
      mudancas: [{ campo: 'status', antes: viagem.status, depois: 'cancelada' }],
      motivo: motivoLimpo,
      quem_cracha: usuario.cracha,
      quem_nome: usuario.nome,
      quando: agora(),
    });

    return atualizada;
  }

  return {
    listarTudo,
    salvarVeiculo,
    excluirVeiculo,
    salvarMotorista,
    excluirMotorista,
    registrarSaida,
    registrarChegada,
    cancelarViagem,
  };
}

module.exports = { criarFrota, faltandoDoCanhoto };
