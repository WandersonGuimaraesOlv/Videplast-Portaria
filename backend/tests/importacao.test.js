// Importação das planilhas antigas da guarita: dados SINTÉTICOS montados com XLSX.utils, banco em memória.
const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');
const { criarRepositorioMemoria } = require('../src/modules/dados');
const { criarImportacao, _interno } = require('../src/modules/importacao');

const GESTOR = { cracha: '16348', nome: 'Gestor TI', gestor: true, operador: false };
const OPERADOR = { cracha: 'vig.01', nome: 'Vigilante', gestor: false, operador: true };

/** Número de série do Excel de uma data/hora "de parede". */
const serial = (a, m, d, h = 0, mi = 0) => (Date.UTC(a, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000 + (h * 60 + mi) / 1440;

function arquivo(abas, nome = 'teste.xlsx') {
  const wb = XLSX.utils.book_new();
  for (const [aba, linhas, ajustar] of abas) {
    const ws = XLSX.utils.aoa_to_sheet(linhas);
    if (ajustar) ajustar(ws);
    XLSX.utils.book_append_sheet(wb, ws, aba);
  }
  return { buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }), originalname: nome };
}

const cadastroFalso = {
  buscarPorNome: (s) => {
    const n = String(s).toUpperCase();
    if (n === 'MANUTENCAO') return [{ codigo: '1007PMAN01', nome: 'Manutencao', unidade: '1005' }];
    if (n === 'EXTRUSAO') return [{ codigo: '1005PEXT03', nome: 'Extrusao', unidade: '1005' }];
    if (n === 'DUPLICADO') return [{ codigo: 'A', unidade: '1001' }, { codigo: 'B', unidade: '1001' }];
    return [];
  },
  buscar: () => null,
  ajustarUnidade: (c) => String(c).replace(/^1007/, '1005'),
};

function montar(semente = {}) {
  const repo = criarRepositorioMemoria(semente);
  const imp = criarImportacao({ repo, obterCadastro: async () => cadastroFalso, filial: 1005, agora: () => '2026-12-01T12:00:00.000Z' });
  return { repo, imp, estado: repo._estado };
}

const abaDe = (r, nome) => r.abas.find((a) => a.aba === nome);

const CAB_VEICULO = ['DOC', 'DATA / HORA SAÍDA', 'DATA / HORA CHEGADA', 'MOTORISTA', 'CLIENTE', 'DESTINO', 'TEMPO GASTO', 'KM SAÍDA', 'KM CHEGADA', 'KM RODADOS', 'PORTARIA'];

function planilhaVeiculos() {
  return [
    [
      'ABC1D23',
      [
        ['CONTROLE DE VEÍCULOS - ABC1D23'],
        CAB_VEICULO,
        ['1001 / 1002', serial(2025, 3, 10, 8, 0), serial(2025, 3, 10, 12, 30), 'José da Silva', 'CLIENTE ALFA', 'RIO VERDE', 999, 1000, 1100, 5, 'Portaria 1'],
        ['', serial(2025, 3, 11, 7, 0), '', 'JOSE DA SILVA', 'OFICINA DO ZÉ', 'CENTRO', '', '1.150', '', '', 'PORTARIA 1'],
        ['2001', serial(2025, 3, 12, 9, 0), serial(2025, 3, 12, 8, 0), 'MARIA SOUZA', 'CLIENTE BETA', 'JATAI', '', 1200, 1190, '', 'PORTARIA 2'],
        ['SIGE 55', '13/03/2025 10:00', '', 'MARIA SOUZA', 'CONCESSIONARIA', 'GOIANIA', '', 1300, '', '', 'PORTARIA 2'],
        ['3001', '', '', 'MARIA SOUZA', 'CLIENTE GAMA', 'MINEIROS', '', 1400, '', '', ''],
        ['', 0, 0, '', '', '', 0, 0, 0, 0, ''],
        ['', 0, 0, ' ', '', '', 0, '', '', 0, ''],
      ],
    ],
    [
      'RYX6B96',
      [
        ['CONTROLE RYX6B96'],
        ['DOC', 'DATA / HORA SAÍDA', 'DATA / HORA CHEGADA', 'MOTORISTA', 'CLIENTE', 'DESTINO', 'TEMPO GASTO', 'KM SAÍDA', '', 'KM RODADOS', 'PORTARIA'],
        ['', '14/03/25 06:00', '14/03/25 07:00', 'CARLOS LIMA', 'POSTO TREVO', 'RIO VERDE', '', 500, 520, 20, 'PORTARIA 1'],
      ],
    ],
  ];
}

test('só gestor importa; arquivo vazio é recusado', async () => {
  const { imp } = montar();
  await assert.rejects(() => imp.importar(OPERADOR, arquivo([['Plan1', [[]]]])), (e) => e.status === 403);
  await assert.rejects(() => imp.importar(GESTOR, null), (e) => e.status === 400);
});

test('fuso: 08:00 da planilha (texto ou número do Excel) vira 11:00Z', async () => {
  const { imp, estado } = montar();
  const r = await imp.importar(
    GESTOR,
    arquivo([
      [
        'Visitantes',
        [
          ['CONTROLE DE VISITANTES'],
          ['DATA / HORA ENTRADA', 'DATA / HORA SAÍDA', 'NOME', 'EMPRESA', 'AUTORIZADO POR', 'OBSERVAÇÃO', 'PORTARIA'],
          ['15/03/2025 08:00', '15/03/2025 09:30', 'VISITANTE UM', 'EMPRESA X', 'FULANO', '', 'PORTARIA 1'],
          [serial(2025, 3, 16, 8, 0), serial(2025, 3, 16, 7, 0), 'VISITANTE DOIS', '', '', 'saída antes', 'PORTARIA 1'],
        ],
      ],
    ]),
    { gravar: true }
  );
  const aba = abaDe(r, 'Visitantes');
  assert.equal(aba.destino, 'por_patio_acessos');
  assert.equal(aba.novas, 2);
  const [um, dois] = estado.patio;
  assert.equal(um.entrada_em, '2025-03-15T11:00:00.000Z');
  assert.equal(um.saida_em, '2025-03-15T12:30:00.000Z');
  assert.equal(um.categoria, 'visitante');
  assert.equal(um.status, 'finalizado');
  assert.equal(um.destino_setor, '');
  assert.equal(dois.entrada_em, '2025-03-16T11:00:00.000Z');
  assert.equal(dois.saida_em, null, 'saída antes da entrada fica vazia');
  assert.equal(dois.empresa, '');
  assert.ok(aba.avisos.some((t) => /saída anterior/.test(t)));
  assert.equal(um.registrado_por_funcao, 'importacao');
  assert.equal(um.registrado_por_cracha, '16348');
  assert.equal(um.turno_id, null);
  assert.equal(um.criado_por, '16348');
  assert.match(um.chave_importacao, /^[0-9a-f]{24}$/);
});

test('conferência sem gravar não grava nada; gravar 2 vezes não duplica', async () => {
  const { imp, estado } = montar();
  const arq = arquivo(planilhaVeiculos());

  const conf = await imp.importar(GESTOR, arq);
  assert.equal(conf.gravado, false);
  assert.equal(abaDe(conf, 'ABC1D23').novas, 4);
  assert.equal(estado.viagens.length, 0);
  assert.equal(estado.veiculos.length, 0);
  assert.equal(estado.motoristas.length, 0);
  assert.equal(estado.historico.length, 0);

  const g1 = await imp.importar(GESTOR, arq, { gravar: true });
  assert.equal(g1.gravado, true);
  assert.equal(estado.viagens.length, 5);
  const g2 = await imp.importar(GESTOR, arq, { gravar: true });
  assert.equal(estado.viagens.length, 5, 'reimportar não duplica');
  // O Excel recalculou TEMPO GASTO / KM RODADOS (fórmulas): continua sem duplicar
  const recalculada = planilhaVeiculos();
  for (const linha of recalculada[0][1].slice(2)) {
    linha[6] = 12345;
    linha[9] = 77;
  }
  await imp.importar(GESTOR, arquivo(recalculada), { gravar: true });
  assert.equal(estado.viagens.length, 5, 'fórmulas recalculadas não mudam a chave');
  assert.equal(abaDe(g2, 'ABC1D23').novas, 0);
  assert.equal(abaDe(g2, 'ABC1D23').repetidas, 4);
  assert.equal(estado.motoristas.length, 3, 'motoristas criados uma vez só (JOSÉ e JOSE são o mesmo)');
  assert.equal(estado.viagens.filter((v) => v.status === 'aberta').length, 1);
});

test('frota: viagem aberta é a última sem chegada, KM invertido, chegada antes da saída e coluna KM CHEGADA sem cabeçalho', async () => {
  const { imp, estado } = montar({ veiculos: [{ placa: 'RYX6B96', descricao: 'Truck', tipo: 'caminhao', ultimo_km: 9000, situacao: 'manutencao', filial: 1005 }] });
  const r = await imp.importar(GESTOR, arquivo(planilhaVeiculos()), { gravar: true });
  const abc = abaDe(r, 'ABC1D23');
  assert.equal(abc.lidas, 5, 'linhas residuais (0 / 00:00:00 / espaço) não contam');
  assert.equal(abc.ignoradas, 1, 'saída sem data é ignorada');
  assert.ok(abc.avisos.some((t) => /sem data\/hora de saída/.test(t)));

  const viagens = estado.viagens.filter((v) => v.placa === 'ABC1D23').sort((a, b) => a.saida_em.localeCompare(b.saida_em));
  assert.equal(viagens.length, 4);
  const [v1, v2, v3, v4] = viagens;

  assert.equal(v1.saida_em, '2025-03-10T11:00:00.000Z');
  assert.equal(v1.km_rodados, 100, 'KM rodados recalculado (a fórmula da planilha dizia 5)');
  assert.equal(v1.minutos_gastos, 270);
  assert.equal(v1.tipo_viagem, 'entrega');
  assert.deepEqual(v1.numeros_nf, ['1001', '1002']);
  assert.equal(v1.status, 'concluida');
  assert.equal(v1.portaria_chegada, 'PORTARIA 1');

  assert.equal(v2.km_saida, 1150, '"1.150" = 1150');
  assert.equal(v2.tipo_viagem, 'manutencao', 'cliente oficina');
  assert.equal(v2.status, 'concluida', 'sem chegada mas não é a última');
  assert.equal(v2.chegada_em, null);

  assert.equal(v3.km_chegada, 1200);
  assert.equal(v3.km_chegada_informado, 1190);
  assert.equal(v3.km_rodados, 0);
  assert.equal(v3.chegada_em, v3.saida_em);
  assert.equal(v3.chegada_informada_em, '2025-03-12T11:00:00.000Z');

  assert.equal(v4.tipo_viagem, 'manutencao', 'DOC começando com SIGE');
  assert.equal(v4.saida_em, '2025-03-13T13:00:00.000Z');
  assert.equal(v4.status, 'aberta');
  assert.equal(v4.chegada_em, null);
  assert.equal(v4.portaria_saida, 'PORTARIA 2');
  assert.equal(v4.portaria_chegada, '');

  assert.ok(abc.avisos.some((t) => /menor que o de saída/.test(t)));
  assert.ok(abc.avisos.some((t) => /chegada anterior/.test(t)));
  assert.ok(abc.avisos.some((t) => /não é a última/.test(t)));

  const veiculo = estado.veiculos.find((v) => v.placa === 'ABC1D23');
  assert.equal(veiculo.descricao, 'Frota Videplast');
  assert.equal(veiculo.situacao, 'em_viagem');
  assert.equal(veiculo.ultimo_km, 1300);

  const ryx = estado.viagens.find((v) => v.placa === 'RYX6B96');
  assert.equal(ryx.km_chegada, 520, 'coluna entre KM SAÍDA e KM RODADOS');
  assert.equal(ryx.km_rodados, 20);
  assert.equal(ryx.saida_em, '2025-03-14T09:00:00.000Z');
  assert.equal(ryx.tipo_viagem, 'manutencao', 'posto');
  const ryxVeic = estado.veiculos.find((v) => v.placa === 'RYX6B96');
  assert.equal(ryxVeic.situacao, 'manutencao', 'não sobrescreve manutenção');
  assert.equal(ryxVeic.ultimo_km, 9000, 'ultimo_km fica o maior');
  assert.equal(estado.historico.filter((h) => h.modulo === 'importacao').length, 1);
});

test('frota: não abre viagem se o banco já tem uma aberta da placa', async () => {
  const { imp, estado } = montar({
    veiculos: [{ placa: 'ABC1D23', descricao: 'X', tipo: 'caminhao', ultimo_km: 0, situacao: 'em_viagem', filial: 1005 }],
    viagens: [{ id: 1, placa: 'ABC1D23', status: 'aberta', saida_em: '2026-01-01T10:00:00.000Z', km_saida: 5000, motorista_nome: 'X', cliente: 'X', destino: 'X', documento: '' }],
  });
  const r = await imp.importar(GESTOR, arquivo(planilhaVeiculos().slice(0, 1)), { gravar: true });
  assert.equal(estado.viagens.filter((v) => v.status === 'aberta').length, 1);
  assert.ok(abaDe(r, 'ABC1D23').avisos.some((t) => /já tem outra viagem aberta/.test(t)));
});

test('canhotos: lista de NFs e ligação à viagem pelo DOC (mesmo arquivo e arquivo separado)', async () => {
  const { imp, estado } = montar();
  const abaCanhotos = (linhas) => [
    'Controle de Canhotos NF',
    [
      ['CONTROLE DE CANHOTOS'],
      ['DATA', 'HORÁRIO', 'QUANTIDADE DE CANHOTO', 'N° DO CANHOTO', 'N° DO DOC', 'MOTORISTA', 'PORTARIA / VIGILANTE', 'CANHOTOS FALTANTES', 'OBSERVAÇÃO'],
      ...linhas,
    ],
  ];
  const r = await imp.importar(
    GESTOR,
    arquivo([
      abaCanhotos([
        ['11/03/2025', '14:30', 2, '1001 / 1002', '1001 / 1002', 'JOSE DA SILVA', 'Vigilante A', 0, ''],
        ['12/03/2025', '1430', 1, '5005/5006', '9999', '', 'Vigilante B', 1, 'falta um'],
      ]),
      ...planilhaVeiculos(),
    ]),
    { gravar: true }
  );
  const aba = abaDe(r, 'Controle de Canhotos NF');
  assert.equal(aba.novas, 2);
  const [c1, c2] = estado.canhotos;
  const viagem = estado.viagens.find((v) => v.documento === '1001 / 1002');
  assert.equal(c1.viagem_id, viagem.id);
  assert.equal(c1.placa, 'ABC1D23');
  assert.deepEqual(c1.numeros_nf, ['1001', '1002']);
  assert.deepEqual(c1.numeros_nf_entregues, ['1001', '1002']);
  assert.equal(c1.qtd_total, 2);
  assert.equal(c1.qtd_entregue, 2);
  assert.equal(c1.status, 'completo');
  assert.equal(c1.recebido_em, '2025-03-11T17:30:00.000Z');
  assert.equal(c1.criado_em, c1.recebido_em);
  assert.equal(c1.recebido_por, 'VIGILANTE A');

  assert.equal(c2.viagem_id, null, 'DOC sem viagem');
  assert.equal(c2.qtd_total, 3, 'max(1, 2 NFs) + 1 faltante');
  assert.equal(c2.qtd_entregue, 2);
  assert.equal(c2.status, 'parcial');
  assert.equal(c2.motorista_nome, 'NÃO INFORMADO');
  assert.equal(c2.recebido_em, '2025-03-12T17:30:00.000Z', 'hora "1430"');
  assert.ok(aba.avisos.some((t) => /sem viagem/.test(t)));

  // Arquivo separado: acha a viagem já gravada
  const r2 = await imp.importar(GESTOR, arquivo([abaCanhotos([['13/03/2025', '10:00', 1, '2001', '2001', 'MARIA SOUZA', 'Vig', 0, '']])], 'canhotos.xlsx'), { gravar: true });
  assert.equal(abaDe(r2, 'Controle de Canhotos NF').novas, 1);
  const c3 = estado.canhotos[2];
  assert.equal(c3.viagem_id, estado.viagens.find((v) => v.documento === '2001').id);
});

test('táxi com 2 passageiros', async () => {
  const { imp, estado } = montar();
  await imp.importar(
    GESTOR,
    arquivo([
      [
        'Taxi',
        [
          ['CONTROLE DE TÁXI'],
          ['DATA / HORA', 'CRACHA', 'NOME', 'SETOR', 'AUTORIZADO POR', 'ORIGEM', 'DESTINO', 'PLACA', 'PORTARIA'],
          ['20/03/2025 22:15', '50100 / 50200', 'FULANO UM / BELTRANO DOIS', 'Manutencao', 'SUPERVISOR', 'EMPRESA', 'CENTRO', 'abc-1234', 'Portaria 1'],
        ],
      ],
    ]),
    { gravar: true }
  );
  const [t] = estado.pessoas;
  assert.equal(t.tipo, 'taxi');
  assert.equal(t.passageiros.length, 2);
  assert.deepEqual(t.passageiros[1], { cracha: '50200', nome: 'BELTRANO DOIS', setor: 'Manutencao', centro_custo: '1005PMAN01' });
  assert.equal(t.cracha, '50100');
  assert.equal(t.nome_colaborador, 'FULANO UM');
  assert.equal(t.centro_custo, '1005PMAN01', 'CC achado pelo nome do setor e ajustado 1007 -> 1005');
  assert.equal(t.taxi_valor, null);
  assert.equal(t.taxi_empresa_placa, 'ABC-1234');
  assert.equal(t.taxi_origem, 'EMPRESA');
  assert.equal(t.status, 'concluido');
  assert.equal(t.entrada_em, '2025-03-21T01:15:00.000Z');
});

test('fora de horário: AUTORIZAÇÃO?, sentido, motivo da coluna I e observação da coluna J', async () => {
  const { imp, estado } = montar();
  const r = await imp.importar(
    GESTOR,
    arquivo([
      [
        'Funcionarios fora de horario',
        [
          ['FUNCIONÁRIOS FORA DE HORÁRIO'],
          ['DATA / HORA', 'CRACHÁ', 'NOME', 'SETOR', 'AUTORIZADO POR', 'OBSERVAÇÃO', 'PORTARIA', 'AUTORIZAÇÃO?', 'PREENCHER COM: BLOQUEIO DE HORÁRIO, PAGANDO HORAS, SEM CRACHÁ...', ''],
          ['05/04/2025 06:10', 50100, 'FULANO UM', 'Extrusao', 'SUP A', 'ENTRADA', 'Portaria 1', 'SIM (WHATSAPP)', 'Bloqueio de horário', 'chegou cedo'],
          ['05/04/2025 18:40', '', 'BELTRANO', 'Expedição', 'SUP B', 'SAÍDA', 'Portaria 1', 'SIM (E-MAIL)', 'Sem crachá', ''],
          ['06/04/2025 07:00', 50300, 'CICLANO', '', 'SUP C', 'veio buscar documento', 'Portaria 2', 'NÃO', 'Curso / treinamento', ''],
          ['06/04/2025 07:30', 50400, 'OUTRO', '', '', '', '', '', 'pagando horas', ''],
          ['06/04/20255 07:30', 50500, 'ANO ERRADO', '', '', '', '', '', '', ''],
          ['', '', '', '', '', '', '', '', '', ''],
        ],
      ],
    ]),
    { gravar: true }
  );
  const aba = abaDe(r, 'Funcionarios fora de horario');
  assert.equal(aba.lidas, 5);
  assert.equal(aba.novas, 4);
  assert.equal(aba.ignoradas, 1, 'ano com 5 dígitos');
  const [a, b, c, d] = estado.pessoas;
  assert.equal(a.tipo, 'fora_horario');
  assert.equal(a.cracha, '50100');
  assert.equal(a.sentido, 'entrada');
  assert.equal(a.observacao, 'chegou cedo');
  assert.equal(a.autorizacao_confirmada, true);
  assert.equal(a.autorizacao_canal, 'whatsapp');
  assert.equal(a.motivo_categoria, 'bloqueio_horario');
  assert.equal(a.motivo, 'Bloqueio de horário');
  assert.equal(a.autorizador, 'SUP A');
  assert.equal(a.centro_custo, '1005PEXT03');
  assert.equal(a.status, 'concluido');
  assert.equal(a.saida_baixa_em, a.entrada_em);
  assert.equal(b.cracha, '');
  assert.equal(b.sentido, 'saida');
  assert.equal(b.autorizacao_canal, 'email');
  assert.equal(b.motivo_categoria, 'sem_cracha');
  assert.equal(c.sentido, '');
  assert.equal(c.observacao, 'veio buscar documento');
  assert.equal(c.autorizacao_confirmada, false);
  assert.equal(c.motivo_categoria, 'curso_treinamento');
  assert.equal(d.autorizacao_confirmada, null);
  assert.equal(d.motivo_categoria, 'pagando_horas');
});

test('vestiário (data e horário separados) e uniforme', async () => {
  const { imp, estado } = montar();
  await imp.importar(
    GESTOR,
    arquivo([
      [
        'Controle Vestiario',
        [
          ['VESTIÁRIO'],
          ['DATA', 'HORÁRIO', 'CRACHÁ', 'NOME', 'SETOR', 'VIGILANTE/PORTARIA', 'MOTIV�O', 'AUTORIZADO POR'],
          [serial(2025, 5, 2), '23:50', 50100, 'FULANO UM', 'Extrusao', 'vig a', 'Saindo para trocar de roupa (AUT: João Supervisor)', 'WhatsApp'],
        ],
      ],
      [
        'Funcionarios saindo de uniforme',
        [
          ['UNIFORME'],
          ['DATA / HORA', 'OBSERVAÇÃO', 'CRACHÁ', 'FUNCIONÁRIOS', 'SETOR', 'TIPO DE VESTIMENTA', 'PORTARIA'],
          ['03/05/2025 17:00', 'Saindo para almoço', 50200, 'BELTRANO DOIS', 'Manutencao', 'Camisa e calça', 'Portaria 1'],
        ],
      ],
    ]),
    { gravar: true }
  );
  const [v, u] = estado.pessoas;
  assert.equal(v.tipo, 'vestiario');
  assert.equal(v.entrada_em, '2025-05-03T02:50:00.000Z');
  assert.equal(v.sentido, 'saida');
  assert.equal(v.autorizador, 'João Supervisor');
  assert.equal(v.autorizacao_canal, 'whatsapp');
  assert.equal(v.portaria, 'VIG A');
  assert.equal(u.tipo, 'uniforme');
  assert.equal(u.nome_colaborador, 'BELTRANO DOIS');
  assert.equal(u.tipo_vestimenta, 'Camisa e calça');
  assert.equal(u.sentido, 'saida');
});

test('almoxarifado: "7.760 Kg", linhas ocultas, nota SAP e quantidade inválida', async () => {
  const { imp, estado } = montar();
  const arq = arquivo([
      [
        'Retirada material Almoxarifado',
        [
          ['RETIRADA DE MATERIAL'],
          ['DATA / HORA', 'NOME', 'CRACHÁ', 'SETOR', 'CÓDIGO DO MATERIAL', 'DESCRIÇÃO', 'QUANTIDADE', 'MÁQUINA QUE SERÁ USADO', 'SETOR QUE SERÁ USADO', 'AUTORIZADO POR', 'NOTA', 'PORTARIA'],
          ['07/06/2025 02:00', 'FULANO UM', 50100, 'Extrusao', '', 'RESINA', '7.760 Kg', 'EXTRUSORA 3', 'Manutencao', 'SUP A', 'NÃO INFORMADO', 'Portaria 1'],
          ['07/06/2025 03:00', 'BELTRANO', 50200, 'Manutencao', 'MAT-10', 'CORREIA', '2 UNID', '', 'Extrusao', 'SUP B', '4500123', 'Portaria 1'],
          ['07/06/2025 04:00', 'CICLANO', 50300, '', 'MAT-11', 'FITA', '0 M', 'X', '', '', '', ''],
          ['07/06/2025 05:00', 'OCULTO', 50400, '', 'MAT-12', 'CABO', '2,5 M', 'X', '', '', '', ''],
        ],
        (ws) => {
          ws['!rows'] = [];
          ws['!rows'][5] = { hidden: true };
        },
      ],
    ]);
  const lido = XLSX.read(arq.buffer, { type: 'buffer', cellStyles: true });
  assert.equal(lido.Sheets['Retirada material Almoxarifado']['!rows'][5].hidden, true, 'a linha está mesmo oculta no arquivo');
  const r = await imp.importar(GESTOR, arq, { gravar: true });
  const aba = abaDe(r, 'Retirada material Almoxarifado');
  assert.equal(aba.lidas, 4);
  assert.equal(aba.novas, 3);
  assert.equal(aba.ignoradas, 1);
  const [a, b, oculto] = estado.almoxarifado;
  assert.equal(a.quantidade, 7760);
  assert.equal(a.unidade_medida, 'KG');
  assert.equal(a.quantidade_texto, '7.760 Kg');
  assert.equal(a.codigo_material, 'SEM CODIGO');
  assert.equal(a.nota_sap, '');
  assert.equal(a.baixa_sap_status, 'pendente');
  assert.equal(a.setor_solicitante, 'Extrusao');
  assert.equal(a.setor, 'Manutencao');
  assert.equal(a.centro_custo, '1005PMAN01');
  assert.equal(a.retirado_em, '2025-06-07T05:00:00.000Z');
  assert.equal(b.quantidade, 2);
  assert.equal(b.unidade_medida, 'UN');
  assert.equal(b.baixa_sap_status, 'lancado_sap');
  assert.equal(b.baixa_sap_documento, '4500123');
  assert.equal(b.maquina_equipamento, 'NÃO INFORMADO');
  assert.equal(oculto.solicitante_nome, 'OCULTO', 'linha oculta também entra');
  assert.equal(oculto.quantidade, 2.5);
  assert.equal(oculto.unidade_medida, 'M');
});

test('Videira e Terceiros, Ocorrências, Ramal e abas vazias/desconhecidas', async () => {
  const { imp, estado } = montar({ ramais: [{ id: 1, ramal: '2000', nome: 'JA EXISTE', setor: 'TI' }] });
  const r = await imp.importar(
    GESTOR,
    arquivo([
      ['Plan1', [[]]],
      [
        'Videira e Terceiros',
        [
          ['VIDEIRA E TERCEIROS'],
          ['DATA/HORA CHEGADA', 'DATA/HORA SAÍDA', 'MOTORISTA', 'CLIENTE', 'PLACA', 'DESTINO', 'SAP / SIGE', 'PORTARIA', 'LIXO'],
          ['01/07/2025 08:00', '01/07/2025 10:00', 'MOTORISTA V', 'TRANSFERENCIA VIDEIRA', 'aaa-12b3', 'EXPEDIÇÃO', 123456, 'Portaria 1', 'x'],
          ['01/07/2025 09:00', '', 'MOTORISTA C', 'COLETA RESÍDUOS', 'XYZ12', 'PÁTIO', 'SIGE 9', 'Portaria 1', ''],
          ['01/07/2025 11:00', '', 'MOTORISTA T', 'TRANSPORTADORA', 'QWE1234', '', '', '', ''],
        ],
      ],
      [
        'Ocorrencias - Registros',
        [
          ['OCORRÊNCIAS'],
          ['DATA / HORA', 'SITUAÇÃO', 'PORTARIA'],
          ['02/07/2025 03:00', 'Portão lateral encontrado aberto durante a ronda da madrugada.\nFechado e avisado o supervisor.', 'Vigilante A'],
        ],
      ],
      [
        'Ramal',
        [
          ['Ramal', '', 'Nome', 'Setor'],
          ['2000', '', 'JA EXISTE', 'TI'],
          ['', 2001, 'RECEPÇÃO ', 'ADM '],
          [2002, '', 'PORTARIA', 'SEGURANÇA'],
        ],
        (ws) => {
          ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } }];
        },
      ],
      ['Aba Estranha', [['qualquer coisa']]],
    ]),
    { gravar: true }
  );
  assert.equal(abaDe(r, 'Plan1').destino, 'ignorada');
  assert.equal(abaDe(r, 'Aba Estranha').destino, 'ignorada');

  const [v, c, t] = estado.patio;
  assert.equal(v.categoria, 'videira');
  assert.equal(v.tipo_operacao, 'transferencia');
  assert.equal(v.placa, 'AAA12B3');
  assert.equal(v.numero_sap_sige, '123456');
  assert.equal(v.destino_setor, 'EXPEDIÇÃO');
  assert.equal(v.status, 'finalizado');
  assert.equal(c.categoria, 'terceiro_carga');
  assert.equal(c.tipo_operacao, 'coleta');
  assert.equal(c.placa, 'XYZ12', 'placa fora do padrão não é recusada');
  assert.equal(t.categoria, 'terceiro_carga');
  assert.equal(t.tipo_operacao, '');

  const [o] = estado.ocorrencias;
  assert.equal(o.registrado_em, '2025-07-02T06:00:00.000Z');
  assert.ok(o.relato.includes('\n'));
  assert.equal(o.titulo, 'Portão lateral encontrado aberto durante a ronda da…');
  assert.equal(o.criado_por_nome, 'VIGILANTE A');
  assert.equal(o.categoria, 'outros');
  assert.deepEqual(o.complementos, []);

  const ramal = abaDe(r, 'Ramal');
  assert.equal(ramal.lidas, 3);
  assert.equal(ramal.novas, 2);
  assert.equal(ramal.repetidas, 1, 'já cadastrado na tela');
  const recepcao = estado.ramais.find((x) => x.nome === 'RECEPÇÃO');
  assert.equal(recepcao.ramal, '2001', 'A:B mesclado');
  assert.equal(recepcao.setor, 'ADM');
  assert.ok(recepcao.chave_importacao);
});

test('todas as linhas de uma tabela saem com as mesmas colunas (upsert em lote do Supabase)', async () => {
  const { imp, estado } = montar();
  await imp.importar(
    GESTOR,
    arquivo([
      ...planilhaVeiculos(),
      [
        'Taxi',
        [
          ['DATA / HORA', 'CRACHA', 'NOME', 'SETOR', 'AUTORIZADO POR', 'ORIGEM', 'DESTINO', 'PLACA', 'PORTARIA'],
          ['20/03/2025 22:15', '1 / 2', 'A / B', 'X', '', '', '', '', ''],
        ],
      ],
      [
        'Funcionarios fora de horario',
        [
          ['DATA / HORA', 'CRACHÁ', 'NOME', 'SETOR', 'AUTORIZADO POR', 'OBSERVAÇÃO', 'PORTARIA', 'AUTORIZAÇÃO?'],
          ['05/04/2025 06:10', 1, 'A', '', '', 'ENTRADA', '', 'SIM'],
          ['05/04/2025 06:20', '', 'B', '', '', '', '', ''],
        ],
      ],
    ]),
    { gravar: true }
  );
  for (const lista of [estado.viagens, estado.pessoas]) {
    const colunas = lista.map((l) => Object.keys(l).sort().join(','));
    assert.ok(lista.length >= 2);
    assert.equal(new Set(colunas).size, 1);
  }
});

test('datas toleradas e recusadas', () => {
  const { lerDataHora, lerKm, lerQuantidade, extrairNfs, lerAutorizacao } = _interno;
  const iso = (v, o) => (lerDataHora(v, o) || {}).iso;
  assert.equal(iso('15//03/2025 08:00'), '2025-03-15T11:00:00.000Z');
  assert.equal(iso('15/03/202508:00'), '2025-03-15T11:00:00.000Z');
  assert.equal(iso('15/03/2025 08::00'), '2025-03-15T11:00:00.000Z');
  assert.equal(iso('15/03/2025 0800'), '2025-03-15T11:00:00.000Z');
  assert.equal(iso('15/03/2025', { hora: '1430' }), '2025-03-15T17:30:00.000Z');
  assert.ok(lerDataHora('15/03/20255 08:00').erro);
  assert.ok(lerDataHora('15/03/202 08:00').erro);
  assert.equal(lerDataHora(''), null);
  assert.equal(lerDataHora(0), null);
  // Veículos: m/d/aa em texto
  assert.equal(iso('3/15/25 8:00', { ordem: 'auto' }), '2025-03-15T11:00:00.000Z');
  // Ambígua: escolhe a mais perto da referência
  const ref = Date.parse('2025-04-02T12:00:00.000Z');
  assert.equal(iso('4/3/25 10:00', { ordem: 'auto', referencia: ref }), '2025-04-03T13:00:00.000Z');
  assert.equal(lerDataHora('4/3/25 10:00', { ordem: 'auto' }).ambigua, true);

  assert.equal(lerKm('12.345').valor, 12345);
  assert.ok(lerKm('12,345').erro);
  assert.ok(lerKm(123.5).erro);
  assert.deepEqual(lerQuantidade('1.234,5 kg'), { quantidade: 1234.5, unidade: 'KG', texto: '1.234,5 kg' });
  assert.deepEqual(extrairNfs('123 / 00456/123'), ['123', '456']);
  assert.deepEqual(lerAutorizacao('SIM (E-MAIL)'), { confirmada: true, canal: 'email' });
});
