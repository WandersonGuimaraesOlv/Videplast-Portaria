// Painel operacional em tempo real, relatórios mensais em fuso de Brasília (KM por placa,
// rateio de táxi por passageiro/CC, exceções de RH por setor) e exportação .xlsx completa (v2).
const XLSX = require('xlsx');
const {
  textoLimpo,
  formatarDuracaoMinutos,
  intervaloDoMes,
  formatarDataHoraBrasilia,
  mesBrasilia,
} = require('../shared');
const { exigirLeitura } = require('../identidade');
const { faltandoDoCanhoto } = require('../frota');

/** Extrai lista normalizada de passageiros de uma corrida de táxi (compatível com registros antigos de 1 pessoa). */
function passageirosDaCorrida(p) {
  let lista = p.passageiros;
  if (typeof lista === 'string') {
    try {
      lista = JSON.parse(lista);
    } catch {
      lista = [];
    }
  }
  if (Array.isArray(lista) && lista.length > 0) {
    return lista.map((x) => ({
      cracha: textoLimpo(x.cracha),
      nome: textoLimpo(x.nome) || p.nome_colaborador || '',
      setor: textoLimpo(x.setor) || p.setor || '',
      centro_custo: textoLimpo(x.centro_custo) || p.centro_custo || 'SEM_CC',
    }));
  }
  return [
    {
      cracha: textoLimpo(p.cracha),
      nome: textoLimpo(p.nome_colaborador),
      setor: textoLimpo(p.setor),
      centro_custo: textoLimpo(p.centro_custo) || 'SEM_CC',
    },
  ];
}

/** Divide um valor em centavos igualmente entre N passageiros sem perder centavos de arredondamento. */
function dividirValorEntrePassageiros(valorTotal, qtd) {
  if (valorTotal === null || valorTotal === undefined || valorTotal === '' || qtd <= 0) {
    return Array(Math.max(1, qtd)).fill(null);
  }
  const num = Number(valorTotal);
  if (!Number.isFinite(num) || num <= 0) return Array(qtd).fill(0);
  const totalCentavos = Math.round(num * 100);
  const base = Math.floor(totalCentavos / qtd);
  const resto = totalCentavos - base * qtd;
  return Array.from({ length: qtd }, (_, idx) => (base + (idx < resto ? 1 : 0)) / 100);
}

function quemRegistrouTexto(item, fallback = '') {
  if (item && item.registrado_por_nome) {
    return item.registrado_por_funcao
      ? `${item.registrado_por_nome} (${item.registrado_por_funcao})`
      : item.registrado_por_nome;
  }
  return fallback || '';
}

function criarRelatorios({ repo, obterCadastro, agora = () => new Date().toISOString() }) {
  /** Resumo ao vivo para a Tela Principal do Porteiro/Vigilante (Painel da Guarita). */
  async function painelGuarita(usuario) {
    exigirLeitura(usuario, 'guarita');
    const [viagensAbertas, patioAberto, pessoasAbertas, canhotosPendentes, almoxPendente, ultimasOcorrencias, veiculos] =
      await Promise.all([
        repo.listarViagens({ status: 'aberta', limite: 200 }),
        repo.listarPatio({ status: 'no_patio', limite: 200 }),
        repo.listarRegistrosPessoas({ status: 'aberto', limite: 200 }),
        repo.listarCanhotos({ status: 'pendentes', limite: 500 }),
        repo.listarAlmoxarifado({ statusSap: 'pendente', limite: 200 }),
        repo.listarOcorrencias({ limite: 10 }),
        repo.listarVeiculos(),
      ]);

    const agoraMs = new Date(agora()).getTime();
    const viagensComAlerta = viagensAbertas.map((v) => {
      const horasFora = Math.max(0, Math.round(((agoraMs - new Date(v.saida_em).getTime()) / 3600000) * 10) / 10);
      const limiteHoras = v.tipo_viagem === 'entrega' ? 96 : 6;
      return { ...v, horas_fora: horasFora, alerta_atraso: horasFora > limiteHoras };
    });

    const canhotosComFaltando = canhotosPendentes.map((c) => ({
      ...c,
      faltando: faltandoDoCanhoto(c),
    }));

    const totalCanhotosFaltantes = canhotosComFaltando.reduce(
      (soma, c) => soma + Math.max(0, Number(c.qtd_total || 1) - Number(c.qtd_entregue || 0)),
      0
    );

    return {
      contadores: {
        frota_na_rua: viagensAbertas.length,
        frota_total: veiculos.filter((v) => v.situacao !== 'inativo').length,
        patio_abertos: patioAberto.length,
        crachas_vestiario_abertos: pessoasAbertas.length,
        canhotos_faltantes: totalCanhotosFaltantes,
        almoxarifado_sem_sap: almoxPendente.length,
      },
      veiculos,
      viagensAbertas: viagensComAlerta,
      patioAberto,
      pessoasAbertas,
      canhotosPendentes: canhotosComFaltando.slice(0, 50),
      almoxPendente: almoxPendente.slice(0, 50),
      ultimasOcorrencias,
    };
  }

  /** Relatórios mensais para Gestão / Gerência / Supervisão (mês em horário de Brasília YYYY-MM). */
  async function consolidado(usuario, { mes = '' } = {}) {
    exigirLeitura(usuario, 'relatorios');
    const mesLimpo = /^\d{4}-\d{2}$/.test(textoLimpo(mes)) ? textoLimpo(mes) : '';
    const periodo = intervaloDoMes(mesLimpo);
    const filtroData = periodo ? { desde: periodo.desde, ate: periodo.ate } : {};

    const [viagens, pessoas, almoxarifado, canhotos, patio, cadastro] = await Promise.all([
      repo.listarViagens({ ...filtroData, limite: 10000 }),
      repo.listarRegistrosPessoas({ ...filtroData, limite: 10000 }),
      repo.listarAlmoxarifado({ ...filtroData, limite: 10000 }),
      repo.listarCanhotos({ ...filtroData, limite: 10000 }),
      repo.listarPatio({ ...filtroData, limite: 10000 }),
      obterCadastro(),
    ]);

    // 1. KM Rodados por Placa
    const porPlacaMap = new Map();
    for (const v of viagens) {
      if (v.status === 'cancelada') continue;
      const item = porPlacaMap.get(v.placa) || {
        placa: v.placa,
        viagens: 0,
        abertas: 0,
        km_rodados: 0,
        minutos_totais: 0,
      };
      item.viagens += 1;
      if (v.status === 'aberta') item.abertas += 1;
      item.km_rodados += Number(v.km_rodados) || 0;
      item.minutos_totais += Number(v.minutos_gastos) || 0;
      porPlacaMap.set(v.placa, item);
    }
    const kmPorPlaca = [...porPlacaMap.values()]
      .map((x) => ({ ...x, tempo_formatado: formatarDuracaoMinutos(x.minutos_totais) }))
      .sort((a, b) => b.km_rodados - a.km_rodados || b.viagens - a.viagens);

    // 2. Rateio de Táxi por Centro de Custo (dividindo cada corrida entre seus passageiros)
    const taxiMap = new Map();
    let totalTaxiGeral = 0;
    let totalPassageirosTaxi = 0;

    for (const p of pessoas) {
      if (p.tipo !== 'taxi') continue;
      const listaPass = passageirosDaCorrida(p);
      const cotas = dividirValorEntrePassageiros(p.taxi_valor, listaPass.length);
      const ccsNestaCorrida = new Set();

      listaPass.forEach((pass, idx) => {
        const cc = pass.centro_custo || p.centro_custo || 'SEM_CC';
        const infoCc = cadastro.buscar(cc);
        const item = taxiMap.get(cc) || {
          centro_custo: cc,
          setor: infoCc ? infoCc.nome : pass.setor || p.setor || 'Não informado',
          corridas: 0,
          passageiros: 0,
          corridas_sem_valor: 0,
          valor_total: 0,
        };
        if (!ccsNestaCorrida.has(cc)) {
          item.corridas += 1;
          if (cotas[idx] === null) item.corridas_sem_valor += 1;
          ccsNestaCorrida.add(cc);
        }
        item.passageiros += 1;
        totalPassageirosTaxi += 1;
        if (cotas[idx] !== null) {
          item.valor_total = Math.round((item.valor_total + cotas[idx]) * 100) / 100;
          totalTaxiGeral = Math.round((totalTaxiGeral + cotas[idx]) * 100) / 100;
        }
        taxiMap.set(cc, item);
      });
    }

    const rateioTaxi = [...taxiMap.values()]
      .map((x) => ({
        ...x,
        percentual:
          totalTaxiGeral > 0
            ? Math.round((x.valor_total / totalTaxiGeral) * 10000) / 100
            : totalPassageirosTaxi > 0
              ? Math.round((x.passageiros / totalPassageirosTaxi) * 10000) / 100
              : 0,
      }))
      .sort((a, b) => b.valor_total - a.valor_total || b.passageiros - a.passageiros || b.corridas - a.corridas);

    // 3. Exceções de RH por Setor (Fora de horário, Vestiário, Uniforme)
    const rhSetorMap = new Map();
    for (const p of pessoas) {
      if (p.tipo === 'taxi') continue;
      const chave = p.centro_custo || p.setor || 'OUTROS';
      const infoCc = cadastro.buscar(p.centro_custo);
      const item = rhSetorMap.get(chave) || {
        chave,
        centro_custo: p.centro_custo || '',
        setor: infoCc ? infoCc.nome : p.setor || 'Outros',
        fora_horario: 0,
        vestiario: 0,
        uniforme: 0,
        total: 0,
      };
      item[p.tipo] = (item[p.tipo] || 0) + 1;
      item.total += 1;
      rhSetorMap.set(chave, item);
    }
    const excecoesPorSetor = [...rhSetorMap.values()].sort((a, b) => b.total - a.total);

    // 4. Ônibus com atraso no período
    const atrasosOnibus = patio
      .filter((p) => p.categoria === 'onibus' && Number(p.atraso_minutos) > 0)
      .slice(0, 100);

    return {
      mes: mesLimpo,
      kmPorPlaca,
      rateioTaxi,
      totalTaxiGeral,
      totalPassageirosTaxi,
      excecoesPorSetor,
      atrasosOnibus,
      resumoAlmoxarifado: {
        total: almoxarifado.length,
        pendentes_sap: almoxarifado.filter((a) => a.baixa_sap_status === 'pendente').length,
        lancados_sap: almoxarifado.filter((a) => a.baixa_sap_status === 'lancado_sap').length,
      },
      resumoCanhotos: {
        registros: canhotos.length,
        pendentes: canhotos.filter((c) => c.status !== 'completo').length,
      },
    };
  }

  /** Exporta todos os módulos e fechamentos v2 em um arquivo .xlsx completo no fuso de Brasília. */
  async function exportarPlanilhaCompleta(usuario, { mes = '' } = {}) {
    exigirLeitura(usuario, 'relatorios');
    const mesLimpo = /^\d{4}-\d{2}$/.test(textoLimpo(mes)) ? textoLimpo(mes) : '';
    const periodo = intervaloDoMes(mesLimpo);
    const filtroData = periodo ? { desde: periodo.desde, ate: periodo.ate } : {};

    const [viagens, canhotos, patio, pessoas, almoxarifado, ocorrencias, turnos, dadosConsolidados] = await Promise.all([
      repo.listarViagens({ ...filtroData, limite: 20000 }),
      repo.listarCanhotos({ ...filtroData, limite: 20000 }),
      repo.listarPatio({ ...filtroData, limite: 20000 }),
      repo.listarRegistrosPessoas({ ...filtroData, limite: 20000 }),
      repo.listarAlmoxarifado({ ...filtroData, limite: 20000 }),
      repo.listarOcorrencias({ ...filtroData, limite: 10000 }),
      typeof repo.listarTurnos === 'function' ? repo.listarTurnos({ ...filtroData, limite: 5000 }) : Promise.resolve([]),
      consolidado(usuario, { mes: mesLimpo }),
    ]);

    const wb = XLSX.utils.book_new();
    const adicionarAba = (nome, linhas) =>
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(linhas.length ? linhas : [{ AVISO: 'Sem registros no período' }]),
        nome
      );

    // 1. Frota
    adicionarAba(
      'Frota Viagens',
      viagens.map((v) => ({
        PLACA: v.placa,
        FINALIDADE: v.tipo_viagem,
        'DOC / ROMANEIO': v.documento,
        'NFS QUE SAÍRAM': Array.isArray(v.numeros_nf) ? v.numeros_nf.join(' / ') : '',
        'DATA/HORA SAÍDA': formatarDataHoraBrasilia(v.saida_em),
        'DATA/HORA CHEGADA': formatarDataHoraBrasilia(v.chegada_em),
        MOTORISTA: v.motorista_nome,
        CLIENTE: v.cliente,
        DESTINO: v.destino,
        'TEMPO GASTO': formatarDuracaoMinutos(v.minutos_gastos),
        'KM SAÍDA': v.km_saida,
        'KM CHEGADA': v.km_chegada ?? '',
        'KM RODADOS': v.km_rodados ?? '',
        STATUS: v.status,
        'PORTARIA SAÍDA': quemRegistrouTexto(v, v.portaria_saida),
        'PORTARIA CHEGADA': v.portaria_chegada,
        OBSERVAÇÃO: v.observacao || '',
      }))
    );

    // 2. KM por placa
    adicionarAba(
      'KM por Placa',
      dadosConsolidados.kmPorPlaca.map((k) => ({
        PLACA: k.placa,
        VIAGENS: k.viagens,
        'EM VIAGEM AGORA': k.abertas,
        'KM RODADOS': k.km_rodados,
        'TEMPO ACUMULADO': k.tempo_formatado,
      }))
    );

    // 3. Canhotos NF
    adicionarAba(
      'Canhotos NF',
      canhotos.map((c) => {
        const faltando = faltandoDoCanhoto(c);
        return {
          DOCUMENTO: c.documento,
          'NFS ESPERADAS': Array.isArray(c.numeros_nf) ? c.numeros_nf.join(' / ') : '',
          'NFS ENTREGUES': Array.isArray(c.numeros_nf_entregues) ? c.numeros_nf_entregues.join(' / ') : '',
          'NFS FALTANDO': faltando.join(' / '),
          'CHAVE NFE': c.chave_nfe,
          PLACA: c.placa,
          MOTORISTA: c.motorista_nome,
          CLIENTE: c.cliente,
          'QTD TOTAL': c.qtd_total,
          'QTD ENTREGUE': c.qtd_entregue,
          'QTD FALTANTE': Math.max(0, Number(c.qtd_total || 0) - Number(c.qtd_entregue || 0)),
          STATUS: c.status,
          'RECEBIDO EM': formatarDataHoraBrasilia(c.recebido_em),
          'RECEBIDO POR': c.recebido_por,
          OBSERVAÇÃO: c.observacao || '',
        };
      })
    );

    // 4. Pátio
    adicionarAba(
      'Patio',
      patio.map((p) => ({
        CATEGORIA: p.categoria,
        OPERAÇÃO: p.tipo_operacao || '',
        'SAP / SIGE': p.numero_sap_sige,
        PLACA: p.placa,
        EMPRESA: p.empresa,
        'MOTORISTA / VISITANTE': p.nome_pessoa,
        DESTINO: p.destino_setor,
        'CENTRO CUSTO': p.centro_custo,
        AUTORIZADOR: p.autorizador,
        'CANAL AUTORIZAÇÃO': p.autorizacao_canal || '',
        'CRACHÁ PROVISÓRIO': p.cracha_provisorio || '',
        TURNO: p.turno_onibus,
        'HORÁRIO PREVISTO': p.horario_previsto || '',
        'ATRASO (MIN)': p.atraso_minutos || 0,
        ENTRADA: formatarDataHoraBrasilia(p.entrada_em),
        SAÍDA: formatarDataHoraBrasilia(p.saida_em),
        STATUS: p.status,
        'REGISTRADO POR': quemRegistrouTexto(p, p.portaria_entrada),
        OBSERVAÇÃO: p.observacao || '',
      }))
    );

    // 5. Colaboradores (exceto táxi, que tem aba detalhada por passageiro)
    adicionarAba(
      'Colaboradores',
      pessoas
        .filter((p) => p.tipo !== 'taxi')
        .map((p) => ({
          TIPO: p.tipo,
          SENTIDO: p.sentido || '',
          CRACHÁ: p.cracha,
          COLABORADOR: p.nome_colaborador,
          SETOR: p.setor,
          'CENTRO CUSTO': p.centro_custo,
          AUTORIZADOR: p.autorizador,
          'CANAL AUTORIZAÇÃO': p.autorizacao_canal || '',
          'CATEGORIA MOTIVO': p.motivo_categoria || '',
          MOTIVO: p.motivo || '',
          'CRACHÁ PROVISÓRIO': p.cracha_provisorio,
          'DUPLA BATIDA': p.cracha_provisorio ? (p.dupla_batida_confirmada ? 'SIM' : 'NÃO') : '',
          VESTIMENTA: p.tipo_vestimenta,
          'DATA/HORA': formatarDataHoraBrasilia(p.entrada_em),
          'SAÍDA / BAIXA': formatarDataHoraBrasilia(p.saida_baixa_em),
          STATUS: p.status,
          'REGISTRADO POR': quemRegistrouTexto(p, p.portaria),
          OBSERVAÇÃO: p.observacao || '',
        }))
    );

    // 6. Táxi (detalhado por passageiro para conferência contábil do rateio)
    const linhasTaxiPassageiros = [];
    for (const p of pessoas.filter((x) => x.tipo === 'taxi')) {
      const listaPass = passageirosDaCorrida(p);
      const cotas = dividirValorEntrePassageiros(p.taxi_valor, listaPass.length);
      listaPass.forEach((pass, idx) => {
        linhasTaxiPassageiros.push({
          'CORRIDA ID': p.id,
          'DATA/HORA': formatarDataHoraBrasilia(p.entrada_em),
          ORIGEM: p.taxi_origem,
          DESTINO: p.taxi_destino,
          'TÁXI / PLACA': p.taxi_empresa_placa,
          AUTORIZADOR: p.autorizador,
          'CANAL AUTORIZAÇÃO': p.autorizacao_canal || '',
          'QTD PASSAGEIROS': listaPass.length,
          'PASSAGEIRO CRACHÁ': pass.cracha,
          'PASSAGEIRO NOME': pass.nome,
          'PASSAGEIRO SETOR': pass.setor,
          'CENTRO DE CUSTO': pass.centro_custo,
          'VALOR CORRIDA (R$)': p.taxi_valor !== null && p.taxi_valor !== undefined ? Number(p.taxi_valor) : '',
          'VALOR RATEADO (R$)': cotas[idx] !== null ? cotas[idx] : '',
          'REGISTRADO POR': quemRegistrouTexto(p, p.portaria),
          OBSERVAÇÃO: p.observacao || '',
        });
      });
    }
    adicionarAba('Taxi Passageiros', linhasTaxiPassageiros);

    // 7. Rateio Táxi por CC
    adicionarAba(
      'Rateio Taxi CC',
      dadosConsolidados.rateioTaxi.map((r) => ({
        'CENTRO DE CUSTO': r.centro_custo,
        SETOR: r.setor,
        CORRIDAS: r.corridas,
        PASSAGEIROS: r.passageiros,
        'CORRIDAS SEM VALOR': r.corridas_sem_valor,
        'VALOR TOTAL (R$)': r.valor_total,
        'RATEIO (%)': r.percentual,
      }))
    );

    // 8. Almoxarifado Fora de Hora
    adicionarAba(
      'Almoxarifado',
      almoxarifado.map((a) => ({
        'DATA/HORA': formatarDataHoraBrasilia(a.retirado_em),
        'CÓDIGO MATERIAL': a.codigo_material,
        DESCRIÇÃO: a.descricao_material,
        QTD: Number(a.quantidade),
        UN: a.unidade_medida,
        'QTD ESCRITA': a.quantidade_texto || '',
        MÁQUINA: a.maquina_equipamento,
        'SETOR DESTINO': a.setor,
        'CENTRO CUSTO': a.centro_custo,
        CRACHÁ: a.solicitante_cracha,
        SOLICITANTE: a.solicitante_nome,
        'SETOR SOLICITANTE': a.setor_solicitante || '',
        AUTORIZADOR: a.autorizador,
        'NOTA SAP': a.nota_sap || '',
        'STATUS SAP': a.baixa_sap_status === 'lancado_sap' ? 'LANÇADO' : 'PENDENTE',
        'DOC BAIXA SAP': a.baixa_sap_documento,
        'BAIXADO POR': a.baixa_sap_por,
        'BAIXADO EM': formatarDataHoraBrasilia(a.baixa_sap_em),
        'REGISTRADO POR': quemRegistrouTexto(a, a.portaria),
        OBSERVAÇÃO: a.observacao || '',
      }))
    );

    // 9. Livro de Ocorrências
    adicionarAba(
      'Ocorrencias',
      ocorrencias.map((o) => ({
        'DATA/HORA': formatarDataHoraBrasilia(o.registrado_em),
        POSTO: o.portaria_posto,
        TURNO: o.turno,
        CATEGORIA: o.categoria,
        GRAVIDADE: o.gravidade,
        TÍTULO: o.titulo,
        RELATO: o.relato,
        ENVOLVIDOS: o.envolvidos || '',
        PLACA: o.placa_relacionada || '',
        COMPLEMENTOS: Array.isArray(o.complementos) ? o.complementos.length : 0,
        'REGISTRADO POR': quemRegistrouTexto(o, o.criado_por_nome || o.criado_por),
      }))
    );

    // 10. Turnos da Guarita
    adicionarAba(
      'Turnos',
      turnos.map((t) => ({
        ID: t.id,
        POSTO: t.posto,
        TURNO: t.turno,
        STATUS: t.status,
        PORTEIRO: t.porteiro_nome || t.porteiro_cracha || '',
        VIGILANTE: t.vigilante_nome || t.vigilante_cracha || '',
        'VIGILANTE SUBSTITUTO': t.substituto_nome || '',
        ABERTURA: formatarDataHoraBrasilia(t.aberto_em),
        'ABERTO POR': t.aberto_por || '',
        FECHAMENTO: formatarDataHoraBrasilia(t.fechado_em),
        'FECHADO POR': t.fechado_por || '',
        'OBS. ABERTURA': t.observacao_abertura || '',
        'OBS. PASSAGEM': t.observacao_fechamento || '',
      }))
    );

    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const sufixo = mesLimpo || mesBrasilia(agora()) || new Date(agora()).toISOString().slice(0, 7);
    return { buffer, nome: `Portaria_Videplast_${sufixo}.xlsx` };
  }

  return {
    painelGuarita,
    consolidado,
    exportarPlanilhaCompleta,
  };
}

module.exports = { criarRelatorios, passageirosDaCorrida, dividirValorEntrePassageiros };
