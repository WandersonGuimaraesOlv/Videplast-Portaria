// Repositório oficial do Supabase: única camada que conversa com as tabelas por_*,
// crachas, centro_de_custo e o Storage das fotos (bucket portaria-fotos).
const { erro } = require('../shared/erros');

const LIMITE = 5000;

function criarRepositorioSupabase(supabase, { bucket = 'portaria-fotos' } = {}) {
  const resultado = ({ data, error }, oQue) => {
    if (error) throw erro(500, `Erro no banco ao ${oQue}: ${error.message}`);
    return data;
  };
  // O Supabase devolve no máximo 1000 linhas por pedido: lê em páginas até "limite"
  const PAGINA = 1000;
  async function paginado(montar, limite, oQue) {
    const linhas = [];
    for (let inicio = 0; inicio < limite; inicio += PAGINA) {
      const fim = Math.min(inicio + PAGINA, limite) - 1;
      const parte = resultado(await montar().range(inicio, fim), oQue) || [];
      linhas.push(...parte);
      if (parte.length < fim - inicio + 1) break;
    }
    return linhas;
  }
  const noPeriodo = (q, coluna, desde, ate) => {
    let r = q;
    if (desde) r = r.gte(coluna, desde);
    if (ate) r = r.lt(coluna, ate);
    return r;
  };

  return {
    // ---------- Veículos e Motoristas ----------
    async listarVeiculos() {
      return paginado(() => supabase.from('por_veiculos').select('*').order('placa'), LIMITE, 'listar os veículos');
    },
    async buscarVeiculo(placa) {
      return resultado(await supabase.from('por_veiculos').select('*').eq('placa', placa).maybeSingle(), 'buscar o veículo');
    },
    async salvarVeiculo(dados, existente = false) {
      if (existente) {
        return resultado(await supabase.from('por_veiculos').update(dados).eq('placa', dados.placa).select('*').maybeSingle(), 'atualizar o veículo');
      }
      return resultado(await supabase.from('por_veiculos').upsert(dados, { onConflict: 'placa' }).select('*').single(), 'cadastrar o veículo');
    },
    async excluirVeiculo(placa) {
      resultado(await supabase.from('por_veiculos').delete().eq('placa', placa), 'excluir o veículo');
    },

    async listarMotoristas() {
      return paginado(() => supabase.from('por_motoristas').select('*').order('nome').order('id'), LIMITE, 'listar os motoristas');
    },
    async inserirMotorista(dados) {
      return resultado(await supabase.from('por_motoristas').insert(dados).select('*').single(), 'cadastrar o motorista');
    },
    async atualizarMotorista(id, campos) {
      return resultado(await supabase.from('por_motoristas').update(campos).eq('id', id).select('*').maybeSingle(), 'atualizar o motorista');
    },
    async excluirMotorista(id) {
      resultado(await supabase.from('por_motoristas').delete().eq('id', id), 'excluir o motorista');
    },

    // ---------- Viagens da Frota ----------
    async listarViagens({ placa = '', status = '', desde = '', ate = '', limite = 1000 } = {}) {
      return paginado(() => {
        let q = supabase.from('por_frota_viagens').select('*').order('saida_em', { ascending: false }).order('id', { ascending: false });
        if (placa) q = q.eq('placa', placa);
        if (status) q = q.eq('status', status);
        return noPeriodo(q, 'saida_em', desde, ate);
      }, limite, 'listar as viagens da frota');
    },
    async buscarViagem(id) {
      return resultado(await supabase.from('por_frota_viagens').select('*').eq('id', id).maybeSingle(), 'buscar a viagem');
    },
    async buscarViagemAbertaPorPlaca(placa) {
      return resultado(
        await supabase.from('por_frota_viagens').select('*').eq('placa', placa).eq('status', 'aberta').maybeSingle(),
        'conferir viagem aberta da placa'
      );
    },
    async inserirViagem(dados) {
      return resultado(await supabase.from('por_frota_viagens').insert(dados).select('*').single(), 'registrar saída da frota');
    },
    async inserirViagensEmLote(linhas) {
      if (!linhas.length) return [];
      return resultado(await supabase.from('por_frota_viagens').insert(linhas).select('*'), 'importar viagens da frota');
    },
    async atualizarViagem(id, campos) {
      return resultado(await supabase.from('por_frota_viagens').update(campos).eq('id', id).select('*').maybeSingle(), 'atualizar a viagem');
    },

    // ---------- Canhotos de NF ----------
    async listarCanhotos({ status = '', motorista = '', desde = '', ate = '', limite = 1000 } = {}) {
      return paginado(() => {
        let q = supabase.from('por_canhotos').select('*').order('criado_em', { ascending: false }).order('id', { ascending: false });
        if (status === 'pendentes') q = q.in('status', ['pendente', 'parcial']);
        else if (status) q = q.eq('status', status);
        if (motorista) q = q.ilike('motorista_nome', `%${motorista}%`);
        return noPeriodo(q, 'criado_em', desde, ate);
      }, limite, 'listar os canhotos de NF');
    },
    async buscarCanhoto(id) {
      return resultado(await supabase.from('por_canhotos').select('*').eq('id', id).maybeSingle(), 'buscar o canhoto');
    },
    async inserirCanhoto(dados) {
      return resultado(await supabase.from('por_canhotos').insert(dados).select('*').single(), 'registrar o canhoto');
    },
    async atualizarCanhoto(id, campos) {
      return resultado(await supabase.from('por_canhotos').update(campos).eq('id', id).select('*').maybeSingle(), 'atualizar o canhoto');
    },

    // ---------- Pátio, Terceiros, Visitantes e Ônibus ----------
    async listarPatio({ categoria = '', status = '', ccs = null, desde = '', ate = '', limite = 1000 } = {}) {
      return paginado(() => {
        let q = supabase.from('por_patio_acessos').select('*').order('entrada_em', { ascending: false }).order('id', { ascending: false });
        if (categoria) q = q.eq('categoria', categoria);
        if (status) q = q.eq('status', status);
        if (ccs) q = q.in('centro_custo', ccs.length ? ccs : ['-']);
        return noPeriodo(q, 'entrada_em', desde, ate);
      }, limite, 'listar os registros de pátio');
    },
    async buscarPatio(id) {
      return resultado(await supabase.from('por_patio_acessos').select('*').eq('id', id).maybeSingle(), 'buscar o registro de pátio');
    },
    async inserirPatio(dados) {
      return resultado(await supabase.from('por_patio_acessos').insert(dados).select('*').single(), 'registrar entrada no pátio');
    },
    async atualizarPatio(id, campos) {
      return resultado(await supabase.from('por_patio_acessos').update(campos).eq('id', id).select('*').maybeSingle(), 'atualizar registro de pátio');
    },

    // ---------- Colaboradores e Exceções (Fora de Horário, Vestiário, Uniforme, Táxi) ----------
    async listarRegistrosPessoas({ tipo = '', status = '', ccs = null, desde = '', ate = '', limite = 1500 } = {}) {
      return paginado(() => {
        let q = supabase.from('por_registros_pessoas').select('*').order('entrada_em', { ascending: false }).order('id', { ascending: false });
        if (tipo) q = q.eq('tipo', tipo);
        if (status) q = q.eq('status', status);
        if (ccs) q = q.in('centro_custo', ccs.length ? ccs : ['-']);
        return noPeriodo(q, 'entrada_em', desde, ate);
      }, limite, 'listar os controles de colaboradores');
    },
    async buscarRegistroPessoa(id) {
      return resultado(await supabase.from('por_registros_pessoas').select('*').eq('id', id).maybeSingle(), 'buscar o registro do colaborador');
    },
    async inserirRegistroPessoa(dados) {
      return resultado(await supabase.from('por_registros_pessoas').insert(dados).select('*').single(), 'registrar controle de colaborador');
    },
    async atualizarRegistroPessoa(id, campos) {
      return resultado(await supabase.from('por_registros_pessoas').update(campos).eq('id', id).select('*').maybeSingle(), 'atualizar controle de colaborador');
    },

    // ---------- Almoxarifado Fora de Hora ----------
    async listarAlmoxarifado({ statusSap = '', ccs = null, desde = '', ate = '', limite = 1000 } = {}) {
      return paginado(() => {
        let q = supabase.from('por_almoxarifado_retiradas').select('*').order('retirado_em', { ascending: false }).order('id', { ascending: false });
        if (statusSap) q = q.eq('baixa_sap_status', statusSap);
        if (ccs) q = q.in('centro_custo', ccs.length ? ccs : ['-']);
        return noPeriodo(q, 'retirado_em', desde, ate);
      }, limite, 'listar retiradas do almoxarifado');
    },
    async buscarAlmoxarifado(id) {
      return resultado(await supabase.from('por_almoxarifado_retiradas').select('*').eq('id', id).maybeSingle(), 'buscar retirada do almoxarifado');
    },
    async inserirAlmoxarifado(dados) {
      return resultado(await supabase.from('por_almoxarifado_retiradas').insert(dados).select('*').single(), 'registrar retirada do almoxarifado');
    },
    async atualizarAlmoxarifado(id, campos) {
      return resultado(await supabase.from('por_almoxarifado_retiradas').update(campos).eq('id', id).select('*').maybeSingle(), 'atualizar retirada do almoxarifado');
    },

    // ---------- Livro de Ocorrências (Imutável) ----------
    async listarOcorrencias({ categoria = '', gravidade = '', desde = '', ate = '', limite = 500 } = {}) {
      return paginado(() => {
        let q = supabase.from('por_ocorrencias').select('*').order('registrado_em', { ascending: false }).order('id', { ascending: false });
        if (categoria) q = q.eq('categoria', categoria);
        if (gravidade) q = q.eq('gravidade', gravidade);
        return noPeriodo(q, 'registrado_em', desde, ate);
      }, limite, 'listar o livro de ocorrências');
    },
    async buscarOcorrencia(id) {
      return resultado(await supabase.from('por_ocorrencias').select('*').eq('id', id).maybeSingle(), 'buscar a ocorrência');
    },
    async inserirOcorrencia(dados) {
      return resultado(await supabase.from('por_ocorrencias').insert(dados).select('*').single(), 'registrar ocorrência');
    },
    async atualizarComplementosOcorrencia(id, complementos) {
      return resultado(
        await supabase.from('por_ocorrencias').update({ complementos }).eq('id', id).select('*').maybeSingle(),
        'adicionar complemento à ocorrência'
      );
    },

    // ---------- Fotos no Storage ----------
    async enviarArquivo(caminho, buffer, tipo) {
      const { error } = await supabase.storage.from(bucket).upload(caminho, buffer, { contentType: tipo, upsert: false });
      if (error) throw erro(500, `Não consegui guardar a foto: ${error.message}`);
    },
    async urlAssinada(caminho, segundos = 3600) {
      if (!caminho) return '';
      const { data, error } = await supabase.storage.from(bucket).createSignedUrl(caminho, segundos);
      if (error || !data) return '';
      return data.signedUrl || '';
    },

    // ---------- Equipe (Operadores, Supervisores e Gestores) ----------
    async listarOperadores() {
      return resultado(await supabase.from('por_operadores').select('*').order('nome'), 'listar operadores de guarita');
    },
    async buscarOperador(cracha) {
      return resultado(await supabase.from('por_operadores').select('*').eq('cracha', cracha).maybeSingle(), 'conferir operador de guarita');
    },
    async salvarOperador(dados) {
      return resultado(await supabase.from('por_operadores').upsert(dados, { onConflict: 'cracha' }).select('*').single(), 'gravar operador de guarita');
    },
    async removerOperador(cracha) {
      resultado(await supabase.from('por_operadores').delete().eq('cracha', cracha), 'remover operador de guarita');
    },

    async listarSupervisores() {
      return resultado(await supabase.from('por_supervisores').select('*').order('nome').order('centro_custo'), 'listar os supervisores');
    },
    async ccsDoSupervisor(cracha) {
      const linhas = resultado(await supabase.from('por_supervisores').select('centro_custo').eq('cracha', cracha), 'ler os CCs do supervisor');
      return linhas.map((l) => l.centro_custo);
    },
    async adicionarSupervisores(linhas) {
      if (!linhas.length) return;
      resultado(await supabase.from('por_supervisores').upsert(linhas, { onConflict: 'cracha,centro_custo' }), 'gravar o supervisor');
    },
    async removerSupervisor(cracha, centroCusto) {
      resultado(await supabase.from('por_supervisores').delete().eq('cracha', cracha).eq('centro_custo', centroCusto), 'remover o supervisor');
    },

    async listarGestores() {
      return resultado(await supabase.from('por_gestores').select('*').order('nome'), 'listar os gestores');
    },
    async buscarGestor(cracha) {
      return resultado(await supabase.from('por_gestores').select('*').eq('cracha', cracha).maybeSingle(), 'conferir o gestor');
    },
    async adicionarGestor(linha) {
      return resultado(await supabase.from('por_gestores').upsert(linha, { onConflict: 'cracha' }).select('*').single(), 'gravar o gestor');
    },
    async removerGestor(cracha) {
      resultado(await supabase.from('por_gestores').delete().eq('cracha', cracha), 'remover o gestor');
    },

    // ---------- Turnos ----------
    async buscarTurnoAberto(posto) {
      return resultado(
        await supabase.from('por_turnos').select('*').eq('posto', posto).eq('status', 'aberto').maybeSingle(),
        'buscar o turno aberto'
      );
    },
    async buscarTurno(id) {
      return resultado(await supabase.from('por_turnos').select('*').eq('id', id).maybeSingle(), 'buscar o turno');
    },
    async inserirTurno(dados) {
      return resultado(await supabase.from('por_turnos').insert(dados).select('*').single(), 'abrir o turno');
    },
    async atualizarTurno(id, campos) {
      return resultado(await supabase.from('por_turnos').update(campos).eq('id', id).select('*').maybeSingle(), 'atualizar o turno');
    },
    async listarTurnos({ desde = '', ate = '', limite = 2000 } = {}) {
      return paginado(() => noPeriodo(supabase.from('por_turnos').select('*').order('aberto_em', { ascending: false }).order('id', { ascending: false }), 'aberto_em', desde, ate), limite, 'listar os turnos');
    },
    /** Linhas de uma tabela de movimento (por_*) ligadas a um ou mais turnos. */
    async listarDosTurnos(tabela, ids) {
      if (!ids.length) return [];
      const linhas = [];
      for (let i = 0; i < ids.length; i += 200) {
        const parte = ids.slice(i, i + 200);
        linhas.push(...(await paginado(() => supabase.from(tabela).select('*').in('turno_id', parte).order('id'), 50000, `ler ${tabela} do turno`)));
      }
      return linhas;
    },

    // ---------- Perfis extras (gerente, expedição, almoxarifado) ----------
    async perfisDoCracha(cracha) {
      const linhas = resultado(await supabase.from('por_perfis').select('papel').eq('cracha', cracha), 'ler os perfis');
      return linhas.map((l) => l.papel);
    },
    async listarPerfis() {
      return resultado(await supabase.from('por_perfis').select('*').order('papel').order('nome'), 'listar os perfis');
    },
    async adicionarPerfil(linha) {
      return resultado(await supabase.from('por_perfis').upsert(linha, { onConflict: 'cracha,papel' }).select('*').single(), 'gravar o perfil');
    },
    async removerPerfil(cracha, papel) {
      resultado(await supabase.from('por_perfis').delete().eq('cracha', cracha).eq('papel', papel), 'remover o perfil');
    },

    // ---------- Cadastro de colaboradores (fora da base de crachás) ----------
    async listarColaboradores() {
      return paginado(() => supabase.from('por_colaboradores').select('*').order('nome').order('cracha'), 20000, 'listar o cadastro de colaboradores');
    },
    async buscarColaborador(cracha) {
      return resultado(await supabase.from('por_colaboradores').select('*').eq('cracha', cracha).maybeSingle(), 'buscar o colaborador');
    },
    async salvarColaboradores(linhas) {
      if (!linhas.length) return [];
      const salvos = [];
      for (let i = 0; i < linhas.length; i += 500) {
        salvos.push(...(resultado(await supabase.from('por_colaboradores').upsert(linhas.slice(i, i + 500), { onConflict: 'cracha' }).select('*'), 'gravar o cadastro de colaboradores') || []));
      }
      return salvos;
    },
    async excluirColaborador(cracha) {
      resultado(await supabase.from('por_colaboradores').delete().eq('cracha', cracha), 'excluir o colaborador');
    },

    // ---------- Importação das planilhas (genérico, com marca única por linha) ----------
    /** Quais destas chaves de importação já existem na tabela. */
    async chavesImportadas(tabela, chaves) {
      const existentes = new Set();
      for (let i = 0; i < chaves.length; i += 200) {
        const parte = chaves.slice(i, i + 200);
        const linhas = resultado(await supabase.from(tabela).select('chave_importacao').in('chave_importacao', parte), `conferir ${tabela}`);
        for (const l of linhas || []) existentes.add(l.chave_importacao);
      }
      return existentes;
    },
    /** Insere em lotes de 200, ignorando linha cuja chave_importacao já exista. Devolve as inseridas. */
    async inserirImportacao(tabela, linhas) {
      const gravadas = [];
      for (let i = 0; i < linhas.length; i += 200) {
        const parte = linhas.slice(i, i + 200);
        const r = await supabase.from(tabela).upsert(parte, { onConflict: 'chave_importacao', ignoreDuplicates: true }).select('*');
        gravadas.push(...(resultado(r, `importar em ${tabela}`) || []));
      }
      return gravadas;
    },

    // ---------- Ramais ----------
    async listarRamais() {
      return paginado(() => supabase.from('por_ramais').select('*').order('setor').order('nome').order('id'), LIMITE, 'listar os ramais');
    },
    async buscarRamal(id) {
      return resultado(await supabase.from('por_ramais').select('*').eq('id', id).maybeSingle(), 'buscar o ramal');
    },
    async inserirRamal(dados) {
      return resultado(await supabase.from('por_ramais').insert(dados).select('*').single(), 'cadastrar o ramal');
    },
    async atualizarRamal(id, campos) {
      return resultado(await supabase.from('por_ramais').update(campos).eq('id', id).select('*').maybeSingle(), 'atualizar o ramal');
    },
    async excluirRamal(id) {
      resultado(await supabase.from('por_ramais').delete().eq('id', id), 'excluir o ramal');
    },

    // ---------- Histórico / Auditoria ----------
    async registrarHistorico(entradas) {
      const lista = Array.isArray(entradas) ? entradas : [entradas];
      if (!lista.length) return;
      resultado(await supabase.from('por_historico').insert(lista), 'gravar o histórico');
    },
    async listarHistoricoDasChaves(modulo, chaves) {
      const linhas = [];
      for (let i = 0; i < chaves.length; i += 200) {
        const parte = chaves.slice(i, i + 200);
        linhas.push(...(await paginado(() => supabase.from('por_historico').select('*').eq('modulo', modulo).in('chave', parte).order('id'), 100000, 'ler os eventos do turno')));
      }
      return linhas;
    },
    async listarHistorico({ modulo = '', chave = '', limite = 200 } = {}) {
      let q = supabase.from('por_historico').select('*').order('quando', { ascending: false }).limit(limite);
      if (modulo) q = q.eq('modulo', modulo);
      if (chave) q = q.eq('chave', String(chave));
      return resultado(await q, 'ler o histórico');
    },

    // ---------- Cadastros compartilhados Videplast (crachas e centro_de_custo) ----------
    async buscarCracha(cracha) {
      const limpo = String(cracha || '').trim();
      if (!limpo) return null;
      if (/^\d+$/.test(limpo)) {
        const linha = resultado(
          await supabase.from('crachas').select('id, nome_completo, setor, unidade').eq('id', limpo).maybeSingle(),
          'buscar o crachá'
        );
        if (linha) return { cracha: String(linha.id), nome: linha.nome_completo || '', setor: linha.setor || '', unidade: linha.unidade, origem: 'crachas' };
      }
      // Quem ainda não está na base de crachás: cadastro da plataforma (manual ou relatório do RH)
      const local = resultado(await supabase.from('por_colaboradores').select('*').eq('cracha', limpo).eq('ativo', true).maybeSingle(), 'buscar o colaborador');
      return local ? { cracha: local.cracha, nome: local.nome, setor: local.setor, centro_custo: local.centro_custo, unidade: null, origem: local.origem } : null;
    },
    async listarCentrosCusto(unidade) {
      return resultado(
        { data: await paginado(() => supabase.from('centro_de_custo').select('centro_custo, setores, unidade').eq('unidade', unidade).order('centro_custo'), LIMITE, 'listar os centros de custo'), error: null },
        'listar os centros de custo'
      );
    },
  };
}

function repositorioIndisponivel() {
  return new Proxy(
    {},
    {
      get: () => async () => {
        throw erro(503, 'O banco de dados não está configurado no servidor (SUPABASE_URL/SUPABASE_KEY no .env). Chame a TI.');
      },
    }
  );
}

module.exports = { criarRepositorioSupabase, repositorioIndisponivel };
