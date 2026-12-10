// API da plataforma Controle de Portaria (Videplast — v2).
// Tudo em /api passa pela identificação (X-Usuario vindo do Portal de Acesso pelo Nginx),
// exceto /api/health (e /api/dev-perfis apenas quando MODO_LOCAL=sim fora de produção).
const express = require('express');
const multer = require('multer');
const { criarIdentificacao, exigirLeitura } = require('./modules/identidade');
const { criarFonteDeCadastro } = require('./modules/centros-custo');
const { criarTurnos } = require('./modules/turnos');
const { criarFrota } = require('./modules/frota');
const { criarPatio } = require('./modules/patio');
const { criarPessoas } = require('./modules/pessoas');
const { criarAlmoxarifado } = require('./modules/almoxarifado');
const { criarOcorrencias } = require('./modules/ocorrencias');
const { criarEquipe } = require('./modules/equipe');
const { criarColaboradores } = require('./modules/colaboradores');
const { criarRelatorios } = require('./modules/relatorios');
const { criarImportacao } = require('./modules/importacao');
const { criarRamais } = require('./modules/ramais');
const { erro } = require('./modules/shared/erros');

function criarApp({ repo, filial = 1005, usuarioDev = '', modoLocal = false, limiteUploadMb = 20, agora, emailRelatorio = '' } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  const obterCadastro = criarFonteDeCadastro(repo, filial);
  const identificacao = criarIdentificacao(repo, { usuarioDev, modoLocal });
  const turnos = criarTurnos({ repo, aoMudar: identificacao.esquecer, agora, emailRelatorio });
  const frota = criarFrota({ repo, filial, turnos, agora });
  const patio = criarPatio({ repo, obterCadastro, turnos, agora });
  const pessoas = criarPessoas({ repo, obterCadastro, turnos, agora });
  const almoxarifado = criarAlmoxarifado({ repo, obterCadastro, turnos, filial, agora });
  const ocorrencias = criarOcorrencias({ repo, turnos, agora });
  const equipe = criarEquipe({ repo, obterCadastro, aoMudar: identificacao.esquecer, agora });
  const colaboradores = criarColaboradores({ repo, obterCadastro, aoMudar: identificacao.esquecer, agora });
  const relatorios = criarRelatorios({ repo, obterCadastro, filial, agora });
  const importacao = criarImportacao({ repo, obterCadastro, filial, agora });
  const ramais = criarRamais({ repo, agora });

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: limiteUploadMb * 1024 * 1024, files: 1 } });
  const umArquivo = (campo) => (req, res, next) =>
    upload.single(campo)(req, res, (e) => {
      if (!e) return next();
      if (e.code === 'LIMIT_FILE_SIZE') return next(erro(400, `Arquivo maior que ${limiteUploadMb} MB.`));
      if (e.code === 'LIMIT_UNEXPECTED_FILE' || e.code === 'LIMIT_FILE_COUNT') return next(erro(400, 'Envie um arquivo por vez.'));
      return next(erro(400, `Falha no envio do arquivo: ${e.message}`));
    });

  const rota = (fn) => async (req, res, next) => {
    try {
      const resultado = await fn(req, res);
      if (!res.headersSent) res.json({ sucesso: true, ...(resultado || {}) });
    } catch (e) {
      next(e);
    }
  };
  const corpo = (req) => req.body || {};

  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

  // Apenas em homologação local (MODO_LOCAL=sim): informa ao seletor de testes quais perfis existem
  if (modoLocal) {
    app.get('/api/dev-perfis', rota(async () => {
      const [gestores, operadores, supervisores, perfis] = await Promise.all([
        repo.listarGestores(),
        repo.listarOperadores(),
        repo.listarSupervisores(),
        repo.listarPerfis(),
      ]);
      return { gestores, operadores, supervisores, perfis };
    }));
  }

  const api = express.Router();
  api.use(identificacao.identificar);

  // Identidade e cadastros auxiliares
  api.get('/eu', rota((req) => ({ usuario: req.usuario })));
  api.get('/centros-custo', rota(async () => ({ centrosCusto: await equipe.listarCentrosCusto() })));
  api.get('/pessoas/cracha/:cracha', rota(async (req) => ({ pessoa: await equipe.buscarPessoa(req.usuario, req.params.cracha) })));

  // Turnos da Guarita (Porteiro + Vigilante, fechamento, relatório e indicadores semana/mês)
  api.get('/turnos/atual', rota(async (req) => ({ turno: await turnos.atual(req.usuario, req.query.posto) })));
  api.get('/turnos/operadores', rota(async (req) => ({ operadores: await equipe.listarOperadoresAtivos(req.usuario) })));
  api.get('/turnos/indicadores', rota(async (req) => ({ indicadores: await turnos.indicadores(req.usuario, req.query) })));
  api.get('/turnos', rota(async (req) => ({ turnos: await turnos.listar(req.usuario, req.query) })));
  api.post('/turnos', rota(async (req) => ({ turno: await turnos.abrir(req.usuario, corpo(req)) })));
  api.post('/turnos/:id/fechar', rota((req) => turnos.fechar(req.usuario, req.params.id, corpo(req))));
  api.get('/turnos/:id/relatorio', rota(async (req) => ({ relatorio: await turnos.relatorio(req.usuario, req.params.id) })));

  // Painel da Guarita (tempo real)
  api.get('/guarita/painel', rota((req) => relatorios.painelGuarita(req.usuario)));

  // Frota Interna (veículos, motoristas, viagens e conferência de NFs na chegada)
  api.get('/frota', rota((req) => frota.listarTudo(req.usuario)));
  api.post('/frota/veiculos', rota(async (req) => ({ veiculo: await frota.salvarVeiculo(req.usuario, corpo(req)) })));
  api.delete('/frota/veiculos/:placa', rota((req) => frota.excluirVeiculo(req.usuario, req.params.placa, req.query.motivo)));
  api.post('/frota/motoristas', rota(async (req) => ({ motorista: await frota.salvarMotorista(req.usuario, corpo(req)) })));
  api.put('/frota/motoristas/:id', rota(async (req) => ({ motorista: await frota.salvarMotorista(req.usuario, corpo(req), req.params.id) })));
  api.delete('/frota/motoristas/:id', rota((req) => frota.excluirMotorista(req.usuario, req.params.id)));
  api.post('/frota/viagens/saida', rota((req) => frota.registrarSaida(req.usuario, corpo(req))));
  api.post('/frota/viagens/:id/chegada', rota((req) => frota.registrarChegada(req.usuario, req.params.id, corpo(req))));
  api.post('/frota/viagens/:id/cancelar', rota(async (req) => ({ viagem: await frota.cancelarViagem(req.usuario, req.params.id, corpo(req).motivo) })));

  // Pátio & Logística (Videira, Terceiros SAP/SIGE, Visitantes, Ônibus e Canhotos NF)
  api.get('/patio', rota(async (req) => ({ acessos: await patio.listarPatio(req.usuario, req.query) })));
  api.post('/patio/entrada', rota(async (req) => ({ acesso: await patio.registrarEntradaPatio(req.usuario, corpo(req)) })));
  api.post('/patio/:id/saida', rota(async (req) => ({ acesso: await patio.registrarSaidaPatio(req.usuario, req.params.id, corpo(req)) })));

  api.get('/canhotos', rota(async (req) => ({ canhotos: await patio.listarCanhotos(req.usuario, req.query) })));
  api.post('/canhotos', rota(async (req) => ({ canhoto: await patio.registrarCanhoto(req.usuario, corpo(req)) })));
  api.post('/canhotos/:id/baixa', rota(async (req) => ({ canhoto: await patio.baixarCanhoto(req.usuario, req.params.id, corpo(req)) })));

  // Colaboradores & Exceções (Fora de Horário, Vestiário, Saindo de Uniforme, Táxi com múltiplos passageiros)
  api.get('/colaboradores', rota(async (req) => ({ registros: await pessoas.listar(req.usuario, req.query) })));
  api.post('/colaboradores', rota(async (req) => ({ registro: await pessoas.registrar(req.usuario, corpo(req)) })));
  api.post('/colaboradores/:id/baixa', rota(async (req) => ({ registro: await pessoas.concluir(req.usuario, req.params.id, corpo(req)) })));

  // Cadastro de Colaboradores fora da base oficial de crachás (manual + importação RH)
  api.get('/cadastro-colaboradores', rota(async (req) => ({ colaboradores: await colaboradores.listar(req.usuario, req.query) })));
  api.post('/cadastro-colaboradores', rota(async (req) => ({ colaborador: await colaboradores.salvar(req.usuario, corpo(req)) })));
  api.put('/cadastro-colaboradores/:cracha', rota(async (req) => ({ colaborador: await colaboradores.salvar(req.usuario, corpo(req), req.params.cracha) })));
  api.delete('/cadastro-colaboradores/:cracha', rota((req) => colaboradores.excluir(req.usuario, req.params.cracha)));
  api.post('/cadastro-colaboradores/importar', umArquivo('planilha'), rota(async (req) => {
    if (!req.file) throw erro(400, 'Escolha o relatório do RH (.xlsx).');
    if (!/\.(xlsx|xls|xlsm)$/i.test(req.file.originalname)) throw erro(400, 'Envie o relatório em formato .xlsx ou .xls.');
    return { importacao: await colaboradores.importar(req.usuario, req.file, { gravar: corpo(req).gravar === 'sim' }) };
  }));

  // Almoxarifado Fora de Hora (com conferência SAP e exportação dedicada)
  api.get('/almoxarifado/exportar', async (req, res, next) => {
    try {
      const { buffer, nome } = await almoxarifado.exportar(req.usuario, { mes: req.query.mes });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="Almoxarifado_Fora_de_Hora.xlsx"; filename*=UTF-8''${encodeURIComponent(nome)}`);
      res.send(buffer);
    } catch (e) {
      next(e);
    }
  });
  api.get('/almoxarifado', rota(async (req) => ({ retiradas: await almoxarifado.listar(req.usuario, req.query) })));
  api.post('/almoxarifado', rota(async (req) => ({ retirada: await almoxarifado.registrarRetirada(req.usuario, corpo(req)) })));
  api.post('/almoxarifado/:id/baixa-sap', rota(async (req) => ({ retirada: await almoxarifado.confirmarBaixaSap(req.usuario, req.params.id, corpo(req)) })));

  // Livro de Ocorrências (imutável + complementos + foto opcional em disco local)
  api.get('/fotos/ocorrencias/:nome', async (req, res, next) => {
    try {
      exigirLeitura(req.usuario, 'ocorrencias');
      const nome = String(req.params.nome || '');
      if (!/^[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp)$/i.test(nome) || typeof repo.lerArquivo !== 'function') {
        throw erro(404, 'Foto não encontrada.');
      }
      const arq = await repo.lerArquivo(`ocorrencias/${nome}`);
      if (!arq) throw erro(404, 'Foto não encontrada.');
      res.setHeader('Content-Type', arq.tipo);
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(arq.buffer);
    } catch (e) {
      next(e);
    }
  });
  api.get('/ocorrencias', rota(async (req) => ({ ocorrencias: await ocorrencias.listar(req.usuario, req.query) })));
  api.post('/ocorrencias', umArquivo('foto'), rota(async (req) => ({ ocorrencia: await ocorrencias.registrar(req.usuario, corpo(req), req.file) })));
  api.post('/ocorrencias/:id/complementos', rota(async (req) => ({ ocorrencia: await ocorrencias.adicionarComplemento(req.usuario, req.params.id, corpo(req)) })));

  // Relatórios, Rateios e Importação/Exportação .xlsx (CONTROLE VEÍCULOS e CONTROLE DIÁRIO)
  api.get('/relatorios', rota((req) => relatorios.consolidado(req.usuario, { mes: req.query.mes })));
  const handlerImportarPlanilha = rota(async (req) => {
    if (!req.file) throw erro(400, 'Escolha a planilha (.xlsx).');
    if (!/\.(xlsx|xls|xlsm)$/i.test(req.file.originalname)) throw erro(400, 'Envie a planilha em formato .xlsx, .xls ou .xlsm.');
    return { importacao: await importacao.importar(req.usuario, req.file, { gravar: corpo(req).gravar === 'sim' }) };
  });
  api.post('/importar/planilha', umArquivo('planilha'), handlerImportarPlanilha);
  api.post('/importar/frota', umArquivo('planilha'), handlerImportarPlanilha);

  api.get('/exportar', async (req, res, next) => {
    try {
      const { buffer, nome } = await relatorios.exportarPlanilhaCompleta(req.usuario, { mes: req.query.mes });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="Portaria_Videplast.xlsx"; filename*=UTF-8''${encodeURIComponent(nome)}`);
      res.send(buffer);
    } catch (e) {
      next(e);
    }
  });

  // Ramais (aba "Ramal" da planilha): todos consultam; operador e gestor mantêm; só gestor exclui
  api.get('/ramais', rota(async (req) => ({ ramais: await ramais.listar(req.usuario) })));
  api.post('/ramais', rota(async (req) => ({ ramal: await ramais.salvar(req.usuario, corpo(req)) })));
  api.put('/ramais/:id', rota(async (req) => ({ ramal: await ramais.salvar(req.usuario, corpo(req), req.params.id) })));
  api.delete('/ramais/:id', rota((req) => ramais.excluir(req.usuario, req.params.id)));

  // Equipe (Operadores de Guarita, Supervisores de CC, Perfis extras e Gestores TI)
  api.get('/equipe', rota((req) => equipe.listarTudo(req.usuario)));
  api.post('/equipe/operadores', rota(async (req) => ({ operador: await equipe.salvarOperador(req.usuario, corpo(req)) })));
  api.delete('/equipe/operadores/:cracha', rota((req) => equipe.removerOperador(req.usuario, req.params.cracha)));
  api.post('/equipe/supervisores', rota(async (req) => ({ supervisor: await equipe.adicionarSupervisor(req.usuario, corpo(req)) })));
  api.delete('/equipe/supervisores/:cracha/:cc', rota((req) => equipe.removerSupervisor(req.usuario, req.params.cracha, req.params.cc)));
  api.post('/equipe/perfis', rota(async (req) => ({ perfil: await equipe.adicionarPerfil(req.usuario, corpo(req)) })));
  api.delete('/equipe/perfis/:cracha/:papel', rota((req) => equipe.removerPerfil(req.usuario, req.params.cracha, req.params.papel)));
  api.post('/equipe/gestores', rota(async (req) => ({ gestor: await equipe.adicionarGestor(req.usuario, corpo(req)) })));
  api.delete('/equipe/gestores/:cracha', rota((req) => equipe.removerGestor(req.usuario, req.params.cracha)));

  api.use((req, res) => res.status(404).json({ sucesso: false, erro: 'Rota não encontrada.' }));
  app.use('/api', api);

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = Number(err.status) || 500;
    if (status >= 500) console.error('[Erro]', err);
    const mensagem = err.status ? err.message : `Erro inesperado no servidor: ${err.message}`;
    res.status(status).json({ sucesso: false, erro: mensagem });
  });

  return app;
}

module.exports = { criarApp };
