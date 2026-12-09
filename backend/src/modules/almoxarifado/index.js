// Serviço de Retirada de Material no Almoxarifado fora de expediente, com fila de conferência/baixa no SAP.
// O perfil "almoxarifado" consulta, exporta só estas retiradas e confirma a baixa no SAP.
const XLSX = require('xlsx');
const { erro, textoLimpo, lerDataHora, idValido, intervaloDoMes, formatarDataHoraBrasilia } = require('../shared');
const { exigirOperacaoOuGestor, exigirLeitura } = require('../identidade');

/**
 * Quantidade escrita do jeito da guarita: "2", "2 UN", "1,5 KG", "7.760 Kg".
 * Ponto seguido de 3 dígitos é separador de milhar (7.760 = 7760); vírgula é decimal.
 */
function lerQuantidade(bruto, unidadePadrao = '') {
  const texto = textoLimpo(bruto);
  const m = /^([\d.,]+)\s*([A-Za-zÀ-ú.]*)$/.exec(texto);
  if (!m) return { quantidade: NaN, unidade: unidadePadrao, texto };
  let numero = m[1];
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(numero)) numero = numero.replace(/\./g, '').replace(',', '.');
  else numero = numero.replace(',', '.');
  const unidadeTexto = (m[2] || '').replace(/\./g, '').toUpperCase();
  const unidade = { UNID: 'UN', UNIDADE: 'UN', UNIDADES: 'UN', UND: 'UN', PC: 'PC', PCS: 'PC', PÇ: 'PC', KG: 'KG', KGS: 'KG', M: 'M', MT: 'M', MTS: 'M', L: 'L', LT: 'L', LTS: 'L', CX: 'CX' }[unidadeTexto] || unidadeTexto || unidadePadrao;
  return { quantidade: Number(numero), unidade, texto };
}

function criarAlmoxarifado({ repo, obterCadastro, turnos, filial = 1005, agora = () => new Date().toISOString() }) {
  const t = turnos || { carimbo: async (u) => ({ turno: null, campos: { turno_id: null, registrado_por_cracha: u.cracha, registrado_por_nome: u.nome || u.cracha, registrado_por_funcao: '' } }), evento: async () => {} };

  async function listar(usuario, filtros = {}) {
    exigirLeitura(usuario, 'almoxarifado');
    const periodo = intervaloDoMes(filtros.mes);
    return repo.listarAlmoxarifado({
      statusSap: textoLimpo(filtros.status_sap),
      desde: periodo ? periodo.desde : '',
      ate: periodo ? periodo.ate : '',
      limite: 5000,
    });
  }

  async function registrarRetirada(usuario, corpo) {
    exigirOperacaoOuGestor(usuario);
    const marca = await t.carimbo(usuario, corpo);
    const codigoMaterial = textoLimpo(corpo.codigo_material).toUpperCase() || 'SEM CODIGO';

    const descricaoMaterial = textoLimpo(corpo.descricao_material).toUpperCase();
    if (!descricaoMaterial) throw erro(400, 'Informe a descrição do material retirado.');

    const qtd = lerQuantidade(corpo.quantidade, textoLimpo(corpo.unidade_medida).toUpperCase() || 'UN');
    if (!Number.isFinite(qtd.quantidade) || qtd.quantidade <= 0) {
      throw erro(400, 'Informe uma quantidade maior que zero (ex.: 2, 2 UN, 1,5 KG).');
    }

    const maquinaEquipamento = textoLimpo(corpo.maquina_equipamento).toUpperCase();
    if (!maquinaEquipamento) throw erro(400, 'Informe a máquina ou equipamento onde o material será aplicado.');

    const solicitanteCracha = textoLimpo(corpo.solicitante_cracha);
    if (!solicitanteCracha) throw erro(400, 'Informe o crachá do solicitante.');

    const pessoa = await repo.buscarCracha(solicitanteCracha).catch(() => null);
    const solicitanteNome = textoLimpo(corpo.solicitante_nome).toUpperCase() || (pessoa ? pessoa.nome.toUpperCase() : '');
    if (!solicitanteNome) throw erro(400, 'Informe o nome do solicitante.');

    const cadastro = await obterCadastro();
    const codigoCc = cadastro.ajustarUnidade(corpo.centro_custo);
    let itemCc = codigoCc ? cadastro.buscar(codigoCc) : null;
    const setorBruto = textoLimpo(corpo.setor);
    if (!itemCc && !codigoCc && setorBruto) {
      const porSetor = cadastro.buscarPorNome(setorBruto);
      if (porSetor.length === 1) itemCc = porSetor[0];
    }
    if (codigoCc && !itemCc) {
      throw erro(400, `Centro de custo "${corpo.centro_custo}" não encontrado no cadastro da unidade.`);
    }
    const setor = setorBruto || (itemCc ? itemCc.nome : '');
    if (!setor) throw erro(400, 'Informe o setor onde o material será usado.');

    const retiradoEm = lerDataHora(corpo.retirado_em, 'a data/hora da retirada', agora());

    const salvo = await repo.inserirAlmoxarifado({
      codigo_material: codigoMaterial,
      descricao_material: descricaoMaterial,
      quantidade: qtd.quantidade,
      quantidade_texto: qtd.texto,
      unidade_medida: qtd.unidade || 'UN',
      maquina_equipamento: maquinaEquipamento,
      setor,
      setor_solicitante: textoLimpo(corpo.setor_solicitante) || (pessoa ? pessoa.setor : ''),
      centro_custo: itemCc ? itemCc.codigo : '',
      solicitante_cracha: solicitanteCracha,
      solicitante_nome: solicitanteNome,
      autorizador: textoLimpo(corpo.autorizador).toUpperCase(),
      nota_sap: textoLimpo(corpo.nota_sap).toUpperCase(),
      retirado_em: retiradoEm,
      baixa_sap_status: 'pendente',
      portaria: textoLimpo(corpo.portaria) || marca.campos.registrado_por_nome,
      observacao: textoLimpo(corpo.observacao),
      ...marca.campos,
      criado_por: usuario.cracha,
      criado_em: agora(),
    });
    await t.evento(marca, 'almox_retirada', { retirada_id: salvo.id, material: codigoMaterial });
    return salvo;
  }

  async function confirmarBaixaSap(usuario, idParam, corpo = {}) {
    // Quem lança no SAP: a TI ou o almoxarifado (perfil, ou supervisor do CC do almoxarifado central)
    const podeDarBaixa = usuario.gestor || usuario.almoxarifado || usuario.ccs.includes(`${filial}PAUX53`);
    if (!podeDarBaixa) throw erro(403, 'Só o almoxarifado ou a TI confirmam a baixa no SAP.');

    const item = await repo.buscarAlmoxarifado(idValido(idParam, 'Retirada'));
    if (!item) throw erro(404, 'Retirada de almoxarifado não encontrada.');
    if (item.baixa_sap_status === 'lancado_sap') {
      throw erro(400, `Esta retirada já foi lançada no SAP (documento ${item.baixa_sap_documento}, por ${item.baixa_sap_por}).`);
    }

    const docSap = textoLimpo(corpo.baixa_sap_documento).toUpperCase();
    if (!docSap) throw erro(400, 'Informe o número da reserva/documento lançado no SAP.');

    const atualizado = await repo.atualizarAlmoxarifado(item.id, {
      baixa_sap_status: 'lancado_sap',
      baixa_sap_documento: docSap,
      baixa_sap_por: usuario.nome || usuario.cracha,
      baixa_sap_em: agora(),
    });

    await repo.registrarHistorico({
      modulo: 'almoxarifado',
      chave: String(item.id),
      acao: 'confirmou_baixa_sap',
      mudancas: [{ campo: 'baixa_sap_documento', antes: item.baixa_sap_documento, depois: docSap }],
      quem_cracha: usuario.cracha,
      quem_nome: usuario.nome,
      quando: agora(),
    });

    // Se houver turno aberto no posto, registra também na linha do tempo do turno (sem bloquear quem baixa fora do turno)
    const marca = await t.carimbo(usuario, corpo).catch(() => null);
    if (marca && marca.turno) {
      await t.evento(marca, 'almox_baixa_sap', { retirada_id: item.id, doc_sap: docSap });
    }

    return atualizado;
  }

  /** Planilha só das retiradas fora de hora (o que o perfil almoxarifado pode exportar). */
  async function exportar(usuario, { mes = '' } = {}) {
    exigirLeitura(usuario, 'almoxarifado');
    const periodo = intervaloDoMes(mes);
    const lista = await repo.listarAlmoxarifado({ desde: periodo ? periodo.desde : '', ate: periodo ? periodo.ate : '', limite: 20000 });
    const linhas = lista.map((a) => ({
      'DATA/HORA': formatarDataHoraBrasilia(a.retirado_em),
      'CÓDIGO MATERIAL': a.codigo_material,
      DESCRIÇÃO: a.descricao_material,
      QUANTIDADE: Number(a.quantidade),
      UN: a.unidade_medida,
      'QTD COMO FOI ESCRITA': a.quantidade_texto || '',
      MÁQUINA: a.maquina_equipamento,
      'SETOR QUE VAI USAR': a.setor,
      'CENTRO DE CUSTO': a.centro_custo,
      CRACHÁ: a.solicitante_cracha,
      SOLICITANTE: a.solicitante_nome,
      'SETOR DO SOLICITANTE': a.setor_solicitante || '',
      'AUTORIZADO POR': a.autorizador,
      'NOTA SAP': a.nota_sap || '',
      'STATUS SAP': a.baixa_sap_status === 'lancado_sap' ? 'LANÇADO' : 'PENDENTE',
      'DOC SAP': a.baixa_sap_documento,
      'BAIXADO POR': a.baixa_sap_por,
      'BAIXADO EM': formatarDataHoraBrasilia(a.baixa_sap_em),
      'REGISTRADO POR': a.registrado_por_nome || a.portaria,
      OBSERVAÇÃO: a.observacao,
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(linhas.length ? linhas : [{ AVISO: 'Sem retiradas no período' }]), 'Almoxarifado Fora Hora');
    const sufixo = periodo ? mes : new Date(agora()).toISOString().slice(0, 10);
    return { buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }), nome: `Almoxarifado_Fora_de_Hora_${sufixo}.xlsx` };
  }

  return { listar, registrarRetirada, confirmarBaixaSap, exportar };
}

module.exports = { criarAlmoxarifado, lerQuantidade };
