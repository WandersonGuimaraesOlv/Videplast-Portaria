// Repositório PostgreSQL local (container postgres:16-alpine no Docker Compose) + fotos em disco local (/data/fotos).
// Mantém 100% do mesmo contrato de métodos dos repositórios em memória e Supabase, sem qualquer dependência externa.
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const { erro } = require('../shared/erros');

const TABELAS_MOVIMENTO_E_IMPORTACAO = new Set([
  'por_frota_viagens',
  'por_canhotos',
  'por_patio_acessos',
  'por_registros_pessoas',
  'por_almoxarifado_retiradas',
  'por_ocorrencias',
  'por_ramais',
]);

const COLUNAS_JSONB = new Set(['complementos', 'passageiros', 'mudancas']);
const COLUNAS_NUMERICAS = new Set(['id', 'viagem_id', 'turno_id', 'taxi_valor', 'quantidade']);
const REGEX_COLUNA = /^[a-z_][a-z0-9_]*$/;

const MIME_POR_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

function validarColuna(nome) {
  if (!REGEX_COLUNA.test(nome)) throw erro(500, `Coluna inválida na consulta: ${nome}`);
  return `"${nome}"`;
}

function validarTabela(nome) {
  if (!TABELAS_MOVIMENTO_E_IMPORTACAO.has(nome)) throw erro(500, `Tabela não permitida: ${nome}`);
  return `"${nome}"`;
}

function prepararValor(coluna, valor) {
  if (valor === undefined) return null;
  if (COLUNAS_JSONB.has(coluna)) {
    return valor === null ? '[]' : JSON.stringify(valor);
  }
  return valor;
}

function normalizarLinha(linha) {
  if (!linha) return null;
  const saida = {};
  for (const [k, v] of Object.entries(linha)) {
    if (v instanceof Date) {
      // Colunas do tipo DATE (ex.: cnh_validade) têm hora 00:00:00Z quando vêm do driver, mas manter ISO completo ou YYYY-MM-DD
      saida[k] = k === 'cnh_validade' ? v.toISOString().slice(0, 10) : v.toISOString();
    } else if (v !== null && v !== undefined && COLUNAS_NUMERICAS.has(k)) {
      const n = Number(v);
      saida[k] = Number.isFinite(n) ? n : v;
    } else {
      saida[k] = v;
    }
  }
  return saida;
}

function normalizarLinhas(linhas) {
  return (linhas || []).map(normalizarLinha);
}

function criarRepositorioPostgres({ databaseUrl, fotosDir = '/data/fotos', pool: poolExterno = null } = {}) {
  const pool =
    poolExterno ||
    new Pool({
      connectionString: databaseUrl,
      max: 12,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 8000,
    });

  const pastaFotos = path.resolve(fotosDir);

  async function executar(sql, params = [], oQue = 'consultar o banco') {
    try {
      return await pool.query(sql, params);
    } catch (e) {
      throw erro(500, `Erro no banco ao ${oQue}: ${e.message}`);
    }
  }

  async function inserirUm(tabela, dados, oQue) {
    const chaves = Object.keys(dados).filter((k) => dados[k] !== undefined);
    const cols = chaves.map(validarColuna).join(', ');
    const placeholders = chaves
      .map((k, i) => (COLUNAS_JSONB.has(k) ? `$${i + 1}::jsonb` : `$${i + 1}`))
      .join(', ');
    const valores = chaves.map((k) => prepararValor(k, dados[k]));
    const r = await executar(`INSERT INTO "${tabela}" (${cols}) VALUES (${placeholders}) RETURNING *`, valores, oQue);
    return normalizarLinha(r.rows[0]);
  }

  async function atualizarUm(tabela, colChave, valChave, campos, oQue) {
    const chaves = Object.keys(campos).filter((k) => campos[k] !== undefined && k !== colChave);
    if (!chaves.length) {
      const rAtual = await executar(`SELECT * FROM "${tabela}" WHERE ${validarColuna(colChave)} = $1`, [valChave], oQue);
      return normalizarLinha(rAtual.rows[0] || null);
    }
    const sets = chaves
      .map((k, i) => `${validarColuna(k)} = ${COLUNAS_JSONB.has(k) ? `$${i + 1}::jsonb` : `$${i + 1}`}`)
      .join(', ');
    const valores = [...chaves.map((k) => prepararValor(k, campos[k])), valChave];
    const r = await executar(
      `UPDATE "${tabela}" SET ${sets} WHERE ${validarColuna(colChave)} = $${valores.length} RETURNING *`,
      valores,
      oQue
    );
    return normalizarLinha(r.rows[0] || null);
  }

  async function upsertUm(tabela, dados, conflitoCols, oQue) {
    const chaves = Object.keys(dados).filter((k) => dados[k] !== undefined);
    const cols = chaves.map(validarColuna).join(', ');
    const placeholders = chaves
      .map((k, i) => (COLUNAS_JSONB.has(k) ? `$${i + 1}::jsonb` : `$${i + 1}`))
      .join(', ');
    const valores = chaves.map((k) => prepararValor(k, dados[k]));
    const conflitoSet = new Set(conflitoCols);
    const atualizaveis = chaves.filter((k) => !conflitoSet.has(k));
    const acaoConflito = atualizaveis.length
      ? `DO UPDATE SET ${atualizaveis.map((k) => `${validarColuna(k)} = EXCLUDED.${validarColuna(k)}`).join(', ')}`
      : `DO UPDATE SET ${validarColuna(conflitoCols[0])} = EXCLUDED.${validarColuna(conflitoCols[0])}`;
    const alvo = conflitoCols.map(validarColuna).join(', ');
    const r = await executar(
      `INSERT INTO "${tabela}" (${cols}) VALUES (${placeholders}) ON CONFLICT (${alvo}) ${acaoConflito} RETURNING *`,
      valores,
      oQue
    );
    return normalizarLinha(r.rows[0]);
  }

  function caminhoSeguroFoto(caminhoRelativo) {
    const limpo = String(caminhoRelativo || '').replace(/^\/+/, '').replace(/\\/g, '/');
    if (!limpo || limpo.includes('..') || !/^[a-zA-Z0-9/_-]+\.(jpg|jpeg|png|webp)$/i.test(limpo)) {
      throw erro(400, 'Caminho de foto inválido.');
    }
    const completo = path.resolve(pastaFotos, limpo);
    if (!completo.startsWith(pastaFotos + path.sep) && completo !== pastaFotos) {
      throw erro(400, 'Caminho de foto fora da pasta permitida.');
    }
    return completo;
  }

  return {
    pool,

    /** Aplica o esquema SQL idempotente automaticamente na subida do servidor (aguarda o container db ficar pronto). */
    async inicializar({ tentativas = 15, intervaloMs = 1500 } = {}) {
      const sqlPath = path.resolve(__dirname, '../../db/001_portaria_local.sql');
      const sql = fs.readFileSync(sqlPath, 'utf8');
      let ultimoErro = null;
      for (let t = 1; t <= tentativas; t++) {
        try {
          await pool.query(sql);
          fs.mkdirSync(pastaFotos, { recursive: true });
          return;
        } catch (e) {
          ultimoErro = e;
          if (t < tentativas) await new Promise((r) => setTimeout(r, intervaloMs));
        }
      }
      throw new Error(`Não foi possível inicializar o PostgreSQL local após ${tentativas} tentativas: ${ultimoErro.message}`);
    },

    // ---------- Veículos e Motoristas ----------
    async listarVeiculos() {
      const r = await executar('SELECT * FROM "por_veiculos" ORDER BY "placa" ASC LIMIT 5000', [], 'listar os veículos');
      return normalizarLinhas(r.rows);
    },
    async buscarVeiculo(placa) {
      const r = await executar('SELECT * FROM "por_veiculos" WHERE "placa" = $1', [placa], 'buscar o veículo');
      return normalizarLinha(r.rows[0] || null);
    },
    async salvarVeiculo(dados, existente = false) {
      if (existente) return atualizarUm('por_veiculos', 'placa', dados.placa, dados, 'atualizar o veículo');
      return upsertUm('por_veiculos', dados, ['placa'], 'cadastrar o veículo');
    },
    async excluirVeiculo(placa) {
      await executar('DELETE FROM "por_veiculos" WHERE "placa" = $1', [placa], 'excluir o veículo');
    },

    async listarMotoristas() {
      const r = await executar('SELECT * FROM "por_motoristas" ORDER BY "nome" ASC, "id" ASC LIMIT 5000', [], 'listar os motoristas');
      return normalizarLinhas(r.rows);
    },
    async inserirMotorista(dados) {
      return inserirUm('por_motoristas', dados, 'cadastrar o motorista');
    },
    async atualizarMotorista(id, campos) {
      return atualizarUm('por_motoristas', 'id', id, campos, 'atualizar o motorista');
    },
    async excluirMotorista(id) {
      await executar('DELETE FROM "por_motoristas" WHERE "id" = $1', [id], 'excluir o motorista');
    },

    // ---------- Viagens da Frota ----------
    async listarViagens({ placa = '', status = '', desde = '', ate = '', limite = 1000 } = {}) {
      const cond = [];
      const vals = [];
      if (placa) { vals.push(placa); cond.push(`"placa" = $${vals.length}`); }
      if (status) { vals.push(status); cond.push(`"status" = $${vals.length}`); }
      if (desde) { vals.push(desde); cond.push(`"saida_em" >= $${vals.length}`); }
      if (ate) { vals.push(ate); cond.push(`"saida_em" < $${vals.length}`); }
      vals.push(Number(limite) || 1000);
      const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
      const r = await executar(
        `SELECT * FROM "por_frota_viagens" ${where} ORDER BY "saida_em" DESC, "id" DESC LIMIT $${vals.length}`,
        vals,
        'listar as viagens da frota'
      );
      return normalizarLinhas(r.rows);
    },
    async buscarViagem(id) {
      const r = await executar('SELECT * FROM "por_frota_viagens" WHERE "id" = $1', [id], 'buscar a viagem');
      return normalizarLinha(r.rows[0] || null);
    },
    async buscarViagemAbertaPorPlaca(placa) {
      const r = await executar(
        'SELECT * FROM "por_frota_viagens" WHERE "placa" = $1 AND "status" = \'aberta\' LIMIT 1',
        [placa],
        'conferir viagem aberta da placa'
      );
      return normalizarLinha(r.rows[0] || null);
    },
    async inserirViagem(dados) {
      return inserirUm('por_frota_viagens', dados, 'registrar saída da frota');
    },
    async inserirViagensEmLote(linhas) {
      const gravadas = [];
      for (const l of linhas) gravadas.push(await inserirUm('por_frota_viagens', l, 'importar viagens da frota'));
      return gravadas;
    },
    async atualizarViagem(id, campos) {
      return atualizarUm('por_frota_viagens', 'id', id, campos, 'atualizar a viagem');
    },

    // ---------- Canhotos de NF ----------
    async listarCanhotos({ status = '', motorista = '', desde = '', ate = '', limite = 1000 } = {}) {
      const cond = [];
      const vals = [];
      if (status === 'pendentes') cond.push(`"status" IN ('pendente', 'parcial')`);
      else if (status) { vals.push(status); cond.push(`"status" = $${vals.length}`); }
      if (motorista) { vals.push(`%${motorista}%`); cond.push(`"motorista_nome" ILIKE $${vals.length}`); }
      if (desde) { vals.push(desde); cond.push(`"criado_em" >= $${vals.length}`); }
      if (ate) { vals.push(ate); cond.push(`"criado_em" < $${vals.length}`); }
      vals.push(Number(limite) || 1000);
      const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
      const r = await executar(
        `SELECT * FROM "por_canhotos" ${where} ORDER BY "criado_em" DESC, "id" DESC LIMIT $${vals.length}`,
        vals,
        'listar os canhotos de NF'
      );
      return normalizarLinhas(r.rows);
    },
    async buscarCanhoto(id) {
      const r = await executar('SELECT * FROM "por_canhotos" WHERE "id" = $1', [id], 'buscar o canhoto');
      return normalizarLinha(r.rows[0] || null);
    },
    async inserirCanhoto(dados) {
      return inserirUm('por_canhotos', dados, 'registrar o canhoto');
    },
    async atualizarCanhoto(id, campos) {
      return atualizarUm('por_canhotos', 'id', id, campos, 'atualizar o canhoto');
    },

    // ---------- Pátio, Terceiros, Visitantes e Ônibus ----------
    async listarPatio({ categoria = '', status = '', ccs = null, desde = '', ate = '', limite = 1000 } = {}) {
      const cond = [];
      const vals = [];
      if (categoria) { vals.push(categoria); cond.push(`"categoria" = $${vals.length}`); }
      if (status) { vals.push(status); cond.push(`"status" = $${vals.length}`); }
      if (ccs) { vals.push(ccs.length ? ccs : ['-']); cond.push(`"centro_custo" = ANY($${vals.length}::text[])`); }
      if (desde) { vals.push(desde); cond.push(`"entrada_em" >= $${vals.length}`); }
      if (ate) { vals.push(ate); cond.push(`"entrada_em" < $${vals.length}`); }
      vals.push(Number(limite) || 1000);
      const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
      const r = await executar(
        `SELECT * FROM "por_patio_acessos" ${where} ORDER BY "entrada_em" DESC, "id" DESC LIMIT $${vals.length}`,
        vals,
        'listar os registros de pátio'
      );
      return normalizarLinhas(r.rows);
    },
    async buscarPatio(id) {
      const r = await executar('SELECT * FROM "por_patio_acessos" WHERE "id" = $1', [id], 'buscar o registro de pátio');
      return normalizarLinha(r.rows[0] || null);
    },
    async inserirPatio(dados) {
      return inserirUm('por_patio_acessos', dados, 'registrar entrada no pátio');
    },
    async atualizarPatio(id, campos) {
      return atualizarUm('por_patio_acessos', 'id', id, campos, 'atualizar registro de pátio');
    },

    // ---------- Colaboradores e Exceções ----------
    async listarRegistrosPessoas({ tipo = '', status = '', ccs = null, desde = '', ate = '', limite = 1500 } = {}) {
      const cond = [];
      const vals = [];
      if (tipo) { vals.push(tipo); cond.push(`"tipo" = $${vals.length}`); }
      if (status) { vals.push(status); cond.push(`"status" = $${vals.length}`); }
      if (ccs) { vals.push(ccs.length ? ccs : ['-']); cond.push(`"centro_custo" = ANY($${vals.length}::text[])`); }
      if (desde) { vals.push(desde); cond.push(`"entrada_em" >= $${vals.length}`); }
      if (ate) { vals.push(ate); cond.push(`"entrada_em" < $${vals.length}`); }
      vals.push(Number(limite) || 1500);
      const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
      const r = await executar(
        `SELECT * FROM "por_registros_pessoas" ${where} ORDER BY "entrada_em" DESC, "id" DESC LIMIT $${vals.length}`,
        vals,
        'listar os controles de colaboradores'
      );
      return normalizarLinhas(r.rows);
    },
    async buscarRegistroPessoa(id) {
      const r = await executar('SELECT * FROM "por_registros_pessoas" WHERE "id" = $1', [id], 'buscar o registro do colaborador');
      return normalizarLinha(r.rows[0] || null);
    },
    async inserirRegistroPessoa(dados) {
      return inserirUm('por_registros_pessoas', dados, 'registrar controle de colaborador');
    },
    async atualizarRegistroPessoa(id, campos) {
      return atualizarUm('por_registros_pessoas', 'id', id, campos, 'atualizar controle de colaborador');
    },

    // ---------- Almoxarifado Fora de Hora ----------
    async listarAlmoxarifado({ statusSap = '', ccs = null, desde = '', ate = '', limite = 1000 } = {}) {
      const cond = [];
      const vals = [];
      if (statusSap) { vals.push(statusSap); cond.push(`"baixa_sap_status" = $${vals.length}`); }
      if (ccs) { vals.push(ccs.length ? ccs : ['-']); cond.push(`"centro_custo" = ANY($${vals.length}::text[])`); }
      if (desde) { vals.push(desde); cond.push(`"retirado_em" >= $${vals.length}`); }
      if (ate) { vals.push(ate); cond.push(`"retirado_em" < $${vals.length}`); }
      vals.push(Number(limite) || 1000);
      const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
      const r = await executar(
        `SELECT * FROM "por_almoxarifado_retiradas" ${where} ORDER BY "retirado_em" DESC, "id" DESC LIMIT $${vals.length}`,
        vals,
        'listar retiradas do almoxarifado'
      );
      return normalizarLinhas(r.rows);
    },
    async buscarAlmoxarifado(id) {
      const r = await executar('SELECT * FROM "por_almoxarifado_retiradas" WHERE "id" = $1', [id], 'buscar retirada do almoxarifado');
      return normalizarLinha(r.rows[0] || null);
    },
    async inserirAlmoxarifado(dados) {
      return inserirUm('por_almoxarifado_retiradas', dados, 'registrar retirada do almoxarifado');
    },
    async atualizarAlmoxarifado(id, campos) {
      return atualizarUm('por_almoxarifado_retiradas', 'id', id, campos, 'atualizar retirada do almoxarifado');
    },

    // ---------- Livro de Ocorrências ----------
    async listarOcorrencias({ categoria = '', gravidade = '', desde = '', ate = '', limite = 500 } = {}) {
      const cond = [];
      const vals = [];
      if (categoria) { vals.push(categoria); cond.push(`"categoria" = $${vals.length}`); }
      if (gravidade) { vals.push(gravidade); cond.push(`"gravidade" = $${vals.length}`); }
      if (desde) { vals.push(desde); cond.push(`"registrado_em" >= $${vals.length}`); }
      if (ate) { vals.push(ate); cond.push(`"registrado_em" < $${vals.length}`); }
      vals.push(Number(limite) || 500);
      const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
      const r = await executar(
        `SELECT * FROM "por_ocorrencias" ${where} ORDER BY "registrado_em" DESC, "id" DESC LIMIT $${vals.length}`,
        vals,
        'listar o livro de ocorrências'
      );
      return normalizarLinhas(r.rows);
    },
    async buscarOcorrencia(id) {
      const r = await executar('SELECT * FROM "por_ocorrencias" WHERE "id" = $1', [id], 'buscar a ocorrência');
      return normalizarLinha(r.rows[0] || null);
    },
    async inserirOcorrencia(dados) {
      return inserirUm('por_ocorrencias', dados, 'registrar ocorrência');
    },
    async atualizarComplementosOcorrencia(id, complementos) {
      return atualizarUm('por_ocorrencias', 'id', id, { complementos }, 'adicionar complemento à ocorrência');
    },

    // ---------- Fotos em Disco Local (/data/fotos) ----------
    async enviarArquivo(caminho, buffer) {
      try {
        const destino = caminhoSeguroFoto(caminho);
        await fs.promises.mkdir(path.dirname(destino), { recursive: true });
        await fs.promises.writeFile(destino, buffer);
      } catch (e) {
        if (e.status) throw e;
        throw erro(500, `Não consegui guardar a foto no disco local: ${e.message}`);
      }
    },
    async urlAssinada(caminho) {
      if (!caminho) return '';
      return `/fotos/${String(caminho).replace(/^\/+/, '')}`;
    },
    async lerArquivo(caminho) {
      const destino = caminhoSeguroFoto(caminho);
      try {
        const buffer = await fs.promises.readFile(destino);
        const ext = path.extname(destino).toLowerCase();
        return { buffer, tipo: MIME_POR_EXT[ext] || 'application/octet-stream' };
      } catch {
        return null;
      }
    },

    // ---------- Equipe (Operadores, Supervisores e Gestores) ----------
    async listarOperadores() {
      const r = await executar('SELECT * FROM "por_operadores" ORDER BY "nome" ASC', [], 'listar operadores de guarita');
      return normalizarLinhas(r.rows);
    },
    async buscarOperador(cracha) {
      const r = await executar('SELECT * FROM "por_operadores" WHERE "cracha" = $1', [cracha], 'conferir operador de guarita');
      return normalizarLinha(r.rows[0] || null);
    },
    async salvarOperador(dados) {
      return upsertUm('por_operadores', dados, ['cracha'], 'gravar operador de guarita');
    },
    async removerOperador(cracha) {
      await executar('DELETE FROM "por_operadores" WHERE "cracha" = $1', [cracha], 'remover operador de guarita');
    },

    async listarSupervisores() {
      const r = await executar('SELECT * FROM "por_supervisores" ORDER BY "nome" ASC, "centro_custo" ASC', [], 'listar os supervisores');
      return normalizarLinhas(r.rows);
    },
    async ccsDoSupervisor(cracha) {
      const r = await executar('SELECT "centro_custo" FROM "por_supervisores" WHERE "cracha" = $1', [cracha], 'ler os CCs do supervisor');
      return r.rows.map((l) => l.centro_custo);
    },
    async adicionarSupervisores(linhas) {
      for (const l of linhas) await upsertUm('por_supervisores', l, ['cracha', 'centro_custo'], 'gravar o supervisor');
    },
    async removerSupervisor(cracha, centroCusto) {
      await executar(
        'DELETE FROM "por_supervisores" WHERE "cracha" = $1 AND "centro_custo" = $2',
        [cracha, centroCusto],
        'remover o supervisor'
      );
    },

    async listarGestores() {
      const r = await executar('SELECT * FROM "por_gestores" ORDER BY "nome" ASC', [], 'listar os gestores');
      return normalizarLinhas(r.rows);
    },
    async buscarGestor(cracha) {
      const r = await executar('SELECT * FROM "por_gestores" WHERE "cracha" = $1', [cracha], 'conferir o gestor');
      return normalizarLinha(r.rows[0] || null);
    },
    async adicionarGestor(linha) {
      return upsertUm('por_gestores', linha, ['cracha'], 'gravar o gestor');
    },
    async removerGestor(cracha) {
      await executar('DELETE FROM "por_gestores" WHERE "cracha" = $1', [cracha], 'remover o gestor');
    },

    // ---------- Turnos ----------
    async buscarTurnoAberto(posto) {
      const r = await executar(
        'SELECT * FROM "por_turnos" WHERE "posto" = $1 AND "status" = \'aberto\' LIMIT 1',
        [posto],
        'buscar o turno aberto'
      );
      return normalizarLinha(r.rows[0] || null);
    },
    async buscarTurno(id) {
      const r = await executar('SELECT * FROM "por_turnos" WHERE "id" = $1', [id], 'buscar o turno');
      return normalizarLinha(r.rows[0] || null);
    },
    async inserirTurno(dados) {
      return inserirUm('por_turnos', dados, 'abrir o turno');
    },
    async atualizarTurno(id, campos) {
      return atualizarUm('por_turnos', 'id', id, campos, 'atualizar o turno');
    },
    async listarTurnos({ desde = '', ate = '', limite = 2000 } = {}) {
      const cond = [];
      const vals = [];
      if (desde) { vals.push(desde); cond.push(`"aberto_em" >= $${vals.length}`); }
      if (ate) { vals.push(ate); cond.push(`"aberto_em" < $${vals.length}`); }
      vals.push(Number(limite) || 2000);
      const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
      const r = await executar(
        `SELECT * FROM "por_turnos" ${where} ORDER BY "aberto_em" DESC, "id" DESC LIMIT $${vals.length}`,
        vals,
        'listar os turnos'
      );
      return normalizarLinhas(r.rows);
    },
    async listarDosTurnos(tabela, ids) {
      if (!ids.length) return [];
      const tab = validarTabela(tabela);
      const r = await executar(
        `SELECT * FROM ${tab} WHERE "turno_id" = ANY($1::bigint[]) ORDER BY "id" ASC`,
        [ids.map(Number)],
        `ler ${tabela} do turno`
      );
      return normalizarLinhas(r.rows);
    },

    // ---------- Perfis extras (gerente, expedição, almoxarifado) ----------
    async perfisDoCracha(cracha) {
      const r = await executar('SELECT "papel" FROM "por_perfis" WHERE "cracha" = $1', [cracha], 'ler os perfis');
      return r.rows.map((l) => l.papel);
    },
    async listarPerfis() {
      const r = await executar('SELECT * FROM "por_perfis" ORDER BY "papel" ASC, "nome" ASC', [], 'listar os perfis');
      return normalizarLinhas(r.rows);
    },
    async adicionarPerfil(linha) {
      return upsertUm('por_perfis', linha, ['cracha', 'papel'], 'gravar o perfil');
    },
    async removerPerfil(cracha, papel) {
      await executar('DELETE FROM "por_perfis" WHERE "cracha" = $1 AND "papel" = $2', [cracha, papel], 'remover o perfil');
    },

    // ---------- Cadastro de colaboradores (manual e relatório do RH) ----------
    async listarColaboradores() {
      const r = await executar('SELECT * FROM "por_colaboradores" ORDER BY "nome" ASC, "cracha" ASC LIMIT 20000', [], 'listar o cadastro de colaboradores');
      return normalizarLinhas(r.rows);
    },
    async buscarColaborador(cracha) {
      const r = await executar('SELECT * FROM "por_colaboradores" WHERE "cracha" = $1', [cracha], 'buscar o colaborador');
      return normalizarLinha(r.rows[0] || null);
    },
    async salvarColaboradores(linhas) {
      const salvos = [];
      for (const l of linhas) salvos.push(await upsertUm('por_colaboradores', l, ['cracha'], 'gravar o cadastro de colaboradores'));
      return salvos;
    },
    async excluirColaborador(cracha) {
      await executar('DELETE FROM "por_colaboradores" WHERE "cracha" = $1', [cracha], 'excluir o colaborador');
    },

    // ---------- Importação idempotente das planilhas ----------
    async chavesImportadas(tabela, chaves) {
      if (!chaves.length) return new Set();
      const tab = validarTabela(tabela);
      const existentes = new Set();
      for (let i = 0; i < chaves.length; i += 500) {
        const parte = chaves.slice(i, i + 500);
        const r = await executar(
          `SELECT "chave_importacao" FROM ${tab} WHERE "chave_importacao" = ANY($1::text[])`,
          [parte],
          `conferir ${tabela}`
        );
        for (const l of r.rows) if (l.chave_importacao) existentes.add(l.chave_importacao);
      }
      return existentes;
    },
    async inserirImportacao(tabela, linhas) {
      if (!linhas.length) return [];
      const tab = validarTabela(tabela);
      const gravadas = [];
      for (const dados of linhas) {
        const chaves = Object.keys(dados).filter((k) => dados[k] !== undefined);
        const cols = chaves.map(validarColuna).join(', ');
        const placeholders = chaves
          .map((k, i) => (COLUNAS_JSONB.has(k) ? `$${i + 1}::jsonb` : `$${i + 1}`))
          .join(', ');
        const valores = chaves.map((k) => prepararValor(k, dados[k]));
        const r = await executar(
          `INSERT INTO ${tab} (${cols}) VALUES (${placeholders}) ON CONFLICT ("chave_importacao") DO NOTHING RETURNING *`,
          valores,
          `importar em ${tabela}`
        );
        if (r.rows[0]) gravadas.push(normalizarLinha(r.rows[0]));
      }
      return gravadas;
    },

    // ---------- Ramais ----------
    async listarRamais() {
      const r = await executar('SELECT * FROM "por_ramais" ORDER BY "setor" ASC, "nome" ASC, "id" ASC LIMIT 5000', [], 'listar os ramais');
      return normalizarLinhas(r.rows);
    },
    async buscarRamal(id) {
      const r = await executar('SELECT * FROM "por_ramais" WHERE "id" = $1', [id], 'buscar o ramal');
      return normalizarLinha(r.rows[0] || null);
    },
    async inserirRamal(dados) {
      return inserirUm('por_ramais', dados, 'cadastrar o ramal');
    },
    async atualizarRamal(id, campos) {
      return atualizarUm('por_ramais', 'id', id, campos, 'atualizar o ramal');
    },
    async excluirRamal(id) {
      await executar('DELETE FROM "por_ramais" WHERE "id" = $1', [id], 'excluir o ramal');
    },

    // ---------- Histórico / Auditoria ----------
    async registrarHistorico(entradas) {
      const lista = Array.isArray(entradas) ? entradas : [entradas];
      for (const item of lista) await inserirUm('por_historico', item, 'gravar o histórico');
    },
    async listarHistoricoDasChaves(modulo, chaves) {
      if (!chaves.length) return [];
      const r = await executar(
        'SELECT * FROM "por_historico" WHERE "modulo" = $1 AND "chave" = ANY($2::text[]) ORDER BY "id" ASC',
        [modulo, chaves.map(String)],
        'ler os eventos do turno'
      );
      return normalizarLinhas(r.rows);
    },
    async listarHistorico({ modulo = '', chave = '', limite = 200 } = {}) {
      const cond = [];
      const vals = [];
      if (modulo) { vals.push(modulo); cond.push(`"modulo" = $${vals.length}`); }
      if (chave) { vals.push(String(chave)); cond.push(`"chave" = $${vals.length}`); }
      vals.push(Number(limite) || 200);
      const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
      const r = await executar(
        `SELECT * FROM "por_historico" ${where} ORDER BY "quando" DESC, "id" DESC LIMIT $${vals.length}`,
        vals,
        'ler o histórico'
      );
      return normalizarLinhas(r.rows);
    },

    // ---------- Cadastros de Crachás e Centros de Custo ----------
    async buscarCracha(cracha) {
      const limpo = String(cracha || '').trim();
      if (!limpo) return null;
      const rCracha = await executar(
        'SELECT "id", "nome_completo", "setor", "unidade" FROM "crachas" WHERE "id" = $1 LIMIT 1',
        [limpo],
        'buscar o crachá'
      );
      if (rCracha.rows[0]) {
        const l = rCracha.rows[0];
        return { cracha: String(l.id), nome: l.nome_completo || '', setor: l.setor || '', unidade: l.unidade, origem: 'crachas' };
      }
      const rLocal = await executar(
        'SELECT * FROM "por_colaboradores" WHERE "cracha" = $1 AND "ativo" = true LIMIT 1',
        [limpo],
        'buscar o colaborador'
      );
      if (!rLocal.rows[0]) return null;
      const local = rLocal.rows[0];
      return {
        cracha: local.cracha,
        nome: local.nome,
        setor: local.setor,
        centro_custo: local.centro_custo,
        unidade: null,
        origem: local.origem,
      };
    },
    async listarCentrosCusto(unidade) {
      const r = await executar(
        'SELECT "centro_custo", "setores", "unidade" FROM "centro_de_custo" WHERE "unidade" = $1 ORDER BY "centro_custo" ASC',
        [unidade],
        'listar os centros de custo'
      );
      return normalizarLinhas(r.rows);
    },
  };
}

module.exports = { criarRepositorioPostgres };
