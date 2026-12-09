// Repositório em memória (com suporte opcional a persistência em arquivo JSON local para dev).
// Usado na suíte de testes automatizados (backend/tests) com dados sintéticos e em MODO_LOCAL=sim.
const fs = require('fs');

function clonar(v) {
  return JSON.parse(JSON.stringify(v));
}

function criarEstadoInicial(semente = {}) {
  return {
    seq: {
      motoristas: 1,
      viagens: 1,
      canhotos: 1,
      patio: 1,
      pessoas: 1,
      almoxarifado: 1,
      ocorrencias: 1,
      historico: 1,
      ramais: 1,
    },
    veiculos: clonar(semente.veiculos || []),
    motoristas: clonar(semente.motoristas || []),
    viagens: clonar(semente.viagens || []),
    canhotos: clonar(semente.canhotos || []),
    patio: clonar(semente.patio || []),
    pessoas: clonar(semente.pessoas || []),
    almoxarifado: clonar(semente.almoxarifado || []),
    ocorrencias: clonar(semente.ocorrencias || []),
    operadores: clonar(semente.operadores || []),
    supervisores: clonar(semente.supervisores || []),
    gestores: clonar(
      semente.gestores || [
        { cracha: '16348', nome: 'Gestor TI', criado_em: new Date().toISOString() },
        { cracha: 'wanderson.oliveira', nome: 'Wanderson', criado_em: new Date().toISOString() },
      ]
    ),
    historico: clonar(semente.historico || []),
    ramais: clonar(semente.ramais || []),
    turnos: clonar(semente.turnos || []),
    perfis: clonar(semente.perfis || []),
    colaboradores: clonar(semente.colaboradores || []),
    crachas: clonar(semente.crachas || []),
    centrosCusto: clonar(semente.centrosCusto || []),
    arquivos: {},
  };
}

function ajustarSequencias(estado) {
  const maxId = (arr) => arr.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0) + 1;
  estado.seq.motoristas = Math.max(estado.seq.motoristas, maxId(estado.motoristas));
  estado.seq.viagens = Math.max(estado.seq.viagens, maxId(estado.viagens));
  estado.seq.canhotos = Math.max(estado.seq.canhotos, maxId(estado.canhotos));
  estado.seq.patio = Math.max(estado.seq.patio, maxId(estado.patio));
  estado.seq.pessoas = Math.max(estado.seq.pessoas, maxId(estado.pessoas));
  estado.seq.almoxarifado = Math.max(estado.seq.almoxarifado, maxId(estado.almoxarifado));
  estado.seq.ocorrencias = Math.max(estado.seq.ocorrencias, maxId(estado.ocorrencias));
  estado.seq.historico = Math.max(estado.seq.historico, maxId(estado.historico));
  for (const k of ['ramais', 'turnos', 'perfis', 'colaboradores']) estado[k] = estado[k] || [];
  estado.seq.ramais = Math.max(estado.seq.ramais || 1, maxId(estado.ramais));
  estado.seq.turnos = Math.max(estado.seq.turnos || 1, maxId(estado.turnos));
}

// Nome da tabela do Supabase -> lista do estado em memória
const TABELAS = {
  por_frota_viagens: 'viagens',
  por_canhotos: 'canhotos',
  por_patio_acessos: 'patio',
  por_registros_pessoas: 'pessoas',
  por_almoxarifado_retiradas: 'almoxarifado',
  por_ocorrencias: 'ocorrencias',
  por_ramais: 'ramais',
};

// Erro com o mesmo jeito do Supabase, para os testes pegarem as regras do banco
function erroBanco(mensagem) {
  const e = new Error(`Erro no banco: ${mensagem}`);
  e.status = 500;
  return e;
}

// Filtro de período igual ao do Supabase: [desde, ate)
const noPeriodo = (lista, campo, desde, ate) =>
  lista.filter((x) => (!desde || new Date(x[campo]).getTime() >= new Date(desde).getTime()) && (!ate || new Date(x[campo]).getTime() < new Date(ate).getTime()));

function criarRepositorioMemoria(semente = {}, { caminhoArquivo = '' } = {}) {
  let estado = criarEstadoInicial(semente);
  if (caminhoArquivo && fs.existsSync(caminhoArquivo)) {
    try {
      estado = { ...estado, ...JSON.parse(fs.readFileSync(caminhoArquivo, 'utf8')) };
    } catch (e) {
      console.warn('[Repositório Local] Não foi possível ler arquivo local, iniciando novo:', e.message);
    }
  }
  ajustarSequencias(estado);

  const persistir = () => {
    if (!caminhoArquivo) return;
    const copia = { ...estado, arquivos: {} };
    fs.writeFileSync(caminhoArquivo, JSON.stringify(copia, null, 2), 'utf8');
  };

  return {
    _estado: estado,

    // ---------- Veículos e Motoristas ----------
    async listarVeiculos() {
      return clonar([...estado.veiculos].sort((a, b) => a.placa.localeCompare(b.placa)));
    },
    async buscarVeiculo(placa) {
      const v = estado.veiculos.find((x) => x.placa === placa);
      return v ? clonar(v) : null;
    },
    async salvarVeiculo(dados) {
      const idx = estado.veiculos.findIndex((x) => x.placa === dados.placa);
      const agora = new Date().toISOString();
      if (idx >= 0) {
        estado.veiculos[idx] = { ...estado.veiculos[idx], ...dados, atualizado_em: dados.atualizado_em || agora };
        persistir();
        return clonar(estado.veiculos[idx]);
      }
      const novo = {
        descricao: '',
        tipo: 'caminhao',
        ultimo_km: 0,
        situacao: 'no_patio',
        motorista_padrao: '',
        filial: 1005,
        observacao: '',
        criado_em: agora,
        atualizado_em: agora,
        atualizado_por: '',
        ...dados,
      };
      estado.veiculos.push(novo);
      persistir();
      return clonar(novo);
    },
    async excluirVeiculo(placa) {
      estado.veiculos = estado.veiculos.filter((x) => x.placa !== placa);
      persistir();
    },

    async listarMotoristas() {
      return clonar([...estado.motoristas].sort((a, b) => a.nome.localeCompare(b.nome)));
    },
    async inserirMotorista(dados) {
      const agora = new Date().toISOString();
      const novo = {
        id: estado.seq.motoristas++,
        cracha: '',
        telefone: '',
        cnh_validade: null,
        ativo: true,
        observacao: '',
        criado_em: agora,
        atualizado_em: agora,
        ...dados,
      };
      estado.motoristas.push(novo);
      persistir();
      return clonar(novo);
    },
    async atualizarMotorista(id, campos) {
      const idx = estado.motoristas.findIndex((x) => Number(x.id) === Number(id));
      if (idx < 0) return null;
      estado.motoristas[idx] = { ...estado.motoristas[idx], ...campos, atualizado_em: new Date().toISOString() };
      persistir();
      return clonar(estado.motoristas[idx]);
    },
    async excluirMotorista(id) {
      estado.motoristas = estado.motoristas.filter((x) => Number(x.id) !== Number(id));
      persistir();
    },

    // ---------- Viagens da Frota ----------
    async listarViagens({ placa = '', status = '', desde = '', ate = '', limite = 1000 } = {}) {
      let lista = noPeriodo([...estado.viagens], 'saida_em', desde, ate);
      if (placa) lista = lista.filter((x) => x.placa === placa);
      if (status) lista = lista.filter((x) => x.status === status);
      lista.sort((a, b) => String(b.saida_em).localeCompare(String(a.saida_em)) || b.id - a.id);
      return clonar(lista.slice(0, limite));
    },
    async buscarViagem(id) {
      const v = estado.viagens.find((x) => Number(x.id) === Number(id));
      return v ? clonar(v) : null;
    },
    async buscarViagemAbertaPorPlaca(placa) {
      const v = estado.viagens.find((x) => x.placa === placa && x.status === 'aberta');
      return v ? clonar(v) : null;
    },
    async inserirViagem(dados) {
      const agora = new Date().toISOString();
      const novo = {
        id: estado.seq.viagens++,
        tipo_viagem: 'entrega',
        documento: '',
        motorista_cracha: '',
        chegada_em: null,
        km_chegada: null,
        km_rodados: null,
        minutos_gastos: null,
        status: 'aberta',
        portaria_saida: '',
        portaria_chegada: '',
        divergencia_km_motivo: '',
        observacao: '',
        criado_por: '',
        criado_em: agora,
        atualizado_por: '',
        atualizado_em: agora,
        ...dados,
      };
      estado.viagens.push(novo);
      persistir();
      return clonar(novo);
    },
    async inserirViagensEmLote(linhas) {
      const inseridas = [];
      for (const l of linhas) inseridas.push(await this.inserirViagem(l));
      return inseridas;
    },
    async atualizarViagem(id, campos) {
      const idx = estado.viagens.findIndex((x) => Number(x.id) === Number(id));
      if (idx < 0) return null;
      estado.viagens[idx] = { ...estado.viagens[idx], ...campos };
      persistir();
      return clonar(estado.viagens[idx]);
    },

    // ---------- Canhotos de NF ----------
    async listarCanhotos({ status = '', motorista = '', desde = '', ate = '', limite = 1000 } = {}) {
      let lista = noPeriodo([...estado.canhotos], 'criado_em', desde, ate);
      if (status === 'pendentes') lista = lista.filter((x) => x.status === 'pendente' || x.status === 'parcial');
      else if (status) lista = lista.filter((x) => x.status === status);
      if (motorista) {
        const m = motorista.toUpperCase();
        lista = lista.filter((x) => String(x.motorista_nome || '').toUpperCase().includes(m));
      }
      lista.sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em)) || b.id - a.id);
      return clonar(lista.slice(0, limite));
    },
    async buscarCanhoto(id) {
      const c = estado.canhotos.find((x) => Number(x.id) === Number(id));
      return c ? clonar(c) : null;
    },
    async inserirCanhoto(dados) {
      const agora = new Date().toISOString();
      const novo = {
        id: estado.seq.canhotos++,
        viagem_id: null,
        chave_nfe: '',
        placa: '',
        cliente: '',
        qtd_total: 1,
        qtd_entregue: 0,
        status: 'pendente',
        recebido_em: null,
        recebido_por: '',
        observacao: '',
        criado_por: '',
        criado_em: agora,
        atualizado_em: agora,
        ...dados,
      };
      estado.canhotos.push(novo);
      persistir();
      return clonar(novo);
    },
    async atualizarCanhoto(id, campos) {
      const idx = estado.canhotos.findIndex((x) => Number(x.id) === Number(id));
      if (idx < 0) return null;
      estado.canhotos[idx] = { ...estado.canhotos[idx], ...campos };
      persistir();
      return clonar(estado.canhotos[idx]);
    },

    // ---------- Pátio ----------
    async listarPatio({ categoria = '', status = '', ccs = null, desde = '', ate = '', limite = 1000 } = {}) {
      let lista = noPeriodo([...estado.patio], 'entrada_em', desde, ate);
      if (categoria) lista = lista.filter((x) => x.categoria === categoria);
      if (status) lista = lista.filter((x) => x.status === status);
      if (ccs) lista = lista.filter((x) => ccs.includes(x.centro_custo));
      lista.sort((a, b) => String(b.entrada_em).localeCompare(String(a.entrada_em)) || b.id - a.id);
      return clonar(lista.slice(0, limite));
    },
    async buscarPatio(id) {
      const p = estado.patio.find((x) => Number(x.id) === Number(id));
      return p ? clonar(p) : null;
    },
    async inserirPatio(dados) {
      const agora = new Date().toISOString();
      const novo = {
        id: estado.seq.patio++,
        documento_pessoa: '',
        placa: '',
        tipo_veiculo: '',
        centro_custo: '',
        numero_sap_sige: '',
        autorizador: '',
        cracha_provisorio: '',
        aso_integracao_valida: true,
        lgpd_aceito: true,
        turno_onibus: '',
        horario_previsto: '',
        atraso_minutos: 0,
        saida_em: null,
        status: 'no_patio',
        portaria_entrada: '',
        portaria_saida: '',
        observacao: '',
        criado_por: '',
        criado_em: agora,
        atualizado_em: agora,
        ...dados,
      };
      estado.patio.push(novo);
      persistir();
      return clonar(novo);
    },
    async atualizarPatio(id, campos) {
      const idx = estado.patio.findIndex((x) => Number(x.id) === Number(id));
      if (idx < 0) return null;
      estado.patio[idx] = { ...estado.patio[idx], ...campos };
      persistir();
      return clonar(estado.patio[idx]);
    },

    // ---------- Colaboradores e Exceções ----------
    async listarRegistrosPessoas({ tipo = '', status = '', ccs = null, desde = '', ate = '', limite = 1500 } = {}) {
      let lista = noPeriodo([...estado.pessoas], 'entrada_em', desde, ate);
      if (tipo) lista = lista.filter((x) => x.tipo === tipo);
      if (status) lista = lista.filter((x) => x.status === status);
      if (ccs) lista = lista.filter((x) => ccs.includes(x.centro_custo));
      lista.sort((a, b) => String(b.entrada_em).localeCompare(String(a.entrada_em)) || b.id - a.id);
      return clonar(lista.slice(0, limite));
    },
    async buscarRegistroPessoa(id) {
      const p = estado.pessoas.find((x) => Number(x.id) === Number(id));
      return p ? clonar(p) : null;
    },
    async inserirRegistroPessoa(dados) {
      const agora = new Date().toISOString();
      const novo = {
        id: estado.seq.pessoas++,
        setor: '',
        centro_custo: '',
        autorizador: '',
        cracha_provisorio: '',
        dupla_batida_confirmada: false,
        motivo: '',
        tipo_vestimenta: '',
        taxi_empresa_placa: '',
        taxi_origem: '',
        taxi_destino: '',
        taxi_valor: 0,
        saida_baixa_em: null,
        status: 'aberto',
        portaria: '',
        observacao: '',
        criado_por: '',
        criado_em: agora,
        atualizado_em: agora,
        ...dados,
      };
      estado.pessoas.push(novo);
      persistir();
      return clonar(novo);
    },
    async atualizarRegistroPessoa(id, campos) {
      const idx = estado.pessoas.findIndex((x) => Number(x.id) === Number(id));
      if (idx < 0) return null;
      estado.pessoas[idx] = { ...estado.pessoas[idx], ...campos };
      persistir();
      return clonar(estado.pessoas[idx]);
    },

    // ---------- Almoxarifado ----------
    async listarAlmoxarifado({ statusSap = '', ccs = null, desde = '', ate = '', limite = 1000 } = {}) {
      let lista = noPeriodo([...estado.almoxarifado], 'retirado_em', desde, ate);
      if (statusSap) lista = lista.filter((x) => x.baixa_sap_status === statusSap);
      if (ccs) lista = lista.filter((x) => ccs.includes(x.centro_custo));
      lista.sort((a, b) => String(b.retirado_em).localeCompare(String(a.retirado_em)) || b.id - a.id);
      return clonar(lista.slice(0, limite));
    },
    async buscarAlmoxarifado(id) {
      const a = estado.almoxarifado.find((x) => Number(x.id) === Number(id));
      return a ? clonar(a) : null;
    },
    async inserirAlmoxarifado(dados) {
      const agora = new Date().toISOString();
      const novo = {
        id: estado.seq.almoxarifado++,
        unidade_medida: 'UN',
        setor: '',
        centro_custo: '',
        autorizador: '',
        baixa_sap_status: 'pendente',
        baixa_sap_documento: '',
        baixa_sap_por: '',
        baixa_sap_em: null,
        portaria: '',
        observacao: '',
        criado_por: '',
        criado_em: agora,
        ...dados,
      };
      estado.almoxarifado.push(novo);
      persistir();
      return clonar(novo);
    },
    async atualizarAlmoxarifado(id, campos) {
      const idx = estado.almoxarifado.findIndex((x) => Number(x.id) === Number(id));
      if (idx < 0) return null;
      estado.almoxarifado[idx] = { ...estado.almoxarifado[idx], ...campos };
      persistir();
      return clonar(estado.almoxarifado[idx]);
    },

    // ---------- Livro de Ocorrências ----------
    async listarOcorrencias({ categoria = '', gravidade = '', desde = '', ate = '', limite = 500 } = {}) {
      let lista = noPeriodo([...estado.ocorrencias], 'registrado_em', desde, ate);
      if (categoria) lista = lista.filter((x) => x.categoria === categoria);
      if (gravidade) lista = lista.filter((x) => x.gravidade === gravidade);
      lista.sort((a, b) => String(b.registrado_em).localeCompare(String(a.registrado_em)) || b.id - a.id);
      return clonar(lista.slice(0, limite));
    },
    async buscarOcorrencia(id) {
      const o = estado.ocorrencias.find((x) => Number(x.id) === Number(id));
      return o ? clonar(o) : null;
    },
    async inserirOcorrencia(dados) {
      const agora = new Date().toISOString();
      const novo = {
        id: estado.seq.ocorrencias++,
        categoria: 'seguranca',
        gravidade: 'baixa',
        portaria_posto: 'Portaria Principal',
        turno: '1º Turno',
        envolvidos: '',
        placa_relacionada: '',
        complementos: [],
        foto_caminho: '',
        registrado_em: agora,
        criado_por: '',
        criado_por_nome: '',
        ...dados,
      };
      estado.ocorrencias.push(novo);
      persistir();
      return clonar(novo);
    },
    async atualizarComplementosOcorrencia(id, complementos) {
      const idx = estado.ocorrencias.findIndex((x) => Number(x.id) === Number(id));
      if (idx < 0) return null;
      estado.ocorrencias[idx] = { ...estado.ocorrencias[idx], complementos: clonar(complementos) };
      persistir();
      return clonar(estado.ocorrencias[idx]);
    },

    // ---------- Fotos ----------
    async enviarArquivo(caminho, buffer, tipo) {
      estado.arquivos[caminho] = { base64: buffer.toString('base64'), tipo };
    },
    async urlAssinada(caminho) {
      const arq = estado.arquivos[caminho];
      if (!arq) return '';
      return `/fotos/${String(caminho).replace(/^\/+/, '')}`;
    },
    async lerArquivo(caminho) {
      const arq = estado.arquivos[String(caminho).replace(/^\/+/, '')];
      if (!arq) return null;
      return { buffer: Buffer.from(arq.base64, 'base64'), tipo: arq.tipo || 'image/jpeg' };
    },

    // ---------- Equipe ----------
    async listarOperadores() {
      return clonar([...estado.operadores].sort((a, b) => a.nome.localeCompare(b.nome)));
    },
    async buscarOperador(cracha) {
      const op = estado.operadores.find((x) => x.cracha === cracha);
      return op ? clonar(op) : null;
    },
    async salvarOperador(dados) {
      const idx = estado.operadores.findIndex((x) => x.cracha === dados.cracha);
      if (idx >= 0) {
        estado.operadores[idx] = { ...estado.operadores[idx], ...dados };
        persistir();
        return clonar(estado.operadores[idx]);
      }
      const novo = {
        nome: '',
        posto_padrao: 'Portaria Principal',
        turno_padrao: '1º Turno',
        ativo: true,
        criado_em: new Date().toISOString(),
        ...dados,
      };
      estado.operadores.push(novo);
      persistir();
      return clonar(novo);
    },
    async removerOperador(cracha) {
      estado.operadores = estado.operadores.filter((x) => x.cracha !== cracha);
      persistir();
    },

    async listarSupervisores() {
      return clonar([...estado.supervisores].sort((a, b) => a.nome.localeCompare(b.nome) || a.centro_custo.localeCompare(b.centro_custo)));
    },
    async ccsDoSupervisor(cracha) {
      return estado.supervisores.filter((x) => x.cracha === cracha).map((x) => x.centro_custo);
    },
    async adicionarSupervisores(linhas) {
      for (const l of linhas) {
        const idx = estado.supervisores.findIndex((x) => x.cracha === l.cracha && x.centro_custo === l.centro_custo);
        const item = { criado_em: new Date().toISOString(), ...l };
        if (idx >= 0) estado.supervisores[idx] = item;
        else estado.supervisores.push(item);
      }
      persistir();
    },
    async removerSupervisor(cracha, centroCusto) {
      estado.supervisores = estado.supervisores.filter((x) => !(x.cracha === cracha && x.centro_custo === centroCusto));
      persistir();
    },

    async listarGestores() {
      return clonar([...estado.gestores].sort((a, b) => a.nome.localeCompare(b.nome)));
    },
    async buscarGestor(cracha) {
      const g = estado.gestores.find((x) => x.cracha === cracha);
      return g ? clonar(g) : null;
    },
    async adicionarGestor(linha) {
      const idx = estado.gestores.findIndex((x) => x.cracha === linha.cracha);
      const item = { criado_em: new Date().toISOString(), ...linha };
      if (idx >= 0) estado.gestores[idx] = item;
      else estado.gestores.push(item);
      persistir();
      return clonar(item);
    },
    async removerGestor(cracha) {
      estado.gestores = estado.gestores.filter((x) => x.cracha !== cracha);
      persistir();
    },

    // ---------- Turnos ----------
    async buscarTurnoAberto(posto) {
      const t = estado.turnos.find((x) => x.posto === posto && x.status === 'aberto');
      return t ? clonar(t) : null;
    },
    async buscarTurno(id) {
      const t = estado.turnos.find((x) => x.id === Number(id));
      return t ? clonar(t) : null;
    },
    async inserirTurno(dados) {
      if (estado.turnos.some((x) => x.posto === dados.posto && x.status === 'aberto')) {
        throw erroBanco('duplicate key value violates unique constraint "por_turnos_um_aberto_por_posto"');
      }
      const novo = { status: 'aberto', fechado_em: null, fechado_por: '', observacao_abertura: '', observacao_fechamento: '', ...dados, id: estado.seq.turnos++ };
      estado.turnos.push(novo);
      persistir();
      return clonar(novo);
    },
    async atualizarTurno(id, campos) {
      const idx = estado.turnos.findIndex((x) => x.id === Number(id));
      if (idx < 0) return null;
      estado.turnos[idx] = { ...estado.turnos[idx], ...campos };
      persistir();
      return clonar(estado.turnos[idx]);
    },
    async listarTurnos({ desde = '', ate = '', limite = 2000 } = {}) {
      const lista = noPeriodo([...estado.turnos], 'aberto_em', desde, ate).sort((a, b) => String(b.aberto_em).localeCompare(String(a.aberto_em)) || b.id - a.id);
      return clonar(lista.slice(0, limite));
    },
    async listarDosTurnos(tabela, ids) {
      const chave = TABELAS[tabela];
      const conjunto = new Set(ids.map(Number));
      return clonar((estado[chave] || []).filter((x) => conjunto.has(Number(x.turno_id))));
    },

    // ---------- Perfis extras ----------
    async perfisDoCracha(cracha) {
      return estado.perfis.filter((p) => p.cracha === cracha).map((p) => p.papel);
    },
    async listarPerfis() {
      return clonar(estado.perfis);
    },
    async adicionarPerfil(linha) {
      estado.perfis = estado.perfis.filter((p) => !(p.cracha === linha.cracha && p.papel === linha.papel));
      estado.perfis.push({ ...linha });
      persistir();
      return clonar(linha);
    },
    async removerPerfil(cracha, papel) {
      estado.perfis = estado.perfis.filter((p) => !(p.cracha === cracha && p.papel === papel));
      persistir();
    },

    // ---------- Cadastro de colaboradores ----------
    async listarColaboradores() {
      return clonar([...estado.colaboradores].sort((a, b) => String(a.nome).localeCompare(String(b.nome))));
    },
    async buscarColaborador(cracha) {
      const c = estado.colaboradores.find((x) => x.cracha === String(cracha));
      return c ? clonar(c) : null;
    },
    async salvarColaboradores(linhas) {
      for (const l of linhas) {
        const idx = estado.colaboradores.findIndex((x) => x.cracha === l.cracha);
        if (idx >= 0) estado.colaboradores[idx] = { ...estado.colaboradores[idx], ...l };
        else estado.colaboradores.push({ ativo: true, origem: 'manual', setor: '', centro_custo: '', ...l });
      }
      persistir();
      return clonar(linhas.map((l) => estado.colaboradores.find((x) => x.cracha === l.cracha)));
    },
    async excluirColaborador(cracha) {
      estado.colaboradores = estado.colaboradores.filter((x) => x.cracha !== String(cracha));
      persistir();
    },

    // ---------- Importação genérica ----------
    async chavesImportadas(tabela, chaves) {
      const lista = estado[TABELAS[tabela]] || [];
      const procurar = new Set(chaves);
      return new Set(lista.filter((x) => x.chave_importacao && procurar.has(x.chave_importacao)).map((x) => x.chave_importacao));
    },
    async inserirImportacao(tabela, linhas) {
      const chave = TABELAS[tabela];
      const lista = estado[chave];
      const ja = new Set(lista.map((x) => x.chave_importacao).filter(Boolean));
      const gravadas = [];
      for (const l of linhas) {
        if (l.chave_importacao && ja.has(l.chave_importacao)) continue;
        const nova = { ...l, id: estado.seq[chave]++ };
        lista.push(nova);
        ja.add(l.chave_importacao);
        gravadas.push(nova);
      }
      persistir();
      return clonar(gravadas);
    },

    // ---------- Ramais ----------
    async listarRamais() {
      return clonar(
        [...estado.ramais].sort((a, b) => String(a.setor).localeCompare(String(b.setor)) || String(a.nome).localeCompare(String(b.nome)))
      );
    },
    async buscarRamal(id) {
      const r = estado.ramais.find((x) => x.id === Number(id));
      return r ? clonar(r) : null;
    },
    async inserirRamal(dados) {
      const novo = { observacao: '', ativo: true, chave_importacao: null, ...dados, id: estado.seq.ramais++ };
      estado.ramais.push(novo);
      persistir();
      return clonar(novo);
    },
    async atualizarRamal(id, campos) {
      const idx = estado.ramais.findIndex((x) => x.id === Number(id));
      if (idx < 0) return null;
      estado.ramais[idx] = { ...estado.ramais[idx], ...campos };
      persistir();
      return clonar(estado.ramais[idx]);
    },
    async excluirRamal(id) {
      estado.ramais = estado.ramais.filter((x) => x.id !== Number(id));
      persistir();
    },

    // ---------- Histórico ----------
    async registrarHistorico(entradas) {
      const lista = Array.isArray(entradas) ? entradas : [entradas];
      const agora = new Date().toISOString();
      for (const e of lista) {
        estado.historico.push({
          id: estado.seq.historico++,
          mudancas: [],
          motivo: '',
          quem_cracha: '',
          quem_nome: '',
          quando: agora,
          ...e,
        });
      }
      persistir();
    },
    async listarHistoricoDasChaves(modulo, chaves) {
      const conjunto = new Set(chaves.map(String));
      return clonar(estado.historico.filter((x) => x.modulo === modulo && conjunto.has(String(x.chave))).sort((a, b) => a.id - b.id));
    },
    async listarHistorico({ modulo = '', chave = '', limite = 200 } = {}) {
      let lista = [...estado.historico];
      if (modulo) lista = lista.filter((x) => x.modulo === modulo);
      if (chave) lista = lista.filter((x) => String(x.chave) === String(chave));
      lista.sort((a, b) => String(b.quando).localeCompare(String(a.quando)) || b.id - a.id);
      return clonar(lista.slice(0, limite));
    },

    // ---------- Cadastros compartilhados ----------
    async buscarCracha(cracha) {
      const c = estado.crachas.find((x) => String(x.cracha) === String(cracha) || String(x.id) === String(cracha));
      if (!c) {
        const local = estado.colaboradores.find((x) => x.cracha === String(cracha) && x.ativo !== false);
        return local ? { cracha: local.cracha, nome: local.nome, setor: local.setor || '', centro_custo: local.centro_custo || '', unidade: null, origem: local.origem || 'manual' } : null;
      }
      return {
        cracha: String(c.cracha || c.id),
        nome: c.nome || c.nome_completo || '',
        setor: c.setor || '',
        unidade: c.unidade || 1005,
        origem: 'crachas',
      };
    },
    async listarCentrosCusto(unidade) {
      return clonar(estado.centrosCusto.filter((x) => !unidade || Number(x.unidade) === Number(unidade)));
    },
  };
}

module.exports = { criarRepositorioMemoria };
