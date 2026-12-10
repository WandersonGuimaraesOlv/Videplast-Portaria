// Suíte completa de testes v2 da API do Controle de Portaria com banco em memória e dados 100% sintéticos.
// Executa o Express em memória (sem abrir socket TCP), rodando em qualquer ambiente isolado.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Duplex } = require('node:stream');
const XLSX = require('xlsx');
const { criarApp } = require('../src/app');
const { criarRepositorioMemoria, criarRepositorioPostgres } = require('../src/modules/dados');
const { sementeLocalV2 } = require('../src/modules/dados/semente-local');

function sementeSinteticaV2() {
  return {
    veiculos: [
      { placa: 'ABC1D23', descricao: 'Caminhão Truck Teste', tipo: 'caminhao', ultimo_km: 150000, situacao: 'no_patio', filial: 1005 },
      { placa: 'XYZ9E87', descricao: 'Utilitário Apoio', tipo: 'utilitario', ultimo_km: 42000, situacao: 'no_patio', filial: 1005 },
    ],
    motoristas: [
      { id: 1, nome: 'MOTORISTA ALFA', cracha: '90001', ativo: true },
      { id: 2, nome: 'MOTORISTA BETA', cracha: '90002', ativo: true },
    ],
    operadores: [
      { cracha: 'porteiro.teste', nome: 'Porteiro Guarita 01', funcao: 'porteiro', posto_padrao: 'Portaria Principal', turno_padrao: '1º Turno', ativo: true },
      { cracha: 'vigilante.teste', nome: 'Vigilante Guarita 01', funcao: 'vigilante', posto_padrao: 'Portaria Principal', turno_padrao: '1º Turno', ativo: true },
    ],
    supervisores: [
      { cracha: 'sup.extrusao', nome: 'Supervisor Extrusão', centro_custo: '1005PEXT03' },
    ],
    perfis: [
      { cracha: 'gerente.teste', nome: 'Gerente Industrial Teste', papel: 'gerente' },
      { cracha: 'exp.teste', nome: 'Expedição Consulta Teste', papel: 'expedicao' },
      { cracha: 'almox.teste', nome: 'Almoxarife SAP Teste', papel: 'almoxarifado' },
    ],
    gestores: [
      { cracha: 'gestor.teste', nome: 'Gestor TI Teste' },
    ],
    crachas: [
      { id: '50100', nome_completo: 'COLABORADOR EXEMPLO UM', setor: 'Extrusoras ate 5 Camadas', unidade: 1005 },
      { id: '50200', nome_completo: 'COLABORADOR MANUTENCAO', setor: 'Manutencao', unidade: 1005 },
    ],
    ramais: [
      { id: 1, setor: 'Guarita Principal', responsavel: 'Portaria', ramal: '2100', telefone: '' },
    ],
  };
}

class SocketMemoria extends Duplex {
  _read() {}
  _write(_chunk, _enc, cb) {
    cb();
  }
  setTimeout() {}
  setNoDelay() {}
  setKeepAlive() {}
  destroy() {}
}

function montarMultipart(campo, buffer, nomeArquivo, tipoMime, camposExtras = {}) {
  const boundary = '----PortariaTesteBoundary987654321';
  const partes = [];
  for (const [k, v] of Object.entries(camposExtras)) {
    partes.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
        'utf8'
      )
    );
  }
  partes.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${campo}"; filename="${nomeArquivo}"\r\nContent-Type: ${tipoMime}\r\n\r\n`,
      'utf8'
    )
  );
  partes.push(buffer);
  partes.push(Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'));
  return {
    body: Buffer.concat(partes),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

function criarContextoTeste({ modoLocal = false } = {}) {
  const repo = criarRepositorioMemoria(sementeSinteticaV2());
  const app = criarApp({ repo, filial: 1005, modoLocal });

  function chamarRaw(caminho, { metodo = 'GET', usuario = 'vigilante.teste', headersExtras = {}, bodyBuffer = null } = {}) {
    return new Promise((resolve, reject) => {
      const socket = new SocketMemoria();
      const req = new http.IncomingMessage(socket);
      req.method = metodo;
      req.url = caminho;
      req.headers = { ...headersExtras };
      if (usuario) req.headers['x-usuario'] = usuario;
      if (bodyBuffer) req.headers['content-length'] = String(bodyBuffer.length);

      const res = new http.ServerResponse(req);
      res.assignSocket(socket);
      const pedacos = [];
      const origWrite = res.write.bind(res);
      const origEnd = res.end.bind(res);

      res.write = (chunk, encoding, cb) => {
        if (chunk) pedacos.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
        return origWrite(chunk, encoding, cb);
      };
      res.end = (chunk, encoding, cb) => {
        if (chunk) pedacos.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
        origEnd(chunk, encoding, cb);
        const raw = Buffer.concat(pedacos);
        resolve({ status: res.statusCode, headers: res.getHeaders(), raw });
      };

      let enviado = false;
      req._read = function lerCorpo() {
        if (enviado) return;
        enviado = true;
        if (bodyBuffer) this.push(bodyBuffer);
        this.complete = true;
        this.push(null);
      };

      app.handle(req, res, reject);
    });
  }

  async function req(caminho, { metodo = 'GET', usuario = 'vigilante.teste', corpo = null, headersExtras = {} } = {}) {
    const hdrs = { ...headersExtras };
    let buf = null;
    if (corpo !== null) {
      hdrs['content-type'] = 'application/json';
      buf = Buffer.from(JSON.stringify(corpo), 'utf8');
    }
    const resp = await chamarRaw(caminho, { metodo, usuario, headersExtras: hdrs, bodyBuffer: buf });
    const json = JSON.parse(resp.raw.toString('utf8'));
    return { status: resp.status, corpo: json };
  }

  async function abrirTurnoPadrao() {
    const r = await req('/api/turnos', {
      metodo: 'POST',
      usuario: 'porteiro.teste',
      corpo: {
        posto: 'Portaria Principal',
        turno: '1º Turno',
        porteiro_cracha: 'porteiro.teste',
        vigilante_cracha: 'vigilante.teste',
        observacao: 'Abertura sintética de teste',
      },
    });
    assert.equal(r.status, 200);
    return r.corpo.turno;
  }

  return { repo, req, chamarRaw, abrirTurnoPadrao };
}

test('Saúde, autenticação X-Usuario, cookie em modoLocal e todos os perfis da v2', async () => {
  const ctx = criarContextoTeste({ modoLocal: true });

  const health = await ctx.req('/api/health', { usuario: '' });
  assert.equal(health.status, 200);
  assert.equal(health.corpo.status, 'ok');

  const semCracha = await ctx.req('/api/eu', { usuario: '' });
  assert.equal(semCracha.status, 401);

  // Cookie de perfil local funciona quando modoLocal=true e X-Usuario está vazio
  const viaCookie = await ctx.req('/api/eu', {
    usuario: '',
    headersExtras: { cookie: 'portaria_dev_usuario=porteiro.teste' },
  });
  assert.equal(viaCookie.status, 200);
  assert.equal(viaCookie.corpo.usuario.funcao, 'porteiro');

  // Expedição vê apenas Frota e Ramais (bloqueado em Pátio, Colaboradores e Relatórios)
  const euExp = await ctx.req('/api/eu', { usuario: 'exp.teste' });
  assert.equal(euExp.corpo.usuario.expedicao, true);
  assert.equal((await ctx.req('/api/frota', { usuario: 'exp.teste' })).status, 200);
  assert.equal((await ctx.req('/api/patio', { usuario: 'exp.teste' })).status, 403);
  assert.equal((await ctx.req('/api/relatorios', { usuario: 'exp.teste' })).status, 403);

  // Almoxarifado vê apenas Almoxarifado e Ramais (bloqueado em Frota e Pátio)
  const euAlmox = await ctx.req('/api/eu', { usuario: 'almox.teste' });
  assert.equal(euAlmox.corpo.usuario.almoxarifado, true);
  assert.equal((await ctx.req('/api/almoxarifado', { usuario: 'almox.teste' })).status, 200);
  assert.equal((await ctx.req('/api/frota', { usuario: 'almox.teste' })).status, 403);

  // Gerente e Supervisor possuem leitura_total (consultam tudo, mas não registram)
  const euGer = await ctx.req('/api/eu', { usuario: 'gerente.teste' });
  assert.equal(euGer.corpo.usuario.leitura_total, true);
  const euSup = await ctx.req('/api/eu', { usuario: 'sup.extrusao' });
  assert.equal(euSup.corpo.usuario.leitura_total, true);
  assert.deepEqual(euSup.corpo.usuario.ccs, ['1005PEXT03']);

  // Usuário sem nenhum papel na Portaria ainda pode consultar Ramais
  const ramaisVisitante = await ctx.req('/api/ramais', { usuario: 'visitante.portal' });
  assert.equal(ramaisVisitante.status, 200);
  assert.equal(ramaisVisitante.corpo.ramais.length, 1);
});

test('Turnos v2: bloqueio sem turno aberto, Porteiro vs Vigilante, fechamento com relatório e indicadores', async () => {
  const ctx = criarContextoTeste();

  // Operador sem turno aberto não consegue lançar
  const bloqueado = await ctx.req('/api/ocorrencias', {
    metodo: 'POST',
    usuario: 'vigilante.teste',
    corpo: { categoria: 'ronda', gravidade: 'baixa', relato: 'Tentativa sem abrir turno.' },
  });
  assert.equal(bloqueado.status, 400);
  assert.match(bloqueado.corpo.erro, /Abra o turno/i);

  // Operador consegue listar operadores ativos para abrir o turno
  const listaOps = await ctx.req('/api/turnos/operadores', { usuario: 'porteiro.teste' });
  assert.equal(listaOps.status, 200);
  assert.equal(listaOps.corpo.operadores.length, 2);

  // Abre turno com Porteiro + Vigilante
  const turno = await ctx.abrirTurnoPadrao();
  assert.equal(turno.status, 'aberto');
  assert.equal(turno.porteiro_nome, 'Porteiro Guarita 01');
  assert.equal(turno.vigilante_nome, 'Vigilante Guarita 01');

  // GET /api/eu passa a trazer turnoAtual preenchido
  const euComTurno = await ctx.req('/api/eu', { usuario: 'porteiro.teste' });
  assert.equal(euComTurno.corpo.usuario.turnoAtual.id, turno.id);

  // Bloqueia segundo turno aberto no mesmo posto
  const dup = await ctx.req('/api/turnos', {
    metodo: 'POST',
    usuario: 'porteiro.teste',
    corpo: { posto: 'Portaria Principal', turno: '2º Turno', porteiro_cracha: 'porteiro.teste', vigilante_cracha: 'vigilante.teste' },
  });
  assert.equal(dup.status, 400);

  // Lançamento feito pelo Porteiro e outro pelo Vigilante
  const ocPorteiro = await ctx.req('/api/ocorrencias', {
    metodo: 'POST',
    usuario: 'porteiro.teste',
    corpo: {
      categoria: 'equipamento_guarita',
      gravidade: 'baixa',
      titulo: 'Conferência de abertura',
      relato: 'Registro 1\nSegunda linha preservada.',
      registrado_por: 'porteiro',
    },
  });
  assert.equal(ocPorteiro.status, 200);
  assert.equal(ocPorteiro.corpo.ocorrencia.registrado_por_funcao, 'porteiro');
  assert.match(ocPorteiro.corpo.ocorrencia.relato, /\nSegunda linha/);

  const ocVigilante = await ctx.req('/api/ocorrencias', {
    metodo: 'POST',
    usuario: 'porteiro.teste', // mesmo logado como porteiro, o seletor "Quem está registrando" permite gravar como vigilante do turno
    corpo: {
      categoria: 'seguranca',
      gravidade: 'alta',
      titulo: 'Ronda noturna do pátio',
      relato: 'Ronda perimetral concluída.',
      registrado_por: 'vigilante',
    },
  });
  assert.equal(ocVigilante.status, 200);
  assert.equal(ocVigilante.corpo.ocorrencia.registrado_por_funcao, 'vigilante');
  assert.equal(ocVigilante.corpo.ocorrencia.registrado_por_cracha, 'vigilante.teste');

  // Fecha o turno e confere o relatório completo
  const fechamento = await ctx.req(`/api/turnos/${turno.id}/fechar`, {
    metodo: 'POST',
    usuario: 'vigilante.teste',
    corpo: { observacao: 'Passagem de serviço concluída.' },
  });
  assert.equal(fechamento.status, 200);
  assert.equal(fechamento.corpo.turno.status, 'fechado');
  assert.equal(fechamento.corpo.relatorio.totais.ocorrencias, 2);
  assert.equal(fechamento.corpo.relatorio.por_quem.porteiro, 1);
  assert.equal(fechamento.corpo.relatorio.por_quem.vigilante, 1);

  // Indicadores por turno na semana/mês
  const ind = await ctx.req('/api/turnos/indicadores?periodo=semana', { usuario: 'gerente.teste' });
  assert.equal(ind.status, 200);
  assert.equal(ind.corpo.indicadores.destaque, '1º Turno');
});

test('Frota v2: travas de KM, múltiplas NFs na saída, conferência parcial na chegada e baixa posterior de canhoto', async () => {
  const ctx = criarContextoTeste();
  await ctx.abrirTurnoPadrao();

  // Rejeita KM de saída menor que o último KM sem justificativa
  const kmMenor = await ctx.req('/api/frota/viagens/saida', {
    metodo: 'POST',
    corpo: {
      placa: 'ABC1D23',
      tipo_viagem: 'entrega',
      numeros_nf: ['1010', '1011', '1012'],
      motorista_nome: 'MOTORISTA ALFA',
      cliente: 'CLIENTE SINTÉTICO LTDA',
      destino: 'UBERLANDIA - MG',
      km_saida: 149900,
      registrado_por: 'porteiro',
    },
  });
  assert.equal(kmMenor.status, 400);

  // Saída válida com 3 NFs gera viagem aberta + canhoto com as 3 NFs esperadas
  const saida = await ctx.req('/api/frota/viagens/saida', {
    metodo: 'POST',
    corpo: {
      placa: 'ABC1D23',
      tipo_viagem: 'entrega',
      documento: '148001',
      numeros_nf: ['001010', '1011', '1012'],
      motorista_nome: 'MOTORISTA ALFA',
      cliente: 'CLIENTE SINTÉTICO LTDA',
      destino: 'UBERLANDIA - MG',
      saida_em: '2026-11-20T08:00:00.000Z',
      km_saida: 150000,
      registrado_por: 'porteiro',
    },
  });
  assert.equal(saida.status, 200);
  assert.deepEqual(saida.corpo.viagem.numeros_nf, ['1010', '1011', '1012']);
  assert.equal(saida.corpo.canhoto.qtd_total, 3);

  // Bloqueia segunda saída da mesma placa e mesmo motorista enquanto em viagem
  const duplicada = await ctx.req('/api/frota/viagens/saida', {
    metodo: 'POST',
    corpo: {
      placa: 'ABC1D23',
      tipo_viagem: 'manutencao',
      motorista_nome: 'MOTORISTA BETA',
      cliente: 'OFICINA TESTE',
      destino: 'RIO VERDE - GO',
      km_saida: 150010,
      registrado_por: 'porteiro',
    },
  });
  assert.equal(duplicada.status, 400);

  // Chegada trazendo apenas 2 das 3 NFs: calcula KM/tempo (> 24h) e aponta a NF faltante
  const chegada = await ctx.req(`/api/frota/viagens/${saida.corpo.viagem.id}/chegada`, {
    metodo: 'POST',
    corpo: {
      chegada_em: '2026-11-22T14:30:00.000Z',
      km_chegada: 150850,
      canhotos_recebidos: ['1010', '1012'],
      canhotos_observacao: 'NF 1011 ficou para envio posterior',
      registrado_por: 'vigilante',
    },
  });
  assert.equal(chegada.status, 200);
  assert.equal(chegada.corpo.viagem.km_rodados, 850);
  assert.equal(chegada.corpo.viagem.minutos_gastos, 3270);
  assert.equal(chegada.corpo.conferencia.ok, false);
  assert.deepEqual(chegada.corpo.conferencia.faltando, ['1011']);

  // Lista de canhotos pendentes mostra exatamente a NF 1011 faltando
  const pendentes = await ctx.req('/api/canhotos?status=pendentes');
  assert.equal(pendentes.corpo.canhotos.length, 1);
  assert.deepEqual(pendentes.corpo.canhotos[0].faltando, ['1011']);

  // Baixa posterior da NF 1011 conclui o canhoto
  const baixaFinal = await ctx.req(`/api/canhotos/${saida.corpo.canhoto.id}/baixa`, {
    metodo: 'POST',
    corpo: { numeros_entregues: ['1011'], registrado_por: 'porteiro' },
  });
  assert.equal(baixaFinal.status, 200);
  assert.equal(baixaFinal.corpo.canhoto.status, 'completo');
  assert.equal(baixaFinal.corpo.canhoto.qtd_entregue, 3);

  // Canhoto por quantidade (sem lista de NFs): baixas parciais somam qtd_entregue em vez de sobrescrever
  const avulso = await ctx.req('/api/canhotos', {
    metodo: 'POST',
    corpo: { documento: 'ROM-500', motorista_nome: 'MOTORISTA BETA', qtd_total: 4, registrado_por: 'porteiro' },
  });
  assert.equal(avulso.status, 200);
  const b1 = await ctx.req(`/api/canhotos/${avulso.corpo.canhoto.id}/baixa`, {
    metodo: 'POST',
    corpo: { qtd_entregue: 1, registrado_por: 'porteiro' },
  });
  assert.equal(b1.corpo.canhoto.qtd_entregue, 1);
  assert.equal(b1.corpo.canhoto.status, 'parcial');
  const b2 = await ctx.req(`/api/canhotos/${avulso.corpo.canhoto.id}/baixa`, {
    metodo: 'POST',
    corpo: { qtd_entregue: 2, registrado_por: 'vigilante' },
  });
  assert.equal(b2.corpo.canhoto.qtd_entregue, 3);
  assert.equal(b2.corpo.canhoto.status, 'parcial');
});

test('Colaboradores, Táxi com múltiplos passageiros/rateio por CC, Almoxarifado SAP e Importação/Exportação .xlsx', async () => {
  const ctx = criarContextoTeste();
  await ctx.abrirTurnoPadrao();

  // Cadastro manual de novo colaborador (crachá alfanumérico) pelo próprio operador + busca por crachá
  const novoColab = await ctx.req('/api/cadastro-colaboradores', {
    metodo: 'POST',
    usuario: 'porteiro.teste',
    corpo: { cracha: 'NOVO-77', nome: 'COLABORADOR RECEM CONTRATADO', setor: 'Impressoras 8 Cores', centro_custo: '1007PIMP02' },
  });
  assert.equal(novoColab.status, 200);
  assert.equal(novoColab.corpo.colaborador.centro_custo, '1005PIMP02');

  const buscaNovo = await ctx.req('/api/pessoas/cracha/NOVO-77', { usuario: 'porteiro.teste' });
  assert.equal(buscaNovo.status, 200);
  assert.equal(buscaNovo.corpo.pessoa.nome, 'COLABORADOR RECEM CONTRATADO');
  assert.equal(buscaNovo.corpo.pessoa.centro_custo_sugerido, '1005PIMP02');

  // Corrida de táxi com 3 passageiros (2 de 1005PEXT03 e 1 de 1005PIMP02) dividindo R$ 90,00 -> R$ 60,00 e R$ 30,00
  const taxi = await ctx.req('/api/colaboradores', {
    metodo: 'POST',
    corpo: {
      tipo: 'taxi',
      sentido: 'saida',
      autorizador: 'GERENTE PRODUCAO',
      autorizacao_canal: 'whatsapp',
      autorizacao_confirmada: true,
      taxi_origem: 'VIDEPLAST RIO VERDE',
      taxi_destino: 'CENTRO',
      taxi_valor: 90,
      entrada_em: '2026-11-25T22:10:00.000Z',
      registrado_por: 'porteiro',
      passageiros: [
        { cracha: '50100', nome: 'COLABORADOR EXEMPLO UM', setor: 'Extrusão', centro_custo: '1007PEXT03' },
        { cracha: '50200', nome: 'COLABORADOR MANUTENCAO', setor: 'Extrusão Apoio', centro_custo: '1005PEXT03' },
        { cracha: 'NOVO-77', nome: 'COLABORADOR RECEM CONTRATADO', setor: 'Impressão', centro_custo: '1005PIMP02' },
      ],
    },
  });
  assert.equal(taxi.status, 200);
  assert.equal(taxi.corpo.registro.passageiros.length, 3);
  assert.equal(taxi.corpo.registro.centro_custo, '1005PEXT03');

  // Almoxarifado fora de hora com quantidade textual + baixa exclusiva pelo perfil almoxarifado ou gestor
  const almox = await ctx.req('/api/almoxarifado', {
    metodo: 'POST',
    corpo: {
      codigo_material: 'MAT-00421',
      descricao_material: 'GRAXA ESPECIAL ALTA TEMP',
      quantidade: '7.760 Kg',
      maquina_equipamento: 'EXTRUSORA 03',
      solicitante_cracha: '50200',
      centro_custo: '1005PEXT03',
      nota_sap: '450011',
      registrado_por: 'vigilante',
    },
  });
  assert.equal(almox.status, 200);
  assert.equal(almox.corpo.retirada.quantidade_texto, '7.760 Kg');

  // Supervisor (apenas leitura) não pode dar baixa SAP; perfil almoxarifado pode
  const tentativaSup = await ctx.req(`/api/almoxarifado/${almox.corpo.retirada.id}/baixa-sap`, {
    metodo: 'POST',
    usuario: 'sup.extrusao',
    corpo: { baixa_sap_documento: 'RES-1' },
  });
  assert.equal(tentativaSup.status, 403);

  const baixaAlmox = await ctx.req(`/api/almoxarifado/${almox.corpo.retirada.id}/baixa-sap`, {
    metodo: 'POST',
    usuario: 'almox.teste',
    corpo: { baixa_sap_documento: 'RES-4500912' },
  });
  assert.equal(baixaAlmox.status, 200);
  assert.equal(baixaAlmox.corpo.retirada.baixa_sap_status, 'lancado_sap');

  // Exportação dedicada do Almoxarifado
  const expAlmox = await ctx.chamarRaw('/api/almoxarifado/exportar', { usuario: 'almox.teste' });
  assert.equal(expAlmox.status, 200);
  const wbAlmox = XLSX.read(expAlmox.raw, { type: 'buffer' });
  assert.ok(wbAlmox.SheetNames.length >= 1);

  // Relatório mensal confere rateio exato de táxi por passageiro/CC
  const rel = await ctx.req('/api/relatorios?mes=2026-11', { usuario: 'gerente.teste' });
  assert.equal(rel.status, 200);
  assert.equal(rel.corpo.totalTaxiGeral, 90);
  const ccExt = rel.corpo.rateioTaxi.find((r) => r.centro_custo === '1005PEXT03');
  const ccImp = rel.corpo.rateioTaxi.find((r) => r.centro_custo === '1005PIMP02');
  assert.equal(ccExt.passageiros, 2);
  assert.equal(ccExt.valor_total, 60);
  assert.equal(ccImp.passageiros, 1);
  assert.equal(ccImp.valor_total, 30);

  // Importação idempotente de planilha .xlsx via endpoint HTTP /api/importar/planilha
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['DOC', 'DATA / HORA SAÍDA', 'DATA / HORA CHEGADA', 'MOTORISTA', 'CLIENTE', 'DESTINO', 'TEMPO GASTO', 'KM SAÍDA', 'KM CHEGADA', 'KM RODADOS', 'PORTARIA'],
    ['99001/99002', '2026-11-10 08:00:00', '2026-11-11 10:00:00', 'MOTORISTA SINTETICO', 'CLIENTE TESTE', 'GOIANIA - GO', '00:00:00', '10000', '10450', '-450', 'PORTARIA 1'],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'TST1A23');
  const bufferXlsx = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

  const mp1 = montarMultipart(
    'planilha',
    bufferXlsx,
    'controle_veiculos_sintetico.xlsx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    { gravar: 'sim' }
  );
  const imp1 = await ctx.chamarRaw('/api/importar/planilha', {
    metodo: 'POST',
    usuario: 'gestor.teste',
    headersExtras: { 'content-type': mp1.contentType },
    bodyBuffer: mp1.body,
  });
  assert.equal(imp1.status, 200, imp1.raw.toString('utf8'));
  const jsonImp1 = JSON.parse(imp1.raw.toString('utf8'));
  assert.equal(jsonImp1.importacao.gravado, true);
  assert.equal(jsonImp1.importacao.abas[0].novas, 1);

  // Reimportar o mesmo arquivo não duplica (aparece como repetida)
  const imp2 = await ctx.chamarRaw('/api/importar/planilha', {
    metodo: 'POST',
    usuario: 'gestor.teste',
    headersExtras: { 'content-type': mp1.contentType },
    bodyBuffer: mp1.body,
  });
  const jsonImp2 = JSON.parse(imp2.raw.toString('utf8'));
  assert.equal(jsonImp2.importacao.abas[0].novas, 0);
  assert.equal(jsonImp2.importacao.abas[0].repetidas, 1);

  // Exportação consolidada gera todas as 10 abas da v2
  const expCompleta = await ctx.chamarRaw('/api/exportar?mes=2026-11', { usuario: 'gestor.teste' });
  assert.equal(expCompleta.status, 200);
  const wbCompleto = XLSX.read(expCompleta.raw, { type: 'buffer' });
  assert.equal(wbCompleto.SheetNames.length, 10);
});

test('Semente local de homologação v2 carrega sem erros em todos os módulos e relatórios', async () => {
  const repo = criarRepositorioMemoria(sementeLocalV2());
  const app = criarApp({ repo, filial: 1005, modoLocal: true, usuarioDev: 'gestor.ti' });

  function getJson(caminho, usuario = 'gestor.ti') {
    return new Promise((resolve, reject) => {
      const socket = new SocketMemoria();
      const req = new http.IncomingMessage(socket);
      req.method = 'GET';
      req.url = caminho;
      req.headers = usuario ? { 'x-usuario': usuario } : {};
      req.complete = true;
      req.push(null);
      const res = new http.ServerResponse(req);
      res.assignSocket(socket);
      const chunks = [];
      const origEnd = res.end.bind(res);
      res.end = (c, enc, cb) => {
        if (c) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c, enc));
        origEnd(c, enc, cb);
        resolve({ status: res.statusCode, corpo: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      };
      app.handle(req, res, reject);
    });
  }

  const devPerfis = await getJson('/api/dev-perfis', '');
  assert.equal(devPerfis.status, 200);
  assert.ok(devPerfis.corpo.operadores.length >= 2);
  assert.ok(devPerfis.corpo.perfis.length >= 3);

  const painel = await getJson('/api/guarita/painel', 'porteiro.01');
  assert.equal(painel.status, 200);
  assert.equal(painel.corpo.contadores.frota_na_rua, 1);
  assert.equal(painel.corpo.contadores.canhotos_faltantes, 3);

  const relTurno1 = await getJson('/api/turnos/1/relatorio', 'porteiro.01');
  assert.equal(relTurno1.status, 200);
  assert.equal(relTurno1.corpo.relatorio.totais.total, 3);

  const relMes = await getJson('/api/relatorios', 'gerente.ind');
  assert.equal(relMes.status, 200);
  assert.equal(relMes.corpo.totalTaxiGeral, 48);
});

test('Repositório PostgreSQL local + fotos em disco local + rota protegida /api/fotos/ocorrencias', async () => {
  const pastaTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'portaria-fotos-teste-'));
  const consultas = [];
  const poolFalso = {
    async query(sql, params = []) {
      consultas.push({ sql, params });
      if (/INSERT INTO "por_registros_pessoas"/i.test(sql)) {
        return {
          rows: [
            {
              id: '42',
              tipo: 'taxi',
              taxi_valor: '75.50',
              entrada_em: new Date('2026-12-09T12:00:00.000Z'),
              passageiros: JSON.parse(params[params.length - 1]),
            },
          ],
        };
      }
      if (/SELECT "chave_importacao"/i.test(sql)) {
        return { rows: [{ chave_importacao: 'abc123' }] };
      }
      return { rows: [] };
    },
  };

  const repoPg = criarRepositorioPostgres({ fotosDir: pastaTmp, pool: poolFalso });
  await repoPg.inicializar({ tentativas: 1 });
  assert.match(consultas[0].sql, /create table if not exists public\.por_turnos/i);

  // Confere serialização JSONB de passageiros e normalização de bigint/numeric/Date
  const salvo = await repoPg.inserirRegistroPessoa({
    tipo: 'taxi',
    nome_colaborador: 'TESTE PG',
    taxi_valor: 75.5,
    passageiros: [{ cracha: '50100', nome: 'TESTE PG', centro_custo: '1005PEXT03' }],
  });
  assert.equal(salvo.id, 42);
  assert.equal(salvo.taxi_valor, 75.5);
  assert.equal(salvo.entrada_em, '2026-12-09T12:00:00.000Z');
  assert.equal(Array.isArray(salvo.passageiros), true);

  const chaves = await repoPg.chavesImportadas('por_frota_viagens', ['abc123', 'def456']);
  assert.equal(chaves.has('abc123'), true);

  // Gravação e leitura de foto em disco local + bloqueio de path traversal
  const jpegSintetico = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  await repoPg.enviarArquivo('ocorrencias/teste-1.jpg', jpegSintetico);
  assert.equal(await repoPg.urlAssinada('ocorrencias/teste-1.jpg'), '/fotos/ocorrencias/teste-1.jpg');
  const lido = await repoPg.lerArquivo('ocorrencias/teste-1.jpg');
  assert.equal(lido.tipo, 'image/jpeg');
  assert.deepEqual(lido.buffer, jpegSintetico);
  await assert.rejects(() => repoPg.enviarArquivo('../fora.jpg', jpegSintetico), /inválido/i);
  fs.rmSync(pastaTmp, { recursive: true, force: true });

  // Upload multipart de foto em ocorrência + download protegido por perfil na API
  const ctx = criarContextoTeste();
  await ctx.abrirTurnoPadrao();
  const mpFoto = montarMultipart('foto', jpegSintetico, 'evidencia.jpg', 'image/jpeg', {
    categoria: 'seguranca',
    gravidade: 'media',
    titulo: 'Ocorrência com foto local',
    relato: 'Teste de anexo salvo no volume local.',
    registrado_por: 'vigilante',
  });
  const respOc = await ctx.chamarRaw('/api/ocorrencias', {
    metodo: 'POST',
    usuario: 'vigilante.teste',
    headersExtras: { 'content-type': mpFoto.contentType },
    bodyBuffer: mpFoto.body,
  });
  assert.equal(respOc.status, 200, respOc.raw.toString('utf8'));
  const ocCriada = JSON.parse(respOc.raw.toString('utf8')).ocorrencia;
  assert.match(ocCriada.foto_caminho, /^ocorrencias\/.+\.jpg$/);

  const listaOc = await ctx.req('/api/ocorrencias', { usuario: 'gerente.teste' });
  const urlFoto = listaOc.corpo.ocorrencias[0].foto_url;
  assert.match(urlFoto, /^\/fotos\/ocorrencias\/.+\.jpg$/);

  // Gerente baixa a foto normalmente; perfil Expedição (sem acesso a ocorrências) recebe 403
  const okFoto = await ctx.chamarRaw(`/api${urlFoto}`, { usuario: 'gerente.teste' });
  assert.equal(okFoto.status, 200);
  assert.deepEqual(okFoto.raw, jpegSintetico);

  const negadoFoto = await ctx.chamarRaw(`/api${urlFoto}`, { usuario: 'exp.teste' });
  assert.equal(negadoFoto.status, 403);
});

test('Abertura de turno exige porteiro e vigilante; substituto digitado cobre o vigilante', async () => {
  const ctx = criarContextoTeste();
  const abrir = (corpo) => ctx.req('/api/turnos', { metodo: 'POST', usuario: 'porteiro.teste', corpo: { posto: 'Portaria Principal', turno: '1º Turno', ...corpo } });

  assert.equal((await abrir({ vigilante_cracha: 'vigilante.teste' })).status, 400);
  assert.equal((await abrir({ porteiro_cracha: 'porteiro.teste' })).status, 400);
  assert.equal((await abrir({ porteiro_cracha: 'porteiro.teste', vigilante_cracha: 'vigilante.teste', substituto_cracha: '123' })).status, 400);

  const ok = await abrir({ porteiro_cracha: 'porteiro.teste', substituto_nome: 'substituto de teste' });
  assert.equal(ok.status, 200);
  assert.equal(ok.corpo.turno.substituto_nome, 'SUBSTITUTO DE TESTE');
  assert.equal(ok.corpo.turno.vigilante_cracha, '');

  const eu = await ctx.req('/api/eu', { usuario: 'porteiro.teste' });
  assert.equal(eu.corpo.usuario.turnoAtual.substituto_nome, 'SUBSTITUTO DE TESTE');

  const oc = await ctx.req('/api/ocorrencias', {
    metodo: 'POST',
    usuario: 'porteiro.teste',
    corpo: { categoria: 'equipamento_guarita', titulo: 'Teste', relato: 'Lançado pelo substituto de teste.', registrado_por: 'substituto' },
  });
  assert.equal(oc.status, 200);
  const rel = await ctx.req(`/api/turnos/${ok.corpo.turno.id}/relatorio`, { usuario: 'porteiro.teste' });
  const evento = rel.corpo.relatorio.eventos.find((e) => e.acao === 'ocorrencia');
  assert.equal(evento.quem_nome, 'SUBSTITUTO DE TESTE');
});

test('Pendência de um turno continua aparecendo no relatório dos turnos seguintes', async () => {
  const ctx = criarContextoTeste();
  const primeiro = await ctx.abrirTurnoPadrao();
  const saida = await ctx.req('/api/frota/viagens/saida', {
    metodo: 'POST',
    corpo: { placa: 'ABC1D23', tipo_viagem: 'manutencao', motorista_nome: 'MOTORISTA ALFA', cliente: 'OFICINA TESTE', destino: 'RIO VERDE - GO', km_saida: 150000, registrado_por: 'porteiro' },
  });
  assert.equal(saida.status, 200);
  const fechado = await ctx.req(`/api/turnos/${primeiro.id}/fechar`, { metodo: 'POST', usuario: 'porteiro.teste', corpo: {} });
  assert.equal(fechado.corpo.relatorio.abertosAgora.viagens, 1);

  const segundo = await ctx.abrirTurnoPadrao();
  const rel = await ctx.req(`/api/turnos/${segundo.id}/relatorio`, { usuario: 'porteiro.teste' });
  assert.equal(rel.corpo.relatorio.itens.viagens.length, 0);
  assert.equal(rel.corpo.relatorio.emAberto.viagens.length, 1);
  assert.equal(rel.corpo.relatorio.emAberto.viagens[0].placa, 'ABC1D23');
});
